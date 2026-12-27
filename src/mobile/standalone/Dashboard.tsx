import { phoneStats, streakCount } from '../../companion/progress';
import { useDateLocale } from './dateLocale';
import { profileNames } from './model';
import { isPlannerBlock, isStudyBlock } from './model';
import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Layers,
  NotebookPen,
  Play,
  Plus,
  Target,
  Timer,
  ChartNoAxesColumn,
  CircleCheck,
  History,
  Flame,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Progress } from '../../components/ui/progress';
import { TaskItem, timeLabel } from './TaskItem';
import { usePhone } from './shared';
import {
  breakLeft,
  clock,
  dateAt,
  today,
  shift,
  freshTask,
  pretty,
  type Task,
} from './model';
import { Alpine } from './Alpine';

const tools = [
  ['Notes', NotebookPen, 'Notes', '#6b54cd'],
  ['Flashcards', Layers, 'Flashcards', '#1879b8'],
  ['Subjects', BookOpen, 'Subjects', '#198575'],
  ['Goals', Target, 'Goals', '#c56330'],
] as const;
export function Today() {
  const locale = useDateLocale();
  const { data, go, start, now, selectDate } = usePhone();
  const day = today();
  const [chosen, pick] = useState('');
  const date = chosen || day;
  const monday = shift(date, -((dateAt(date).getDay() + 6) % 7));
  const sorted = useMemo(
    () =>
      [...data.tasks].sort((a, b) =>
        (a.date + (a.time || '24')).localeCompare(b.date + (b.time || '24')),
      ),
    [data.tasks],
  );
  const due = sorted.filter((t) => !isPlannerBlock(t) && t.date === day);
  const list = sorted.filter(t => t.date === date && isStudyBlock(t));
  const done = due.filter((t) => t.done).length;
  const open = sorted.filter((t) => !t.done);
  const study = open.filter(t => t.subject || !/^(sleep|free time|break)$/i.test(t.title.trim()));
  const current = study.find(
    (t) =>
      t.time &&
      Date.parse(t.date + 'T' + t.time) <= now &&
      Date.parse(t.date + 'T' + t.time) + t.minutes * 60000 > now,
  );
  const top =
    current ||
    study.find(
      (t) =>
        t.date === day && (!t.time || Date.parse(t.date + 'T' + t.time) > now),
    ) ||
    study.find((t) => t.date === day) ||
    study.find((t) => t.date > day);
  const firstName = profileNames(data.preferences).firstName.trim();
  const timer = data.timer;
  const minutes = data.preferences?.quickMinutes ?? 25;
  const logs = data.logs.filter((l) => l.date === day);
  const total = Math.floor(logs.reduce((s, l) => s + l.ms, 0) / 60000);
  const pct = due.length ? Math.round((100 * done) / due.length) : 0;
  const subject = (t: Task) => data.subjects.find((s) => s.id === t.subject);
  const late = open.filter((t) => !isPlannerBlock(t) && t.date && t.date < day);
  const [expanded, expand] = useState(false);
  const stats=useMemo(()=>phoneStats(data),[data]);
  const streak=streakCount(stats.days,day);
  const pinned=[data.pinnedBadge,...(data.progress?.pcAwards??[]).filter(a=>data.pcPins?.includes(a.id)).map(a=>a.title)].filter(Boolean).join(' · ');
  return (
    <div className="sf">
      <div className="sf-heading">
        <div>
          <h1>{firstName ? 'Welcome, ' + firstName : 'Welcome'}</h1>
          <div className="sf-date">
            {dateAt(day).toLocaleDateString(
              locale,
              { weekday: 'long', month: 'long', day: 'numeric' },
            )}
          </div>
        </div>
      </div>
      <div className="sf-grid">
        <Card className="sf-hero">
          <Alpine />
          <div className="sf-kicker">
            <Timer />
            {timer
              ? timer.mode === 'break' ? timer.rest?.paused ? 'Break paused' : 'On break'
                : timer.mode === 'paused' ? 'Paused' : 'In progress'
              : current
                ? 'Happening now'
                : top && top.date === day
                  ? 'Next focus'
                  : top
                    ? 'Up next'
                    : 'Quick focus'}
          </div>
          <h2>{timer?.title || top?.title || 'Ready to focus?'}</h2>
          <div className="sf-detail">
            {timer
              ? timer.mode === 'break'
                ? clock(Math.ceil(breakLeft(timer, data.breakMinutes, now) / 1000) * 1000) + ' remaining'
                : timer.target ? timeLabel(Math.round(timer.target / 60000)) : 'Stopwatch'
              : top
                ? [
                    top.date !== day ? pretty(top.date, locale) : subject(top)?.title,
                    top.time,
                    timeLabel(top.minutes),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : timeLabel(minutes) + ' session'}
          </div>
          <Button
            className="sf-start"
            onClick={() =>
              timer
                ? go('Focus')
                : start(top || { ...freshTask('Focus'), minutes }, !top)
            }
          >
            <Play fill="currentColor" />
            {timer ? 'Return to timer' : 'Start focus'}
          </Button>
        </Card>
        <Card className="sf-progress">
          <div className="sf-line">
            <h2>Daily progress</h2>
            <Button
              variant="ghost"
              aria-label="View analytics"
              onClick={() => go('Analytics')}
            >
              <ArrowUpRight />
            </Button>
          </div>
          <div className="sf-line sf-score">
            <span>
              {done} of {due.length} completed
            </span>
            <b>{pct}%</b>
          </div>
          <Progress value={pct} aria-label="Today's completed tasks" />
          <div className="sf-metrics">
            <button onClick={() => go('History')}>
              <span>
                <Clock3 />
                Focus time
              </span>
              <b>{timeLabel(total)}</b>
            </button>
            <button onClick={() => go('Tasks')}>
              <span>
                <CircleCheck />
                Tasks left
              </span>
              <b>{due.length - done}</b>
            </button>
          </div>
          {(data.preferences?.streak || pinned) && (
            <button className="sf-streak" onClick={() => go('Achievements')}>
              <Flame />
              {data.preferences?.streak && streak + ' day streak'}{' '}
              {pinned}
            </button>
          )}
        </Card>
        <Card className="sf-schedule">
          <div className="sf-line">
            <h2>Schedule</h2>
            <Button
              variant="ghost"
              className="sf-link"
              onClick={() => {
                selectDate(date);
                go('Plan');
              }}
            >
              <CalendarDays />
              Planner
              <ChevronRight />
            </Button>
          </div>
          <div className="sf-week">
            <Button
              variant="ghost"
              aria-label="Previous week"
              onClick={() => pick(shift(date, -7))}
            >
              <ChevronLeft />
            </Button>
            {Array.from({ length: 7 }, (_, i) => {
              const d = shift(monday, i),
                v = dateAt(d);
              return (
                <button
                  key={d}
                  aria-label={pretty(d, locale)}
                  aria-pressed={d === date}
                  aria-current={d === day ? 'date' : undefined}
                  onClick={() => pick(d)}
                >
                  {v.toLocaleDateString(locale, { weekday: 'short' })}
                  <b>{v.getDate()}</b>
                </button>
              );
            })}
            <Button
              variant="ghost"
              aria-label="Next week"
              onClick={() => pick(shift(date, 7))}
            >
              <ChevronRight />
            </Button>
          </div>
          {date !== day && (
            <div className="sf-line">
              <b>{pretty(date, locale)}</b>
              <Button
                variant="ghost"
                className="sf-link"
                onClick={() => pick('')}
              >
                Today
              </Button>
            </div>
          )}
          <div key={date} className="sf-scroll" role="region" aria-label="Study blocks" tabIndex={0}>
          {list.map((t) => <TaskItem key={t.id} task={t} />)}
          {!list.length && (
            <div className="sf-empty">
              No study blocks for {date === day ? 'today' : pretty(date, locale)}.
            </div>
          )}
          </div>
          <Button
            variant="ghost"
            className="sf-link sf-add"
            onClick={() => go('Task', undefined, date)}
          >
            <Plus />
            Add session
          </Button>
        </Card>
        <div className="sf-side">
          <Card>
            <h2>Study tools</h2>
            {tools.map(([route, Icon, title, color]) => (
              <Button
                variant="ghost"
                className="sf-tool"
                key={route}
                onClick={() => go(route)}
              >
                <span style={{ color, background: color + '18' }}>
                  <Icon />
                </span>
                {title}
                <ChevronRight />
              </Button>
            ))}
          </Card>
          <Card className="sf-reports">
            <Button variant="ghost" onClick={() => go('Analytics')}>
              <ChartNoAxesColumn />
              Analytics
            </Button>
            <Button variant="ghost" onClick={() => go('History')}>
              <History />
              History
            </Button>
          </Card>
        </div>
      </div>
      {late.length > 0 && (
        <Card className="sf-late">
          <Button
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            Overdue <span>{late.length}</span>
            <ChevronRight />
          </Button>
          {expanded && <div className="sf-scroll" role="region" aria-label="Overdue items" tabIndex={0}>
            {late
              .slice()
              .reverse()
              .map((t) => <TaskItem key={t.id} task={t} mode="overdue" />)}</div>}
        </Card>
      )}
    </div>
  );
}
