import { LibraryRow, Metrics } from './WorkspaceUI';
import { Picker } from './Picker';
import { SubjectArt } from './SubjectArt';
import { CalendarDays, Pencil, Star, Timer } from 'lucide-react';
import { Card } from '../../components/ui/card';
import { timeLabel } from './TaskItem';
import { useState, type CSSProperties } from 'react';
import { put, today } from './model';
import { Search, usePhone, Editor, SubjectName, List } from './shared';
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
