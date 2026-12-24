import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clock, elapsed, type Timer } from './model';
import './saver.css';

declare global {
  interface Window {
    FocusDisplay?: { sync(json: string): void; show(): void };
  }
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
        window.dispatchEvent(new Event('studyflow-saver'));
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

export function FocusSaver({ timer, auto, now }: { timer: Timer | null; auto: boolean; now: number }) {
  const [visible, setVisible] = useState(false);
  const start = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const running = timer?.mode === 'focus';
  useEffect(() => {
    window.FocusDisplay?.sync(
      JSON.stringify(
        running
          ? {
              id: timer.id,
              title: timer.title.slice(0, 180),
              since: timer.since,
              spent: timer.spent,
              target: timer.target,
              auto,
            }
          : {},
      ),
    );
  }, [timer, running, auto]);
  useEffect(() => {
    setVisible(false);
    if (!running) return;
    let timeout: number | undefined;
    let foreground = !document.hidden;
    const show = () => {
      if (!foreground || document.hidden || document.querySelector('dialog[open]')) return;
      if (window.FocusDisplay) window.FocusDisplay.show();
      else setVisible(true);
    };
    function reset() {
      clearTimeout(timeout);
      if (auto && foreground && !document.hidden)
        timeout = window.setTimeout(() => {
          if (document.querySelector('input:focus,textarea:focus,[contenteditable=true]:focus,dialog[open]'))
            reset();
          else show();
        }, 15000);
    }
    function resume() {
      foreground = !document.hidden;
      reset();
    }
    function pause() {
      foreground = false;
      reset();
    }
    const events = ['pointerdown', 'pointermove', 'pointerup', 'keydown', 'scroll'];
    for (const key of events) window.addEventListener(key, reset, true);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('studyflow-app-resume', resume);
    window.addEventListener('studyflow-app-pause', pause);
    window.addEventListener('studyflow-saver', show);
    reset();
    return () => {
      clearTimeout(timeout);
      for (const key of events) window.removeEventListener(key, reset, true);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('studyflow-app-resume', resume);
      window.removeEventListener('studyflow-app-pause', pause);
      window.removeEventListener('studyflow-saver', show);
    };
  }, [auto, running, timer?.id, timer?.since]);
  useEffect(() => {
    if (visible) dialog.current?.showModal();
  }, [visible]);
  if (!running || !visible) return null;
  const ms = elapsed(timer, now),
    left = timer.target - ms;
  return createPortal(
    <dialog
      className="sf-night"
      ref={dialog}
      onCancel={() => setVisible(false)}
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
      <small>Elapsed</small>
      <strong>{clock(ms)}</strong>
      {timer.target > 0 && (
        <>
          <aside>
            <i style={{ width: Math.min(100, (100 * ms) / timer.target) + '%' }} />
          </aside>
          <b>{clock(Math.abs(Math.ceil(left / 1000) * 1000))}</b>
          <small>{left < 0 ? 'Overtime' : 'Remaining'}</small>
        </>
      )}
    </dialog>,
    document.body,
  );
}
