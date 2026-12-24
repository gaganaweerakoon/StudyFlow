import { LibraryRow, Metrics, Segments } from './WorkspaceUI';
import { Picker } from './Picker';
import { SubjectArt } from './SubjectArt';
import { CalendarDays, Pencil, Star, Timer } from 'lucide-react';
import { Card } from '../../components/ui/card';
import { Progress } from '../../components/ui/progress';
import { timeLabel } from './TaskItem';
import { useState, type CSSProperties } from 'react';
import { put, today } from './model';
import { Search, usePhone, Editor, SubjectName, List, Empty } from './shared';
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
  const [original] = useState(() => data.logs.find((x) => x.id === entry.id)!);
  const [l, set] = useState(original);
  const initial = Math.floor(original.ms / 60000);
  const [hours, h] = useState(String(Math.floor(initial / 60)));
  const [minutes, m] = useState(String(initial % 60));
  const total = Number(hours) * 60 + Number(minutes);
  const ms = total === initial ? original.ms : total * 60000;
  const valid = !!(hours || minutes) && Number(minutes) < 60 && Number.isSafeInteger(ms) && ms > 0;
  function adjust(n: number) {
    h(String(Math.floor(n / 60)));
    m(String(n % 60));
  }
  function field(label: string, value: string, change: (s: string) => void) {
    return (
      <label>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="00"
          value={value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            if (/^\d*$/.test(e.target.value)) change(e.target.value);
          }}
          onBlur={() => {
            if (value) change(value.padStart(2, '0'));
          }}
          aria-invalid={!valid}
        />
        {label}
      </label>
    );
  }
  const subject = data.subjects.find((s) => s.id === l.subject);
  return (
    <Editor
      label="Save session"
      disabled={!valid}
      changed={l !== original || ms !== original.ms || !valid}
      submit={() => save({ logs: put(data.logs, { ...l, ms }) })}
      remove={() => save({ logs: data.logs.filter((x) => x.id !== l.id) })}
    >
      <Card
        className="edit-panel rec-profile"
        style={{ '--accent-line': subject?.color || 'var(--primary)' } as CSSProperties}
      >
        <div className="sub-cover">
          <SubjectArt title={subject?.title || 'General'} illustration={subject?.illustration} />
          <span className="exam-label">Subject</span>
          <Picker
            aria-label="Subject"
            value={l.subject}
            onValueChange={(subject) => set({ ...l, subject })}
          >
            <option value="">General</option>
            {data.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </Picker>
        </div>
        <label>
          <i>
            <Pencil />
          </i>
          <span>
            Session name
            <input
              required
              pattern=".*\S.*"
              value={l.title}
              onChange={(e) => set({ ...l, title: e.target.value })}
            />
          </span>
        </label>
        <label>
          <i>
            <CalendarDays />
          </i>
          <span>
            Date
            <input
              type="date"
              required
              max={today()}
              value={l.date}
              onChange={(e) => set({ ...l, date: e.target.value })}
            />
          </span>
        </label>
      </Card>
      <Card className="edit-panel rec-time">
        <h2>
          <Timer />
          Focus time
          <button type="button" className="plain" onClick={() => adjust(initial)}>
            Reset
          </button>
        </h2>
        <div className="rec-digits">
          {field('Hours', hours, h)}
          <strong>:</strong>
          {field('Minutes', minutes, m)}
        </div>
        <div className="rec-steps">
          {[-15, -5, 5, 15].map((n) => (
            <button
              key={n}
              type="button"
              disabled={total + n < 1 || !Number.isSafeInteger((total + n) * 60000)}
              onClick={() => adjust(total + n)}
            >
              {n > 0 ? '+' : '−'}
              {Math.abs(n)} min
            </button>
          ))}
        </div>
        {!valid ? (
          <small role="alert">
            {Number(minutes) >= 60
              ? 'Minutes must be between 0 and 59.'
              : 'Enter a valid duration of at least one minute.'}
          </small>
        ) : (
          ms % 60000 !== 0 && (
            <small>
              Recorded time: {Math.floor(ms / 3600000)}h {initial % 60}m{' '}
              {Number(((ms % 60000) / 1000).toFixed(3))}s
            </small>
          )
        )}
      </Card>
      <Card className="edit-panel">
        <h2>
          <Star />
          Focus rating
          <small className="rec-value">{l.rating ? l.rating + ' / 5' : 'Unrated'}</small>
        </h2>
        <div className="rec-stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-label={n + ' out of 5'}
              aria-pressed={l.rating === n}
              data-filled={n <= l.rating}
              onClick={() => set({ ...l, rating: n === l.rating ? 0 : n })}
            >
              <Star size={21} fill={n <= l.rating ? 'currentColor' : 'none'} />
            </button>
          ))}
          <button type="button" disabled={!l.rating} onClick={() => set({ ...l, rating: 0 })}>
            Clear
          </button>
        </div>
      </Card>
    </Editor>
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
