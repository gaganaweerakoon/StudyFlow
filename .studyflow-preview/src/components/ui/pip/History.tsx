import { useRef, useState } from 'react';
import { Check, Ellipsis, MessageSquareText, Pencil, Search, Trash2, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../popover';

type Thread = { id: string; title: string; turns: number };
type Props = {
  threads: Thread[];
  active: string;
  disabled: boolean;
  query: string;
  search: (query: string) => void;
  select: (id: string) => void;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  close: () => void;
};

function ThreadRow({
  thread,
  active,
  select,
  rename,
  remove,
  disabled,
}: Pick<Props, 'active' | 'select' | 'rename' | 'remove' | 'disabled'> & { thread: Thread }) {
  const { title, id, turns } = thread;
  const [mode, setMode] = useState<'rename' | 'remove' | 'menu'>();
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    setMode(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return (
    <li
      data-active={active === id}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && mode && !e.nativeEvent.isComposing) {
          e.stopPropagation();
          cancel();
        }
      }}
    >
      {mode === 'rename' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get('title')).trim();
            if (name && !disabled) {
              rename(id, name);
              cancel();
            }
          }}
        >
          <input
            name="title"
            autoFocus
            required
            pattern=".*\S.*"
            defaultValue={title}
            aria-label="Rename conversation"
            onFocus={(e) => e.target.select()}
          />
          <button className="pip-icon" disabled={disabled} aria-label="Save name">
            <Check size={16} />
          </button>
          <button type="button" className="pip-icon" onClick={cancel} aria-label="Cancel rename">
            <X size={16} />
          </button>
        </form>
      ) : mode === 'remove' ? (
        <div className="flow-confirm">
          <span>Delete chat?</span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              remove(id);
              setMode(undefined);
            }}
          >
            Delete
          </button>
          <button type="button" autoFocus onClick={cancel}>
            Cancel
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="pip-history-thread"
            disabled={disabled}
            title={title}
            aria-current={active === id ? true : undefined}
            onClick={() => select(id)}
          >
            <MessageSquareText size={15} aria-hidden />
            <span className="pip-history-title">{title}</span>
            <span className="sr-only">
              {turns} {turns === 1 ? 'turn' : 'turns'}
            </span>
          </button>
          {turns > 0 && (
            <Popover
              open={mode === 'menu'}
              onOpenChange={(open) => setMode(open ? 'menu' : undefined)}
            >
              <PopoverTrigger asChild>
                <button
                  ref={trigger}
                  type="button"
                  className="pip-icon"
                  disabled={disabled}
                  title="Chat actions"
                  aria-label={'Actions for ' + title}
                >
                  <Ellipsis size={17} />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="flow-menu"
                collisionPadding={10}
                aria-label="Chat actions"
              >
                <button onClick={() => setMode('rename')}>
                  <Pencil size={16} />
                  Rename
                </button>
                <button onClick={() => setMode('remove')}>
                  <Trash2 size={16} />
                  Delete
                </button>
              </PopoverContent>
            </Popover>
          )}
        </>
      )}
    </li>
  );
}

export function History({ threads, query, search, close, ...props }: Props) {
  const groups = query.trim()
    ? [['Search results', threads] as const]
    : [
        ['Current', threads.filter((t) => t.id === props.active)] as const,
        ['Recent', threads.filter((t) => t.id !== props.active).slice(0, 5)] as const,
        ['Earlier', threads.filter((t) => t.id !== props.active).slice(5)] as const,
      ];
  return (
    <aside
      className="pip-history"
      aria-label="Chat history"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          if (query) search('');
          else close();
        }
      }}
    >
      <header>
        <strong>Chat history</strong>
        <button type="button" className="pip-icon" onClick={close} aria-label="Close chat history">
          <X size={16} />
        </button>
      </header>
      <label className="pip-history-search">
        <Search size={16} />
        <input
          type="search"
          autoFocus
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="Search chats"
          aria-label="Search conversations"
        />
      </label>
      <div className="flow-history-scroll">
        {!threads.length && (
          <p role="status">{query ? 'No matching conversations' : 'No saved conversations yet'}</p>
        )}
        {groups.map(
          ([name, rows]) =>
            rows.length > 0 && (
              <section key={name}>
                <h3>{name}</h3>
                <ul className="pip-history-list">
                  {rows.map((t) => (
                    <ThreadRow {...props} key={t.id} thread={t} />
                  ))}
                </ul>
              </section>
            ),
        )}
      </div>
    </aside>
  );
}
