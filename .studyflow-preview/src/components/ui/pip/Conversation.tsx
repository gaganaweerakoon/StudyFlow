import { useLayoutEffect, useRef, type ReactNode, type ComponentProps } from 'react';
import {
  ArrowUp,
  Check,
  CircleAlert,
  Cloud,
  LoaderCircle,
  ShieldCheck,
  Square,
} from 'lucide-react';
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
  return (
    <ol
      className="flow-activity"
      aria-label="Reply activity"
      aria-live="polite"
      aria-relevant="additions text"
    >
      {steps.map(({ id, label, state }) => {
        const Icon = icons[state];
        return (
          <li key={id} data-state={state}>
            <Icon aria-hidden size={15} />
            <span>
              <span className="sr-only">{state}: </span>
              {label}
            </span>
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
  route,
  children,
  actions,
  follow,
}: {
  side: 'user' | 'assistant';
  label: string;
  at?: number;
  route?: 'local' | 'gemini';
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
          {route && (
            <span>
              {route === 'local' ? <ShieldCheck size={13} /> : <Cloud size={13} />}
              {route === 'local' ? 'Local only' : 'Gemini online'}
            </span>
          )}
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
      onClick={busy ? onStop : onSend}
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
