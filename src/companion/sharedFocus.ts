import { z } from 'zod';

const key = z.string().max(256);
const text = z.string().max(2048);
const seconds = z.number().finite();
export const focusIntent = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    title: text.min(1),
    subject: key,
    task: key,
    minutes: z.number().int().min(1).max(600),
  }),
  z.object({ action: z.literal('finish'), rating: z.number().int().min(1).max(5) }),
  z.object({ action: z.enum(['pause', 'resume', 'take_break', 'end_break', 'reset']) }),
]);
export type Intent = z.infer<typeof focusIntent>;
export const focusCommand = z.object({ token: z.string().uuid(), intent: focusIntent });
export type Command = z.infer<typeof focusCommand>;
export const focusSnapshot = z.object({
  token: z.string().uuid(),
  accepted: z.boolean().optional(),
  active: z.boolean(),
  running: z.boolean(),
  phase: z.enum(['focus', 'break']),
  title: text,
  subject: key,
  task: key,
  pending: z.boolean(),
  elapsed: seconds,
  remaining: seconds,
  total: seconds,
  stopwatch: z.boolean(),
  canFinish: z.boolean(),
});
export type SharedFocus = z.infer<typeof focusSnapshot>;
export type Mirror = SharedFocus & { received: number; disconnected?: boolean };

export function displayClock(f: Mirror, now: number) {
  const delta = f.running ? Math.max(0, now - f.received) : 0;
  const elapsed = f.elapsed * 1000 + (f.phase === 'focus' ? delta : 0);
  const remaining = f.remaining * 1000 - delta;
  return { elapsed, remaining, display: f.stopwatch ? elapsed : Math.abs(remaining) };
}

interface Clock {
  running: boolean;
  phase: 'focus' | 'break';
  mode: string;
  elapsedSeconds: number;
  secondsLeft: number;
  startedAtMs?: number;
  phaseStartedAtMs?: number;
  runId?: string;
  mobileRunId?: string;
  taskId?: string;
  calendarSessionId?: string | null;
  subjectId: string;
  taskTitle: string;
  completionModalOpen: boolean;
  pausedFocus?: { elapsedSeconds: number };
  totalSeconds: number;
}
export interface FocusHost {
  clock: Clock;
  execute: (intent: Intent) => void;
}

// One control token per timer transition, never per tick. Session.exchange
// additionally binds the command to a paired device and deduplicates retries.
export class FocusBridge {
  private signature = '';
  private token = '';
  read(t: Clock): SharedFocus {
    const active = !!(
      t.running ||
      t.startedAtMs != null ||
      t.elapsedSeconds ||
      t.pausedFocus ||
      t.completionModalOpen ||
      t.phase === 'break' ||
      t.runId
    );
    const signature = JSON.stringify([
      t.runId,
      t.mobileRunId,
      t.startedAtMs,
      t.phaseStartedAtMs,
      t.phase,
      t.running,
      t.completionModalOpen,
      t.taskTitle,
      t.subjectId,
      t.taskId,
      t.calendarSessionId,
      t.totalSeconds,
      t.mode,
      active,
    ]);
    if (signature !== this.signature) {
      this.signature = signature;
      this.token = crypto.randomUUID();
    }
    const elapsed = t.pausedFocus?.elapsedSeconds ?? t.elapsedSeconds;
    return {
      token: this.token,
      active,
      running: t.running,
      phase: t.phase,
      pending: t.completionModalOpen,
      elapsed,
      remaining: t.secondsLeft,
      total: t.totalSeconds,
      stopwatch: t.phase === 'focus' && t.mode === 'Stopwatch',
      title: t.taskTitle.slice(0, 2048),
      subject: t.subjectId,
      task: t.taskId ?? '',
      canFinish: elapsed > 0 && (t.phase === 'focus' || !!t.pausedFocus),
    };
  }
  handle(host: () => FocusHost, command?: Command): SharedFocus {
    const f = this.read(host().clock);
    if (!command) return f;
    const { intent, token } = command;
    const allowed = {
      start: !f.active,
      finish: f.canFinish,
      pause: f.running,
      resume: f.active && !f.running,
      take_break: f.active && f.phase === 'focus',
      end_break: f.phase === 'break',
      reset: f.active,
    };
    if (token !== f.token || (f.pending && intent.action !== 'finish') || !allowed[intent.action])
      return { ...f, accepted: false };
    host().execute(intent);
    const updated = this.read(host().clock);
    return { ...updated, accepted: updated.token !== token };
  }
}
