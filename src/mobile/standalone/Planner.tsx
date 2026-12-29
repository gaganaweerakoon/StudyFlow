import { useDateLocale } from './dateLocale';
import { examSubjects } from './examSubjects';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  GraduationCap,
  Play,
  Plus,
  Target,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Checkbox } from '../../components/ui/checkbox';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '../../components/ui/tabs';
import { usePhone } from './shared';
import {
  dateAt,
  shift,
  today,
  pretty,
  isPlannerBlock,
  isStudyBlock,
  put,
  type Task,
  type Data,
} from './model';
import { localDate } from '../phonePlan';
import { TaskItem, timeLabel } from './TaskItem';
import './planner.css';

const views = ['Day', 'Week', 'Month'];
const shortcuts = [
  ['Tasks', ClipboardList],
  ['Goals', Target],
  ['Subjects', BookOpen],
  ['Exams', GraduationCap],
] as const;
type Entry =
  { kind: 'block'; row: Task } | { kind: 'exam'; row: Data['exams'][number] };
function emptyDay() {
  return {
    entries: [] as Entry[],
    tasks: [] as Task[],
    minutes: 0,
    colors: new Set<string>(),
    exams: 0,
  };
}
function indexDays(data: Data) {
  const days = new Map<string, ReturnType<typeof emptyDay>>();
  const at = (date: string) => {
    let day = days.get(date);
    if (!day) {
      day = emptyDay();
      days.set(date, day);
    }
    return day;
  };
  const colors = new Map(data.subjects.map((s) => [s.id, s.color]));
  for (const row of data.tasks) {
    if (!row.date) continue;
    const day = at(row.date);
    if (!isPlannerBlock(row)) {
      day.tasks.push(row);
      continue;
    }
    day.entries.push({ kind: 'block', row });
    if (isStudyBlock(row)) {
      day.minutes += row.minutes;
      day.colors.add(colors.get(row.subject) || 'var(--primary)');
    }
  }
  for (const row of data.exams) {
    const day = at(row.date);
    day.entries.push({ kind: 'exam', row });
    day.exams++;
  }
  for (const day of days.values()) {
    day.entries.sort((a, b) =>
      (a.row.time || '24').localeCompare(b.row.time || '24'),
    );
    day.tasks.sort(
      (a, b) =>
        Number(a.done) - Number(b.done) ||
        (a.time || '24').localeCompare(b.time || '24'),
    );
  }
  return days;
}
function endTime(row: Task) {
  if (!row.time) return '';
  const [h, m] = row.time.split(':').map(Number);
  const end = h * 60 + m + row.minutes;
  return (
    [Math.floor(end / 60) % 24, end % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':') + (end >= 1440 ? '⁺¹' : '')
  );
}
function AgendaEntry({ item }: { item: Entry }) {
  const { data, go, start, save } = usePhone();
  const block = item.kind === 'block' ? item.row : null;
  const subject = block && data.subjects.find((s) => s.id === block.subject);
  const color = block
    ? subject?.color ||
      (isStudyBlock(block) ? 'var(--primary)' : 'var(--border-strong)')
    : 'var(--danger-text,#c34136)';
  const { row } = item;
  return (
    <div className="pl-entry sf-task" data-done={block?.done}>
      <button
        className="pl-edit"
        aria-label={'Edit ' + row.title}
        onClick={() => go(block ? 'Task' : 'Exam', row.id)}
      >
        <span className="pl-time">
          {row.time || 'Any time'}
          {block && <small>{endTime(block)}</small>}
        </span>
        <span className="pl-text" style={{ borderColor: color }}>
          <strong>{row.title}</strong>
          <small>
            {item.kind === 'exam' ? (
              ['Exam', examSubjects(item.row, data.subjects).label, item.row.room].filter(Boolean).join(' · ')
            ) : (
              <>
                <span>{subject?.title}</span>
                {subject && ' · '}
                {timeLabel(item.row.minutes)}
                {item.row.priority === 'High' && ' · High'}
              </>
            )}
          </small>
        </span>
      </button>
      {block ? (
        <>
          <Checkbox
            checked={block.done}
            aria-label={(block.done ? 'Reopen ' : 'Complete ') + row.title}
            onCheckedChange={() =>
              save({ tasks: put(data.tasks, { ...block, done: !block.done }) })
            }
          />
          {!block.done && isStudyBlock(block) && (
            <Button
              variant="ghost"
              className="sf-play"
              title={data.timer ? 'Return to session · ' + data.timer.title : undefined}
          aria-label={data.timer ? 'Return to session · ' + data.timer.title : 'Focus on ' + row.title}
              onClick={() => start(block)}
            >
              <Play />
            </Button>
          )}
        </>
      ) : (
        <GraduationCap size={20} />
      )}
    </div>
  );
}
function Agenda({ day }: { day: ReturnType<typeof emptyDay> }) {
  const locale = useDateLocale();
  const { date, go } = usePhone();
  const [expanded, toggle] = useState(false);
  return (
    <>
      <Card className="pl-agenda">
        <div className="sf-line">
          <div>
            <h2>{date === today() ? 'Today' : pretty(date, locale)}</h2>
            <small>
              {[
                date === today() ? pretty(date, locale) : '',
                day.minutes ? timeLabel(day.minutes) + ' study' : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
          <Button
            className="sf-solid"
            onClick={() => go('Task', undefined, date)}
          >
            <Plus />
            Add block
          </Button>
        </div>
        {day.entries.length === 0 && (
          <p className="sf-empty">No blocks or exams scheduled.</p>
        )}
        {day.entries.map((item) => (
          <AgendaEntry key={item.kind + item.row.id} item={item} />
        ))}
      </Card>
      {day.tasks.length > 0 && (
        <Card className="task-group">
          <Button
            className="task-toggle"
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => toggle(!expanded)}
          >
            <ClipboardList />
            Tasks <span className="task-count">{day.tasks.length}</span>
            <span className="task-day">
              {day.tasks.filter((t) => !t.done).length} open
            </span>
            <ChevronDown className="task-chevron" />
          </Button>
          {expanded && (
            <div className="sf-scroll">
              {day.tasks.map((t) => (
                <TaskItem key={t.id} task={t} mode="today" />
              ))}
            </div>
          )}
        </Card>
      )}
    </>
  );
}
export function Plan() {
  const locale = useDateLocale();
  const { data, date, selectDate, go } = usePhone();
  const [view, set] = useState('Day');
  const calendar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const selected = calendar.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (selected?.getClientRects().length)
      selected.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }, [date, view]);
  const days = useMemo(
    () => indexDays(data),
    [data.tasks, data.exams, data.subjects],
  );
  const current = dateAt(date),
    month = view === 'Month',
    week = view === 'Week';
  const first = month
    ? date.slice(0, 8) + '01'
    : shift(date, -((current.getDay() + 6) % 7));
  const offset = (dateAt(first).getDay() + 6) % 7;
  const length = month
    ? new Date(current.getFullYear(), current.getMonth() + 1, 0).getDate()
    : 7;
  const range = Array.from({ length }, (_, i) => shift(first, i));
  const move = (delta: number) => {
    if (!month) {
      selectDate(shift(date, delta * (week ? 7 : 1)));
      return;
    }
    const last = new Date(
      current.getFullYear(),
      current.getMonth() + delta + 1,
      0,
    );
    last.setDate(Math.min(last.getDate(), current.getDate()));
    selectDate(localDate(last));
  };
  const total = range.reduce((sum, d) => sum + (days.get(d)?.minutes || 0), 0);
  const max = Math.max(1, ...range.map((d) => days.get(d)?.minutes || 0));
  const label = week
    ? range
        .map((d) =>
          dateAt(d).toLocaleDateString(locale, {
            day: 'numeric',
            month: 'short',
          }),
        )
        .filter((_, i) => i === 0 || i === 6)
        .join(' – ')
    : current.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  return (
    <div className="sf task-page pl">
      <Tabs value={view} onValueChange={set}>
        <TabsList aria-label="Planner view">
          {views.map((v) => (
            <TabsTrigger key={v} value={v}>
              {v}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={view}>
          <Card className="pl-calendar">
            <div className="pl-nav">
              <label>
                <CalendarDays />
                {label}
                <input
                  type="date"
                  aria-label="Selected date"
                  value={date}
                  onChange={(e) => {
                    if (e.target.value) selectDate(e.target.value);
                  }}
                />
              </label>
              <Button
                variant="ghost"
                className="pl-today"
                onClick={() => selectDate(today())}
              >
                Today
              </Button>
              <Button
                variant="ghost"
                aria-label={'Previous ' + view.toLowerCase()}
                onClick={() => move(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="ghost"
                aria-label={'Next ' + view.toLowerCase()}
                onClick={() => move(1)}
              >
                <ChevronRight />
              </Button>
            </div>
            {week && (
              <div className="sf-line pl-total">
                <span>Planned study</span>
                <strong>{timeLabel(total)}</strong>
              </div>
            )}
            <div ref={calendar} className={'pl-dates pl-' + view}>
              {month &&
                ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => (
                  <small key={w}>{w}</small>
                ))}
              {range.map((d, i) => {
                const info = days.get(d);
                const colors = Array.from(info?.colors || []).slice(
                  0,
                  info?.exams ? 2 : 3,
                );
                if (info?.exams) colors.push('var(--danger-text,#c34136)');
                if (!colors.length && info) colors.push('var(--text-muted)');
                return (
                  <Button
                    key={d}
                    variant="ghost"
                    aria-pressed={d === date}
                    aria-current={d === today() ? 'date' : undefined}
                    aria-label={[
                      pretty(d, locale),
                      info?.minutes ? timeLabel(info.minutes) + ' study' : '',
                      info?.exams ? info.exams + ' exams' : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    style={
                      month && i === 0
                        ? { gridColumnStart: offset + 1 }
                        : undefined
                    }
                    onClick={() => selectDate(d)}
                  >
                    {!month && (
                      <small>
                        {dateAt(d).toLocaleDateString(locale, {
                          weekday: 'short',
                        })}
                      </small>
                    )}
                    <strong>{Number(d.slice(-2))}</strong>
                    {week && (
                      <>
                        <span className="pl-bar">
                          <i
                            style={{
                              height: ((info?.minutes || 0) * 100) / max + '%',
                            }}
                          />
                        </span>
                        <small>
                          {info?.minutes
                            ? timeLabel(info.minutes)
                                .replace(' min', 'm')
                                .replace(' ', '')
                            : '–'}
                        </small>
                      </>
                    )}
                    <span className="pl-dots">
                      {colors.map((c) => (
                        <i key={c} style={{ background: c }} />
                      ))}
                    </span>
                  </Button>
                );
              })}
            </div>
          </Card>
          <Agenda key={date} day={days.get(date) || emptyDay()} />
        </TabsContent>
      </Tabs>
      <Card className="pl-links">
        {shortcuts.map(([to, Icon]) => (
          <Button variant="ghost" key={to} onClick={() => go(to)}>
            <Icon />
            {to}
          </Button>
        ))}
      </Card>
    </div>
  );
}
