import RatePractice from "../intelligence/practice/RatePractice";
import { useStudyBatch } from './useStudyBatch';
import { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { localDay, formatHourLabel } from '../../domain/dateTime';
import { plan, free, weaknesses } from './planning';
import { download, table } from './download';
export default function Review() {
  const app = useApp();
  const batch = useStudyBatch();
  const subjects = app.subjects.filter((s) => !s.archived);
  const [subject, setSubject] = useState(subjects[0]?.id || '');
  const [hour, setHour] = useState(17),
    [minutes, setMinutes] = useState(25);
  const [preview, setPreview] = useState<ReturnType<typeof plan>>();
  const [message, setMessage] = useState('');
  const [epoch] = useState(app.getTaskWorkspaceEpoch);
  const [revealed, reveal] = useState('');
  const quizzes = app.quizzes.filter((q) => q.subjectId === subject);
  const weak = weaknesses(quizzes);
  const decks = app.decks.filter((d) => d.subjectId === subject);
  const due = app.flashcards.filter(
    (c) =>
      decks.some((d) => d.id === c.deckId) &&
      (c.nextReviewDate ? c.nextReviewDate <= localDay() : c.dueToday),
  );
  const card = due[0];
  const topics = [
    ...new Set([
      ...weak.map((t) => t.topic),
      ...due.map((c) => c.front.slice(0, 80)),
      ...decks.map((d) => d.title),
      ...quizzes.map((q) => q.title),
    ]),
  ].slice(0, 5);
  const valid = () =>
    epoch !== undefined && app.getTaskWorkspaceEpoch() === epoch && subjects.some((s) => s.id === subject);
  const scores = quizzes.flatMap((q) => (q.attempts ?? []).map((a) => [q.title, a.at, String(a.score)]));
  if (!subjects.length) return <p>Create a subject in StudyFlow to start a review plan.</p>;
  return (
    <div className="st-stack">
      <label>
        Subject
        <select
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            setPreview(undefined);
            setMessage('');
            reveal('');
          }}
        >
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <div className="st-grid">
        <section>
          <h3>{due.length} due for review</h3>
          {card ? (
            <>
              <small>{decks.find((d) => d.id === card.deckId)?.title}</small>
              <h3>{card.front}</h3>
              {revealed === card.id ? (
                <>
                  <p>{card.back}</p>
                  <div className="st-line">
                    {(['again', 'hard', 'good', 'easy'] as const).map((r) => (
                      <button
                        key={r}
                        onClick={() => {
                          if (!valid() || !app.reviewFlashcard(card, r, epoch)) {
                            setMessage('Review unavailable. Reopen this workspace and try again.');
                            return;
                          }
                          reveal('');
                          setMessage('Review recorded.');
                          setPreview(undefined);
                        }}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <button onClick={() => reveal(card.id)}>Flip card</button>
              )}
            </>
          ) : (
            <p>Your due cards will appear here.</p>
          )}
        </section>
        <section>
          <h3>Practice · {scores.length} attempts</h3>
          {quizzes
            .filter((q) => q.lastScore != null)
            .slice(0, 4)
            .map((q) => (
              <p key={q.id}>
                {q.title} · {q.lastScore}%
              </p>
            ))}
          {weak.length ? (
            <>
              <strong>Focus next</strong>
              {weak.slice(0, 5).map((s) => (
                <p key={s.topic}>
                  {s.topic} · missed {s.miss} of {s.total}
                </p>
              ))}
            </>
          ) : (
            <p>No missed topics recorded.</p>
          )}
          {!!scores.length && (
            <button
              onClick={() => download('results.csv', table([['Quiz', 'Date', 'Score (%)'], ...scores], ','))}
            >
              Results CSV
            </button>
          )}
        </section>
      </div>
      <section>
        <h3>Five-day plan</h3>
        <p>
          Prioritizes missed topics and due cards. Looks for the nearest free time between 8 am and 9 pm,
          starting today.
        </p>
        <div className="st-line">
          <label>
            Preferred start
            <select
              value={hour}
              onChange={(e) => {
                setHour(+e.target.value);
                setPreview(undefined);
              }}
            >
              {Array.from({ length: 14 }, (_, i) => (
                <option key={i} value={i + 8}>
                  {formatHourLabel(i + 8)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Minutes
            <select
              value={minutes}
              onChange={(e) => {
                setMinutes(+e.target.value);
                setPreview(undefined);
              }}
            >
              {[15, 25, 45, 60].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <button
            onClick={() => {
              setMessage('');
              setPreview(
                plan(
                  subject,
                  topics.length ? topics : [subjects.find((s) => s.id === subject)!.name],
                  hour,
                  minutes,
                  app.readPlanCalendarOccupancy,
                ),
              );
            }}
          >
            Preview schedule
          </button>
        </div>
        {preview && (
          <>
            {preview.map((r, i) => (
              <p key={r.date}>
                {r.date} · {formatHourLabel(r.startHour)} · {r.title}{' '}
                <button
                  aria-label={'Remove ' + r.date}
                  onClick={() => setPreview(preview.filter((_, n) => i !== n))}
                >
                  Remove
                </button>
              </p>
            ))}
            <small>{preview.length} of 5 days selected. Busy days are skipped.</small>
            <button
              disabled={batch.saving || !preview.length}
              onClick={async () => {
                if (!valid() || preview.some((r) => !free(r, app.readPlanCalendarOccupancy, new Date()))) {
                  setMessage('Calendar changed. Preview again.');
                  setPreview(undefined);
                  return;
                }
                if (batch.desktop) {
                  setMessage('');
                  if (await batch.save(subject,{kind:'blocks',rows:preview})) setPreview(undefined);
                  return;
                }
                const added = preview.filter((row) => app.addSession(row, [], true)).length;
                setPreview(undefined);
                setMessage('Added ' + added + ' review blocks to the calendar.');
              }}
            >
              Add selected blocks
            </button>
          </>
        )}
      </section>
      {valid() && <RatePractice key={subject} subject={subject} />}
      <p role="status" style={{overflowWrap:'anywhere'}}>{message || batch.message}</p>
    </div>
  );
}
