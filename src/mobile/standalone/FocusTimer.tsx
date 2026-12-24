import { useDateLocale } from './dateLocale';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  RotateCcw,
  CheckCircle2,
  ChevronRight,
  Coffee,
  History,
  Pause,
  Play,
  SlidersHorizontal,
  Target,
  ListChecks,
  Timer,
  X,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Checkbox } from '../../components/ui/checkbox';
import { Progress } from '../../components/ui/progress';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui/tabs';
import {
  change,
  clock,
  elapsed,
  finish,
  freshTask,
  isPlannerBlock,
  isStudyBlock,
  pretty,
  takeHandoff,
  today,
  type Task,
} from './model';
import { usePhone, SubjectSelect } from './shared';
import { timeLabel } from './TaskItem';
import './focus-timer.css';

function Dial({
  value,
  state,
  hint,
  fraction,
  showElapsed,
  toggle,
}: {
  value: string;
  state: string;
  hint: string;
  fraction: number;
  showElapsed: boolean;
  toggle: () => void;
}) {
  return (
    <div className="ft-face">
      <div className="ft-dial">
        <svg viewBox="0 0 180 180" aria-hidden="true">
          <circle
            cx="90"
            cy="90"
            r="84"
            fill="none"
            stroke="var(--border-subtle)"
            strokeWidth="5"
          />
          <circle
            cx="90"
            cy="90"
            r="84"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap={fraction > 0 ? 'round' : 'butt'}
            transform="rotate(-90 90 90)"
            pathLength="100"
            strokeDasharray={fraction * 100 + ' 100'}
          />
        </svg>
        <span>{state}</span>
        <strong
          role="timer"
          aria-label={state + ' · ' + hint + ' ' + value}
          style={{
            fontSize:
              (value.length > 6 ? '1.98' : value.length > 5 ? '2.36' : '2.78') +
              'em',
          }}
        >
          {value}
        </strong>
        <span className="ft-display">{hint}</span>
        <button
          type="button"
          className="ft-switch"
          aria-label={showElapsed ? 'Show remaining time' : 'Show elapsed time'}
          onClick={toggle}
        />
      </div>
    </div>
  );
}

