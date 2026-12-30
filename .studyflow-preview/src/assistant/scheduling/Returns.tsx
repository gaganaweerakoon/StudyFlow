import { useLayoutEffect, useMemo, useState } from 'react';
import { localClock } from '../../study/intervals';
import { time } from '../recovery/plan';
import type { Calendar } from './calendar';
import { project } from './projection';

type Meeting = Calendar['fixed'][number];
type Replay = NonNullable<Meeting['replay']>;
type Props = {
  calendar: Calendar;
  mode: 'earliest' | 'repair';
  subject: (id: string) => string | undefined;
  onCalendar?: (current?: Calendar) => void;
};
const blank: Replay = { id: '', available: false };

export function Returns({ calendar, mode, subject, onCalendar }: Props) {
  const [details, setDetails] = useState(new Map<string, Replay>());
  const [result, setResult] = useState<ReturnType<typeof project>>();
  const [error, setError] = useState('');
  const projection = useMemo(() => ({
    ...calendar,
    fixed: calendar.fixed.map((m) => ({ ...m, replay: details.get(m.id) ?? m.replay })),
  }), [calendar, details]);
  // This component only mounts for a current comparison. Local chat can read
  // that same snapshot until the inputs, access or workspace changes.
  useLayoutEffect(() => {
    if (!onCalendar) return;
    onCalendar(structuredClone(projection));
    return () => onCalendar(undefined);
  }, [projection, onCalendar]);
  const subjects = [...new Set(calendar.work.filter((t) => t.kind === 'recording').map((t) => t.subject))];
  if (!subjects.length) return null;
  const now = localClock(calendar.zone)(Date.parse(calendar.now));
  const meetings = calendar.fixed.filter(
    (f) =>
      f.kind === 'live' && subjects.includes(f.subject ?? '') && f.date + ' ' + time(f.start) + ':00' >= now,
  );
  function simulate() {
    try {
      setResult(project(projection, subjects, mode));
      setError('');
    } catch {
      setResult(undefined);
      setError('Check the confirmed replay details and dates.');
    }
  }
  function update(id: string, change: Partial<Replay>) {
    setError('');
    setResult(undefined);
    setDetails(new Map(details).set(id, { ...(details.get(id) ?? blank), ...change }));
  }
  return (
    <section>
      <h3>Return to live classes</h3>
      <small>
        Assumes the selected recordings are the full backlog. You can attend once earlier recordings finish.
        Each estimate depends on finishing the proposed work.
      </small>
      {!meetings.length ? (
        <p>No upcoming live classes for these subjects in this range.</p>
      ) : (
        <>
          <details>
            <summary>Confirmed replays for classes you might miss</summary>
            {meetings.map((m) => {
              const value = details.get(m.id) ?? blank;
              return (
                <fieldset key={m.id}>
                  <legend>
                    {subject(m.subject!)} · {m.date} {time(m.start)}
                  </legend>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!value.available}
                      onChange={(e) => update(m.id, { available: e.target.checked })}
                    />
                    Replay access confirmed
                  </label>
                  {value.available && (
                    <div className="st-grid">
                      <label>
                        Replay ID
                        <input value={value.id} onChange={(e) => update(m.id, { id: e.target.value })} />
                      </label>
                      <label>
                        Release
                        <input
                          type="datetime-local"
                          value={value.release ?? ''}
                          onChange={(e) => update(m.id, { release: e.target.value })}
                        />
                      </label>
                      <label>
                        Full minutes
                        <input
                          type="number"
                          min={1}
                          value={value.minutes ?? ''}
                          onChange={(e) => update(m.id, { minutes: +e.target.value || undefined })}
                        />
                      </label>
                      <label>
                        Expiry, if any
                        <input
                          type="datetime-local"
                          value={value.deadline ?? ''}
                          onChange={(e) => update(m.id, { deadline: e.target.value || undefined })}
                        />
                      </label>
                    </div>
                  )}
                </fieldset>
              );
            })}
          </details>
          <button type="button" onClick={simulate}>
            Estimate live return
          </button>
          {error && <p role="alert">{error}</p>}
          {result && (
            <div role="status">
              {Object.entries(result.returns).map(([id, date]) => (
                <p key={id}>
                  <strong>{subject(id)}</strong> ·{' '}
                  {date ? 'Projected return ' + date : 'Return date unknown in this range'}
                </p>
              ))}
              {result.questions.map((q) => {
                const m = meetings.find((r) => q.startsWith(r.id + ': '));
                return (
                  <p key={q}>
                    {m ? subject(m.subject!) + ' · ' + m.date + ' · ' + q.slice(m.id.length + 2) : q}
                  </p>
                );
              })}
              {result.appended.length > 0 && (
                <>
                  <p>Projected queue including missed classes · no study credit</p>
                  {result.plan.blocks.map((b) => (
                    <p key={b.id}>
                      {b.date} · {time(b.start)}–{time(b.end)} · {b.id}
                    </p>
                  ))}
                  {result.plan.missing.map((m) => (
                    <p key={m.id}>
                      {m.id} · {m.reason.replaceAll('-', ' ')}
                    </p>
                  ))}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
