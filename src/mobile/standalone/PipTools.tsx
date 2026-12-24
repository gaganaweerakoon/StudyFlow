import { useRef } from 'react';
import {
  ChevronRight,
  History,
  MessageCircle,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import type { Data } from './model';
import { List } from './shared';

export function PipTools({
  chats,
  current,
  open,
  remove,
}: {
  chats: Data['chats'];
  current?: string;
  open: (id?: string) => void;
  remove: () => void;
}) {
  const sheet = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="sf-icon"
        aria-label="Chat history"
        title="Chat history"
        onClick={() => sheet.current?.showModal()}
      >
        <History />
      </button>
      <button
        className="sf-icon"
        aria-label="New conversation"
        title="New conversation"
        onClick={() => open()}
      >
        <SquarePen />
      </button>
      <dialog
        className="phone-sheet pip-chats"
        ref={sheet}
        aria-label="Chat history"
      >
        <header>
          <h2>Chat history</h2>
          <button
            className="sf-icon"
            aria-label="Close history"
            onClick={() => sheet.current?.close()}
          >
            <X />
          </button>
        </header>
        <List
          items={chats}
          empty="Your conversations will appear here."
          render={(c) => (
            <Button
              key={c.id}
              variant="ghost"
              className="pip-chat-link"
              aria-current={c.id === current ? 'page' : undefined}
              onClick={() => {
                sheet.current?.close();
                open(c.id);
              }}
            >
              <MessageCircle />
              <span>{c.title}</span>
              <ChevronRight />
            </Button>
          )}
        />
        {current && chats.some((c) => c.id === current) && (
          <button
            className="danger"
            onClick={() => {
              if (confirm('Delete this conversation?')) {
                sheet.current?.close();
                remove();
              }
            }}
          >
            <Trash2 size={16} />
            Delete conversation
          </button>
        )}
      </dialog>
    </>
  );
}
