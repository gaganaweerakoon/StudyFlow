import { examSubjectIds } from './examSubjects';
import { LibraryRow, Metrics, Segments } from './WorkspaceUI';
import { Timer } from 'lucide-react';
import { Card } from '../../components/ui/card';
import { Progress } from '../../components/ui/progress';
import { timeLabel } from './TaskItem';
import { Picker } from './Picker';
import { useState } from 'react';
import { Award, History as HistoryIcon } from 'lucide-react';
import { dateAt, isStudyBlock, clock, put, today, shift, pretty } from './model';
import { Search, usePhone, Link, Editor, SubjectSelect, SubjectName, List, Empty } from './shared';
export { Focus } from './FocusTimer';
function duration(ms: number) {
  return ms < 60000 ? Math.floor(ms / 1000) + 's' : timeLabel(Math.floor(ms / 60000));
}
export function History() {
  const { data, go } = usePhone();
  const [query, search] = useState('');
  const logs = data.logs
    .filter((l) => l.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <>
      <Metrics
        values={[
          ['Sessions', logs.length],
          ['Focused', duration(logs.reduce((n, l) => n + l.ms, 0))],
          ['Days', new Set(logs.map((l) => l.date)).size],
        ]}
      />
      {data.logs.length > 0 && <Search value={query} set={search} />}
      <List
        items={logs}
        empty={query ? 'No matching sessions.' : 'Finish a focus session to see it here.'}
        render={(l) => (
          <LibraryRow
            icon={Timer}
            key={l.id}
            title={l.title}
            aside={<span className="ws-count">{duration(l.ms)}</span>}
            onClick={() => go('Record', l.id)}
          >
            <small>{l.date}</small>
            <SubjectName value={l.subject} />
          </LibraryRow>
        )}
      />
    </>
  );
}
export function RecordEditor() {
  const { entry, data, save } = usePhone();
  const [l, set] = useState(() => data.logs.find((x) => x.id === entry.id)!);
  return (
    <Editor
      submit={() => save({ logs: put(data.logs, l) })}
      remove={() => save({ logs: data.logs.filter((x) => x.id !== l.id) })}
    >
      <label>
        Session name
        <input required value={l.title} onChange={(e) => set({ ...l, title: e.target.value })} />
      </label>
      <label>
        Date
        <input
          type="date"
          required
          max={today()}
          value={l.date}
          onChange={(e) => set({ ...l, date: e.target.value })}
        />
      </label>
      <label>
        Focused seconds
        <input
          type="number"
          required
          min={1}
          value={Math.floor(l.ms / 1000) || ''}
          onChange={(e) => set({ ...l, ms: +e.target.value * 1000 })}
        />
      </label>
      <label>
        Focus rating (0–5)
        <input
          type="number"
          min={0}
          max={5}
          value={l.rating}
          onChange={(e) => set({ ...l, rating: +e.target.value })}
        />
      </label>
      <SubjectSelect value={l.subject} onChange={(subject) => set({ ...l, subject })} />
    </Editor>
  );
}
export function Analytics() {
  const { data } = usePhone();
  const [end, set] = useState(today),
    [days, span] = useState(7),
    [subject, choose] = useState('');
  const start = shift(end, 1 - days);
  const logs = data.logs.filter(
    (l) => l.date >= start && l.date <= end && (!subject || l.subject === subject),
  );
  const dateList = Array.from({ length: days }, (_, i) => shift(end, -i));
  const bars = dateList.map((day) => {
    const entries = logs.filter((l) => l.date === day);
    return { day, entries, ms: entries.reduce((n, l) => n + l.ms, 0) };
  });
  const activeDays = bars.filter((b) => b.ms > 0).length;
  const max = Math.max(1, ...bars.map((b) => b.ms));
  return (
    <>
      <Segments
        label="Period"
        values={['Day', '7 days', '14 days', '30 days']}
        value={days === 1 ? 'Day' : days + ' days'}
        change={(v) => span(parseInt(v) || 1)}
      />
      <div className="ws-pair">
        <label>
          Through
          <input
            type="date"
            value={end}
            onChange={(e) => {
              if (e.target.value) set(e.target.value);
            }}
          />
        </label>
        <label>
          Subject
          <Picker
            value={subject}
            aria-label="Filter subjects"
            onValueChange={(picked) => choose(picked)}
          >
            <option value="">All subjects</option>
            {data.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </Picker>
        </label>
      </div>
      <Metrics
        values={[
          ['Focused', duration(logs.reduce((n, l) => n + l.ms, 0))],
          ['Sessions', logs.length],
          ['Active days', activeDays],
        ]}
      />
      <Card className="ws-daily">
        <div className="ws-bar">
          <h2>Daily focus</h2>
          <small>
            {days > 1 ? pretty(start) + ' – ' : ''}
            {pretty(end)}
          </small>
        </div>
        {!logs.length ? (
          <Empty>No focus time in this period.</Empty>
        ) : (
          <>
            <div className="ws-chart" aria-hidden="true">
              {[...bars].reverse().map((b, i) => (
                <span key={b.day}>
                  <span>
                    <i style={{ height: (100 * b.ms) / max + '%' }} />
                  </span>
                  <small>
                    {days <= 7
                      ? dateAt(b.day).toLocaleDateString('en', { weekday: 'short' })
                      : i % Math.ceil(days / 7) === 0
                        ? Number(b.day.slice(-2))
                        : ''}
                  </small>
                </span>
              ))}
            </div>
            <div className="ws-days">
              {bars.map((b) => (
                <details key={b.day}>
                  <summary>
                    {pretty(b.day)} · {duration(b.ms)}
                  </summary>
                  {b.entries.length ? (
                    b.entries.map((l) => (
                      <p key={l.id}>
                        <SubjectName value={l.subject} />
                        {l.title} · {clock(l.ms)}
                      </p>
                    ))
                  ) : (
                    <small>No sessions</small>
                  )}
                </details>
              ))}
            </div>
          </>
        )}
      </Card>
      <details>
        <summary>Patterns</summary>
        {bars.some((b) => b.ms) ? (
          <p>
            Most focus · {pretty(bars.find((b) => b.ms === max)!.day)} · {duration(max)}
          </p>
        ) : (
          <p>No focused days in this range.</p>
        )}
        <p>
          {activeDays} active {activeDays === 1 ? 'day' : 'days'} ·{' '}
          {duration(logs.reduce((n, l) => n + l.ms, 0) / days)} per day
        </p>
        <p>
          Planned ·{' '}
          {duration(
            data.tasks
              .filter(
                (t) =>
                  isStudyBlock(t) &&
                  t.date >= start &&
                  t.date <= end &&
                  (!subject || t.subject === subject),
              )
              .reduce((sum, t) => sum + t.minutes * 60000, 0),
          )}
        </p>
      </details>
      <details>
        <summary>Results</summary>
        {data.attempts
          .filter((a) => a.date >= start && a.date <= end && (!subject || a.subject === subject))
          .map((a) => (
            <p key={a.id}>
              {a.title} · {a.score}/{a.questions.length}
            </p>
          ))}
        {data.exams
          .filter(
            (e) => e.grade && e.date >= start && e.date <= end && (!subject || examSubjectIds(e).includes(subject)),
          )
          .map((e) => (
            <p key={e.id}>
              {e.title} · {e.grade}
            </p>
          ))}
        <small>Practice scores and graded exams in the selected period.</small>
      </details>
      <Link to="History" icon={HistoryIcon} />
      <Link to="Achievements" icon={Award} />
    </>
  );
}
export function Achievements() {
  const { data: d, save } = usePhone();
  const [earnedOnly, filter] = useState(false);
  const badges: [string, number, number, string][] = [
    ['First session', d.logs.length, 1, 'deep_focus_craft_t1'],
    ['Five study days', new Set(d.logs.map((l) => l.date)).size, 5, 'sustainable_rhythm_t1'],
    [
      'One hour focused',
      Math.floor(d.logs.reduce((n, l) => n + l.ms, 0) / 60000),
      60,
      'deep_focus_craft_t2',
    ],
    ['Ten tasks done', d.tasks.filter((t) => t.done).length, 10, 'meaningful_delivery_t1'],
    [
      'Twenty reviews',
      Object.values(d.reviews).reduce((n, x) => n + x, 0),
      20,
      'personal_calibration_t1',
    ],
    ['First practice test', d.attempts.length, 1, 'personal_calibration_t2'],
    [
      'Syllabus explorer',
      d.subjects.flatMap((s) => s.topics).filter((t) => t.done).length,
      10,
      'long_horizon_t1',
    ],
    ['Note keeper', d.notes.length, 10, 'long_horizon_t2'],
    ['Deck builder', d.cards.length, 20, 'planning_accuracy_t1'],
    [
      'Goal finisher',
      d.goals.filter((g) => g.milestones.length && g.milestones.every((m) => m.done)).length,
      1,
      'meaningful_delivery_t2',
    ],
    [
      'Exam ready',
      d.attempts.filter((t) => t.questions.length === t.score).length,
      3,
      'planning_accuracy_t2',
    ],
  ];
  const earned = badges.filter(([, count, goal]) => count >= goal);
  const visible = earnedOnly ? earned : badges;
  return (
    <>
      <Segments
        label="Achievements"
        values={['Collection', 'Earned · ' + earned.length]}
        value={earnedOnly ? 'Earned · ' + earned.length : 'Collection'}
        change={(v) => filter(v !== 'Collection')}
      />
      {visible.length === 0 ? (
        <Empty>No medals earned yet.</Empty>
      ) : (
        <div className="medal-grid">
          {visible.map(([title, count, goal, art]) => {
            const achieved = count >= goal;
            const pinned = d.pinnedBadge === title;
            const artwork = import.meta.env.BASE_URL + 'achievements/medal_' + art;
            return (
              <Card key={title} className="medal-card" data-earned={achieved}>
                <img
                  src={artwork + '_64.webp'}
                  srcSet={artwork + '_128.webp 2x'}
                  alt=""
                  width={64}
                  height={64}
                  loading="lazy"
                  decoding="async"
                />
                <h2>{title}</h2>
                <Progress
                  value={(100 * Math.min(count, goal)) / goal}
                  aria-label={title + ' progress'}
                />
                <small>{achieved ? 'Earned' : count + ' / ' + goal}</small>
                {achieved && (
                  <button
                    aria-label={(pinned ? 'Unpin ' : 'Pin to Home: ') + title}
                    onClick={() => save({ pinnedBadge: pinned ? '' : title })}
                  >
                    {pinned ? 'Unpin' : 'Pin to Home'}
                  </button>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
