import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { breakLeft, clock, elapsed, type Timer } from './model';
import { displayRun } from './focusDisplay';
import './saver.css';

declare global {
  interface Window {
    StudyFlowDisplay?: { keepAwake(active: boolean): void };
    FocusDisplay?: { sync(json: string): void; show(): void };
  }
}

export function openSaver() {
  window.dispatchEvent(new Event('studyflow-saver'));
}

// Track a continuous press, cancelling on scroll, pointer loss or a new session.
export function useDialHold() {
  const timeout = useRef<number | undefined>(undefined);
  const suppress = useRef(false);
  const cancel = () => window.clearTimeout(timeout.current);
  useEffect(() => cancel, []);
  return {
    onPointerDown(e: React.PointerEvent) {
      cancel();
      suppress.current = false;
      if (!e.isPrimary || e.button !== 0) return;
      timeout.current = window.setTimeout(() => {
        suppress.current = true;
        openSaver();
      }, 3000);
    },
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onPointerUp: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClickCapture(e: React.MouseEvent) {
      if (suppress.current) {
        e.stopPropagation();
        suppress.current = false;
      }
    },
  };
}

export function FocusSaver({ timer, auto, now, breakMinutes }: {
  timer: Timer | null;
  auto: boolean;
  now: number;
  breakMinutes: number;
}) {
  const [visible, setVisible] = useState(false);
  const start = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const running = timer?.mode === 'focus' || (timer?.mode === 'break' && !timer.rest?.paused);
  const pausedByAndroid = useRef(false);
  const snapshot = useRef('');
  useEffect(() => {
    snapshot.current = JSON.stringify(
      timer ? { ...displayRun(timer, breakMinutes), auto: auto && running } : {},
    );
    try {
      window.FocusDisplay?.sync(snapshot.current);
    } catch {
      // Retry at launch. A missing bridge must leave the in-app saver usable.
    }
  }, [timer, breakMinutes, running, auto]);
  // Keep an open display mounted across mode changes within the same run.
  useEffect(() => setVisible(false), [timer?.id]);
  useEffect(() => {
    let idle: number | undefined;
    let fallback: number | undefined;
    let awake = false;
    const foreground = () => !pausedByAndroid.current && !document.hidden;
    const blocked = () => document.querySelector('input:focus,textarea:focus,[contenteditable=true]:focus,dialog[open]');
    function keepAwake(on: boolean) {
      if (awake === on) return;
      awake = on;
      window.StudyFlowDisplay?.keepAwake(on);
    }
    function cancelLaunch() {
      clearTimeout(fallback);
      fallback = undefined;
    }
    function show() {
      if (!timer || visible || !foreground() || fallback !== undefined || document.querySelector('dialog[open]')) return;
      clearTimeout(idle);
      if (window.FocusDisplay) {
        try {
          // Android may have lost the snapshot, or silently declined startActivity.
          window.FocusDisplay.sync(snapshot.current);
          window.FocusDisplay.show();
          // A successful native launch pauses the host and cancels this timeout.
          fallback = window.setTimeout(() => {
            fallback = undefined;
            if (foreground() && !blocked()) setVisible(true);
            else reset();
          }, 1500);
          return;
        } catch {
          // The WebView can still display the current timer.
        }
      }
      setVisible(true);
    }
    function reset() {
      clearTimeout(idle);
      if (!foreground()) cancelLaunch();
      const waiting = foreground() && !visible && auto && running;
      // Some devices turn the display off at or before our 15-second deadline.
      keepAwake(foreground() && (visible || (waiting && !blocked())));
      if (waiting && fallback === undefined)
        idle = window.setTimeout(() => {
          if (blocked()) reset();
          else show();
        }, 15000);
    }
    function resume() {
      pausedByAndroid.current = false;
      reset();
    }
    function pause() {
      pausedByAndroid.current = true;
      reset();
    }
    const events = ['pointerdown', 'pointermove', 'pointerup', 'keydown', 'scroll'];
    for (const key of events) window.addEventListener(key, reset, true);
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('studyflow-app-resume', resume);
    window.addEventListener('studyflow-app-pause', pause);
    window.addEventListener('studyflow-saver', show);
    reset();
    return () => {
      clearTimeout(idle);
      cancelLaunch();
      keepAwake(false);
      for (const key of events) window.removeEventListener(key, reset, true);
      document.removeEventListener('visibilitychange', reset);
      window.removeEventListener('studyflow-app-resume', resume);
      window.removeEventListener('studyflow-app-pause', pause);
      window.removeEventListener('studyflow-saver', show);
    };
  }, [auto, running, timer?.id, timer?.mode, visible]);
  useEffect(() => {
    if (visible) dialog.current?.showModal();
  }, [visible]);
  if (!timer || !visible) return null;
  const { rest, paused } = displayRun(timer, breakMinutes);
  const focused = elapsed(timer, now);
  const target = rest?.total ?? timer.target;
  const left = rest ? breakLeft(timer, breakMinutes, now) : target - focused;
  const remaining = clock(Math.abs(Math.ceil(left / 1000) * 1000));
  const label = rest
    ? paused ? 'Break paused' : left > 0 ? 'Break remaining' : 'Break over'
    : paused ? 'Focus paused' : 'Elapsed';
  return createPortal(
    <dialog
      className="sf-night"
      aria-label="Focus screensaver"
      data-break={!!rest}
      ref={dialog}
      onClose={() => setVisible(false)}
      onPointerDown={(e) => {
        start.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={(e) => {
        if (start.current - e.clientY > 55) setVisible(false);
      }}
    >
      <time>{new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
      <div>{timer.title || 'Focus session'}</div>
      <small>{label}</small>
      <strong role="timer">{rest ? remaining : clock(focused)}</strong>
      {target > 0 && (
        <>
          <aside>
            <i style={{ width: Math.min(100, (100 * (target - left)) / target) + '%' }} />
          </aside>
          <b>{rest ? clock(focused) : remaining}</b>
          <small>{rest ? 'Focused' : left < 0 ? 'Overtime' : 'Remaining'}</small>
        </>
      )}
    </dialog>,
    document.body,
  );
}
