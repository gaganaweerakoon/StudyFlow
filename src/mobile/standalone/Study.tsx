import { Progress } from '../../components/ui/progress';
import { LibraryBar, LibraryRow } from './WorkspaceUI';
import { Card as Panel } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Layers, FileCheck2, BookOpen, Plus, Pencil, Check, CircleCheck, Lightbulb, Play, History, Eye, RotateCcw, ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { applyExactFlashcardReview } from '../../utils/flashcardReviewHistory';
import { id, put, today, type Quiz } from './model';
import { Editor, Empty, List, Search, SubjectSelect, SubjectName, usePhone } from './shared';

function cardCount(n: number) {
  return n + (n === 1 ? ' card' : ' cards');
}
export function Flashcards() {
  const { data, entry, go, save, back } = usePhone();
  const [creating, create] = useState(false);
  const [q, set] = useState('');
  const [show, reveal] = useState(false);
  const [hint, peek] = useState(false);
  const [seen, rate] = useState<string[]>([]);
  const deck = data.decks.find((d) => d.id === entry.id);
  const cards = data.cards.filter((c) => c.deckId === entry.id);
  const due = cards.filter((c) => !c.nextReviewDate || c.nextReviewDate <= today());
  const remaining = due.filter((c) => !seen.includes(c.id));
  const active = remaining[0];
  const total = seen.length + remaining.length;
  const [title, name] = useState(''),
    [subject, choose] = useState('');
  if (entry.page === 'Review')
    return active ? (
      <Panel className="ws-review">
        <div className="ws-bar">
          <strong>{deck?.title}</strong>
          <span className="ws-count">Card {seen.length + 1} of {total}</span>
        </div>
        <Progress aria-label="Cards reviewed" value={100 * seen.length / total} />
        <div className="study-face" aria-live="polite">
          <small>Question</small>
          <h2>{active.front}</h2>
        </div>
        {active.hint && !show && (
          <button className="study-hint" onClick={() => peek(true)}><Lightbulb />{hint ? active.hint : 'Show hint'}</button>
        )}
        {!show ? (
          <button className="primary" onClick={() => reveal(true)}>
            <Eye /> Show answer
          </button>
        ) : (
          <>
            <div className="study-answer" aria-live="polite">
              <small>Answer</small>
              <p className="answer">{active.back}</p>
            </div>
            <div className="grid2 study-ratings" role="group" aria-label="Rate your recall">
              {(['again', 'hard', 'good', 'easy'] as const).map((r) => (
                <button
                  key={r}
                  data-rating={r}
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
                  {r === 'again' && <RotateCcw />}{r[0].toUpperCase() + r.slice(1)}
                </button>
              ))}
            </div>
          </>
        )}
      </Panel>
    ) : (
      <Panel className="ws-review study-complete">
        <span className="ws-icon"><CircleCheck /></span>
        <h2>Review complete</h2>
        <p>
          {seen.length} {seen.length === 1 ? 'card' : 'cards'} reviewed. {due.length} still due.
        </p>
        <button onClick={back}><ArrowLeft /> Return to deck</button>
      </Panel>
    );
  if (deck)
    return (
      <>
        <Panel className="study-detail">
          <h2>{deck.title}</h2>
          <SubjectName value={deck.subject} />
          <div className="row">
            <Button
              className={due.length ? 'grow' : 'primary grow'}
              onClick={() => go('Card', undefined, deck.id)}
            >
              <Plus />
              Add card
            </Button>
            {!!due.length && (
              <Button className="primary grow" onClick={() => go('Review', deck.id)}>
                <Play /> Review {due.length} due
              </Button>
            )}
          </div>
        </Panel>
        <Search label="Search cards" value={q} set={set} />
        <List
          empty={q ? 'No matching cards.' : 'Add a card to start reviewing this deck.'}
          items={cards.filter((c) => (c.front + c.back).toLowerCase().includes(q.toLowerCase()))}
          render={(c) => (
            <LibraryRow
              icon={BookOpen}
              title={c.front}
              key={c.id}
              onClick={() => go('Card', c.id, deck.id)}
            >
              <small>
                <span className="study-mastery">{c.mastery}</span> · Due {c.nextReviewDate || 'today'}
              </small>
            </LibraryRow>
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
      <LibraryBar
        tool="Flashcards"
        label="Decks"
        count={data.decks.length}
        expanded={creating}
        add={creating ? 'Close' : 'New deck'}
        open={() => {
          if (creating && (title || subject) && !confirm('Discard this new deck?')) return;
          name('');
          choose('');
          create(!creating);
        }}
      />
      {creating && (
        <Panel>
          <form data-new-deck data-dirty={!!(title || subject)}
            onSubmit={(e) => {
              e.preventDefault();
              if (!title.trim()) return;
              const deck = { id: id(), title: title.trim(), subject };
              save({ decks: [deck, ...data.decks] });
              name('');
              choose('');
              create(false);
              go('Deck', deck.id);
            }}
          >
            <label>
              Deck name
              <input required pattern=".*\S.*" value={title} onChange={(e) => name(e.target.value)} />
            </label>
            <SubjectSelect value={subject} onChange={choose} />
            <button className="primary">Create deck</button>
          </form>
        </Panel>
      )}
      {data.decks.length > 0 && <Search label="Search decks" value={q} set={set} />}
      <List
        items={data.decks.filter((d) => d.title.toLowerCase().includes(q.toLowerCase()))}
        empty={q ? 'No matching decks.' : 'Create your first deck to add cards.'}
        render={(d) => {
          const rows = data.cards.filter((c) => c.deckId === d.id);
          const due = rows.filter((c) => !c.nextReviewDate || c.nextReviewDate <= today()).length;
          return (
            <LibraryRow
              icon={Layers}
              title={d.title}
              key={d.id}
              onClick={() => go('Deck', d.id)}
              aside={due > 0 ? <span className="ws-count">{due} due</span> : undefined}
            >
              <span className="study-meta">
                <small>{cardCount(rows.length)}</small>
                <SubjectName value={d.subject} />
              </span>
            </LibraryRow>
          );
        }}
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
          {k === 'hint' ? 'Hint (optional)' : k === 'front' ? 'Front' : 'Back'}
          <textarea
            placeholder={k === 'front' ? 'Question or term' : k === 'back' ? 'Answer or definition' : 'A clue to help you recall the answer'}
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
            title: v.title.trim(),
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
        <input required pattern=".*\S.*" value={v.title} onChange={(e) => set({ ...v, title: e.target.value })} />
      </label>
      <SubjectSelect value={v.subject} onChange={(subject) => set({ ...v, subject })} />
      {v.answers.some(a => a.trim()) && <p>Saving edits clears the answers in progress.</p>}
      {v.questions.map((q, i) => {
        const edit = (patch: Partial<typeof q>) =>
          set({ ...v, questions: v.questions.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
        return (
          <Panel className="ws-question" key={i}>
            <label>
              <span className="study-number">Question {i + 1}</span>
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
          </Panel>
        );
      })}
      <button type="button" onClick={() => set({ ...v, questions: [...v.questions, blank()] })}>
        <Plus /> Add question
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
        <LibraryBar
          tool="Practice"
          label="Tests"
          count={data.quizzes.length}
          add="Create test"
          open={() => go('Test')}
        />
        <List
          items={data.quizzes}
          empty="Create a test with short answers or multiple choices."
          render={(v) => (
            <Panel className="ws-test" key={v.id}>
              <div className="study-test-title">
                <span className="ws-icon"><FileCheck2 /></span>
                <div>
                  <h2>{v.title}</h2>
                  <div className="study-meta">
                    <small>{v.questions.length} {v.questions.length === 1 ? 'question' : 'questions'}</small>
                    <SubjectName value={v.subject} />
                  </div>
                </div>
              </div>
              <div className="row">
                <button className="primary grow" onClick={() => go('Take', v.id)}>
                  <Play /> {v.answers.some(a => a.trim()) ? 'Resume' : 'Start test'}
                </button>
                <Button onClick={() => go('Test', v.id)}>
                  <Pencil />
                  Edit
                </Button>
              </div>
            </Panel>
          )}
        />
        <h2 className="study-results"><History /> Past results</h2>
        <List
          items={data.attempts}
          empty="Completed tests will appear here."
          render={(v) => (
            <LibraryRow
              key={v.id}
              icon={FileCheck2}
              title={v.title}
              onClick={() => go('Result', v.id)}
              aside={
                <span className="ws-count">
                  {v.score}/{v.questions.length}
                </span>
              }
            >
              <small>{v.date}</small>
            </LibraryRow>
          )}
        />
      </>
    );
  const answered = result ? result.score : quiz.answers.filter((v) => v.trim()).length;
  return (
    <>
      <Panel className="study-detail">
        <h2>{quiz.title}</h2>
        <div className="ws-bar">
          <small>{result ? 'Correct answers' : 'Answered'}</small>
          <span className="ws-count">
            {answered} / {quiz.questions.length}
          </span>
        </div>
        <Progress
          aria-label={result ? 'Score' : 'Answered'}
          value={(100 * answered) / Math.max(1, quiz.questions.length)}
        />
      </Panel>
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
          <Panel className="ws-question" key={i}>
            <span className="study-number">Question {i + 1}</span>
            <h3>{q.prompt}</h3>
            {result ? (
              <>
                <strong className="ws-verdict" data-correct={correct(answer, q.answer)}>
                  {correct(answer, q.answer) ? 'Correct' : 'Incorrect'} · {answer || 'Skipped'}
                </strong>
                <p>Correct answer · {q.answer}</p>
                {q.reason && <small>{q.reason}</small>}
              </>
            ) : q.choices.length ? (
              [...new Set([...q.choices, q.answer])].sort().map((c) => (
                <button className="study-choice" key={c} aria-pressed={answer === c} onClick={() => change(c)}>
                  <span aria-hidden="true">{answer === c && <Check />}</span>
                  {c}
                </button>
              ))
            ) : (
              <label>
                Your answer
                <input value={answer} onChange={(e) => change(e.target.value)} />
              </label>
            )}
          </Panel>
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
          <Check /> Submit test
        </button>
      )}
    </>
  );
}
