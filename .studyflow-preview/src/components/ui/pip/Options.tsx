import { useRef, useState, type ReactNode } from 'react';
import {
  Ellipsis,
  Layers,
  PanelRight,
  Settings2,
  Check,
  Maximize2,
  X,
  FileText,
} from 'lucide-react';
import { Button } from '../button';
import { Popover, PopoverContent, PopoverTrigger } from '../popover';

export function ChatOptions({
  workspace,
  visual,
  extra,
  onSettings,
}: {
  workspace?: { enabled: boolean; toggle: () => void };
  visual?: { enabled: boolean; toggle: () => void };
  extra?: ReactNode;
  onSettings?: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (!workspace && !visual && !onSettings && !extra) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title="Chat options"
          aria-label="Chat options"
        >
          <Ellipsis />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={10}
        className="flow-menu"
        aria-label="Chat options"
      >
        {workspace && (
          <button
            type="button"
            aria-label="Workspace access"
            aria-pressed={workspace.enabled}
            onClick={workspace.toggle}
          >
            <Layers size={16} />
            Workspace access {workspace.enabled && <Check size={15} />}
          </button>
        )}
        {visual && (
          <button
            type="button"
            aria-label="Toggle visual window"
            aria-pressed={visual.enabled}
            onClick={() => {
              setOpen(false);
              visual.toggle();
            }}
          >
            <PanelRight size={16} />
            Visual window {visual.enabled && <Check size={15} />}
          </button>
        )}
        <div onClick={() => setOpen(false)}>{extra}</div>
        {onSettings && (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onSettings();
            }}
          >
            <Settings2 size={16} />
            AI settings
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function AttachmentPreview({
  name,
  src,
  text,
}: {
  name: string;
  src?: string;
  text?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = src ? 'Image preview' : 'Text preview';
  return (
    <>
      <button
        type="button"
        className="pip-preview-trigger"
        aria-haspopup="dialog"
        aria-label={'Preview ' + name}
        title={title}
        onClick={() => dialog.current?.showModal()}
      >
        {src ? (
          <img alt="" src={src} className="pip-attachment-thumb" />
        ) : (
          <span className="flow-paper" aria-hidden="true">
            <FileText size={26} strokeWidth={1.5} />
          </span>
        )}
        <Maximize2 size={14} aria-hidden />
      </button>
      <dialog
        ref={dialog}
        className="pip-image-preview"
        aria-label={title}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.stopPropagation();
        }}
      >
        <header>
          <strong>{name}</strong>
          <button
            type="button"
            className="pip-icon"
            aria-label="Close preview"
            onClick={() => dialog.current?.close()}
          >
            <X size={17} />
          </button>
        </header>
        {src ? <img src={src} alt={name} /> : <pre dir="auto">{text}</pre>}
      </dialog>
    </>
  );
}
