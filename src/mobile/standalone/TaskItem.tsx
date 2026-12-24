import { useDateLocale } from './dateLocale';
import { Flag, Play } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Checkbox } from '../../components/ui/checkbox';
import { usePhone } from './shared';
import { dateAt, today, pretty, put, type Task } from './model';
export function timeLabel(m: number) {
  return m >= 60
    ? Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '')
    : m + ' min';
}
export function TaskItem({
  task: t,
  mode = 'schedule',
}: {
  task: Task;
  mode?: 'schedule' | 'overdue' | 'list' | 'today';
}) {
  const locale = useDateLocale();
  const { data, save, go, start } = usePhone();
  const s = data.subjects.find((subject) => subject.id === t.subject);
  const inList = mode === 'list' || mode === 'today';
  const date =
    mode === 'list' && t.date
      ? dateAt(t.date).toLocaleDateString(locale, {
          month: 'short',
          day: 'numeric',
          ...(t.date.slice(0, 4) !== today().slice(0, 4)
            ? { year: 'numeric' }
            : {}),
        })
      : '';
  const when =
    mode === 'overdue'
      ? pretty(t.date, locale)
      : [date, t.time].filter(Boolean).join(' · ') || 'Any time';
  return (
    <div className="sf-task" data-done={t.done}>
      <Checkbox
        checked={t.done}
        aria-label={(t.done ? 'Reopen ' : 'Complete ') + t.title}
        onCheckedChange={() =>
          save({ tasks: put(data.tasks, { ...t, done: !t.done }) })
        }
      />
      <button
        className="sf-edit"
        aria-label={'Edit ' + t.title}
        title={t.title}
        onClick={() => go('Task', t.id)}
      >
        <span>
          {inList && t.priority === 'High' && (
            <Flag className="task-flag" aria-label="High priority" size="1em" fill="currentColor" />
          )}
          {t.title}
        </span>
        <small>
          {s && (
            <>
              <i style={{ background: s.color }} />
              <strong className="sf-subject">{s.title}</strong> ·{' '}
            </>
          )}
          {when} · {timeLabel(t.minutes)}
        </small>
      </button>
      {!t.done && (
        <Button
          variant="ghost"
          className="sf-play"
          title={data.timer ? 'Return to session · ' + data.timer.title : undefined}
          aria-label={data.timer ? 'Return to session · ' + data.timer.title : 'Focus on ' + t.title}
          onClick={() => start(t)}
        >
          <Play />
        </Button>
      )}
    </div>
  );
}
