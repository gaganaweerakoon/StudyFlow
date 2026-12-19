import { Portrait } from '../portrait/Portrait';
import { readProfile, type PipProfile } from '../portrait/profile';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Presentation,
} from 'lucide-react';
import { PipGear } from '../../achievements/Artwork';
import { useApp } from '../../context/AppContext';
import type { ChatMessage, useAssistant } from '../AssistantContext';
import type { PipAttachment } from '../documentAttachments';
import { normalizeChannelToken } from '../mentions';
import { isDestructiveEdit, reviewSelection } from '../reviewPolicy';
import type { WorkspaceEdit } from '../workspaceEdit';

export function PetFace({
  mood = 'ready',
  preview,
  profile,
}: {
  mood?: 'ready' | 'working' | 'focus' | 'break';
  preview?: string[];
  profile?: PipProfile;
}) {
  const { preferences, cabinet } = useApp();
  const face = profile ?? readProfile(preferences.pipProfile);
  return (
    <span
      className="pip-pet"
      data-mood={mood}
      data-motion={preferences.reducedMotion ? 'off' : undefined}
      aria-hidden="true"
    >
      {face.icon === 'pip' && <>
        <span className="pip-ear pip-ear-left" />
        <span className="pip-ear pip-ear-right" />
      </>}
      <span className={face.icon === 'pip' ? 'pip-face' : 'pip-face pip-portrait'}>
        {face.icon === 'pip' ? <>
          <span className="pip-eyes"><i /><i /></span>
          <span className="pip-beak" />
        </> : <Portrait profile={face} />}
        <PipGear items={preview ?? cabinet?.display.equipped ?? []} />
      </span>
    </span>
  );
}

export function getSafePhotoUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

export function computeInitials(name?: string | null): string {
  const clean = (name ?? '').trim();
  if (!clean) return 'U';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase() || 'U';
}

export function UserChatAvatar({
  photoUrl,
  displayName,
}: {
  photoUrl: string | null;
  displayName: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photoUrl]);

  if (photoUrl && !imgFailed) {
    return (
      <span className="pip-avatar pip-avatar-user" title={displayName}>
        <img
          src={photoUrl}
          alt={displayName}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      className="pip-avatar pip-avatar-user pip-avatar-initials"
      title={displayName}
      aria-label={displayName}
    >
      {computeInitials(displayName)}
    </span>
  );
}

export function PipChatAvatar({ working = false }: { working?: boolean }) {
  return (
    <span className="pip-avatar pip-avatar-assistant" aria-hidden="true">
      <span className="pip-avatar-pet-scale">
        <PetFace mood={working ? 'working' : 'ready'} />
      </span>
    </span>
  );
}

export function AttachmentKindIcon({
  kind,
  className = 'w-4 h-4',
}: {
  kind: PipAttachment['kind'];
  className?: string;
}) {
  switch (kind) {
    case 'image':
      return <ImageIcon className={className} />;
    case 'slide':
      return <Presentation className={className} />;
    case 'sheet':
      return <FileSpreadsheet className={className} />;
    case 'code':
      return <FileCode2 className={className} />;
    default:
      return <FileText className={className} />;
  }
}