function Choices({ rows, blocks }: { rows: Task[]; blocks: boolean }) {
  const locale = useDateLocale();
  const { data, start, go } = usePhone();
  const [limit, more] = useState(5);
  return (
    <>
      {rows.slice(0, limit).map((row) => {
        const subject = data.subjects.find((s) => s.id === row.subject);
        return (
          <Button
            variant="ghost"
            className="ft-item"
            key={row.id}
            onClick={() => start(row)}
            aria-label={'Start ' + row.title}
          >
            <i style={{ background: subject?.color || 'var(--primary)' }} />
            <span>
              {row.title}
              <small>
                {[
                  row.date === today() ? 'Today' : pretty(row.date, locale),
                  row.time,
                  timeLabel(row.minutes),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </span>
            <Play />
          </Button>
        );
      })}
      {!rows.length && (
        <p>{blocks ? 'No upcoming study blocks.' : 'No open tasks.'}</p>
      )}
      <div className="sf-line">
        {rows.length > limit && (
          <Button
            variant="ghost"
            className="sf-link"
            onClick={() => more((n) => n + 5)}
          >
            Show more
          </Button>
        )}
        <Button
          variant="ghost"
          className="sf-link"
          onClick={(e) => {
            e.currentTarget.closest('dialog')?.close();
            go(blocks ? 'Plan' : 'Tasks');
          }}
        >
          {blocks ? 'Open planner' : 'All tasks'}
          <ChevronRight />
        </Button>
      </div>
    </>
  );
}

export function Focus() {
  const locale = useDateLocale();
  const { data, save, commit, start, go, now } = usePhone();
  const [task, set] = useState(() => ({
    ...freshTask('Focus'),
    minutes: data.preferences?.quickMinutes ?? 25,
  }));
  const [showElapsed, setElapsed] = useState(false);
  const [complete, mark] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  const [panel, show] = useState<'plan' | 'setup' | null>(null);
  const [draft, edit] = useState(task);
  useEffect(() => {
    if (panel) sheet.current?.showModal();
  }, [panel]);
  const t = data.timer;
  useEffect(() => {
    mark(false);
    if (!t) setElapsed(false);
    sheet.current?.close();
  }, [t?.id]);
  const day = today();
  const rest = t?.mode === 'break';
  const paused = t?.mode === 'paused';
  const ms = t ? elapsed(t, now) : 0;
  const target = rest
    ? data.breakMinutes * 60000
    : (t?.target ?? task.minutes * 60000);
  const phaseMs = rest ? Math.max(0, now - t.since) : ms;
  const left = target - phaseMs;
  const elapsedSeconds = Math.floor(phaseMs / 1000);
  const progress = Math.min(1, (elapsedSeconds * 1000) / Math.max(1, target));
  const linked = data.tasks.find((row) => row.id === t?.task);
  const status = !t
    ? 'Ready'
    : paused
      ? 'Paused'
      : left < 0
        ? 'Overtime'
        : rest
          ? 'Break'
          : 'Focusing';
  const end = new Date(now + left).toLocaleTimeString(locale, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const hint = showElapsed ? 'Elapsed' : left < 0 ? 'Past target' : 'Remaining';
  const canTransfer = !!data.lan && !rest && left > 0;
  const blocks = data.tasks.filter(isStudyBlock);
  const planned = blocks
    .filter((b) => b.date === day)
    .reduce((sum, b) => sum + b.minutes, 0);
  const logged = data.logs
    .filter((l) => l.date === day)
    .reduce((n, l) => n + l.ms, 0);
  const minutes = Math.floor(logged / 60000);
  const order = (a: Task, b: Task) =>
    (a.date + (a.time || '24')).localeCompare(b.date + (b.time || '24'));
  const open = data.tasks
    .filter((x) => !x.done && !isPlannerBlock(x))
    .sort((a, b) => {
      const rank = (x: Task) =>
        !x.date ? 3 : x.date === day ? 0 : x.date < day ? 1 : 2;
      return rank(a) - rank(b) || order(a, b);
    });
  const sessions = blocks.filter((x) => !x.done && x.date >= day).sort(order);
  const subject = data.subjects.find((s) => s.id === t?.subject);
  const handoffs = data.logs.filter(
    (l) =>
      l.handoff?.to === 'android' &&
      !data.lanClaims?.includes(l.id) &&
      !data.logs.some((row) => row.id === 'handoff:' + l.id),
  );
  const selected = data.subjects.find((s) => s.id === task.subject);
  return (
    <div className="sf ft" data-mode={t?.mode || 'ready'}>
      <Card className="ft-main">
        <h2 className="ft-title" title={t?.title ?? task.title}>
          {t?.title ?? task.title}
        </h2>
        <Dial
          showElapsed={showElapsed}
          toggle={() => setElapsed((v) => !v)}
          state={status}
          value={clock(showElapsed ? phaseMs : Math.ceil(left / 1000) * 1000)}
          hint={hint}
          fraction={progress}
        />
        {!t ? (
          <>
            <div
              className="ft-presets"
              role="group"
              aria-label="Focus duration presets"
            >
              {[15, 25, 45, 60].map((n) => (
                <Button
                  type="button"
                  variant="ghost"
                  key={n}
                  aria-pressed={task.minutes === n}
                  aria-label={n + ' minutes'}
                  onClick={() => set({ ...task, minutes: n })}
                >
                  {n} min
                </Button>
              ))}
            </div>

            <Button className="sf-solid" onClick={() => start(task, true)}>
              <Play fill="currentColor" />
              Start focus
            </Button>
          </>
        ) : (
          <>
            <div className="ft-running">
              {subject && <strong>{subject.title}</strong>}
              <p>
                {rest
                  ? clock(ms) + ' focused'
                  : timeLabel(Math.round(target / 60000)) + ' target'}
                {!paused && left > 0 && ' · Ends ' + end}
              </p>
            </div>
            <div className="ft-controls">
              <Button
                type="button"
                className="sf-solid"
                onClick={() =>
                  save({
                    timer: change(
                      t,
                      t.mode === 'focus' ? 'paused' : 'focus',
                      Date.now(),
                    ),
                  })
                }
              >
                {t.mode === 'focus' ? (
                  <>
                    <Pause />
                    Pause
                  </>
                ) : (
                  <>
                    <Play />
                    {rest ? 'End break' : 'Resume'}
                  </>
                )}
              </Button>
              {!rest && (
                <Button
                  type="button"
                  className="ft-outline"
                  onClick={() =>
                    save({ timer: change(t, 'break', Date.now()) })
                  }
                >
                  <Coffee />
                  {data.breakMinutes} min break
                </Button>
              )}
            </div>
          </>
        )}
        <div className="ft-tools">
          {!t ? (
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  edit(task);
                  show('setup');
                }}
              >
                <SlidersHorizontal />
                Session setup
                <small>
                  {task.title !== 'Focus'
                    ? task.title
                    : selected?.title || 'General'}
                </small>
                <ChevronRight />
              </Button>
              <Button variant="ghost" onClick={() => show('plan')}>
                <ListChecks />
                Start from your plan
                <small>{handoffs.length ? 'Windows' : ''}</small>
                <ChevronRight />
              </Button>
            </>
          ) : (
            <>
              {(linked || canTransfer) && (
                <div className="ft-options">
                  {linked && (
                    <label className="ft-check">
                      <Checkbox
                        checked={complete}
                        onCheckedChange={(v) => mark(v === true)}
                      />
                      {canTransfer ? 'Complete' : 'Complete linked'}{' '}
                      {isPlannerBlock(linked) ? 'block' : 'task'}
                    </label>
                  )}

                  {canTransfer && (
                    <Button
                      type="button"
                      aria-label="Hand off to Windows"
                      disabled={ms < 1000}
                      onClick={() => {
                        if (
                          confirm(
                            'Save elapsed time here and offer the remaining interval in Windows Settings → Data & Backup?',
                          )
                        )
                          void commit(
                            data,
                            finish(data, t.id, Date.now(), false, true),
                          );
                      }}
                    >
                      {linked ? 'Hand off' : 'Hand off to Windows'}
                    </Button>
                  )}
                </div>
              )}
              <div className="ft-end">
                <Button
                  type="button"
                  className="ft-outline"
                  disabled={ms < 1000}
                  onClick={() => save(finish(data, t.id, Date.now(), complete))}
                >
                  <CheckCircle2 />
                  Complete
                </Button>
                <Button
                  type="button"
                  className="ft-discard"
                  aria-label="Discard session"
                  title="Discard session"
                  variant="ghost"
                  onClick={() => {
                    if (
                      confirm(
                        'Discard the current session without saving time?',
                      )
                    )
                      save({ timer: null });
                  }}
                >
                  <RotateCcw aria-hidden="true" />
                </Button>
              </div>
            </>
          )}
        </div>
      </Card>
      <Card className="ft-today">
        <div className="sf-line">
          <Button
            variant="ghost"
            aria-label="View analytics"
            onClick={() => go('Analytics')}
          >
            <Target />
            Today’s focus
            <ArrowUpRight />
          </Button>
          <Button variant="ghost" onClick={() => go('History')}>
            <History />
            History
          </Button>
        </div>
        <div className="sf-line">
          <span>
            {logged > 0 && minutes === 0
              ? durationSeconds(logged)
              : timeLabel(minutes)}{' '}
            logged
          </span>
          <span>
            {planned ? timeLabel(planned) + ' planned' : 'No study blocks'}
          </span>
        </div>
        {planned > 0 && (
          <Progress
            value={Math.min(100, (100 * logged) / (60000 * planned))}
            aria-label="Daily focus progress"
          />
        )}
      </Card>
      <dialog
        ref={sheet}
        className="phone-sheet ft-sheet"
        aria-labelledby="ft-heading"
        onClose={() => show(null)}
        onClick={(e) => {
          if (
            e.target === e.currentTarget &&
            e.clientY < e.currentTarget.getBoundingClientRect().top
          )
            e.currentTarget.close();
        }}
      >
        <header>
          <h2 id="ft-heading">
            {panel === 'plan' ? 'Start from your plan' : 'Session setup'}
          </h2>
          <Button
            variant="ghost"
            aria-label="Close"
            onClick={() => sheet.current?.close()}
          >
            <X />
          </Button>
        </header>
        {panel === 'setup' && (
          <form
            className="ft-config"
            onSubmit={(e) => {
              e.preventDefault();
              set({ ...draft, title: draft.title.trim() });
              sheet.current?.close();
            }}
          >
            <div className="ft-fields">
              <label>
                Session name
                <input
                  required
                  pattern=".*\S.*"
                  value={draft.title}
                  onChange={(e) => edit({ ...draft, title: e.target.value })}
                />
              </label>
              <label>
                Minutes
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={600}
                  required
                  value={draft.minutes || ''}
                  onChange={(e) => edit({ ...draft, minutes: +e.target.value })}
                />
              </label>
            </div>
            <SubjectSelect
              value={draft.subject}
              onChange={(subject) => edit({ ...draft, subject })}
            />

            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                sheet.current?.close();
                go('Settings', 'notifications');
              }}
            >
              <Timer />
              Break duration · {data.breakMinutes} min
              <ChevronRight />
            </Button>
            <Button type="submit" className="sf-solid">
              Apply
            </Button>
          </form>
        )}
        {panel === 'plan' && (
          <>
            {handoffs.map((l) => (
              <Button
                key={l.id}
                onClick={() =>
                  void commit(data, takeHandoff(data, l.id, Date.now()))
                }
              >
                Continue from Windows · {l.title} ·{' '}
                {clock(l.handoff!.remainingMs)}
              </Button>
            ))}
            <Tabs defaultValue="tasks">
              <TabsList aria-label="Session source">
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                <TabsTrigger value="blocks">Study blocks</TabsTrigger>
              </TabsList>
              <TabsContent value="tasks">
                <Choices rows={open} blocks={false} />
              </TabsContent>
              <TabsContent value="blocks">
                <Choices rows={sessions} blocks />
              </TabsContent>
            </Tabs>
          </>
        )}
      </dialog>
    </div>
  );
}
function durationSeconds(ms: number) {
  return Math.floor(ms / 1000) + ' sec';
}
