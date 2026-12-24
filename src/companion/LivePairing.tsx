import { useEffect, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { FocusHost } from './sharedFocus';

interface TimerControls {
  focusTimer: FocusHost['clock'];
  isCompanionFocusTimerSettled(): boolean;
  triggerCompleteFocusSession(): void;
  submitFocusCompletion(rating: number): void;
  startSharedFocus(title: string, subject: string, task: string, minutes: number): void;
  toggleFocusRunning(): void;
  resetFocusTimer(): void;
  takeFocusBreak(): void;
  endFocusBreak(): void;
}

// Both Windows entry points use the same actions as their local Focus controls.
// Submit only after the measured interval is reflected by the React ledger.
export function useSharedTimer(app: TimerControls): FocusHost {
  const latest = useRef(app);
  latest.current = app;
  const focus: FocusHost = {
    clock: app.focusTimer,
    execute(intent) {
      const current = latest.current;
      if (!current.isCompanionFocusTimerSettled()) return;
      if (intent.action === 'finish') {
        if (!current.focusTimer.completionModalOpen) flushSync(() => current.triggerCompleteFocusSession());
        if (latest.current.focusTimer.completionModalOpen)
          latest.current.submitFocusCompletion(intent.rating);
        return;
      }
      flushSync(() => {
        switch (intent.action) {
          case 'start':
            current.startSharedFocus(intent.title, intent.subject, intent.task, intent.minutes);
            break;
          case 'pause':
          case 'resume':
            current.toggleFocusRunning();
            break;
          case 'reset':
            current.resetFocusTimer();
            break;
          case 'take_break':
            current.takeFocusBreak();
            break;
          case 'end_break':
            current.endFocusBreak();
            break;
        }
      });
    },
  };
  return focus;
}

export function PairDialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className="m-auto rounded-2xl border-0 p-6 shadow-xl backdrop:bg-black/50"
      style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)', maxWidth: 'min(92vw,400px)' }}
    >
      <h2 className="text-lg font-semibold mb-3">{title}</h2>
      {children}
    </dialog>
  );
}
