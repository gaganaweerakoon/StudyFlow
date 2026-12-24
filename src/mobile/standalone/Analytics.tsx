import { useDateLocale } from './dateLocale';
import { useId, useState, type CSSProperties } from 'react';
import {
  Award,
  BookOpen,
  CalendarDays,
  ChartColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileCheck2,
  History,
  ListFilter,
  Timer,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Segments } from './WorkspaceUI';
import { Picker } from './Picker';
import { SubjectArt } from './SubjectArt';
import { analyticsStats, type Stats } from './analyticsStats';
import { dateAt, shift, pretty, today, clock } from './model';
import { usePhone } from './shared';

function elapsed(ms: number) {
  const minutes = Math.floor(ms / 60000);
  if (!minutes) return Math.floor(ms / 1000) + 's';
  if (minutes < 60) return minutes + 'm';
  return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '');
}

function periodLabel(start: string, end: string, locale: string) {
  const format = (day: string) =>
    dateAt(day).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  if (start === end) return format(end) + ', ' + end.slice(0, 4);
  return (
    format(start) +
    ' – ' +
    format(end)
  );
}

function Outlook() {
  const id = useId();
  return (
    <svg
      className="an-art"
      viewBox="0 0 220 116"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="var(--an-sky)" />
          <stop offset=".67" stopColor="var(--an-horizon)" />
        </linearGradient>
      </defs>
      <rect width="220" height="116" fill={'url(#' + id + ')'} />
      <circle cx="115" cy="47" r="31" fill="#fff4cf" opacity=".2" />
      <circle cx="115" cy="47" r="21" fill="#fff4cf" />
      <path d="M61 68 100 53 125 64 161 41 190 49 220 32V82H0Z" fill="#8a81c9" opacity=".65" />
      <path d="M0 71 79 59 126 75 150 66 169 68 206 48 220 55V88H0Z" fill="#7069b8" />
      <path d="M0 76H220V116H0Z" fill="#9993db" />
      <path
        d="M0 82H165L90 88 180 91 83 96 181 102 92 103 142 116H0Z"
        fill="#706dbe"
        opacity=".72"
      />
      <path
        d="M95 78h42m-33 3h24m-32 4h31m-16 5h24m-33 4h17m-8 5h10"
        stroke="#ffe4bf"
        strokeLinecap="round"
        opacity=".85"
      />
      <path d="M220 64q-27-2-47 18l-27 11-8 14-47 9h129" fill="#47447e" />
      <path d="M220 82 193 86 183 98 158 102 150 116H220" fill="#302c63" />
      <path d="M170 43h12l5 37h-22z" fill="#fff6db" />
      <path d="M179 43h3l5 37h-9z" fill="#c1bce6" />
      <path d="m169 51 14-4 1 9-16 4zm-2 17 18-5 1 8-20 6z" fill="#ec795e" />
      <path d="M167 43h18m-21 37h24" stroke="#393466" strokeWidth="3" strokeLinecap="round" />
      <path d="M170 32h12v10h-12z" fill="#ffe591" stroke="#393466" strokeWidth="2" />
      <path d="m166 32 10-8 10 8z" fill="#393466" />
      <path d="m172 35-73-19-2 19 75 4z" fill="#fff8cd" opacity=".36" />
      <g fill="#fff9de">
        <path d="m145 14 1.5 4.5 4.5 1.5-4.5 1.5-1.5 4.5-1.5-4.5-4.5-1.5 4.5-1.5z" />
        <circle cx="203" cy="23" r="1.7" />
        <circle cx="158" cy="9" r="1.2" />
        <circle cx="89" cy="22" r="1.6" />
      </g>
      <path
        d="M91 41q4-1 7 3 2-5 7-5m23-10q3 0 5 2 3-4 6-3"
        fill="none"
        stroke="#544f91"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Summary({ stats: s }: { stats: Stats }) {
  const locale = useDateLocale();
  const days = s.days;
  const delta = s.total - s.previous;
  const Trend = delta > 0 ? TrendingUp : TrendingDown;
  return (
    <Card className="an-summary">
      <div className="an-cover">
        <Outlook />
        <span className="sf-kicker">
          <Timer />
          Focus time
        </span>
        <strong>{elapsed(s.total)}</strong>
        <div className="an-diff">
          {s.allTime ? (
            <>
              <CalendarDays size={15} />
              {s.sessions
                ? 'Since ' +
                  dateAt(s.start).toLocaleDateString(locale, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })
                : 'All time'}
            </>
          ) : (
            <>
              {delta !== 0 && <Trend size={15} />}
              {delta ? (delta > 0 ? '+' : '−') + elapsed(Math.abs(delta)) : 'No change'} vs. prior{' '}
              {days} days
            </>
          )}
        </div>
      </div>
      <div className="an-numbers">
        <div>
          <small>{s.sessions === 1 ? 'Session' : 'Sessions'}</small>
          <strong>{s.sessions}</strong>
        </div>
        <div>
          <small>Active days</small>
          <strong>
            {s.active}
            {!s.allTime && ' / ' + days}
          </strong>
        </div>
        <div>
          <small>Daily average</small>
          <strong>{elapsed(s.total / days)}</strong>
        </div>
      </div>
    </Card>
  );
}

function scale(max: number) {
  const unit = max >= 3600000 ? 3600000 : max >= 60000 ? 60000 : 1000;
  const top = Math.max(2, Math.ceil(max / unit / 2) * 2);
  return { limit: top * unit, label: top + (unit === 3600000 ? 'h' : unit === 60000 ? 'm' : 's') };
}

function Daily({
  stats: s,
  latest,
  jump,
}: {
  stats: Stats;
  latest?: string;
  jump: (day: string) => void;
}) {
  const locale = useDateLocale();
  const { data, go } = usePhone();
  const [picked, pick] = useState('');
  const days = s.bars.length;
  const [expanded, toggle] = useState(days === 1);
  const selected = s.bars.find((b) => b.date === picked) ?? s.peak;
  const index = s.bars.indexOf(selected);
  // Balance pages so an extra study day never sits on a chart by itself.
  const pages = s.allTime ? Math.ceil(days / 14) : 1;
  const pageSize = Math.ceil(days / pages);
  const offset = Math.floor(index / pageSize) * pageSize;
  const visible = s.bars.slice(offset, offset + pageSize);
  const axis = scale(s.peak.ms);
  const panel = useId();
  const step = Math.ceil(visible.length / (s.allTime ? 4 : 7));
  return (
    <Card className="an-daily">
      <div className="an-heading">
        <h2>
          <ChartColumn />
          {s.allTime ? 'Study days' : 'Daily focus'}
        </h2>
        <span>Planned · {elapsed(s.planned)}</span>
      </div>
      {!s.sessions ? (
        <div className="an-empty">
          <Clock3 />
          <p>No sessions in this period.</p>
          {latest ? (
            <Button variant="ghost" onClick={() => jump(latest)}>
              View latest session · {pretty(latest, locale)}
            </Button>
          ) : (
            <Button className="sf-solid" onClick={() => go('Focus')}>
              Open Focus
            </Button>
          )}
        </div>
      ) : (
        <>
          {days > 1 && (
            <div className="an-chart" role="group" aria-label="Focus by date">
              <div className="an-axis">
                <span>{axis.label}</span>
                <span>{elapsed(axis.limit / 2)}</span>
                <span>0</span>
              </div>
              <div className="an-bars" data-dense={visible.length > 7}>
                {visible.map((bar) => (
                  <button
                    type="button"
                    key={bar.date}
                    aria-label={pretty(bar.date, locale) + ', ' + elapsed(bar.ms)}
                    aria-pressed={bar === selected}
                    onClick={() => {
                      pick(bar.date);
                      toggle(true);
                    }}
                  >
                    <i
                      style={{
                        height: Math.max(bar.ms ? 3 : 0, (100 * bar.ms) / axis.limit) + '%',
                      }}
                    />
                  </button>
                ))}
                {visible.map(
                  (bar, i) =>
                    i % step === (s.allTime ? Math.floor(step / 2) : 0) && (
                      <small
                        key={'label' + bar.date}
                        aria-hidden
                        data-selected={bar === selected}
                        style={{ left: ((i + 0.5) * 100) / visible.length + '%' }}
                      >
                        {s.allTime
                          ? dateAt(bar.date).toLocaleDateString(locale, {
                              month: 'short',
                              day: 'numeric',
                            })
                          : days === 7
                            ? dateAt(bar.date).toLocaleDateString(locale, { weekday: 'short' })
                            : Number(bar.date.slice(-2))}
                      </small>
                    ),
                )}
              </div>
            </div>
          )}
          <div className="an-inspect">
            {days > 1 && (
              <button
                aria-label="Previous day"
                disabled={selected === s.bars[0]}
                onClick={() => pick(s.bars[index - 1].date)}
              >
                <ChevronLeft />
              </button>
            )}
            <button
              aria-expanded={expanded}
              aria-controls={panel}
              className="an-selected"
              aria-live="polite"
              onClick={() => toggle(!expanded)}
            >
              <span>
                {selected === s.peak && days > 1 && s.total > 0 && <b>Peak</b>}
                {s.allTime
                  ? dateAt(selected.date).toLocaleDateString(locale, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })
                  : pretty(selected.date, locale)}
              </span>
              <strong>{elapsed(selected.ms)}</strong>
              <ChevronDown />
            </button>
            {days > 1 && (
              <button
                aria-label="Next day"
                disabled={selected === s.bars[days - 1]}
                onClick={() => pick(s.bars[index + 1].date)}
              >
                <ChevronRight />
              </button>
            )}
          </div>
          <div key={selected.date} className="an-entries sf-scroll" hidden={!expanded} id={panel}>
            {selected.entries.length ? (
              selected.entries.map((l) => (
                <button key={l.id} onClick={() => go('Record', l.id)}>
                  <span>
                    {l.title}
                    <small>
                      {data.subjects.find((sub) => sub.id === l.subject)?.title || 'General'}
                    </small>
                  </span>
                  <time>{clock(l.ms)}</time>
                  <ChevronRight />
                </button>
              ))
            ) : (
              <p>No sessions on this day.</p>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function Subjects({ stats: s, choose }: { stats: Stats; choose: (id: string) => void }) {
  const [open, toggle] = useState(true);
  return (
    <Card className="an-section">
      <button className="an-toggle" aria-expanded={open} onClick={() => toggle(!open)}>
        <BookOpen />
        Focus by subject
        <ChevronDown />
      </button>
      {open && (
        <div className="sf-scroll">
          {s.subjects.map(({ subject, id, ms }) => {
            const percent = (100 * ms) / s.total;
            const title = subject?.title || 'General';
            return (
              <button
                key={id}
                className="an-subject"
                disabled={!subject}
                aria-label={'Filter by ' + title + ', ' + elapsed(ms)}
                style={{ '--accent-line': subject?.color || 'var(--primary)' } as CSSProperties}
                onClick={() => choose(id)}
              >
                <span className="an-thumb">
                  <SubjectArt title={title} illustration={subject?.illustration} />
                </span>
                <span className="an-subcopy">
                  <span>
                    {title}
                    <strong>{elapsed(ms)}</strong>
                  </span>
                  <span className="an-track">
                    <i style={{ width: percent + '%' }} />
                  </span>
                </span>
                <small>{percent < 1 ? '<1' : Math.round(percent)}%</small>
              </button>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function Results({ stats: s }: { stats: Stats }) {
  const locale = useDateLocale();
  const [open, toggle] = useState(false);
  return (
    <Card className="an-section">
      <button className="an-toggle" aria-expanded={open} onClick={() => toggle(!open)}>
        <FileCheck2 />
        Results <span className="task-count">{s.results.length}</span>
        <ChevronDown />
      </button>
      {open && (
        <div className="sf-scroll">
          {!s.results.length && <p>No graded exams or practice scores in this period.</p>}
          {s.results.map((r) => (
            <div className="an-result" key={r.key}>
              <span>
                {r.title}
                <small>
                  {r.kind} · {pretty(r.date, locale)}
                </small>
              </span>
              <strong>{r.score}</strong>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function Analytics() {
  const locale = useDateLocale();
  const { data, go } = usePhone();
  const [anchor, set] = useState('');
  const [days, span] = useState<number | 'all'>(7);
  const end = days === 'all' ? today() : anchor || today();
  const [subject, choose] = useState('');
  const selected = data.subjects.find((s) => s.id === subject);
  const stats = analyticsStats(data, end, days, selected?.id ?? '');
  const latest = !stats.sessions
    ? data.logs.reduce(
        (last, l) => ((!selected || l.subject === subject) && l.date > last ? l.date : last),
        '',
      )
    : '';
  return (
    <div className="sf analytics">
      <Segments
        label="Period"
        values={['7 days', '14 days', '30 days', 'All time']}
        value={days === 'all' ? 'All time' : days + ' days'}
        change={(v) => span(v === 'All time' ? 'all' : parseInt(v))}
      />
      <div
        className="an-controls"
        style={days === 'all' ? { gridTemplateColumns: '1fr' } : undefined}
      >
        {days !== 'all' && (
          <div className="an-range">
            <button aria-label="Previous period" onClick={() => set(shift(end, -days))}>
              <ChevronLeft />
            </button>
            <label>
              <CalendarDays />
              {periodLabel(stats.start, end, locale)}
              <input
                aria-label="Through"
                type="date"
                value={end}
                onChange={(e) => {
                  if (e.target.value) set(e.target.value);
                }}
              />
            </label>
            <button aria-label="Next period" onClick={() => set(shift(end, days))}>
              <ChevronRight />
            </button>
          </div>
        )}
        <Picker
          icon={selected ? <i style={{ background: selected.color }} /> : <ListFilter />}
          aria-label="Filter subjects"
          value={selected?.id ?? ''}
          onValueChange={choose}
        >
          <option value="">All subjects</option>
          {data.subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </Picker>
      </div>
      {days !== 'all' && (selected || end !== today()) && (
        <div className="an-context">
          <span>
            {selected?.title || 'All subjects'} · {end.slice(0, 4)}
          </span>
          <button
            onClick={() => {
              choose('');
              set('');
            }}
          >
            Reset filters
          </button>
        </div>
      )}
      <Summary stats={stats} />
      <Daily key={[days, end, subject].join('/')} stats={stats} latest={latest} jump={set} />
      {!!stats.subjects.length && !selected && (
        <Subjects
          stats={stats}
          choose={(id) => {
            choose(id);
            document.querySelector('main[data-page="Analytics"]')?.scrollTo(0, 0);
          }}
        />
      )}
      <Results stats={stats} />
      <Card className="an-links">
        <Button variant="ghost" onClick={() => go('History')}>
          <History />
          Focus history
        </Button>
        <Button variant="ghost" onClick={() => go('Achievements')}>
          <Award />
          Achievements
        </Button>
      </Card>
    </div>
  );
}