export function renderHighlightedUserText(
  text: string,
  sentMentions?: ChatMessage['sentMentions'],
): ReactNode {
  if (!text) return text;
  const knownAt = [sentMentions?.subjectName, sentMentions?.unitTitle, sentMentions?.chapterTitle]
    .filter((v): v is string => Boolean(v && v.trim()))
    .sort((a, b) => b.length - a.length);
  const escapedKnown = knownAt.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const atBranch = escapedKnown.length
    ? `@(?:${escapedKnown.join('|')}|"[^"]+"|\\{[^}]+\\})`
    : '@(?:"[^"]+"|\\{[^}]+\\})';
  const tokenRe = new RegExp(`(^|[\\s([{"'])(#[a-z0-9_-]+|${atBranch})(?=$|[\\s.,!?;:)\\]}"'])`, 'gi');

  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  for (const match of text.matchAll(tokenRe)) {
    const start = match.index ?? 0;
    const prefix = match[1] ?? '';
    const token = match[2] ?? '';
    if (!token) continue;
    const isChannel = token.startsWith('#') && Boolean(normalizeChannelToken(token));
    const isAt = token.startsWith('@');
    if (!isChannel && !isAt) continue;

    const tokenStart = start + prefix.length;
    if (tokenStart > lastIndex) {
      parts.push(text.slice(lastIndex, tokenStart));
    }
    parts.push(
      <span
        key={`tag-${key++}`}
        title={isAt ? token : undefined}
        className={`pip-inline-tag ${isChannel ? 'pip-inline-tag-channel' : 'pip-inline-tag-subject'}`}
      >
        {token}
      </span>,
    );
    lastIndex = tokenStart + token.length;
  }
  if (parts.length === 0) return text;
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

export const DOC_QUICK_ACTIONS = [
  {
    label: 'Summarize key points',
    prompt: 'Summarize the key concepts, main definitions, and essential takeaways from the attached document(s).',
  },
  {
    label: 'Make flashcards',
    prompt: 'Create 8 high-yield study flashcards from the attached document(s) and save them into a flashcard deck in StudyFlow.',
  },
  {
    label: 'Create practice quiz',
    prompt: 'Generate a 6-question multiple-choice practice test from the attached document(s) and add it to StudyFlow.',
  },
  {
    label: 'Save as note',
    prompt: 'Turn the attached document(s) into a clean, well-structured StudyFlow Markdown note with tables and formulas.',
  },
];

export function PendingReviewCard({
  message,
  pending,
  busy,
  onApprove,
  onCancel,
}: {
  message: ChatMessage;
  pending: WorkspaceEdit[];
  busy: boolean;
  onApprove: (selection?: Record<number, string[] | boolean>) => void;
  onCancel: () => void;
}) {
  const isDestructive = pending.some(isDestructiveEdit);
  const hasDelete = pending.some((item) => item.action.startsWith('delete_'));
  const isApproval =
    pending.some((item) => item.reviewKind === 'approval' || Boolean(item.reviewItems?.length)) ||
    pending.length >= 2;
  const [selection, setSelection] = useState<Record<number, string[] | boolean>>(() =>
    reviewSelection(pending),
  );

  const totalItems = useMemo(
    () => pending.reduce((sum, edit) => sum + (edit.reviewItems?.length || 1), 0),
    [pending],
  );

  const selectedCount = useMemo(() => {
    let count = 0;
    pending.forEach((edit, idx) => {
      const val = selection[idx];
      if (edit.reviewItems?.length) {
        count += Array.isArray(val) ? val.length : 0;
      } else if (val !== false) {
        count += 1;
      }
    });
    return count;
  }, [pending, selection]);

  function setAll(checked: boolean) {
    setSelection(reviewSelection(pending, checked));
  }

  function toggleTopLevel(idx: number) {
    setSelection((prev) => ({ ...prev, [idx]: prev[idx] === false }));
  }

  function toggleSubItem(editIdx: number, itemId: string) {
    setSelection((prev) => {
      const current = Array.isArray(prev[editIdx]) ? (prev[editIdx] as string[]) : [];
      const exists = current.includes(itemId);
      return {
        ...prev,
        [editIdx]: exists ? current.filter((id) => id !== itemId) : [...current, itemId],
      };
    });
  }

  if (isApproval) {
    return (
      <div
        className="pip-confirm-card pip-confirm-card-approval"
        role="region"
        aria-label="Review and approve proposed changes"
      >
        <div className="pip-confirm-head">
          <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-[var(--accent)]" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="pip-confirm-title">
              {isDestructive ? 'Review additions and sensitive changes' : 'Review & approve changes'}
            </div>
            <div className="pip-confirm-subtitle">
              {isDestructive
                ? 'Sensitive changes start unchecked and require explicit selection. Select all only selects non-destructive items.'
                : 'Nothing has changed yet. Uncheck any items you want to skip before approving.'}
            </div>
          </div>
        </div>

        <div className="pip-review-select-bar">
          <span className="tabular-nums">
            {selectedCount} of {totalItems} selected
          </span>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setAll(true)}>
              {isDestructive ? 'Select safe items' : 'Select all'}
            </button>
            <button type="button" onClick={() => setAll(false)}>
              Clear
            </button>
          </div>
        </div>

        <div className="pip-review-checklist">
          {pending.map((edit, editIdx) => {
            if (edit.reviewItems?.length) {
              const checkedIds = new Set(
                Array.isArray(selection[editIdx]) ? (selection[editIdx] as string[]) : [],
              );
              return (
                <div key={`${message.id}-${editIdx}`} className="grid gap-1.5">
                  <div className="text-[11.5px] font-semibold text-[var(--text-secondary)] px-0.5">
                    {edit.title}
                  </div>
                  {edit.reviewItems.map((item) => (
                    <label key={item.id} className="pip-review-item">
                      <input
                        type="checkbox"
                        checked={checkedIds.has(item.id)}
                        onChange={() => toggleSubItem(editIdx, item.id)}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="pip-review-item-label">{item.label}</div>
                        {item.meta && <div className="pip-review-item-meta">{item.meta}</div>}
                      </div>
                    </label>
                  ))}
                </div>
              );
            }

            const checked = selection[editIdx] !== false;
            return (
              <label key={`${message.id}-${editIdx}`} className="pip-review-item">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleTopLevel(editIdx)}
                />
                <div className="min-w-0 flex-1">
                  <div className="pip-review-item-label">
                    {isDestructiveEdit(edit) ? 'Sensitive: ' : ''}
                    {edit.title}
                  </div>
                  {edit.details?.length ? (
                    <div className="pip-review-item-meta">{edit.details.slice(0, 3).join(' · ')}</div>
                  ) : null}
                </div>
              </label>
            );
          })}
        </div>

        <div className="pip-confirm-actions">
          <button
            type="button"
            className="pip-confirm-apply whitespace-nowrap"
            disabled={busy || selectedCount === 0}
            onClick={() => onApprove(selection)}
          >
            {isDestructive && pending.some((edit, i) => isDestructiveEdit(edit) && selection[i] === true)
              ? 'Confirm sensitive & apply selected'
              : 'Approve Selected'}{' '}
            ({selectedCount})
          </button>
          <button
            type="button"
            className="pip-confirm-cancel whitespace-nowrap"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`pip-confirm-card${isDestructive ? ' pip-confirm-card-destructive' : ''}`}
      role="region"
      aria-label={isDestructive ? 'Confirm destructive action' : 'Confirm workspace change'}
    >
      <div className="pip-confirm-head">
        {isDestructive && (
          <AlertTriangle
            size={15}
            className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0">
          <div className="pip-confirm-title">
            {hasDelete
              ? 'Confirm deletion'
              : isDestructive
                ? 'Confirm sensitive change'
                : 'Confirm workspace change'}
          </div>
          <div className="pip-confirm-subtitle">
            {isDestructive
              ? 'Nothing has been removed or changed yet. Review before proceeding.'
              : 'Review these workspace updates before applying.'}
          </div>
        </div>
      </div>
      <ul className="pip-confirm-list">
        {pending.map((item, idx) => (
          <li key={idx}>
            <span>{item.title}</span>
            {Boolean(item.details?.length) && (
              <ul
                className="pip-confirm-details"
                {...(item.commitCompletedTaskReview && item.details!.length > 8
                  ? {
                      tabIndex: 0,
                      'aria-label': 'All reviewed completed tasks',
                      style: { maxHeight: '12rem', overflowY: 'auto' },
                    }
                  : {})}
              >
                {(item.commitCompletedTaskReview ? item.details! : item.details!.slice(0, 8)).map(
                  (detail, detailIdx) => (
                    <li key={detailIdx}>{detail}</li>
                  ),
                )}
                {!item.commitCompletedTaskReview && item.details!.length > 8 && (
                  <li className="pip-confirm-more">
                    +{item.details!.length - 8} more item
                    {item.details!.length - 8 === 1 ? '' : 's'}
                  </li>
                )}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <div className="pip-confirm-actions">
        <button
          type="button"
          className={`pip-confirm-apply${isDestructive ? ' pip-confirm-apply-destructive' : ''}`}
          disabled={busy}
          onClick={() => onApprove()}
        >
          {hasDelete ? 'Confirm & Delete' : 'Confirm & Apply'}
          {pending.length > 1 ? ` (${pending.length})` : ''}
        </button>
        <button type="button" className="pip-confirm-cancel" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function pipState(
  assistant: Pick<ReturnType<typeof useAssistant>, 'available' | 'keyStorage' | 'online' | 'geminiHealth'>,
  configured: boolean,
): [string, string] {
  if (!assistant.available)
    return ['Pip unavailable', 'Restart the Windows app to reconnect Pip. Your planner is available locally.'];
  if (assistant.keyStorage === 'loading')
    return ['Checking key…', 'Checking this PC for a saved Gemini API key.'];
  if (!configured)
    return ['Set up Gemini', 'Your planner works offline. For online replies, add a Gemini API key in AI & Usage.'];
  if (!assistant.online)
    return ['No network', 'Your planner and notes still work. Reconnect to use Gemini.'];
  if (assistant.geminiHealth === 'failed')
    return ['Request failed', 'Check your connection, key and usage limits in AI & Usage, then retry.'];
  if (assistant.geminiHealth === 'responded')
    return ['Gemini replied', 'Your last Gemini request succeeded.'];
  return ['Key configured', 'Pip uses Gemini online. Attach study material or choose a suggestion below.'];
}
