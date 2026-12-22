import { useState } from 'react';
import { applyExactFlashcardReview } from '../../utils/flashcardReviewHistory';
import { id, put, today, type Quiz } from './model';
import { Editor, Empty, List, Search, SubjectSelect, SubjectName, usePhone } from './shared';

function cardCount(n: number) {
  return n + (n === 1 ? ' card' : ' cards');
}
export function Flashcards() {
  const { data, entry, go, save, back } = usePhone();
  const [q, set] = useState('');
  const [show, reveal] = useState(false);
  const [hint, peek] = useState(false);
  const [seen, rate] = useState<string[]>([]);
  const deck = data.decks.find((d) => d.id === entry.id);
  const cards = data.cards.filter((c) => c.deckId === entry.id);
  const due = cards.filter((c) => !c.nextReviewDate || c.nextReviewDate <= today());
  const active = due.find((c) => !seen.includes(c.id));
  const [title, name] = useState(''),
    [subject, choose] = useState('');
  if (entry.page === 'Review')
    return active ? (
      <section>
        <small>
          {deck?.title} · {seen.length} reviewed
        </small>
        <h2>{active.front}</h2>
        {active.hint && !show && (
          <button onClick={() => peek(true)}>{hint ? active.hint : 'Show hint'}</button>
        )}
        {!show ? (
          <button className="primary" onClick={() => reveal(true)}>
            Show answer
          </button>
        ) : (
          <>
            <p className="answer">{active.back}</p>
            <div className="grid2">
              {(['again', 'hard', 'good', 'easy'] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => {
                    const next = applyExactFlashcardReview(
                      { cards: data.cards, history: data.reviews },
                      active,
                      r,
                      new Date(),
                      true,
                    );
                    if (next) {
                      save({ cards: next.cards, reviews: next.history });
                      rate([...seen, active.id]);
                      reveal(false);
                      peek(false);
                    }
                  }}
                >
                  {r[0].toUpperCase() + r.slice(1)}
                </button>
              ))}
            </div>
          </>
        )}
      </section>
    ) : (
      <section>
        <h2>Review complete</h2>
        <p>
          {seen.length} {seen.length === 1 ? 'card' : 'cards'} reviewed. {due.length} still due.
        </p>
        <button onClick={back}>Return to deck</button>
      </section>
    );
  if (deck)
    return (
      <>
        <h2>{deck.title}</h2>
        <SubjectName value={deck.subject} />
        <button className="primary" onClick={() => go('Card', undefined, deck.id)}>
          Add card
        </button>
        {due.length > 0 && (
          <button onClick={() => go('Review', deck.id)}>Review {due.length} due</button>
        )}
        <Search value={q} set={set} />
        <List
          items={cards.filter((c) => (c.front + c.back).toLowerCase().includes(q.toLowerCase()))}
          render={(c) => (
            <button className="link" key={c.id} onClick={() => go('Card', c.id, deck.id)}>
              <span>
                {c.front}
                <small>
                  {c.mastery} · Due {c.nextReviewDate || 'today'}
                </small>
              </span>
            </button>
          )}
        />
        <button
          className="danger"
          onClick={() => {
            if (confirm('Delete this deck and all its cards?')) {
              save({
                decks: data.decks.filter((d) => d !== deck),
                cards: data.cards.filter((c) => c.deckId !== deck.id),
              });
              back();
            }
          }}
        >
          Delete deck
        </button>
      </>
    );
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const deck = { id: id(), title, subject };
          save({ decks: [deck, ...data.decks] });
          name('');
          go('Deck', deck.id);
        }}
      >
        <label>
          Deck name
          <input required value={title} onChange={(e) => name(e.target.value)} />
        </label>
        <SubjectSelect value={subject} onChange={choose} />
        <button className="primary">Create deck</button>
      </form>
      <List
        items={data.decks}
        empty="Create your first deck to add cards."
        render={(d) => (
          <button className="link" key={d.id} onClick={() => go('Deck', d.id)}>
            <span>
              {d.title}
              <small>{cardCount(data.cards.filter((c) => c.deckId === d.id).length)}</small>
            </span>
          </button>
        )}
      />
    </>
  );
}
export function Card() {
  const { entry, save, data } = usePhone();
  const [card, set] = useState<DataCard>(
    () =>
      data.cards.find((c) => c.id === entry.id) ?? {
        id: id(),
        deckId: entry.parent!,
        front: '',
        back: '',
        hint: '',
        intervalDays: 0,
        easeFactor: 2.5,
        mastery: 'new',
        dueToday: true,
      },
  );
  return (
    <Editor
      label="Save card"
      submit={() => save({ cards: put(data.cards, card) })}
      remove={entry.id ? () => save({ cards: data.cards.filter((c) => c.id !== entry.id) }) : undefined}
    >
      {(['front', 'back', 'hint'] as const).map((k) => (
        <label key={k}>
          {k[0].toUpperCase() + k.slice(1)}
          <textarea
            value={card[k] || ''}
            required={k !== 'hint'}
            onChange={(e) => set({ ...card, [k]: e.target.value })}
          />
        </label>
      ))}
    </Editor>
  );
}
type DataCard = import('./model').Data['cards'][number];

