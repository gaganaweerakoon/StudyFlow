import { useStudyBatch } from './useStudyBatch';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import type { PracticeAttempt, QuizQuestion } from '../../types/studyflow';
import { grade, markdown, questions, type Lesson, type Preferences } from './lesson';
import { download, svgFile, table } from './download';

function Diagram({ lesson, index, select }: { lesson: Lesson; index: number; select: (i: number) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [map, setMap] = useState(true);
  const rows = lesson.steps;
  const label = (s: string) => (s.length > 23 ? s.slice(0, 22) + '…' : s);
  const height = 60 + Math.ceil(rows.length / 2) * 66;
  const pos = (i: number) => ({
    x: (map ? i % 2 : [0, 1, 1, 0][i % 4]) ? 510 : 150,
    y: 86 + Math.floor(i / 2) * 66,
  });
  return (
    <>
      <div className="st-line">
        <button aria-pressed={map} onClick={() => setMap(true)}>
          Concept map
        </button>
        <button aria-pressed={!map} onClick={() => setMap(false)}>
          Step diagram
        </button>
        <button onClick={() => svgFile('lesson', svg.current)}>Diagram SVG</button>
      </div>
      <svg
        ref={svg}
        viewBox={'0 0 660 ' + height}
        role="group"
        aria-label="Choose a concept"
        className="st-plot"
      >
        <rect width="660" height={height} fill="#f6f9ff" />
        <text x="330" y="30" textAnchor="middle" fontSize="18" fill="#16395a" fontWeight="bold">
          {label(lesson.title)}
        </text>
        {rows.map((s, i) => {
          const parent = map ? rows.findIndex((t) => t.term === s.parent) : i - 1;
          const start = parent < 0 ? { x: 330, y: 40 } : pos(parent),
            end = pos(i);
          const path =
            map || i === 0
              ? 'M' + start.x + ' ' + start.y + ' H330 V' + end.y + ' H' + end.x
              : start.x === end.x
                ? 'M' + start.x + ' ' + (start.y + 22) + 'v20m-5 -6l5 6 5 -6'
                : start.x < end.x
                  ? 'M282 ' + start.y + 'h94m-7 -5l7 5 -7 5'
                  : 'M378 ' + start.y + 'h-94m7 -5l-7 5 7 5';
          return (
            <path
              key={i}
              d={path}
              stroke={index === i ? '#2b61ce' : '#a7bad4'}
              strokeWidth={index === i ? 3 : 1.5}
              fill="none"
            />
          );
        })}
        {rows.map((s, i) => (
          <g
            key={s.term}
            transform={'translate(' + pos(i).x + ' ' + pos(i).y + ')'}
            tabIndex={0}
            role="button"
            aria-label={s.term}
            onClick={() => select(i)}
            onKeyDown={(e) => {
              if (['Enter', ' '].includes(e.key)) {
                e.preventDefault();
                select(i);
              }
            }}
            style={{ cursor: 'pointer' }}
          >
            <title>{s.term}</title>
            <rect
              x="-132"
              y="-22"
              width="264"
              height="44"
              rx="12"
              fill={index === i ? '#2056ab' : 'white'}
              stroke="#9ab2d4"
            />
            <text textAnchor="middle" fontSize="16" y="6" fill={index === i ? 'white' : '#16395a'}>
              {i + 1}. {label(s.term)}
            </text>
          </g>
        ))}
      </svg>
      {map && rows[index].parent && (
        <small>
          Connection · {rows[index].parent} → {rows[index].term}
        </small>
      )}
    </>
  );
}
export default function LessonView({ lesson, style }: { lesson: Lesson; style: Preferences['style'] }) {
  const app = useApp();
  const batch = useStudyBatch();
  const subjects = !batch.allowed ? [] : app.subjects.filter((s) => !s.archived);
  const [epoch] = useState(app.getTaskWorkspaceEpoch);
  const [subject, setSubject] = useState(subjects[0]?.id ?? '');
  const [saved, setSaved] = useState('');
  const [index, setIndex] = useState(0),
    [hint, setHint] = useState(0);
  const [reveal, setReveal] = useState(style === 'Step by step');
  const [original] = useState(() => questions(lesson.steps));
  const [round, setRound] = useState(original);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [attempts, setAttempts] = useState<PracticeAttempt[]>([]);
  const [minutes, setMinutes] = useState(5);
  const [end, setEnd] = useState(0),
    [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const [items, setItems] = useState({ Notes: batch.notes, Flashcards: true, Exam: true });
  const finished = useRef(false);
  const step = lesson.steps[index];
  const result = attempts.at(-1);
  const missed = result?.review?.questions.filter((q) => !result.review!.marks[q.id].correct) ?? [];
  const valid = () =>
    epoch !== undefined && epoch === app.getTaskWorkspaceEpoch() && subjects.some((s) => s.id === subject);
  function start(qs: QuizQuestion[]) {
    finished.current = false;
    setRound(qs);
    setAnswers({});
    setEnd(Date.now() + minutes * 60000);
    setSeconds(minutes * 60);
  }
  function finish() {
    if (finished.current) return;
    finished.current = true;
    const attempt = grade(round, answers);
    setEnd(0);
    setAttempts((prev) => [...prev, attempt]);
    if (saved && items.Exam) {
      if (valid() && app.quizzes.some((q) => q.id === saved)) app.recordQuizScore(saved, attempt);
      else setError('The saved quiz is unavailable. This attempt is only in this dialog.');
    }
  }
  useEffect(() => {
    if (!end) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setSeconds(left);
      if (!left) finish();
    };
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [end, answers, app]);
  function select(i: number) {
    setIndex(i);
    setHint(0);
    setReveal(style === 'Step by step');
  }
  const { title, steps } = lesson;
  const cards = steps.map((s) => ({ front: s.term, back: s.definition, hint: s.hint }));
  async function save() {
    if (!valid() || saved) {
      setError('Check the subject and workspace before saving.');
      return;
    }
    if (!batch.allowed || (items.Notes && !batch.notes)) return;
    if (batch.desktop) {
      const id = await batch.save(subject,{kind:'pack',title,
        ...(items.Notes ? {note:markdown(lesson)}:{}),
        ...(items.Flashcards ? {cards}:{}),
        ...(items.Exam ? {quiz:{questions:original,attempts,minutes}}:{})});
      if (id) setSaved(items.Exam && (items.Notes || items.Flashcards) ? id+'-quiz' : id);
      return;
    }
    const sourceNoteId = items.Notes
      ? app.createNote(subject, 'notes', { title, content: markdown(lesson), tags: ['Pip'] })
      : undefined;
    if (items.Flashcards) {
      const id = app.addDeck({ title, subjectId: subject, description: 'Pip study pack' });
      app.importFlashcardsBulk(id, cards);
    }
    const id = crypto.randomUUID();
    if (items.Exam)
      app.addQuiz({
        id,
        title,
        subjectId: subject,
        questions: original,
        sourceNoteId,
        durationMinutes: minutes,
        difficulty: 'Exam Level',
        attempts,
        lastScore: result?.score,
      });
    setSaved(id);
  }
  if (end)
    return (
      <section>
        <h3>
          Mock exam · {Math.floor(seconds / 60)}m {seconds % 60}s left
        </h3>
        {round.map((q, i) => (
          <fieldset key={q.id}>
            <legend>
              {i + 1}. {q.prompt}
            </legend>
            {q.options?.map((o) => (
              <label key={o}>
                <input
                  type="radio"
                  name={q.id}
                  checked={answers[q.id] === o}
                  onChange={() => {
                    if (Date.now() < end) setAnswers({ ...answers, [q.id]: o });
                  }}
                />
                {o}
              </label>
            ))}
          </fieldset>
        ))}
        <button className="st-primary" onClick={finish}>
          Grade exam
        </button>
      </section>
    );
  return (
    <div className="st-stack">
      <section>
        <h3>{title}</h3>
        {style === 'Step by step' && <Diagram lesson={lesson} index={index} select={select} />}
        <small>
          Step {index + 1} of {steps.length} · {style}
        </small>
        <h3>{step.question}</h3>
        {hint > 0 && <p>{step.hint}</p>}
        {hint > 1 && <p>Starts with “{step.term.slice(0, 2)}…”</p>}
        {reveal ? (
          <>
            <strong>{step.term}</strong>
            <p>{step.definition}</p>
            <p>{step.example}</p>
            {step.source && (
              <blockquote>
                “{step.quote}”<br />
                <small>Quote matched · {step.source}</small>
              </blockquote>
            )}
            {step.parent && <small>Builds on {step.parent}</small>}
            {style !== 'Step by step' && <Diagram lesson={lesson} index={index} select={select} />}
          </>
        ) : null}
        <div className="st-line">
          <button disabled={index === 0} onClick={() => select(index - 1)}>
            Back
          </button>
          {!reveal && hint < 2 && <button onClick={() => setHint(hint + 1)}>Hint {hint + 1}</button>}
          <button onClick={() => setReveal(!reveal)}>{reveal ? 'Hide solution' : 'Reveal solution'}</button>
          <button disabled={index === steps.length - 1} onClick={() => select(index + 1)}>
            Next step
          </button>
        </div>
      </section>
      <section>
        <h3>Mock exam · {steps.length} questions</h3>
        <div className="st-line">
          <label>
            Minutes
            <select value={minutes} onChange={(e) => setMinutes(+e.target.value)}>
              {[1, 5, 10, 20, 30, 60].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <button onClick={() => start(original)}>Start exam</button>
          {!!missed.length && <button onClick={() => start(missed)}>Retry missed ({missed.length})</button>}
        </div>
        {result && (
          <>
            <h3>
              Score {result.score}% · {result.review?.questions.length} questions
            </h3>
            {missed.map((q) => (
              <p key={q.id}>
                {q.prompt} — <strong>{q.correctAnswer}</strong> · {q.explanation}
              </p>
            ))}
          </>
        )}
      </section>
      <section>
        <h3>Study pack</h3>
        <details>
          <summary>Preview notes, cards and answer key</summary>
          <pre>{markdown(lesson)}</pre>
          {original.map((q) => (
            <p key={q.id}>
              {q.prompt} → {q.correctAnswer}
            </p>
          ))}
        </details>
        <div className="st-line">
          <button onClick={() => download('lesson.md', markdown(lesson))}>Notes Markdown</button>
          <button
            onClick={() =>
              download(
                'cards.tsv',
                table(
                  cards.map((c) => [c.front, c.back]),
                  '\t',
                ),
              )
            }
          >
            Cards TSV
          </button>
          <button
            onClick={() =>
              download(
                'exam.csv',
                table(
                  [
                    ['Question', 'Choices', 'Answer', 'Explanation'],
                    ...original.map((q) => [
                      q.prompt,
                      q.options!.join(' | '),
                      q.correctAnswer,
                      q.explanation,
                    ]),
                  ],
                  ',',
                ),
              )
            }
          >
            Exam CSV
          </button>
        </div>
        {batch.message && <p role="status" style={{overflowWrap:'anywhere'}}>{batch.message}</p>}
        {!batch.allowed ? <p>Open a regular chat with study access to save materials.</p> : saved ? (
          <p role="status">
            Added selected materials to StudyFlow.{items.Exam && ' Future scores here will update Practice.'}
          </p>
        ) : subjects.length ? (
          <>
            <label>
              Save to subject
              <select disabled={batch.saving} value={subject} onChange={(e) => setSubject(e.target.value)}>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="st-line">
              {(Object.keys(items) as (keyof typeof items)[]).map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    disabled={batch.saving || (k === 'Notes' && !batch.notes)} checked={items[k]}
                    onChange={() => setItems({ ...items, [k]: !items[k] })}
                  />
                  {k}
                </label>
              ))}
              <button className="st-primary" disabled={batch.saving || !Object.values(items).some(Boolean)} onClick={save}>
                Save study pack
              </button>
            </div>
          </>
        ) : (
          <p>Create a subject to save these materials.</p>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
  );
}
