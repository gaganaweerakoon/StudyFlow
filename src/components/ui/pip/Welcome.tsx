import type { ReactNode } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  FileText,
  MessageSquare,
  Sparkles,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '../button';

export function Welcome({
  face,
  temporary,
  local,
}: {
  face: ReactNode;
  temporary: boolean;
  local: boolean;
}) {
  return (
    <div className="flow-welcome">
      <div className="flow-reader" aria-hidden="true">
        {face}
        <svg width="140" height="96" viewBox="0 0 140 96" fill="none">
          <ellipse cx="70" cy="88" rx="42" ry="4" fill="var(--accent)" opacity=".1" />
          <path
            d="M23 23q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10M116 6q1 7 7 8-6 1-7 8-1-7-7-8 6-1 7-8"
            fill="#eaa039"
          />
          <circle cx="123" cy="37" r="2.5" fill="var(--accent)" opacity=".55" />
          <g stroke="currentColor" strokeLinejoin="round" strokeWidth="2">
            <path
              d="M31 53q18-2 39 9 21-11 39-9l-4 27q-18-1-35 6-17-7-35-6z"
              fill="var(--accent)"
            />
            <path
              d="M35 48q18 0 35 10 17-10 35-10l-4 27q-14 0-31 8-17-8-31-8z"
              fill="var(--bg-surface)"
            />
            <path
              d="M70 58v24M44 58l16 5m-15 2 10 3m26-5 15-5m-15 12 11-4"
              strokeLinecap="round"
              opacity=".5"
            />
            <path
              d="M35 59c12-1 12 13 2 13s-12-12-2-13M105 59c-12-1-12 13-2 13s12-12 2-13"
              fill="var(--accent)"
            />
          </g>
        </svg>
      </div>
      <h2>
        {temporary
          ? 'Temporary chat'
          : local
            ? 'What’s on your study plan?'
            : 'What are we studying today?'}
      </h2>
      {temporary && <p>This conversation won’t appear in your history.</p>}
    </div>
  );
}

const icons = {
  file: Upload,
  quiz: BookOpen,
  note: FileText,
  schedule: CalendarClock,
  chat: MessageSquare,
  plan: Sparkles,
};
type Suggestion = {
  id: string;
  title: string;
  kind: keyof typeof icons;
  source: 'generic' | 'activity';
};
export function Suggestions<T extends Suggestion>({
  items,
  shortcuts,
  choose,
  disabled,
  extra,
}: {
  items: T[];
  shortcuts: { title: string; icon: LucideIcon; onClick: () => void }[];
  choose: (item: T) => void;
  disabled: boolean;
  extra?: ReactNode;
}) {
  const activity = items.filter((i) => i.source === 'activity');
  return (
    <section className="flow-suggestions" aria-label="Study suggestions">
      <div className="flow-shortcuts">
        {[
          ...items
            .filter((i) => i.source === 'generic')
            .map((item) => ({
              title:
                item.kind === 'file'
                  ? 'Study a document'
                  : item.kind === 'plan'
                    ? 'Plan my week'
                    : item.title,
              icon: icons[item.kind],
              onClick: () => choose(item),
            })),
          ...shortcuts,
        ].map(({ title, icon: Icon, onClick }) => (
          <Button
            type="button"
            key={title}
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={onClick}
          >
            <Icon />
            {title}
          </Button>
        ))}
      </div>
      {activity.length > 0 && (
        <div className="flow-recent">
          <h3>From your activity</h3>
          {activity.map((item) => {
            const Icon = icons[item.kind];
            return (
              <button type="button" key={item.id} disabled={disabled} onClick={() => choose(item)}>
                <Icon size={16} />
                <span>{item.title}</span>
                <ArrowUpRight size={16} />
              </button>
            );
          })}
        </div>
      )}
      {extra}
    </section>
  );
}
