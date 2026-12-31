import { useState } from 'react';
import {
  DraftInput,
  MessageBubble,
  SendControl,
  ExecutionActivity,
  type ActivityStep,
} from './Conversation';

export const steps = [
  { id: '1', state: 'done', label: 'Read the selected page' },
  { id: '2', state: 'running', label: 'Preparing an explanation' },
] as const satisfies readonly ActivityStep[];

// Disconnected visual fixture for the second webview. No IPC or workspace dependencies.
export function CompactConversation() {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  return (
    <div style={{ maxWidth: 340, display: 'grid', gap: 12 }}>
      <MessageBubble side="user" label="You">
        How does inertia work?
      </MessageBubble>
      <MessageBubble side="assistant" label="Pip" at={1700000000000}>
        {busy ? (
          <ExecutionActivity steps={steps} />
        ) : (
          'An object keeps its velocity unless a net force acts on it.'
        )}
      </MessageBubble>
      <DraftInput
        aria-label="Message Pip"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <SendControl
        busy={busy}
        disabled={!draft.trim()}
        onSend={() => setBusy(true)}
        onStop={() => setBusy(false)}
      />
    </div>
  );
}
