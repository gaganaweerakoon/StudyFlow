import { LibraryRow, Metrics } from './WorkspaceUI';
import { Picker } from './Picker';
import { SubjectArt } from './SubjectArt';
import { CalendarDays, Pencil, Star, Timer } from 'lucide-react';
import { Card } from '../../components/ui/card';
import { useDateLocale } from './dateLocale';
import { editedLog } from './logEdit';
import { useState, type CSSProperties } from 'react';
import { dateAt, put, today } from './model';
import { Search, usePhone, Editor, SubjectName, List } from './shared';
export { Focus } from './FocusTimer';
function duration(ms: number, precise = false) {
  if (!ms || (!precise && ms < 1000)) return ms > 0 ? '<1s' : '0s';
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor(ms / 60000) % 60;
  const seconds = precise ? (ms % 60000) / 1000 : Math.floor(ms / 1000) % 60;
  return [hours && hours + 'h', minutes && minutes + 'm', seconds && seconds + 's']
    .filter(Boolean).join(' ');
}
export function History() {
  const { data, go } = usePhone();
  const [query, search] = useState('');
  const locale = useDateLocale();
  const dates = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' });
  const subjects = new Map(data.subjects.map((s) => [s.id, s.title]));
  const term = query.trim().toLowerCase();
  const logs = data.logs
    .filter((l) => !term || [l.title, subjects.get(l.subject) || 'General', l.date]
      .some((value) => value.toLowerCase().includes(term)))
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
      {data.logs.length > 0 && <Search label="Search name or subject" value={query} set={search} />}
      <List
        items={logs}
        empty={query ? 'No matching sessions.' : 'Finish a focus session to see it here.'}
        render={(l) => (
          <LibraryRow
            icon={Pencil}
            key={l.id}
            title={l.title}
            aside={<span className="ws-count">{duration(l.ms)}</span>}
            onClick={() => go('Record', l.id)}
          >
            <small><time dateTime={l.date}>{dates.format(dateAt(l.date))}</time></small>
            {subjects.has(l.subject) ? <SubjectName value={l.subject} /> : <small>General</small>}
          </LibraryRow>
        )}
      />
    </>
  );
}
const maxSeconds = 24 * 60 * 60;
const digits = (n: number) => String(n).padStart(2, '0');

export function RecordEditor() {
  const { entry, data, save } = usePhone();
  const [original] = useState(() => data.logs.find((x) => x.id === entry.id)!);
  const [l, set] = useState(original);
  const initial = Math.floor(original.ms / 1000);
  const [hours, setHours] = useState(digits(Math.floor(initial / 3600)));
  const [minutes, setMinutes] = useState(digits(Math.floor(initial / 60) % 60));
  const [seconds, setSeconds] = useState(digits(initial % 60));
  const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  // Preserve sub-second precision on unrelated edits and after Reset.
  const ms = total === initial ? original.ms : total * 1000;
  const rangeError = Number(minutes) >= 60 || Number(seconds) >= 60;
  const valid = !rangeError && !!(hours || minutes || seconds) &&
    ((ms === original.ms && ms > 0) || (total >= 1 && total <= maxSeconds));
  const timeChanged = l.date !== original.date || ms !== original.ms;
  const hadTiming = original.sync?.interval != null || original.sync?.startedAtMs != null;
  function adjust(n: number) {
    setHours(digits(Math.floor(n / 3600)));
    setMinutes(digits(Math.floor(n / 60) % 60));
    setSeconds(digits(n % 60));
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
            change(value.padStart(2, '0'));
          }}
          aria-invalid={!valid && (!rangeError || (label !== 'Hours' && Number(value) >= 60))}
          aria-describedby={!valid ? 'record-time-error' : undefined}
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
      changed={l.title !== original.title || l.subject !== original.subject ||
        timeChanged || l.rating !== original.rating || !valid}
      submit={() => save({ logs: put(data.logs, editedLog(original, { ...l, ms })) })}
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
          Logged time
          <button type="button" className="plain" onClick={() => adjust(initial)}>
            Reset
          </button>
        </h2>
        <div className="rec-digits">
          {field('Hours', hours, setHours)}
          <strong aria-hidden>:</strong>
          {field('Minutes', minutes, setMinutes)}
          <strong aria-hidden>:</strong>
          {field('Seconds', seconds, setSeconds)}
        </div>
        <div className="rec-steps">
          {[-15, -5, 5, 15].map((n) => (
            <button
              key={n}
              type="button"
              disabled={rangeError || total + n * 60 < 1 || total + n * 60 > maxSeconds}
              onClick={() => adjust(total + n * 60)}
            >
              {n > 0 ? '+' : '−'}
              {Math.abs(n)} min
            </button>
          ))}
        </div>
        {!valid ? (
          <small role="alert" id="record-time-error">
            {rangeError
              ? 'Minutes and seconds must be between 0 and 59.'
              : 'Enter a duration from 1 second to 24 hours.'}
          </small>
        ) : (
          <small aria-live="polite" className="rec-preview">
            Saved {duration(original.ms, true)}
            {ms !== original.ms && <strong>New {duration(ms)}</strong>}
          </small>
        )}
        {valid && timeChanged && hadTiming && (
          <small>Saving removes this session’s original start, end and pause times.</small>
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