const blank = () => ({ prompt: '', answer: '', choices: [] as string[], reason: '' });
const correct = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export function TestEditor() {
  const { data, entry, save } = usePhone();
  const [v, set] = useState<Quiz>(
    () =>
      data.quizzes.find((t) => t.id === entry.id) ?? {
        id: id(),
        title: '',
        subject: '',
        questions: [blank()],
        answers: [],
      },
  );
  return (
    <Editor
      label="Save test"
      submit={() =>
        save({
          quizzes: put(data.quizzes, {
            ...v,
            questions: v.questions.map((q) => ({
              ...q,
              choices: q.choices.map((c) => c.trim()).filter(Boolean),
            })),
            answers: [],
          }),
        })
      }
      remove={entry.id ? () => save({ quizzes: data.quizzes.filter((q) => q.id !== v.id) }) : undefined}
    >
      <label>
        Test name
        <input required value={v.title} onChange={(e) => set({ ...v, title: e.target.value })} />
      </label>
      <SubjectSelect value={v.subject} onChange={(subject) => set({ ...v, subject })} />
      {v.answers.length > 0 && <p>Saving edits clears the answers in progress.</p>}
      {v.questions.map((q, i) => {
        const edit = (patch: Partial<typeof q>) =>
          set({ ...v, questions: v.questions.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
        return (
          <section key={i}>
            <label>
              Question {i + 1}
              <textarea required value={q.prompt} onChange={(e) => edit({ prompt: e.target.value })} />
            </label>
            <label>
              Correct answer
              <input
                required
                pattern=".*\S.*"
                value={q.answer}
                onChange={(e) => edit({ answer: e.target.value })}
              />
            </label>
            <label>
              Other choices (one per line, optional)
              <textarea
                value={q.choices.join('\n')}
                onChange={(e) => edit({ choices: e.target.value ? e.target.value.split('\n') : [] })}
              />
            </label>
            <label>
              Explanation
              <input value={q.reason} onChange={(e) => edit({ reason: e.target.value })} />
            </label>
            {v.questions.length > 1 && (
              <button
                type="button"
                onClick={() => set({ ...v, questions: v.questions.filter((x) => x !== q) })}
              >
                Remove question
              </button>
            )}
          </section>
        );
      })}
      <button type="button" onClick={() => set({ ...v, questions: [...v.questions, blank()] })}>
        Add question
      </button>
    </Editor>
  );
}
export function Practice() {
  const { entry, go, data, save, back } = usePhone();
  const test = data.quizzes.find((q) => q.id === entry.id);
  const result = data.attempts.find((q) => q.id === entry.id);
  const quiz = test || result;
  if (!quiz)
    return (
      <>
        <button className="primary" onClick={() => go('Test')}>
          Create test
        </button>
        <List
          items={data.quizzes}
          empty="Create a test with short answers or multiple choices."
          render={(v) => (
            <section key={v.id}>
              <h2>{v.title}</h2>
              <SubjectName value={v.subject} />
              <small>{v.questions.length} {v.questions.length === 1 ? 'question' : 'questions'}</small>
              <div className="row">
                <button className="primary grow" onClick={() => go('Take', v.id)}>
                  {v.answers.length ? 'Resume' : 'Start test'}
                </button>
                <button onClick={() => go('Test', v.id)}>Edit</button>
              </div>
            </section>
          )}
        />
        <h2>Past results</h2>
        <List
          items={data.attempts}
          render={(v) => (
            <button key={v.id} onClick={() => go('Result', v.id)}>
              {v.title} · {v.score}/{v.questions.length} · {v.date}
            </button>
          )}
        />
      </>
    );
  return (
    <>
      <h2>{quiz.title}</h2>
      {result && (
        <h2>
          Score {result.score}/{result.questions.length}
        </h2>
      )}
      {quiz.questions.map((q, i) => {
        const answer = quiz.answers[i] || '';
        const change = (a: string) =>
          save({
            quizzes: put(data.quizzes, {
              ...quiz,
              answers: quiz.questions.map((_, j) => (i === j ? a : quiz.answers[j] || '')),
            }),
          });
        return (
          <section key={i}>
            <h3>
              {i + 1}. {q.prompt}
            </h3>
            {result ? (
              <>
                <strong>
                  {correct(answer, q.answer) ? 'Correct' : 'Incorrect'} · {answer || 'Skipped'}
                </strong>
                <p>Answer · {q.answer}</p>
                <small>{q.reason}</small>
              </>
            ) : q.choices.length ? (
              [...new Set([...q.choices, q.answer])].sort().map((c) => (
                <button key={c} aria-pressed={answer === c} onClick={() => change(c)}>
                  {c}
                </button>
              ))
            ) : (
              <label>
                Your answer
                <input value={answer} onChange={(e) => change(e.target.value)} />
              </label>
            )}
          </section>
        );
      })}
      {test && (
        <button
          className="primary"
          onClick={() => {
            if (!confirm('Submit answers for scoring?')) return;
            const score = test.questions.filter((q, i) =>
              correct(test.answers[i] || '', q.answer),
            ).length;
            const attempt = { ...test, id: id(), quizId: test.id, date: today(), score };
            save({
              quizzes: put(data.quizzes, { ...test, answers: [] }),
              attempts: [attempt, ...data.attempts],
            });
            back();
          }}
        >
          Submit test
        </button>
      )}
    </>
  );
}
