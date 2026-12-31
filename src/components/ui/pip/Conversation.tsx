import { useLayoutEffect, useRef, type ReactNode, type ComponentProps } from 'react';
import { ArrowUp, Check, CircleAlert, LoaderCircle, Square } from 'lucide-react';
import { Button } from '../button';
import './conversation.css';

export type ActivityStep = {
  id: string;
  label: string;
  state: 'running' | 'done' | 'failed' | 'stopped';
};

const icons = { running: LoaderCircle, done: Check, failed: CircleAlert, stopped: Square };

export function ExecutionActivity({ steps }: { steps: readonly ActivityStep[] }) {
  if (!steps.length) return null;
  const current = steps[steps.length - 1];
  const Icon = icons[current.state];
  const running = current.state === 'running';
  const labels = { running: current.label, done: 'Activity', stopped: 'Stopped', failed: 'Activity interrupted' };
  return (
    <details className="flow-activity pip-turn-activity" open={running && steps.length > 1}>
      <summary>
        {running && <span className="flow-open-title" aria-hidden>Activity</span>}
        <span role="status" aria-atomic="true" data-state={current.state}>
          <Icon size={15} aria-hidden />
          {labels[current.state]}
        </span>
        <span className="flow-step-count">
          {steps.length} {steps.length === 1 ? 'step' : 'steps'}
        </span>
      </summary>
      <ActivityList steps={steps} />
    </details>
  );
}

export function ActivityList({ steps }: { steps: readonly ActivityStep[] }) {
  return (
    <ol className="flow-steps" aria-label="Reply activity">
      {steps.map(({ id, label, state }) => {
        const Mark = icons[state];
        return (
          <li key={id} data-state={state}>
            <Mark aria-hidden size={14} />
            <span>{label}</span>
            <small className={state === 'done' || state === 'running' ? 'sr-only' : undefined}>{state}</small>
          </li>
        );
      })}
    </ol>
  );
}

export function MessageTime({ at }: { at?: number }) {
  if (at == null) return null;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  return (
    <time className="flow-time" dateTime={date.toISOString()} title={date.toLocaleString()}>
      {date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
    </time>
  );
}

export function MessageBubble({
  side,
  label,
  at,
  children,
  actions,
  follow,
}: {
  side: 'user' | 'assistant';
  label: string;
  at?: number;
  children: ReactNode;
  actions?: ReactNode;
  follow?: boolean;
}) {
  return (
    <article
      aria-label={label}
      data-role={side}
      data-slot="card"
      className={'flow-turn pip-message pip-' + side + (follow ? ' pip-follow-up' : '')}
    >
      {side === 'assistant' && !follow && (
        <header className="flow-byline">
          <strong>{label}</strong>
          <MessageTime at={at} />
        </header>
      )}
      {children}
      {actions && <footer className="flow-tools">{actions}</footer>}
    </article>
  );
}

export function SendControl({
  busy,
  onStop,
  onSend,
  disabled,
  title,
  sendLabel = 'Send message',
  stopLabel = 'Stop reply',
}: {
  busy: boolean;
  onStop: () => void;
  onSend?: () => void;
  disabled: boolean;
  title?: string;
  sendLabel?: string;
  stopLabel?: string;
}) {
  const label = busy ? stopLabel : sendLabel;
  return (
    <Button
      type={busy || onSend ? 'button' : 'submit'}
      size="icon"
      className="flow-send pip-send"
      data-busy={busy}
      disabled={!busy && disabled}
      onClick={
        busy
          ? (event) => {
              // Aborting can synchronously change this same button to type="submit".
              event.preventDefault();
              onStop();
            }
          : onSend
      }
      aria-label={label}
      title={busy ? stopLabel : (title ?? label)}
    >
      {busy ? <Square size={14} fill="currentColor" /> : <ArrowUp size={19} />}
    </Button>
  );
}

// Element width also changes when a side pane opens, even without a window resize.
export function DraftInput({
  ref,
  ...props
}: ComponentProps<'textarea'> & { ref?: React.RefObject<HTMLTextAreaElement | null> }) {
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const input = ref ?? ownRef;
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const resize = () => {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    };
    resize();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== el.clientWidth) {
        width = el.clientWidth;
        resize();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [props.value, input]);
  return (
    <textarea
      rows={1}
      dir="auto"
      {...props}
      className={'flow-draft ' + (props.className ?? '')}
      ref={input}
    />
  );
}
