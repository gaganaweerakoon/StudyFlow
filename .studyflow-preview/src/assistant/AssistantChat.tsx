import { ChatBubble, BubbleHeader, ScheduleReply } from './ChatBubble';
import { SquareSlash } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '../components/ui/popover';
import { ChartNoAxesCombined, ListChecks, CircleHelp, Settings2 as SetupIcon } from 'lucide-react';
import { Button } from '../components/ui/button';
import { readProfile } from './portrait/profile';
import { memoryFields } from './studyPreferences';
import { ProgressCard } from './ProgressCard';
import { matchesSyllabusScope } from '../utils/syllabusHierarchy';
import { localRead, commandResultLines, commands, isLocalCommand, parseCommand, resolveCommandScope, type CommandLink } from './commands';
import {
  buildCanonicalCommandInput,
  buildComposerPopover,
  composerAllowsChildScope,
  getWorkspaceChannelDef,
  normalizeChannelToken,
  removeMentionTokenFromText,
  resolveInlineMentions,
  type ChannelCountsSummary,
  type PopoverItem,
  type WorkspaceChannelId,
} from './mentions';
import { localDay } from '../domain/dateTime';
import { getEditionCapabilities } from '../domain/capabilities';
import { todayIntent } from './today/today';
import { LocalAgenda } from './localCompanion/LocalPip';
import { TodayPanel } from './today/TodayPanel';
import { RecoveryButton } from './recovery/Recovery';
import { replyBubbles } from './replyBubbles';
import { flushSync } from 'react-dom';
import { canRegenerateMessage } from './regeneration';
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  AtSign,
  BookOpen,
  BookMarked,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Hash,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Paperclip,
  Pencil,
  Plus,
  Presentation,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { isImeComposingEvent } from './pipComposerLogic';
import { useApp } from '../context/AppContext';
import { useAuth } from '../firebase/AuthContext';
import { useAssistant, type ChatMessage, type Conversation } from './AssistantContext';
import type { WorkspaceEdit } from './workspaceEdit';
import {
  formatAttachmentMeta,
  PIP_ACCEPTED_FILE_TYPES,
  preparePipAttachment,
  type PipAttachment,
} from './documentAttachments';
import { CHAT_LIMITS, GEMINI_CHAT_MODELS, isModelId } from './protocol';
import { CompanionInbox } from './CompanionInbox';
import { InteractiveValuesContext, InteractiveWidget } from './InteractiveWidget';
import type { ControlValues } from './interactiveSchema';
import { AssistantDiagram } from './AssistantDiagram';
import {
  extractConversationVisuals,
  readVisualWindowAutoOpen,
  writeVisualWindowAutoOpen,
  type PipVisualArtifact,
} from './visualPanel';
import type { ActivityStarterItem, StarterKind } from './starterSuggestions';
import {
  AttachmentKindIcon,
  DOC_QUICK_ACTIONS,
  getSafePhotoUrl,
  PendingReviewCard,
  PetFace,
  PipChatAvatar,
  pipState,
  renderHighlightedUserText,
  UserChatAvatar,
} from './components/PipChatPrimitives';
import './assistant.css';
import './chat.css';
import { Clock3, Ellipsis, CalendarSync, MessageSquarePlus, MessagesSquare, SlidersHorizontal } from 'lucide-react';
import { PhoneIntro } from '../components/shell/PhoneIntro';
import { PhoneSheet } from '../components/shell/PhoneNavigation';
import { usePhone } from '../components/shell/usePhone';
import { PhoneStart } from './PhoneStart';
import './phone.css';

export { PetFace, pipState };

// Derive a meaningful label for saved local threads without renaming a user's chats.
function displayTitle(chat:Conversation) {
  if(chat.title!=='New chat'||chat.titleSource==='manual'||chat.titleSource==='ai')return chat.title;
  const command=chat.messages[1]?.readScope?.name;
  const labels:Partial<Record<keyof typeof commands,string>>={
    agenda:'Study agenda',due:'Upcoming deadlines',tasks:'Task list',example:'Motion under constant acceleration',
    progress:'Study progress',syllabus:'Syllabus',help:'Pip commands',find:'Workspace search',
  };
  return command?labels[command]??chat.title:chat.title;
}

const AssistantMarkdown = lazy(() => import('./AssistantMarkdown'));

const StudyTools = lazy(() => import('./learning/StudyTools'));

export function AssistantChat({ onClose }: { onClose?: () => void }) {
  const floating = !!onClose;
  const phone = usePhone() && !floating;
  const [menu, setMenu] = useState<'tools'|'settings'>();
  const closeMenu = () => setMenu(undefined);
  const [studyOpen, setStudyOpen] = useState<{ chat: string; reply?: string }>();
  const app = useApp();
  const { user, cloudProfile } = useAuth();
  const assistant = useAssistant();

  const [historyOpen, setHistoryOpen] = useState(() => !floating && !window.matchMedia("(max-width: 760px)").matches && assistant.conversations.length > 1);
  const [historyQuery, setHistoryQuery] = useState('');
  const [processingLabel, setProcessingLabel] = useState('');
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState('');
  const [savedNoteMsgId, setSavedNoteMsgId] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageDraft, setEditingMessageDraft] = useState('');
  const [editingMessageReason, setEditingMessageReason] = useState('');
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [autoOpenVisualWindow, setAutoOpenVisualWindow] = useState<boolean>(() =>
    readVisualWindowAutoOpen(),
  );
  const [visualPanelOpen, setVisualPanelOpen] = useState(false);
  const [activeVisualId, setActiveVisualId] = useState<string | null>(null);
  const [inlineVisualIds, setInlineVisualIds] = useState<Set<string>>(() => new Set());
  const [visualValues, setVisualValues] = useState<Record<string, ControlValues>>({});
  const [editingFailedId, setEditingFailedId] = useState<string | null>(null);
  const [editingFailedText, setEditingFailedText] = useState('');
  const sharedVisualValues = useMemo(
    () => ({ values: visualValues, setValues: setVisualValues }),
    [visualValues],
  );

  const picker = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const pickerListId = useId();
  const pickerOptionId = (key: string) =>
    pickerListId + '-' + Array.from(key, char => char.codePointAt(0)!.toString(16)).join('-');
  const follow = useRef(true);
  const fileRequest = useRef(0);
  const dragDepth = useRef(0);
  const knownVisualsRef = useRef<{ chatId: string; ids: Set<string> }>({
    chatId: '',
    ids: new Set(),
  });

  const configured = assistant.configured.includes(assistant.settings.provider);
  const editionCaps = getEditionCapabilities();
  const [pipStatus, pipGuidance] = pipState(assistant, configured);
  const processing = Boolean(processingLabel);
  const hasAttachments = assistant.attachments.length > 0;
  const hasDocuments = assistant.attachments.some((item) => item.kind !== 'image');
  const hasImage = assistant.attachments.some((item) => item.kind === 'image');

  const userPhotoUrl = useMemo(
    () =>
      getSafePhotoUrl(
        user?.photoURL || cloudProfile?.photoURL || app.preferences.googleAccount?.photoURL,
      ),
    [user?.photoURL, cloudProfile?.photoURL, app.preferences.googleAccount?.photoURL],
  );
  const userDisplayName =
    user?.displayName ||
    cloudProfile?.displayName ||
    app.preferences.googleAccount?.name ||
    app.preferences.name ||
    'You';

  const activeFailedAttempts = useMemo(
    () => assistant.failedAttempts.filter((item) => item.conversationId === assistant.activeId),
    [assistant.failedAttempts, assistant.activeId],
  );

  const filteredConversations = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return assistant.conversations;
    return assistant.conversations.filter(
      (chat) =>
        displayTitle(chat).toLowerCase().includes(q) ||
        chat.messages.some((m) => m.text.toLowerCase().includes(q)),
    );
  }, [assistant.conversations, historyQuery]);

  const conversationVisuals = useMemo(
    () => extractConversationVisuals(assistant.active.messages),
    [assistant.active.messages],
  );

  const activeVisualIndex = useMemo(() => {
    if (!conversationVisuals.length) return -1;
    if (!activeVisualId) return conversationVisuals.length - 1;
    const idx = conversationVisuals.findIndex((item) => item.id === activeVisualId);
    return idx >= 0 ? idx : conversationVisuals.length - 1;
  }, [conversationVisuals, activeVisualId]);

  const activeVisual = activeVisualIndex >= 0 ? conversationVisuals[activeVisualIndex] : null;

  useEffect(() => {
    if (floating) return;
    const currentChatId = assistant.activeId;
    const idsNow = conversationVisuals.map((item) => item.id);

    if (knownVisualsRef.current.chatId !== currentChatId) {
      knownVisualsRef.current = { chatId: currentChatId, ids: new Set(idsNow) };
      setInlineVisualIds(new Set());
      if (conversationVisuals.length > 0) {
        const latest = conversationVisuals[conversationVisuals.length - 1];
        setActiveVisualId(latest.id);
        if (autoOpenVisualWindow) {
          setVisualPanelOpen(true);
          if (typeof window !== 'undefined' && window.innerWidth < 1340) {
            setHistoryOpen(false);
          }
        }
      } else {
        setActiveVisualId(null);
      }
      return;
    }

    const newlyAdded = conversationVisuals.filter(
      (item) => !knownVisualsRef.current.ids.has(item.id),
    );
    if (newlyAdded.length > 0) {
      for (const item of newlyAdded) {
        knownVisualsRef.current.ids.add(item.id);
      }
      const newest = newlyAdded[newlyAdded.length - 1];
      if (autoOpenVisualWindow || visualPanelOpen) {
        setActiveVisualId(newest.id);
        setVisualPanelOpen(true);
        if (typeof window !== 'undefined' && window.innerWidth < 1340) {
          setHistoryOpen(false);
        }
      }
    } else if (activeVisualId && !idsNow.includes(activeVisualId)) {
      setActiveVisualId(conversationVisuals[conversationVisuals.length - 1]?.id ?? null);
    }
  }, [assistant.activeId, conversationVisuals, autoOpenVisualWindow, floating, visualPanelOpen, activeVisualId]);

  function toggleAutoOpenVisualWindow() {
    setAutoOpenVisualWindow((prev) => {
      const next = !prev;
      writeVisualWindowAutoOpen(next);
      return next;
    });
  }

  function handleOpenVisualInPanel(visual: PipVisualArtifact) {
    if (floating) return;
    setInlineVisualIds((prev) => {
      if (!prev.has(visual.id)) return prev;
      const next = new Set(prev);
      next.delete(visual.id);
      return next;
    });
    setActiveVisualId(visual.id);
    setVisualPanelOpen(true);
    if (typeof window !== 'undefined' && window.innerWidth < 1340) {
      setHistoryOpen(false);
    }
  }

  function handleShowVisualInline(visualId: string) {
    setInlineVisualIds((prev) => {
      const next = new Set(prev);
      next.add(visualId);
      return next;
    });
  }

  function toggleVisualWindow() {
    if (floating) return;
    if (visualPanelOpen) {
      setVisualPanelOpen(false);
      return;
    }
    if (!activeVisualId && conversationVisuals.length > 0) {
      setActiveVisualId(conversationVisuals[conversationVisuals.length - 1].id);
    }
    setVisualPanelOpen(true);
    if (typeof window !== 'undefined' && window.innerWidth < 1340) {
      setHistoryOpen(false);
    }
  }

  useEffect(() => {
    if (scroller.current && follow.current) {
      scroller.current.scrollTop = assistant.active.messages.length ? scroller.current.scrollHeight : 0;
      setShowScrollBottom(false);
    }
  }, [assistant.active.messages, historyOpen]);

  useEffect(() => {
    follow.current = true;
    setEditingMessageId(null);
    setShowScrollBottom(false);
    if (scroller.current) scroller.current.scrollTop = assistant.active.messages.length ? scroller.current.scrollHeight : 0;
    fileRequest.current++;
    setProcessingLabel('');
    return () => {
      fileRequest.current++;
    };
  }, [assistant.activeId]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(''), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!savedNoteMsgId) return;
    const timer = window.setTimeout(() => setSavedNoteMsgId(''), 2200);
    return () => window.clearTimeout(timer);
  }, [savedNoteMsgId]);

  // Auto-resize composer textarea cleanly
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, floating ? 120 : 168)}px`;
  }, [assistant.draft, floating]);

  function scrollToBottom() {
    follow.current = true;
    setShowScrollBottom(false);
    scroller.current?.scrollTo({
      top: scroller.current.scrollHeight,
      behavior: app.preferences.reducedMotion ? 'auto' : 'smooth',
    });
  }

  async function attachFiles(fileList?: FileList | File[] | null) {
    if (!fileList || assistant.busy || !configured || !assistant.available) return;
    const files = Array.from(fileList).filter(Boolean);
    if (!files.length) return;

    const request = ++fileRequest.current;
    assistant.setNotice('');

    let existingDocs = assistant.attachments.filter((item) => item.kind !== 'image').length;
    const errors: string[] = [];

    for (const file of files) {
      if (request !== fileRequest.current) return;
      const isImg = file.type.startsWith('image/') || /\.(?:png|jpe?g|webp)$/i.test(file.name);
      if (!isImg && existingDocs >= CHAT_LIMITS.maxDocuments) {
        errors.push(`You can attach up to ${CHAT_LIMITS.maxDocuments} documents per message.`);
        break;
      }
      setProcessingLabel(`Preparing ${file.name}…`);
      try {
        const prepared = await preparePipAttachment(file, assistant.detail, (status) => {
          if (request === fileRequest.current) setProcessingLabel(status);
        });
        if (request !== fileRequest.current) return;
        assistant.addAttachment(prepared);
        if (prepared.kind !== 'image') existingDocs++;
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `Could not attach "${file.name}".`);
      }
    }

    if (request === fileRequest.current) {
      setProcessingLabel('');
      if (errors.length) assistant.setNotice(errors[0]);
      input.current?.focus();
    }
  }

  function handleDragEnter(event: DragEvent) {
    if (!configured || assistant.busy || !assistant.available) return;
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current++;
    setDragging(true);
  }

  function handleDragOver(event: DragEvent) {
    if (!configured || assistant.busy || !assistant.available) return;
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (!configured || assistant.busy || !assistant.available) return;
    void attachFiles(event.dataTransfer.files);
  }

  const [cursorIndex, setCursorIndex] = useState(0);
  const [forceSubjectPicker, setForceSubjectPicker] = useState(false);
  const [nextScope, setNextScope] = useState<{ mode: 'unit' | 'chapter'; caret: number; chatId: string }>();
  const [dismissedPopoverKey, setDismissedPopoverKey] = useState('');
  const [menuCursor, setMenuCursor] = useState({ key: '', index: 0 });

  const channelCounts = useMemo<ChannelCountsSummary>(() => {
    const today = localDay();
    return {
      tasks: app.tasks.filter((t) => t.status !== 'done').length,
      goals: app.goals.length,
      calendar: app.sessions.filter((s) => s.date >= today).length,
      exams: app.exams.length,
      notes: app.notes.length,
      flashcards: app.decks.length,
      practice: app.quizzes.length,
      focus: app.focusHistory.length + (app.focusTimer.running ? 1 : 0),
      syllabus: app.subjects.filter((s) => !s.archived).length,
    };
  }, [
    app.tasks,
    app.goals,
    app.sessions,
    app.exams,
    app.notes,
    app.decks,
    app.quizzes,
    app.focusHistory,
    app.focusTimer.running,
    app.subjects,
  ]);

  const canonicalDraft = useMemo(
    () =>
      buildCanonicalCommandInput(
        assistant.draft,
        app.subjects,
        assistant.draftMentions.pinnedMentions,
      ),
    [assistant.draft, app.subjects, assistant.draftMentions.pinnedMentions],
  );
  const draftCommand = parseCommand(canonicalDraft.canonicalPrompt);
  const draftScope = assistant.draftMentions.ambiguousSubjects
    ? undefined
    : draftCommand && (draftCommand.refs.length || !commands[draftCommand.name].scope
      ? resolveCommandScope(draftCommand, app.subjects)
      : assistant.draftMentions.inheritedScope ?? { scope: { subjectId: '' } });
  const nextPicker = nextScope && nextScope.chatId === assistant.active.id && nextScope.caret <= cursorIndex &&
    assistant.draft.trim() && !/[@#\n]/.test(assistant.draft.slice(nextScope.caret, cursorIndex))
    ? nextScope : undefined;
  const [browse,setBrowse]=useState(false);
  useEffect(()=>setBrowse(false),[assistant.draft,assistant.activeId,assistant.pipTab]);
  const popover = useMemo(
    () =>
      buildComposerPopover({
        draft: browse?'/':assistant.draft,
        cursorIndex:browse?1:cursorIndex,
        subjects: app.subjects,
        resolved: canonicalDraft.resolved,
        channelCounts,
        forceSubjectPicker,
        nextScope: nextPicker?.mode,
        nextScopeStart: nextPicker?.caret,
      }),
    [browse,assistant.draft, cursorIndex, app.subjects, canonicalDraft.resolved, channelCounts, forceSubjectPicker, nextPicker],
  );
  const popoverKey = popover ? `${popover.mode}:${popover.replaceStart}:${popover.query}` : '';
  const showPopover = Boolean(popover && dismissedPopoverKey !== popoverKey);
  useEffect(()=>{
    if (!showPopover) return;
    function close(e:PointerEvent){
      if(e.target instanceof Node && !popoverRef.current?.contains(e.target) && !input.current?.contains(e.target)
        && !(e.target instanceof Element && e.target.closest('.pip-trigger-btn'))){setDismissedPopoverKey(popoverKey);setBrowse(false)}
    }
    document.addEventListener('pointerdown',close);
    return ()=>document.removeEventListener('pointerdown',close);
  },[showPopover,popoverKey]);
  const activeMenuIndex =
    popover && popover.items.length > 0
      ? menuCursor.key === popoverKey
        ? Math.min(menuCursor.index, popover.items.length - 1)
        : 0
      : -1;

  useEffect(() => {
    if (!showPopover || activeMenuIndex < 0 || !popoverRef.current) return;
    const activeEl = popoverRef.current.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [showPopover, activeMenuIndex, popoverKey]);

  useEffect(() => {
    if (!assistant.draft.trim()) setForceSubjectPicker(false);
  }, [assistant.draft]);

  const sourceKey = draftCommand ? [assistant.active.id, draftCommand.name, ...draftCommand.refs].join('/') : '';
  const [chosenSource, setChosenSource] = useState({ key: '', id: '' });
  const sourceId = chosenSource.key === sourceKey ? chosenSource.id : '';
  const canChooseSource = draftCommand && (commands[draftCommand.name].kind === 'tutor' ||
    draftCommand.name === 'quiz' || draftCommand.name === 'flashcards') && draftScope?.error === undefined &&
    !assistant.draftMentions.dismissedChannels.includes('notes');
  const availableSources = canChooseSource && draftScope ? app.notes.filter(note =>
    matchesSyllabusScope(note, draftScope.subject, draftScope.scope)) : [];
  const sendDraft = () => assistant.send(false, undefined, canChooseSource && sourceId ? { sourceNoteId: sourceId } : undefined);

  const contextChips = (() => {
    const isLocalRead = Boolean(draftCommand && commands[draftCommand.name].kind === 'read');
    const visibleChannels: Array<{ id: WorkspaceChannelId; explicit: boolean }> = [
      ...assistant.draftMentions.explicitChannels.map((id) => ({ id, explicit: true })),
      ...(!isLocalRead
        ? assistant.draftMentions.autoChannels.map((id) => ({ id, explicit: false }))
        : []),
    ];
    const unavailableScope = assistant.draftMentions.unavailableRememberedScope;
    const isSkipped = assistant.draftMentions.scopeStatus === 'skipped';
    const hasScopeOrChannels = Boolean(
      assistant.draftMentions.subject ||
        assistant.draftMentions.unit ||
        assistant.draftMentions.inheritedScope ||
        assistant.draftMentions.skippedScope ||
        unavailableScope ||
        assistant.draftMentions.chapter ||
        assistant.draftMentions.ambiguousSubjects ||
        assistant.draftMentions.ambiguousChapters ||
        visibleChannels.length > 0,
    );
    if (!hasScopeOrChannels) return null;
    return (
      <div className="pip-mentions-bar" aria-label="Included workspace mentions and channels">
        {assistant.draftMentions.inheritedScope?.subject && (
          <span className="pip-mention-chip" title={assistant.draftMentions.inheritedScope.chapterPath}>
            <span className="pip-context-name">
              {assistant.draftMentions.inheritedScope.chapterPath ?? assistant.draftMentions.inheritedScope.subject.name}
            </span>
            <button
              type="button"
              className="pip-mention-chip-action"
              title="Skip conversation scope for this message"
              aria-label="Skip conversation scope for this message"
              onClick={() => assistant.draftMentions.skipConversationScope()}
            >
              Skip once
            </button>
            <button
              type="button"
              className="pip-mention-chip-action"
              title="Clear conversation scope for this chat"
              aria-label="Clear conversation scope"
              onClick={() => assistant.draftMentions.clearConversationScope()}
            >
              Clear
            </button>
          </span>
        )}

        {unavailableScope && !isSkipped && (
          <span className="pip-mention-chip pip-mention-chip-warn" title="Choose a current subject with @, skip once, or clear the remembered scope.">
            <span className="pip-context-name">Remembered scope unavailable</span>
            <button type="button" className="pip-mention-chip-action"
              aria-label="Skip conversation scope for this message"
              onClick={() => assistant.draftMentions.skipConversationScope()}>
              Skip once
            </button>
            <button type="button" className="pip-mention-chip-action" aria-label="Clear conversation scope"
              onClick={() => assistant.draftMentions.clearConversationScope()}>
              Clear
            </button>
          </span>
        )}

        {(assistant.draftMentions.skippedScope?.subject || (unavailableScope && isSkipped)) && (
          <span
            className="pip-mention-chip pip-mention-chip-auto"
            title={unavailableScope ? 'Skipping the unavailable scope for this message only' :
              `Skipping ${assistant.draftMentions.skippedScope?.chapterPath ?? assistant.draftMentions.skippedScope?.subject?.name} for this message only`}
          >
            <span className="pip-context-name">Scope skipped for this message</span>
            <button
              type="button"
              className="pip-mention-chip-action"
              aria-label="Restore conversation scope"
              onClick={() => assistant.draftMentions.restoreSkippedScope()}
            >
              Restore
            </button>
            <button
              type="button"
              className="pip-mention-chip-action"
              aria-label="Clear conversation scope"
              onClick={() => assistant.draftMentions.clearConversationScope()}
            >
              Clear
            </button>
          </span>
        )}

        {assistant.draftMentions.ambiguousSubjects && (
          <span className="pip-mention-chip pip-mention-chip-warn" title="Multiple subjects match this name or alias">
            <span>Pick subject for @{assistant.draftMentions.ambiguousSubjects.query}:</span>
            {assistant.draftMentions.ambiguousSubjects.options.slice(0, 4).map((sub) => (
              <button
                key={sub.id}
                type="button"
                className="pip-mention-disambiguate-btn"
                onClick={() => assistant.draftMentions.resolveAmbiguousSubject(sub)}
              >
                {sub.name}
              </button>
            ))}
          </span>
        )}

        {assistant.draftMentions.subject && (
          <span className="pip-mention-chip pip-mention-chip-subject">
            <span
              className="pip-popover-dot"
              style={{ background: assistant.draftMentions.subject.color || 'var(--accent)' }}
              aria-hidden="true"
            />
            <span className="pip-context-name">@{assistant.draftMentions.subject.name}</span>
            <button
              type="button"
              className="pip-mention-chip-x"
              title="Remove subject mention"
              aria-label={`Remove @${assistant.draftMentions.subject.name}`}
              onClick={() => assistant.draftMentions.removeSubjectMention()}
            >
              <X size={11} />
            </button>
          </span>
        )}

        {assistant.draftMentions.unit && (
          <span className="pip-mention-chip pip-mention-chip-subject" title={assistant.draftMentions.unit.title}>
            <span className="pip-context-name">@{assistant.draftMentions.unit.title}</span>
            <button type="button" className="pip-mention-chip-x"
              aria-label={`Remove @${assistant.draftMentions.unit.title}`}
              onClick={assistant.draftMentions.removeUnitMention}>
              <X size={11} />
            </button>
          </span>
        )}

        {assistant.draftMentions.chapter && (
          <span
            className="pip-mention-chip pip-mention-chip-subject"
            title={assistant.draftMentions.chapterPath}
          >
            <span className="pip-context-name">@{assistant.draftMentions.chapter.title}</span>
            <button
              type="button"
              className="pip-mention-chip-x"
              title="Remove chapter mention"
              aria-label={`Remove @${assistant.draftMentions.chapter.title}`}
              onClick={() => assistant.draftMentions.removeChapterMention()}
            >
              <X size={11} />
            </button>
          </span>
        )}

        {assistant.draftMentions.ambiguousChapters && (
          <span className="pip-mention-chip pip-mention-chip-warn" title="Multiple units share this chapter title">
            <span>Pick unit for @{assistant.draftMentions.ambiguousChapters.query}:</span>
            {assistant.draftMentions.ambiguousChapters.options.slice(0, 3).map((opt) => (
              <button
                key={opt.chapter.id}
                type="button"
                className="pip-mention-disambiguate-btn"
                onClick={() => {
                  const sub = assistant.draftMentions.subject;
                  if (!sub) return;
                  assistant.draftMentions.setPinnedMentions({
                    subject: { id: sub.id, label: sub.name },
                    chapter: {
                      id: opt.chapter.id,
                      subjectId: sub.id,
                      label: opt.chapter.title,
                      path: `${sub.name} / ${opt.label}`,
                    },
                  });
                }}
              >
                {opt.label}
              </button>
            ))}
          </span>
        )}

        {visibleChannels.map(({ id, explicit }) => {
          const def = getWorkspaceChannelDef(id);
          return (
            <span
              key={id}
              className={`pip-mention-chip pip-mention-chip-channel${
                explicit ? '' : ' pip-mention-chip-auto'
              }`}
              title={
                explicit
                  ? `${def.tag}: ${def.description}`
                  : `${def.tag} auto-included for your question: ${def.description}. Click × to exclude.`
              }
            >
              <span>{def.tag}</span>
              {!explicit && <span className="pip-chip-origin">auto</span>}
              <button
                type="button"
                className="pip-mention-chip-x"
                title={`Exclude ${def.tag} data`}
                aria-label={`Remove ${def.tag} from this request`}
                onClick={() => assistant.draftMentions.dismissChannel(id)}
              >
                <X size={11} />
              </button>
            </span>
          );
        })}
      </div>
    );
  })();

  function insertPopoverItem(item: PopoverItem) {
    const currentDraft = assistant.draft;
    let before = currentDraft.slice(0, item.replaceStart);
    if (item.mode === 'subject' && forceSubjectPicker) {
      const { subject, unit, chapter } = canonicalDraft.resolved;
      for (const entry of [chapter, unit, subject]) {
        if (entry) before = removeMentionTokenFromText(before, 'title' in entry ? entry.title : entry.name, entry.id);
      }
    }
    const end=browse && item.mode==='command' ? (currentDraft.match(/^\/[a-z]*(?=\s|$)/i)?.[0].length??0) : item.replaceEnd;
    setBrowse(false);
    const after = currentDraft.slice(end);
    const needsLeadingSpace =
      before.length > 0 && !/\s$/.test(before) && !item.insertText.startsWith('/');
    const spacer = needsLeadingSpace ? ' ' : '';
    const insertCore = after.startsWith(' ') ? item.insertText.trimEnd() : item.insertText;
    const nextDraft = `${before}${spacer}${insertCore}${after}`;
    const nextCaret = before.length + spacer.length + insertCore.length;

    if (item.mode === 'subject' && item.id) {
      assistant.draftMentions.setPinnedMentions({ subject: { id: item.id, label: item.label } });
      setForceSubjectPicker(false);
    } else if ((item.mode === 'unit' || item.mode === 'chapter') && item.id && item.subjectId) {
      const pin = { id: item.id, subjectId: item.subjectId, label: item.label };
      assistant.draftMentions.setPinnedMentions({
        ...assistant.draftMentions.pinnedMentions,
        ...(item.mode === 'unit' ? { unit: pin, chapter: undefined } : { chapter: { ...pin, path: item.path ?? item.label } }),
      });
    } else if (item.mode === 'channel' && item.channelId) {
      assistant.draftMentions.unDismissChannel(item.channelId);
    }

    setNextScope((item.mode === 'subject' || item.mode === 'unit') && composerAllowsChildScope(nextDraft)
      ? { mode: item.mode === 'subject' ? 'unit' : 'chapter', caret: nextCaret, chatId: assistant.active.id }
      : undefined);
    setDismissedPopoverKey('');
    assistant.setDraft(nextDraft);
    setCursorIndex(nextCaret);
    requestAnimationFrame(() => {
      const el = input.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  function insertTriggerChar(char: '@' | '#') {
    setBrowse(false);
    const el = input.current;
    const start = el?.selectionStart ?? assistant.draft.length;
    const end = el?.selectionEnd ?? assistant.draft.length;
    const before = assistant.draft.slice(0, start);
    const after = assistant.draft.slice(end);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const insertion = `${needsSpace ? ' ' : ''}${char}`;
    const nextDraft = `${before}${insertion}${after}`;
    const nextCaret = start + insertion.length;
    if (char === '@') setForceSubjectPicker(false);
    setNextScope(undefined);
    setDismissedPopoverKey('');
    assistant.setDraft(nextDraft);
    setCursorIndex(nextCaret);
    requestAnimationFrame(() => {
      const target = input.current;
      if (target) {
        target.focus();
        target.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  function submitHistoricalEdit(messageId: string) {
    const next = editingMessageDraft.trim();
    if (!next) return;
    const blocked = assistant.editAndResendMessage(messageId, next);
    if (blocked) {
      setEditingMessageReason(blocked);
      return;
    }
    follow.current = true;
    setEditingMessageId(null);
  }

  function openCommandLink(link: CommandLink) {
    if (link.route === 'tasks') {
      app.setTaskDueView({ scope: link.taskScope ?? 'all', subjectId: link.subjectId, taskId: link.itemId });
    } else if (link.route === 'subjects') {
      app.setSelectedSubjectId(link.subjectId ?? null);
      app.setChapterToOpen(link.itemId ?? null);
    } else if (link.route === 'notes' && link.itemId) {
      const note = app.notes.find(item => item.id === link.itemId);
      if (!note) { app.pushToast('This note is no longer available.'); return; }
      app.setNotesSyllabusScope({ subjectId: note.subjectId });
      app.setSelectedNoteId(note.id);
    } else if (link.route === 'planner' && link.itemId) {
      if (link.calendarDate !== undefined) {
        const matches = app.readAgendaDateSessions(link.calendarDate).filter(item => item.id === link.itemId);
        if (matches.length !== 1) { app.pushToast('This session is no longer available on that date.'); return; }
        app.openCalendarEvent(matches[0].id, link.calendarDate);
      } else {
        const session = app.sessions.find(item => item.id === link.itemId);
        if (!session) { app.pushToast('This session is no longer available.'); return; }
        app.openCalendarEvent(session.id, session.date);
      }
    } else if (link.itemId && (link.route === 'flashcards' || link.route === 'practice')) {
      app.setStudyResourceToOpen({ route: link.route, id: link.itemId });
    }
    app.setRoute(link.route);
    onClose?.();
  }

  function commandLink(link: CommandLink, key?: number) {
    const target = new URLSearchParams();
    if (link.itemId) target.set('item', link.itemId);
    if (link.calendarDate) target.set('date', link.calendarDate);
    if (link.subjectId) target.set('subject', link.subjectId);
    if (link.taskScope) target.set('scope', link.taskScope);
    const suffix = target.size ? '?' + target.toString() : '';
    return (
      <a key={key} className="pip-result-link" href={'#' + link.route + suffix} onClick={event => {
        event.preventDefault();
        openCommandLink(link);
      }}>
        {link.label}
      </a>
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    follow.current = true;
    if (!processing) void sendDraft();
  }

  function starterIconForKind(kind: StarterKind) {
    switch (kind) {
      case 'file':
        return Upload;
      case 'quiz':
        return BookOpen;
      case 'note':
        return FileText;
      case 'schedule':
        return CalendarClock;
      case 'chat':
        return MessageSquare;
      case 'plan':
      default:
        return Sparkles;
    }
  }

  function handleStarterClick(item: ActivityStarterItem) {
    if (item.kind === 'file') {
      picker.current?.click();
      return;
    }
    if (!item.prompt.trim()) return;
    const draft = assistant.draft.trimEnd();
    const next = draft ? `${draft}\n\n${item.prompt}` : item.prompt;
    assistant.setDraft(next.slice(0, CHAT_LIMITS.prompt));
    input.current?.focus();
  }

  async function saveReplyAsNote(messageId: string, markdown: string) {
    const clean = markdown.trim();
    if (!clean) return;
    const headingMatch = clean.match(/^#{1,3}\s+(.+)$/m);
    const firstLine = clean.split('\n').find((line) => line.trim().length > 0) ?? 'Pip Study Note';
    const rawTitle = (headingMatch?.[1] ?? firstLine)
      .replace(/[*_`[\]()#]/g, '')
      .trim()
      .slice(0, 72);
    const title = rawTitle || 'Pip Study Note';
    const selectedNote = app.notes.find((n) => n.id === app.selectedNoteId);
    const subjectId = selectedNote?.subjectId || app.subjects[0]?.id || '';
    const folderId =
      app.folders.find((f) => f.subjectId && f.subjectId === subjectId)?.id ??
      app.folders[0]?.id ??
      'fld-all';
    const existing = app.notes.find(note => note.title === title && note.content === clean && note.subjectId === subjectId);
    if (!existing) flushSync(() => { app.createNote(subjectId, folderId, { title, content: clean, tags: ['Pip'] }); });
    try {
      await assistant.saveWorkspaceFromView();
      setSavedNoteMsgId(messageId);
    } catch {
      assistant.setNotice('StudyFlow couldn’t save the note. Use Retry save to keep your draft.');
    }
  }

  const petName = readProfile(app.preferences.pipProfile).name;
  const headerTitle =
    assistant.active.messages.length > 0 && assistant.active.title
      ? displayTitle(assistant.active)
      : petName;

  const isCompanionTab = assistant.pipTab === 'companion';
  const localComposer = editionCaps.directGeminiKey && (!configured || !assistant.online);
  const localStart = !floating && localComposer;
  const shortcuts = [
    {icon:CalendarClock, title:"Today's agenda", command:'/agenda'},
    {icon:ListChecks, title:'Upcoming deadlines', command:'/due this week'},
    {icon:ChartNoAxesCombined, title:'Study progress', command:'/progress'},
    {icon:BookOpen, title:'Browse syllabus', command:'/syllabus'},
  ];
  const study = () => setStudyOpen({ chat: assistant.activeId });
  const review = () => assistant.setChatTopic(assistant.draft.trim().slice(0,600));
  const canRead = assistant.includeContext && assistant.pipPrivacy.study;


  return (
    <InteractiveValuesContext.Provider value={sharedVisualValues}>
    <section
      className={`pip-chat ${floating ? 'pip-chat-floating' : 'pip-chat-page'}${
        !floating && !isCompanionTab && visualPanelOpen ? ' pip-visual-open' : ''
      }`}
      aria-label="StudyFlow Assistant"
      onDragEnter={isCompanionTab ? undefined : handleDragEnter}
      onDragOver={isCompanionTab ? undefined : handleDragOver}
      onDragLeave={isCompanionTab ? undefined : handleDragLeave}
      onDrop={isCompanionTab ? undefined : handleDrop}
    >
      {studyOpen?.chat === assistant.activeId && <Suspense fallback={null}><StudyTools
        key={assistant.activeId + JSON.stringify([assistant.learningPolicy, app.preferences.pipMemoryEnabled])}
        replyId={studyOpen.reply} close={() => setStudyOpen(undefined)} /></Suspense>}
      {/* Drag-and-Drop Overlay */}
      {!isCompanionTab && dragging && (
        <div className="pip-dropzone" aria-live="polite">
          <div className="pip-dropzone-inner">
            <Upload className="w-6 h-6" style={{ color: 'var(--accent)' }} />
            <div className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
              Drop files to study with {petName}
            </div>
            <p className="text-[12px] text-[var(--text-muted)]">
              PDF, Word (.docx/.doc), PowerPoint (.pptx), Markdown, CSV, TXT, code, or images
            </p>
          </div>
        </div>
      )}

      {phone ? <>
        <header className="phone-chat-header">
          <PhoneIntro kind="assistant" className="phone-brand"><div>
            <h1>{isCompanionTab?'Companion':historyOpen?'Chats':petName}</h1>
            <small>{assistant.active.temporary?'Temporary chat':!assistant.includeContext?'Workspace paused':localComposer?'On device':pipStatus}</small>
          </div></PhoneIntro>
          {!isCompanionTab && <>
            <button type="button" aria-label="Toggle chat history" aria-expanded={historyOpen}
              onClick={()=>setHistoryOpen(!historyOpen)}>{historyOpen?<X/>:<Clock3/>}</button>
            <button type="button" aria-label="New chat" disabled={assistant.busy || (!assistant.active.messages.length && !assistant.active.temporary)}
              onClick={()=>{setHistoryOpen(false);assistant.newChat()}}><MessageSquarePlus/></button>
          </>}
          <button type="button" aria-label="Chat options" aria-haspopup="dialog" onClick={()=>setMenu('settings')}><Ellipsis/></button>
        </header>
        {menu && <PhoneSheet title={menu==='tools'?'Add to chat':'Chat options'} close={closeMenu}>
          <div className="sf-sheet-grid" onClick={e=>{if((e.target as HTMLElement).closest('button')) closeMenu()}}>
            {menu==='settings' ? <>
              <button type="button" onClick={()=>{
                setHistoryOpen(false);
                assistant.setPipTab(isCompanionTab?'study':'companion');
                if (!isCompanionTab) assistant.markCompanionThreadRead();
              }}><MessagesSquare/>{isCompanionTab?'Back to study chat':'Companion inbox'}</button>
              {!isCompanionTab && <>
                <button type="button" aria-pressed={assistant.includeContext} onClick={()=>assistant.setIncludeContext(!assistant.includeContext)}>
                  <Layers/>Workspace {assistant.includeContext?'on':'off'}</button>
                {!assistant.active.temporary && <button type="button" disabled={assistant.busy} onClick={()=>{setHistoryOpen(false);assistant.newTemporaryChat()}}>
                  <ShieldCheck/>Temporary chat</button>}
                {editionCaps.pipTodayBrief && <button type="button" onClick={()=>{setHistoryOpen(false);assistant.setTodayView('now')}}>
                  <CalendarClock/>My day</button>}
                <button type="button" aria-pressed={visualPanelOpen} onClick={toggleVisualWindow}><PanelRight/>Visual window</button>
              </>}
              <button type="button" onClick={assistant.openSettings}><SlidersHorizontal/>AI settings</button>
              {configured && <select aria-label="Select Gemini chat model" disabled={assistant.busy} value={assistant.model}
                onChange={e=>{const model=e.target.value;if(isModelId(model)) assistant.updateSettings({...assistant.settings,models:{...assistant.settings.models,gemini:model}})}}>
                {GEMINI_CHAT_MODELS.map(m=><option key={m.id} value={m.id}>{m.label}{m.tier==='paid'?' (Paid)':''}</option>)}
              </select>}
            </> : <>
              <button type="button" onClick={study}><BookOpen/>Study tools</button>
              {assistant.evidence.materials.length>0 && <button type="button" onClick={review}><BookMarked/>Review sources</button>}
              <button type="button" onClick={()=>{setNextScope(undefined);setForceSubjectPicker(false);setDismissedPopoverKey('');setMenuCursor({key:'',index:0});setBrowse(true);requestAnimationFrame(()=>input.current?.focus())}}>
                <SquareSlash/>Commands</button>
              <button type="button" onClick={()=>insertTriggerChar('@')}><AtSign/>Subject</button>
              <button type="button" onClick={()=>insertTriggerChar('#')}><Hash/>Channel</button>
              {configured && <button type="button" disabled={assistant.busy || processing || !assistant.available} onClick={()=>picker.current?.click()}>
                <Paperclip/>Attach file</button>}
              {editionCaps.localBackupImport && <button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('studyflow:open-recovery'))}>
                <CalendarSync/>Recover lesson</button>}
            </>}
          </div>
        </PhoneSheet>}
      </> : (
      <header className="pip-header">
        <div className="pip-header-id">
          {!isCompanionTab && (
            <button
              type="button"
              className={`pip-icon ${historyOpen ? 'pip-icon-active' : ''}`}
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen((open) => !open)}
              aria-label="Toggle chat history"
              title="Chat history"
            >
              <PanelLeft size={16} />
            </button>
          )}
          <div className="min-w-0 flex items-center gap-2.5">
            <PetFace mood={assistant.busy || assistant.companionBusy ? 'working' : 'ready'} />
            <div className="min-w-0">
              {!floating ? <div className="work work-header"><div className="min-w-0">
                <h1>AI Assistant</h1><p>{isCompanionTab ? petName+' · Companion' : assistant.active.messages.length ? headerTitle : petName+' · Study coach'}</p>
              </div></div> : <h2 className="truncate" title={isCompanionTab ? `${petName} Companion` : headerTitle}>
                {isCompanionTab ? `${petName} Companion` : headerTitle}
              </h2>}

            </div>
          </div>
        </div>

        <div className="pip-actions">
          {!isCompanionTab && (
            <>
              <button
                type="button"
                aria-label="Workspace access" aria-pressed={assistant.includeContext}
                onClick={() => assistant.setIncludeContext(!assistant.includeContext)}
                title={
                  assistant.includeContext
                    ? 'Workspace access enabled — Pip can read your schedule, notes, and run actions'
                    : 'Workspace access paused — Pip only reads this conversation and attached files'
                }
                className={`pip-toggle-btn ${assistant.includeContext ? 'pip-toggle-active' : ''}`}
              >
                <Layers size={14} className="shrink-0" />
                {!floating && <span>Workspace</span>}
              </button>

              {!floating && (
                <button
                  type="button"
                  aria-pressed={visualPanelOpen}
                  onClick={toggleVisualWindow}
                  aria-label="Toggle visual window"
                  title={
                    visualPanelOpen
                      ? 'Close side Visual Window'
                      : `Open side Visual Window${conversationVisuals.length > 0 ? ` (${conversationVisuals.length})` : ''}`
                  }
                  className={`pip-icon ${visualPanelOpen ? 'pip-icon-active' : ''}`}
                >
                  <PanelRight size={16} />
                </button>
              )}

              <button
                type="button"
                className="pip-icon"
                onClick={assistant.newChat}
                disabled={assistant.busy || (!assistant.active.messages.length && !assistant.active.temporary)}
                aria-label="New chat"
                title="New chat"
              >
                <Plus size={16} />
              </button>
              {!assistant.active.temporary ? (
                <button type="button" className="pip-toggle-btn" disabled={assistant.busy}
                  onClick={assistant.newTemporaryChat} title="Temporary chat stays out of saved history">
                  <span className="pip-temp-label">Temporary chat</span>
                </button>
              ) : <span className="pip-muted">Temporary · History and memory off</span>}
            </>
          )}

          <button
            type="button"
            className="pip-icon"
            onClick={assistant.openSettings}
            aria-label="AI settings"
            title="AI settings"
          >
            <Settings2 size={16} />
          </button>

          {floating && (
            <>
              <button
                type="button"
                className="pip-icon pip-maximize"
                onClick={() => {
                  assistant.openFullChat();
                  assistant.setPetOpen(false);
                }}
                aria-label="Open full assistant"
                title="Open full workspace"
              >
                <Maximize2 size={15} />
              </button>
              <button
                type="button"
                className="pip-icon"
                onClick={onClose}
                aria-label="Close chat"
                title="Close chat"
              >
                <X size={17} />
              </button>
            </>
          )}
        </div>
      </header>)}

      <div className={`pip-chat-body${!isCompanionTab && historyOpen ? ' pip-history-open' : ''}`}>
        {/* Threads Sidebar */}
        {!isCompanionTab && historyOpen && (
          <aside className="pip-history" aria-label="Chat history">
            <div className="pip-history-top">
              <button
                type="button"
                className="pip-new-thread-btn"
                disabled={assistant.busy || !assistant.active.messages.length}
                onClick={() => {
                  assistant.newChat();
                  if (floating || window.matchMedia("(max-width: 760px)").matches) setHistoryOpen(false);
                }}
              >
                <Plus size={14} />
                <span>New conversation</span>
              </button>
              {floating && (
                <button
                  type="button"
                  className="pip-icon"
                  onClick={() => setHistoryOpen(false)}
                  aria-label="Close chat history"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            {assistant.conversations.length > 3 && (
              <div className="pip-history-search">
                <Search size={13} className="text-[var(--text-muted)] shrink-0" />
                <input
                  type="search"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  placeholder="Search threads…"
                  aria-label="Search conversations"
                />
              </div>
            )}

            <ul className="pip-history-list">
              {filteredConversations.map((chat) => (
                <li key={chat.id} data-active={chat.id === assistant.activeId}>
                  {renamingId === chat.id ? (
                    <form
                      className="flex flex-1 items-center gap-1 px-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        assistant.renameChat(chat.id, renameDraft);
                        setRenamingId(null);
                      }}
                    >
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        aria-label="Rename conversation"
                        autoFocus
                        className="min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-1.5 py-0.5 text-[12px] text-[var(--text-primary)] outline-none"
                      />
                      <button type="submit" className="pip-icon" aria-label="Save name" title="Save">
                        <Check size={13} />
                      </button>
                      <button
                        type="button"
                        className="pip-icon"
                        onClick={() => setRenamingId(null)}
                        aria-label="Cancel rename"
                      >
                        <X size={13} />
                      </button>
                    </form>
                  ) : confirmDeleteId === chat.id ? (
                    <div className="flex flex-1 items-center justify-between gap-1 px-2 text-[11.5px]">
                      <span className="truncate text-[var(--text-secondary)]">Delete thread?</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-[var(--bg-surface-hover)]"
                          onClick={() => {
                            assistant.removeChat(chat.id);
                            setConfirmDeleteId(null);
                          }}
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="pip-history-thread"
                        aria-current={chat.id === assistant.activeId ? 'true' : undefined}
                        disabled={assistant.busy}
                        title={displayTitle(chat)}
                        onClick={() => {
                          assistant.switchChat(chat.id);
                          if (floating || window.matchMedia("(max-width: 760px)").matches) setHistoryOpen(false);
                        }}
                      >
                        <span className="pip-history-title">{displayTitle(chat)}</span>
                        {chat.messages.length > 0 && (
                          <span className="pip-history-count tabular-nums">
                            {Math.ceil(chat.messages.length / 2)}{' '}
                            {Math.ceil(chat.messages.length / 2) === 1 ? 'turn' : 'turns'}
                          </span>
                        )}
                      </button>
                      {chat.messages.length > 0 && (
                        <div className="pip-history-row-actions">
                          <button
                            type="button"
                            className="pip-icon"
                            disabled={assistant.busy}
                            aria-label={`Rename ${displayTitle(chat)}`}
                            title="Rename chat"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setRenamingId(chat.id);
                              setRenameDraft(displayTitle(chat));
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            className="pip-icon"
                            disabled={assistant.busy}
                            aria-label={`Delete ${displayTitle(chat)}`}
                            title="Delete chat"
                            onClick={() => {
                              setRenamingId(null);
                              setConfirmDeleteId(chat.id);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </aside>
        )}

        {/* Main Chat Window (Inside Mode Switcher + Study Chat or Companion Stream) */}
        <div className="pip-chat-content">
          <div className="pip-mode-strip">
            {editionCaps.pipTodayBrief && (
              <button
                type="button"
                className="pip-mode-tab pip-today-toggle"
                aria-haspopup="dialog"
                aria-expanded={!!assistant.todayView}
                onClick={() => assistant.setTodayView(assistant.todayView ? null : 'now')}
              >
                <CalendarClock size={17} aria-hidden="true" /> Today
              </button>
            )}
            <div role="tablist" aria-label="Pip inbox mode" className="pip-mode-tabs" onKeyDown={e=>{
              if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
                e.preventDefault();
                const next = e.key==='Home'?0:e.key==='End'?1:isCompanionTab?0:1;
                const el=e.currentTarget.querySelectorAll('button')[next];
                el.focus();el.click();
              }
            }}>
              <button
                type="button"
                role="tab"
                aria-selected={!isCompanionTab}
                onClick={() => assistant.setPipTab('study')}
                className={`pip-mode-tab ${!isCompanionTab ? 'pip-mode-tab-active' : ''}`}
              >
                Study Chats
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isCompanionTab}
                onClick={() => {
                  assistant.setPipTab('companion');
                  assistant.markCompanionThreadRead();
                }}
                className={`pip-mode-tab ${isCompanionTab ? 'pip-mode-tab-active' : ''}`}
              >
                <span>Companion</span>
                {assistant.companionUnreadCount > 0 && (
                  <span
                    aria-label={`${assistant.companionUnreadCount} unread Companion messages`}
                    className="pip-mode-badge"
                  >
                    {assistant.companionUnreadCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {editionCaps.pipTodayBrief && assistant.todayView && (
            <TodayPanel
              app={app}
              timezone={assistant.settings.timezone}
              intent={assistant.todayView}
              paused={
                !assistant.includeContext || !assistant.pipPrivacy.study ||
                assistant.draftMentions.dismissedChannels.some((channel) =>
                  ['calendar', 'tasks', 'syllabus', 'focus'].includes(channel),
                )
              }
              close={() => assistant.setTodayView(null)}
            >
              {editionCaps.localCompanionSync && (
                <LocalAgenda
                  settings={() => {
                    assistant.setTodayView(null);
                    assistant.openSettings();
                  }}
                  close={() => {
                    assistant.setTodayView(null);
                    assistant.setPetOpen(false);
                  }}
                />
              )}
            </TodayPanel>
          )}

          {isCompanionTab ? (
            <CompanionInbox
              floating={floating}
              upcomingFollowUps={app.companionFollowUps}
              onAcceptSuggestion={assistant.acceptCompanionSuggestion}
              onDismissSuggestion={assistant.dismissCompanionSuggestion}
              onAcceptFollowUpOffer={assistant.acceptCompanionFollowUpOffer}
              onDismissFollowUpOffer={assistant.dismissCompanionFollowUpOffer}
              onRescheduleFollowUp={assistant.rescheduleCompanionFollowUp}
              onCancelFollowUp={assistant.cancelCompanionFollowUp}
            />
          ) : (
          <>
          <div
            className="pip-messages"
            ref={scroller}
            onScroll={(event) => {
              const el = event.currentTarget;
              const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              follow.current = distanceFromBottom < 90;
              setShowScrollBottom(distanceFromBottom > 140);
            }}
          >
            <div className="pip-messages-inner">
              {!assistant.active.messages.length && phone && <PhoneStart study={study} review={review}/>}
              {!assistant.active.messages.length && !phone && (
                <div className="pip-welcome">
                  <div className="pip-welcome-head">
                    <PetFace />
                    <h3>{localStart ? 'What would you like to check?' : 'What are we studying today?'}</h3>
                    <p>
                      {localStart ? canRead ? 'Ask about deadlines, tasks or progress. Use the bookmark to check a passage offline.' : 'Workspace access is paused. You can still use local commands.' : editionCaps.directGeminiKey
                        ? assistant.geminiHealth === 'responded' &&
                          assistant.online &&
                          configured &&
                          assistant.available
                          ? 'Your workspace is local. Pip sends your questions and selected material to Gemini online.'
                          : pipGuidance
                        : 'Attach PDFs, Word docs, lecture slides, or screenshots — or pick a suggestion below to get started.'}
                    </p>
                  </div>

                  {localStart ? <div className="work pip-local-start">
                    <div className="pip-shortcuts">
                      {(canRead ? shortcuts : [{icon:CircleHelp,title:'Explore commands',command:'/help'}]).map(({icon:Icon,title,command})=>
                        <Button key={command} variant="outline" disabled={assistant.busy} onClick={()=>void assistant.send(false,command)}>
                          <Icon/><span>{title}</span><ChevronRight/>
                        </Button>)}
                    </div>
                    {!configured && assistant.available && assistant.keyStorage!=='loading' &&
                      <Button variant="ghost" onClick={assistant.openSettings}><SetupIcon/>Set up Gemini for online replies</Button>}
                  </div> : editionCaps.directGeminiKey ? (
                    !assistant.available || assistant.keyStorage === 'loading' ? null : !configured ? (
                      <button type="button" className="pip-connect-btn" onClick={assistant.openSettings}>
                        Add Gemini API key
                      </button>
                    ) : !assistant.online ? null : (
                      <div className="pip-starter-wrap">
                        <div className="pip-starter-list-head">
                          <span>Quick actions &amp; recent activity</span>
                        </div>

                        <div className="pip-starter-list">
                          {assistant.activityStarters.map((item) => {
                            const Icon = starterIconForKind(item.kind);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                className="pip-starter-row"
                                onClick={() => handleStarterClick(item)}
                              >
                                <span className="pip-starter-row-main">
                                  <Icon className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                                  <span className="pip-starter-row-title">{item.title}</span>
                                </span>
                                <span className="pip-starter-row-right">
                                  {!floating && (
                                    <span className="pip-starter-row-meta">
                                      {item.source === 'activity' ? 'From activity' : 'Quick'}
                                    </span>
                                  )}
                                  <ChevronRight size={14} className="pip-starter-row-arrow" />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )
                  ) : !assistant.available ? (
                    <p className="pip-muted">
                      Open StudyFlow at <strong>localhost</strong> to use the assistant.
                    </p>
                  ) : !configured ? (
                    <button type="button" className="pip-connect-btn" onClick={assistant.openSettings}>
                      Configure AI provider
                    </button>
                  ) : (
                    <div className="pip-starter-wrap">
                      <div className="pip-starter-list-head">
                        <span>Quick actions &amp; recent activity</span>
                      </div>

                      <div className="pip-starter-list">
                        {assistant.activityStarters.map((item) => {
                          const Icon = starterIconForKind(item.kind);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              className="pip-starter-row"
                              onClick={() => handleStarterClick(item)}
                            >
                              <span className="pip-starter-row-main">
                                <Icon className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                                <span className="pip-starter-row-title">{item.title}</span>
                              </span>
                              <span className="pip-starter-row-right">
                                {!floating && (
                                  <span className="pip-starter-row-meta">
                                    {item.source === 'activity' ? 'From activity' : 'Quick'}
                                  </span>
                                )}
                                <ChevronRight size={14} className="pip-starter-row-arrow" />
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <p className="pip-formats-note">
                        PDF, DOCX, PPTX, Markdown, CSV, TXT, code &amp; images · Drag &amp; drop anywhere
                      </p>
                    </div>
                  )}
                </div>
              )}

              {assistant.active.messages.map((message, messageIndex) => {
                const pending = assistant.readCommandReview(message);
                const msgAttachments = message.attachments?.length
                  ? message.attachments
                  : message.attachment
                    ? [{ name: message.attachment, kind: 'image' as const }]
                    : [];
                const isEditingThisUser = message.role === 'user' && editingMessageId === message.id;

                if (message.role === 'user') {
                  return (
                    <div key={message.id} className="pip-row pip-row-user">
                      <div className="pip-user-column">
                        <ChatBubble side="user" label={userDisplayName}>
                          {msgAttachments.length > 0 && (
                            <div className="pip-message-files">
                              {msgAttachments.map((file, idx) => (
                                <div key={`${file.name}-${idx}`} className="pip-message-file-card">
                                  <AttachmentKindIcon
                                    kind={file.kind}
                                    className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]"
                                  />
                                  <div className="min-w-0">
                                    <div className="pip-message-file-name">{file.name}</div>
                                    {file.meta && <div className="pip-message-file-meta">{file.meta}</div>}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {isEditingThisUser ? (
                            <form
                              className="pip-edit-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                submitHistoricalEdit(message.id);
                              }}
                            >
                              <textarea
                                value={editingMessageDraft}
                                onChange={(e) => setEditingMessageDraft(e.target.value)}
                                rows={Math.min(6, Math.max(2, editingMessageDraft.split('\n').length))}
                                autoFocus
                                aria-label="Edit your message"
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    setEditingMessageId(null);
                                  } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                                    e.preventDefault();
                                    submitHistoricalEdit(message.id);
                                  }
                                }}
                              />
                              {editingMessageReason && <p className="pip-notice" role="status">{editingMessageReason}</p>}
                              <div className="pip-edit-actions">
                                <button
                                  type="button"
                                  className="pip-confirm-cancel"
                                  onClick={() => setEditingMessageId(null)}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  className="pip-confirm-apply"
                                  disabled={assistant.busy || !editingMessageDraft.trim()}
                                >
                                  Save &amp; Resend
                                </button>
                              </div>
                            </form>
                          ) : (
                            <p className="pip-user-text">
                              {renderHighlightedUserText(message.text, message.sentMentions)}
                            </p>
                          )}

                        </ChatBubble>

                        {!isEditingThisUser && !assistant.busy && (
                          <div className="pip-user-actions">
                            <button
                              type="button"
                              className="pip-copy-btn"
                              aria-label="Edit message"
                              title="Edit and resend message"
                              onClick={() => {
                                setEditingMessageId(message.id);
                                setEditingMessageDraft(message.text);
                                setEditingMessageReason('');
                              }}
                            >
                              <Pencil size={11} />
                              <span>Edit</span>
                            </button>
                          </div>
                        )}
                      </div>

                      <UserChatAvatar photoUrl={userPhotoUrl} displayName={userDisplayName} />
                    </div>
                  );
                }

                const bubbles = message.state === 'complete' ? replyBubbles(message.text) : [message.text];
                const result = message.localCommand && message.readScope?.name!=='example' ? commandResultLines(message.text, message.commandLinks ?? []) : undefined;
                const resultLinks = result?.remaining ?? message.commandLinks ?? [];
                return (
                  <div key={message.id} className="pip-row pip-row-assistant">
                    <PipChatAvatar working={message.state === 'streaming'} />

                    <div className="pip-assistant-batch">
                    <ChatBubble side="assistant" label={petName}>
                      <BubbleHeader name={petName} route={message.pipRoute} streaming={message.state==='streaming'} />
                      {message.readScope?.name === 'progress' ? (
                        canRead ? <ProgressCard initial={message.readScope} /> :
                          <p role="status">Study data access is paused. Enable it to see current progress.</p>
                      ) : result && message.readScope?.name==='agenda' ? (
                        <ScheduleReply lines={result.lines} renderLink={commandLink}/>
                      ) : result ? (
                        <div className="pip-command-result">
                          {result.lines.map((line, index) => (
                            <div key={index} className={index === 0 ? 'pip-result-heading' : /^Showing |^Scheduled sessions · |^Open deadlines · /.test(line.text)
                              ? 'pip-result-meta' : 'pip-result-row'}>
                              {line.link ? (
                                <>
                                  <span className="pip-result-meta">{line.before}</span>
                                  {commandLink(line.link)}
                                  {line.after && <span className="pip-result-meta">{line.after}</span>}
                                </>
                              ) : line.text || '\u00a0'}
                            </div>
                          ))}
                        </div>
                      ) : message.text ? (
                        <div className="pip-markdown">
                          <Suspense fallback={<p className="pip-muted">Formatting reply…</p>}>
                            <AssistantMarkdown
                              text={bubbles[0] ?? message.text}
                              messageId={message.id}
                              diagrams={message.state !== 'streaming'}
                              busy={assistant.busy}
                              visualPanelOpen={!floating && visualPanelOpen}
                              activeVisualPanelId={activeVisual?.id ?? null}
                              inlineVisualIds={inlineVisualIds}
                              onOpenVisualInPanel={floating ? undefined : handleOpenVisualInPanel}
                              onShowVisualInline={floating ? undefined : handleShowVisualInline}
                              onSendPrompt={(promptText) => {
                                follow.current = true;
                                void assistant.send(false, promptText);
                              }}
                            />
                          </Suspense>
                        </div>
                      ) : (
                        <div className="pip-thinking-row" role="status" aria-live="polite">
                          {message.state === 'streaming' ? (
                            <>
                              <span
                                className={`pip-thinking-dots${app.preferences.reducedMotion ? ' pip-thinking-dots-static' : ''}`}
                                aria-hidden="true"
                              >
                                <span />
                                <span />
                                <span />
                              </span>
                              <span className="pip-muted">{petName} is thinking…</span>
                            </>
                          ) : (
                            <p className="pip-muted">Reply stopped.</p>
                          )}
                        </div>
                      )}

                      {message.generatedImage && (
                        <a
                          className="block"
                          href={`data:${message.generatedImage.mime};base64,${message.generatedImage.base64}`}
                          download={`studyflow-image.${message.generatedImage.mime.split('/')[1]}`}
                        >
                          <img
                            className="mt-2.5 max-h-96 max-w-full rounded-xl object-contain"
                            alt="AI-generated image. Click to download."
                            src={`data:${message.generatedImage.mime};base64,${message.generatedImage.base64}`}
                          />
                        </a>
                      )}

                      {message.savePending && <button type="button" className="pip-action-link" disabled={assistant.busy}
                        onClick={() => void assistant.retryWorkspaceSave(message.id)}>Retry saving</button>}
                      {message.suggestedSession && app.sessions.some(s => s.id === message.suggestedSession?.id) &&
                        <button type="button" className="pip-action-link" onClick={() => {
                          const event = message.suggestedSession!;
                          app.openCalendarEvent(event.id, event.date);
                          if (onClose) onClose();
                        }}>Review session</button>}
                      {message.suggestedTask && <button className="pip-action-link" disabled={app.focusTimer.running} onClick={() => {
                        const task = message.suggestedTask!;
                        if (app.focusTimer.running || !app.tasks.some(t => t.id === task.id && t.status !== 'done')) return;
                        app.setFocusDuration(0, 10);
                        app.setFocusContext(task.subjectId, task.title, undefined, task.id);
                        app.toggleFocusRunning();
                      }}>Start 10 min</button>}
                      {Boolean(message.appliedActions?.length) && (
                        <div className="pip-action-card" role="status">
                          <div className="pip-action-card-list">
                            {message.appliedActions!.filter(summary => summary !== message.text).map((summary, idx) => (
                              <div key={idx} className="pip-action-card-row">
                                <CheckCircle2 size={14} className="shrink-0 text-emerald-500 mt-0.5" />
                                <span>{summary}</span>
                              </div>
                            ))}
                          </div>
                          {Boolean(message.actionLinks?.length) && (
                            <div className="pip-action-card-links">
                              {message.actionLinks!.map((link) => (
                                <button
                                  key={link.itemId ?? link.route}
                                  type="button"
                                  className="pip-action-link"
                                  onClick={() => {
                                    if (link.route === 'tasks' && link.itemId && link.subjectId) {
                                      const task = app.tasks.find(item => item.id === link.itemId && item.subjectId === link.subjectId);
                                      if (!task || !app.subjects.some(subject => subject.id === link.subjectId && !subject.archived)) {
                                        app.pushToast('This task is no longer available in the original subject.');
                                        return;
                                      }
                                      openCommandLink({ route: 'tasks', itemId: task.id, subjectId: task.subjectId, label: link.label });
                                      return;
                                    }
                                    if (link.route === 'planner' && link.itemId) {
                                      const event = app.sessions.find(item => item.id === link.itemId);
                                      if (!event) { app.pushToast('This event is no longer available.'); return; }
                                      app.openCalendarEvent(event.id, event.date);
                                      if (onClose) onClose();
                                      return;
                                    }
                                    if (link.route === 'notes' && link.itemId) {
                                      const note = app.notes.find(item => item.id === link.itemId);
                                      if (!note) { app.pushToast('This note is no longer available.'); return; }
                                      app.setNotesSyllabusScope({ subjectId: note.subjectId, unitId: note.syllabusLinks?.unitIds?.[0] });
                                      app.setSelectedNoteId(note.id);
                                    }
                                    if (link.itemId && (link.route === 'flashcards' || link.route === 'practice')) {
                                      app.setStudyResourceToOpen({ route: link.route, id: link.itemId });
                                    }
                                    app.setRoute(link.route);
                                    if (onClose) onClose();
                                  }}
                                >
                                  {link.label} <ArrowRight size={12} />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {message.memoryProposal && !message.memoryProposal.status && (
                        <div className="pip-memory-review">
                          <p>{memoryFields.find(field => field.key === message.memoryProposal?.update.field)?.label}</p>
                          <p>{message.memoryProposal.update.action === 'remember' ? message.memoryProposal.update.value : message.memoryProposal.previous}</p>
                          <button type="button" disabled={assistant.busy} onClick={() => assistant.respondToMemoryProposal(message.id, true)}>
                            {message.memoryProposal.update.action === 'remember' ? 'Save preference' : 'Remove preference'}
                          </button>
                          <button type="button" disabled={assistant.busy} onClick={() => assistant.respondToMemoryProposal(message.id, false)}>Dismiss</button>
                        </div>
                      )}

                      {resultLinks.length > 0 && (
                        <div className="pip-result-links" aria-label="Open StudyFlow records">
                          {resultLinks.map((link, index) => commandLink(link, index))}
                        </div>
                      )}

                      {Boolean(message.recallLinks?.length) && (
                        <div className="pip-actions flex-wrap" aria-label="Saved conversations">
                          {message.recallLinks?.map(link => (
                            <button key={link.id} type="button" className="pip-connect-btn"
                              onClick={() => assistant.switchChat(link.id)}>{link.title}</button>
                          ))}
                        </div>
                      )}
                      {pending.length > 0 && (
                        <PendingReviewCard
                          key={message.id}
                          message={message}
                          pending={pending}
                          busy={assistant.busy}
                          onApprove={(selection) => void assistant.applyEdit(message, selection)}
                          onCancel={() => assistant.cancelEdit(message.id)}
                        />
                      )}

                      {message.partialReply && message.state === 'stopped' && (
                        <div className="pip-message-meta">
                          <span>{message.partialReply === 'limit' ? 'Reply limit reached' :
                            message.partialReply === 'stopped' ? 'Stopped' : 'Interrupted'} · Partial answer</span>
                          {editionCaps.pipContextReview && messageIndex === assistant.active.messages.length - 1 &&
                            !assistant.active.messages[messageIndex - 1]?.attachments?.length && (
                              <button type="button" className="pip-copy-btn"
                                disabled={assistant.busy || assistant.cooldown > 0}
                                title="Review the last question and answer excerpt before sending another request"
                                onClick={() => void assistant.continueReply(message.id)}>Continue reply</button>
                            )}
                        </div>
                      )}
                      {message.state !== 'streaming' && (
                        <div className="pip-message-meta">
                          {message.text && (
                            <>
                              {assistant.learningPolicy.history && message.state === 'complete' &&
                                !message.localCommand && !message.recallLinks && !message.memoryProposal &&
                                !message.appliedActions && !message.edit && !message.pendingEdits && !message.commandReview && (
                                <button type="button" className="pip-copy-btn"
                                  onClick={() => setStudyOpen({ chat: assistant.activeId, reply: message.id })}>
                                  <BookOpen size={12} /> Study this reply
                                </button>
                              )}
                              <button
                                type="button"
                                className="pip-copy-btn"
                                aria-label="Copy reply"
                                title="Copy reply"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(message.text);
                                    setCopied(message.id);
                                  } catch {
                                    assistant.setNotice(
                                      'Could not copy the reply. You can select its text and copy it.',
                                    );
                                  }
                                }}
                              >
                                {copied === message.id ? <Check size={12} /> : <Clipboard size={12} />}
                                <span>{copied === message.id ? 'Copied' : 'Copy'}</span>
                              </button>
                              {!message.appliedActions?.length && !message.savePending && !pending.length && <button
                                type="button"
                                className="pip-copy-btn"
                                aria-label="Save reply as note"
                                title="Save reply to StudyFlow Notes"
                                onClick={() => saveReplyAsNote(message.id, message.text)}
                              >
                                {savedNoteMsgId === message.id ? (
                                  <Check size={12} />
                                ) : (
                                  <FilePlus2 size={12} />
                                )}
                                <span>{savedNoteMsgId === message.id ? (app.durableWorkspace ? 'Saved to Notes' : 'Added to preview') : 'Save to Notes'}</span>
                              </button>}
                            </>
                          )}
                          <button
                            type="button"
                            className="pip-copy-btn"
                            disabled={!canRegenerateMessage(message, messageIndex, assistant.busy)}
                            aria-label="Regenerate reply"
                            title="Regenerate this reply"
                            onClick={() => {
                              follow.current = true;
                              assistant.regenerateMessage(message.id);
                            }}
                          >
                            <RefreshCw size={12} />
                            <span>Regenerate</span>
                          </button>
                        </div>
                      )}
                    </ChatBubble>
                    {bubbles.slice(1).map((bubble, index) => <ChatBubble key={index} side="assistant" label={petName} follow>
                      <div className="pip-markdown">
                        <Suspense fallback={<p className="pip-muted">Formatting reply…</p>}>
                          <AssistantMarkdown
                            text={bubble}
                            messageId={message.id}
                            diagrams={message.state !== 'streaming'}
                            busy={assistant.busy}
                            visualPanelOpen={!floating && visualPanelOpen}
                            activeVisualPanelId={activeVisual?.id ?? null}
                            inlineVisualIds={inlineVisualIds}
                            onOpenVisualInPanel={floating ? undefined : handleOpenVisualInPanel}
                            onShowVisualInline={floating ? undefined : handleShowVisualInline}
                            onSendPrompt={(promptText) => {
                              follow.current = true;
                              void assistant.send(false, promptText);
                            }}
                          />
                        </Suspense>
                      </div>
                    </ChatBubble>)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Floating Scroll-to-Bottom Button */}
          {showScrollBottom && (
            <div className="pip-scroll-bottom-wrap">
              <button
                type="button"
                className="pip-scroll-bottom-btn"
                onClick={scrollToBottom}
                aria-label="Scroll to latest message"
                title="Jump to latest message"
              >
                <ArrowDown size={14} />
                <span>Latest</span>
              </button>
            </div>
          )}

          {/* Docked Composer + Dismissible Failed-Attempt Tray */}
          <form className="pip-composer" onSubmit={submit}>
            <div className="pip-composer-inner">

              {/* Dismissible Failed Messages Tray (never saved in chat history) */}
              {activeFailedAttempts.length > 0 && (
                <div className="pip-failed-tray" aria-live="polite" aria-label="Failed messages">
                  {activeFailedAttempts.map((item) => {
                    const isInlineEditing = editingFailedId === item.id;
                    return (
                      <div key={item.id} className="pip-failed-card" role="alert">
                        <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                        <div className="min-w-0 flex-1">
                          <div className="pip-failed-error">{item.errorMessage}</div>
                          {isInlineEditing ? (
                            <div className="pip-failed-inline-edit">
                              <textarea
                                value={editingFailedText}
                                onChange={(e) => setEditingFailedText(e.target.value)}
                                rows={2}
                                aria-label="Edit failed message"
                                onKeyDown={(e) => {
                                  if (isImeComposingEvent(e)) return;
                                  if (e.key === 'Escape') {
                                    setEditingFailedId(null);
                                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                    e.preventDefault();
                                    if (assistant.resendEditedFailedAttempt(item.id, editingFailedText)) {
                                      setEditingFailedId(null);
                                    }
                                  }
                                }}
                              />
                              <div className="pip-failed-inline-actions">
                                <button
                                  type="button"
                                  className="pip-failed-btn pip-failed-btn-primary"
                                  disabled={assistant.busy || assistant.cooldown > 0 || !editingFailedText.trim()}
                                  onClick={() => {
                                    follow.current = true;
                                    if (assistant.resendEditedFailedAttempt(item.id, editingFailedText)) {
                                      setEditingFailedId(null);
                                    }
                                  }}
                                >
                                  Resend
                                </button>
                                <button
                                  type="button"
                                  className="pip-failed-btn"
                                  onClick={() => setEditingFailedId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="pip-failed-prompt" title={item.prompt}>
                              {item.prompt}
                              {item.attachments.length > 0 && (
                                <span className="pip-failed-files">
                                  {' '}· {item.attachments.length}{' '}
                                  {item.attachments.length === 1 ? 'file' : 'files'}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        {!isInlineEditing && (
                          <div className="pip-failed-actions">
                            <button
                              type="button"
                              className="pip-failed-btn pip-failed-btn-primary"
                              disabled={assistant.busy || assistant.cooldown > 0}
                              onClick={() => {
                                follow.current = true;
                                assistant.retryFailedAttempt(item.id);
                              }}
                            >
                              <RefreshCw size={12} />
                              <span>Retry</span>
                            </button>
                            <button
                              type="button"
                              className="pip-failed-btn"
                              onClick={() => {
                                const result = assistant.editFailedAttempt(item.id);
                                if (result === 'inline') {
                                  setEditingFailedId(item.id);
                                  setEditingFailedText(item.prompt);
                                } else if (result === 'replaced') {
                                  input.current?.focus();
                                }
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="pip-icon"
                              aria-label="Dismiss failed message"
                              title="Dismiss"
                              onClick={() => {
                                if (editingFailedId === item.id) setEditingFailedId(null);
                                assistant.dismissFailedAttempt(item.id);
                              }}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {assistant.cooldown > 0 && (
                <p className="pip-notice" role="status">
                  Provider cooling down — try again in {assistant.cooldown}s.
                </p>
              )}
              {assistant.notice && (
                <p className="pip-notice" role="status">
                  {assistant.notice}
                  {assistant.notice.startsWith('Connect a provider')&&<button type="button" className="pip-connect-btn" onClick={assistant.openSettings}>Pip Settings</button>}
                </p>
              )}

              {/* Quick Document Actions when PDF/docs are attached */}
              {hasDocuments && !assistant.draft.trim() && !assistant.busy && !processing && (
                <div className="pip-doc-actions" aria-label="Quick document actions">
                  {DOC_QUICK_ACTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      className="pip-doc-action-btn"
                      onClick={() => {
                        follow.current = true;
                        void assistant.send(false, item.prompt);
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Attached Files Strip */}
              {hasAttachments && (
                <div className="pip-attachments-strip">
                  {assistant.attachments.map((item) => (
                    <div key={item.id} className="pip-attachment-tile">
                      {item.image ? (
                        <img
                          alt={item.name}
                          src={`data:${item.image.mime};base64,${item.image.base64}`}
                          className="pip-attachment-thumb"
                        />
                      ) : (
                        <span className="pip-attachment-icon">
                          <AttachmentKindIcon kind={item.kind} className="w-4 h-4" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="pip-attachment-name" title={item.name}>
                          {item.name}
                        </div>
                        <div className="pip-attachment-meta">{formatAttachmentMeta(item)}</div>
                      </div>
                      <button
                        type="button"
                        className="pip-icon"
                        onClick={() => assistant.removeAttachment(item.id)}
                        aria-label={`Remove ${item.name}`}
                        title="Remove attachment"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Elevated Studio Composer Card */}
              <div className="pip-input" role="group" aria-label="Message composer">
                {showPopover && popover && (
                  <div
                    ref={popoverRef}
                    className="pip-command-popover"
                  >
                    <div className="pip-popover-head">
                      <div className="min-w-0">
                        <div className="pip-popover-title" title={popover.title}>{popover.title}</div>
                        {popover.subtitle && (
                          <div className="pip-popover-subtitle">{browse&&assistant.draft?"Choose a command for your draft":popover.subtitle}</div>
                        )}
                      </div>
                      <div className="pip-popover-head-actions">
                        {popover.canSwitchSubject && (
                          <button
                            type="button"
                            className="pip-popover-switch"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setForceSubjectPicker(true);
                              setMenuCursor({ key: popoverKey, index: 0 });
                            }}
                          >
                            Switch subject
                          </button>
                        )}
                        <button
                          type="button"
                          className="pip-icon"
                          aria-label="Close picker"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => { setNextScope(undefined); setDismissedPopoverKey(popoverKey); setBrowse(false); }}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="pip-popover-list" id={pickerListId} role="listbox" aria-label={popover.title}>
                      {popover.items.map((option, index) => {
                        const isActive = activeMenuIndex === index;
                        const optionId = pickerOptionId(option.key);
                        return (
                          <button
                            key={option.key}
                            type="button"
                            id={optionId}
                            role="option"
                            tabIndex={-1}
                            aria-labelledby={optionId + '-label'}
                            aria-describedby={optionId + '-detail'}
                            aria-selected={isActive}
                            className="pip-popover-option"
                            title={option.path ?? option.label}
                            data-active={isActive}
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setMenuCursor({ key: popoverKey, index })}
                            onClick={() => insertPopoverItem(option)}
                          >
                            <span className="pip-popover-option-main">
                              {option.mode === 'subject' && (
                                <span
                                  className="pip-popover-dot"
                                  style={{ background: option.color || 'var(--accent)' }}
                                  aria-hidden="true"
                                />
                              )}
                              {option.mode === 'channel' && (
                                <Hash size={13} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                              )}
                              {(option.mode === 'chapter' || option.mode === 'unit') && (
                                <AtSign size={12} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                              )}
                              <span className="pip-popover-option-label" id={optionId + '-label'}>{option.label}</span>
                              {option.badge && (
                                <span className="pip-popover-badge">{option.badge}</span>
                              )}
                            </span>
                            <span className="pip-popover-option-detail" id={optionId + '-detail'} title={option.detail}>{option.detail}</span>
                          </button>
                        );
                      })}
                    </div>
                    {!popover.items.length && (
                      <div className="pip-popover-empty" role="status">No matching items in your workspace.</div>
                    )}

                    <div className="pip-popover-footer">
                      <span>↑↓ navigate</span>
                      <span>Enter select</span>
                      <span>Tab / Esc close</span>
                    </div>
                  </div>
                )}

                {phone && <button type="button" className="phone-add" aria-haspopup="dialog" aria-label="Add to chat" onClick={()=>setMenu('tools')}><Plus/></button>}
                <textarea
                  ref={input}
                  aria-label={`Message ${petName}`}
                  aria-autocomplete="list"
                  aria-haspopup="listbox"
                  aria-controls={showPopover ? pickerListId : undefined}
                  aria-activedescendant={showPopover && popover && activeMenuIndex >= 0
                    ? pickerOptionId(popover.items[activeMenuIndex].key)
                    : undefined}
                  placeholder={
                    hasDocuments
                      ? 'Ask a question about your attached document(s), or press Enter to summarize…'
                      : phone ? 'Ask '+petName+'…' : localComposer ? 'Ask about your work, or type @ for a subject…' : `Ask ${petName} anything…`
                  }
                  rows={1}
                  value={assistant.draft}
                  onChange={(event) => {
                    const prefix=browse && !assistant.draft && /^[a-z]/i.test(event.target.value) ? '/' : '';
                    const value = prefix + event.target.value;
                    const caret = prefix.length + (event.target.selectionStart ?? event.target.value.length);
                    if (!nextPicker || value.slice(0, nextPicker.caret) !== assistant.draft.slice(0, nextPicker.caret)) {
                      setNextScope(undefined);
                      const beforeCaret = value.slice(0, caret);
                      if (beforeCaret.endsWith(' ') && beforeCaret.includes('@') && composerAllowsChildScope(value)) {
                        const resolved = resolveInlineMentions(beforeCaret, app.subjects, assistant.draftMentions.pinnedMentions);
                        const lastToken = resolved.unitToken ?? resolved.subjectToken;
                        if (lastToken && !resolved.chapter && beforeCaret.endsWith(lastToken + ' ')) {
                          setNextScope({ mode: resolved.unitToken ? 'chapter' : 'unit', caret, chatId: assistant.active.id });
                        }
                      }
                    }
                    setDismissedPopoverKey('');
                    assistant.setDraft(value);
                    setCursorIndex(caret);
                  }}
                  onSelect={(event) => {
                    const target = event.currentTarget;
                    setCursorIndex(target.selectionStart ?? assistant.draft.length);
                  }}
                  onClick={(event) => {
                    const target = event.currentTarget;
                    setCursorIndex(target.selectionStart ?? assistant.draft.length);
                  }}
                  onKeyDown={(event) => {
                    if (isImeComposingEvent(event)) return;
                    if (showPopover && popover) {
                      if (event.key === 'Escape' || event.key === 'Tab') {
                        if (event.key === 'Escape') event.stopPropagation();
                        if (event.key === 'Escape' || (!event.shiftKey && (popover.mode === 'unit' || popover.mode === 'chapter'))) {
                          event.preventDefault();
                        }
                        setNextScope(undefined);
                        setDismissedPopoverKey(popoverKey);
                        setBrowse(false);
                        if (!browse && popover.query === '' && assistant.draft.slice(popover.replaceStart, popover.replaceEnd) === '@') {
                          assistant.setDraft(assistant.draft.slice(0, popover.replaceStart) + assistant.draft.slice(popover.replaceEnd));
                          setCursorIndex(popover.replaceStart);
                          requestAnimationFrame(() => input.current?.setSelectionRange(popover.replaceStart, popover.replaceStart));
                        }
                        return;
                      }
                      if (popover.items.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                        event.preventDefault();
                        const len = popover.items.length;
                        const next =
                          activeMenuIndex < 0
                            ? event.key === 'ArrowDown'
                              ? 0
                              : len - 1
                            : (activeMenuIndex + (event.key === 'ArrowDown' ? 1 : -1) + len) % len;
                        setMenuCursor({ key: popoverKey, index: next });
                        return;
                      }
                      if (event.key === 'Enter' && !event.shiftKey) {
                        if (popover.items.length > 0) {
                          event.preventDefault();
                          insertPopoverItem(popover.items[Math.max(0, activeMenuIndex)]);
                          return;
                        }
                      }
                    }
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      if (!assistant.busy && !processing) {
                        follow.current = true;
                        void sendDraft();
                      }
                    }
                  }}
                  onPaste={(event) => {
                    const files = Array.from(event.clipboardData.files);
                    if (files.length && configured && assistant.available && !assistant.busy) {
                      event.preventDefault();
                      void attachFiles(files);
                    }
                  }}
                />

                {canChooseSource && availableSources.length > 0 && (
                  <label className="pip-command-source">
                    Source
                    <select aria-label="Pip study source" value={sourceId} onChange={event => setChosenSource({ key: sourceKey, id: event.target.value })}>
                      <option value="">{draftScope?.scope?.subjectId ? 'Use linked notes' : 'Automatic or text in this message'}</option>
                      {availableSources.map(note => <option key={note.id} value={note.id}>{note.title}</option>)}
                    </select>
                  </label>
                )}
                <div className="pip-input-bar">
                  <div className="pip-actions">
                    <Button variant="outline" size="sm" type="button" className="pip-attach-btn pip-tools-btn"  aria-haspopup="dialog"
                      aria-label="Study Tools" title="Study Tools" onClick={() => setStudyOpen({ chat: assistant.activeId })}>
                      <BookOpen size={15} />{!floating && <span>Study Tools</span>}
                    </Button>
                    {assistant.evidence.materials.length > 0 && (
                      <button type="button" className="pip-attach-btn" aria-haspopup="dialog"
                        aria-label="Review local passages" title="Review local passages"
                        onClick={()=>assistant.setChatTopic(assistant.draft.trim().slice(0,600))}>
                        <BookMarked size={15} />
                        {assistant.evidence.review.pins.length>0 && <sup>{assistant.evidence.review.pins.length}</sup>}
                      </button>
                    )}
                    <input
                      ref={picker}
                      type="file"
                      accept={PIP_ACCEPTED_FILE_TYPES}
                      multiple
                      hidden
                      onChange={(event) => {
                        void attachFiles(event.target.files);
                        event.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      className="pip-attach-btn"
                      title={configured?'Attach a document or image':'Set up Gemini to attach a file'}
                      aria-label="Attach PDF, document, or image"
                      disabled={!configured || assistant.busy || processing || !assistant.available}
                      onClick={() => picker.current?.click()}
                    >
                      <Paperclip size={15} />

                    </button>

                    <Button type="button" size="icon-sm" variant="ghost" className="pip-trigger-btn"
                      aria-label="Browse commands" title="Browse commands (/)"
                      aria-expanded={showPopover && popover?.mode==='command'}
                      onMouseDown={e=>e.preventDefault()}
                      onClick={()=>{
                        if(showPopover&&popover?.mode==='command'){
                          setDismissedPopoverKey(popoverKey);
                          setBrowse(false);
                          return;
                        }
                        setNextScope(undefined);
                        setForceSubjectPicker(false);
                        setDismissedPopoverKey('');
                        setMenuCursor({key:'',index:0});
                        setBrowse(true);
                        input.current?.focus();
                      }}><SquareSlash size={16}/></Button>
                    <button
                      type="button"
                      className="pip-trigger-btn"
                      title="Mention a subject, unit, or chapter"
                      aria-label="Mention subject, unit, or chapter"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertTriggerChar('@')}
                    >
                      <AtSign size={14} />
                    </button>

                    <button
                      type="button"
                      className="pip-trigger-btn"
                      title="Tag a workspace channel (#tasks, #goals, #notes…)"
                      aria-label="Tag workspace channel"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertTriggerChar('#')}
                    >
                      <Hash size={14} />
                    </button>

                    {editionCaps.localBackupImport && <RecoveryButton compact/>}
                    {hasImage && (
                      <select
                        aria-label="Image detail"
                        value={assistant.detail}
                        onChange={(event) =>
                          assistant.setDetail(event.target.value === 'high' ? 'high' : 'standard')
                        }
                        disabled={assistant.busy || processing}
                      >
                        <option value="standard">Standard detail</option>
                        <option value="high">Fine text detail</option>
                      </select>
                    )}

                    {localComposer ? <span className="pip-local-label" role="status" title="Workspace commands run on this device">Local</span> : editionCaps.directGeminiKey ? (
                      <>
                        <span role="status"  className="pip-muted" title={pipGuidance}>
                          {pipStatus}
                        </span>
                        {assistant.available &&
                          assistant.keyStorage !== 'loading' &&
                          (!configured || assistant.geminiHealth === 'failed') && (
                            <button type="button" className="pip-reuse-btn" onClick={assistant.openSettings}>
                              {configured ? 'Check settings' : 'Add key'}
                            </button>
                          )}
                      </>
                    ) : (
                      <span role="status" className="pip-muted">
                        {!assistant.online ? 'Device offline' : configured
                          ? assistant.geminiHealth === 'responded' ? 'Gemini responded' : assistant.geminiHealth === 'failed' ? 'Last Gemini request failed' : 'Gemini configured'
                          : assistant.keyStorage === 'loading' || assistant.serverStatus === 'checking' ? 'Checking Gemini…' : 'Gemini needs setup'}
                      </span>
                    )}
                    {assistant.previousAttachments.length > 0 &&
                      !hasAttachments &&
                      !assistant.busy &&
                      !processing && (
                        <button
                          type="button"
                          className="pip-reuse-btn"
                          onClick={assistant.reusePreviousAttachments}
                        >
                          <RotateCcw size={12} />
                          <span>
                            Reuse {assistant.previousAttachments.length === 1 ? 'file' : 'files'}
                          </span>
                        </button>
                      )}

                    {processing && (
                      <span className="pip-processing" role="status">
                        <Loader2 size={13} className="animate-spin shrink-0" />
                        <span>{processingLabel}</span>
                      </span>
                    )}
                  </div>

                  {/* Right Cluster: Compact Model Selector beside Send/Stop */}
                  <div className="pip-send-cluster">
                    <Popover key={assistant.active.id}>
                      <PopoverTrigger asChild><Button type="button" variant="ghost" size="icon-sm" className="pip-privacy-btn" title="Context & privacy controls" aria-label="Context and privacy controls">
                        <ShieldCheck size={15} />
                      </Button></PopoverTrigger>
                      <PopoverContent side="top" align="end" collisionPadding={12} sideOffset={10} className="pip-context-details pip-preferences" aria-label="Context and privacy">
                        <strong>Context &amp; privacy</strong>
                        <p>
                          {editionCaps.pipContextReview
                            ? 'Local commands such as /tasks stay on this PC. Control what StudyFlow shares with Gemini online; excluded groups are never sent.'
                            : 'Control what StudyFlow shares with Gemini. Changes save automatically and never expand excluded data.'}
                        </p>
                        <div className="pip-privacy-grid" role="group" aria-label="Shared data groups">
                          {(
                            [
                              ['study', 'Study data (schedule, tasks, syllabus)'],
                              ['notes', 'Selected notes'],
                              ['files', 'Attached files'],
                              ['memory', 'Saved preferences'],
                              ['history', 'Recent chat history'],
                            ] as const
                          ).map(([key, label]) => {
                            const historyLocked =
                              key === 'history' &&
                              !(
                                assistant.pipPrivacy.study &&
                                assistant.pipPrivacy.notes &&
                                assistant.pipPrivacy.files &&
                                assistant.pipPrivacy.memory
                              );
                            return (
                              <label key={key} className="pip-privacy-row">
                                <input
                                  type="checkbox"
                                  checked={assistant.pipPrivacy[key]}
                                  disabled={historyLocked}
                                  onChange={(e) => assistant.updatePipPrivacy({ [key]: e.target.checked })}
                                />
                                <span>{label}</span>
                              </label>
                            );
                          })}
                          <label className="pip-privacy-row pip-privacy-row-sep">
                            <input
                              type="checkbox"
                              checked={assistant.pipPrivacy.confirmBeforeSend}
                              onChange={(e) =>
                                assistant.updatePipPrivacy({ confirmBeforeSend: e.target.checked })
                              }
                            />
                            <span>Review dialog before sending</span>
                          </label>
                        </div>
                        {contextChips}
                        {assistant.context.text && assistant.includeContext &&
                          (!assistant.draftMentions.unavailableRememberedScope || assistant.draftMentions.scopeStatus === 'skipped') && (
                          <details>
                            <summary>Inline context preview · {assistant.context.label}</summary>
                            <pre>{assistant.context.text}</pre>
                          </details>
                        )}
                      </PopoverContent>
                    </Popover>
                    {!phone && configured && (
                      <select
                        aria-label="Select Gemini chat model"
                        title="Select Gemini chat model"
                        value={assistant.model}
                        disabled={assistant.busy}
                        onChange={(event) => {
                          const nextModel = event.target.value;
                          if (isModelId(nextModel)) {
                            assistant.updateSettings({
                              ...assistant.settings,
                              models: { ...assistant.settings.models, gemini: nextModel },
                            });
                          }
                        }}
                        className="pip-model-select"
                      >
                        {GEMINI_CHAT_MODELS.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                            {item.tier === 'paid' ? ' (Paid)' : ''}
                          </option>
                        ))}
                      </select>
                    )}

                    {assistant.busy ? (
                      <button
                        type="button"
                        className="pip-send"
                        onClick={assistant.stop}
                        aria-label="Stop reply"
                        title="Stop reply"
                      >
                        <Square size={13} />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="pip-send"
                        disabled={
                          (!isLocalCommand(canonicalDraft.canonicalPrompt) &&
                            !localRead(assistant.draft, assistant.active.messages.at(-1)?.readScope) &&
                            !/^\s*(?:\/evidence|remember|forget)\b/i.test(assistant.draft) &&
                            !(editionCaps.pipTodayBrief && todayIntent(assistant.draft)) &&
                            parseCommand(canonicalDraft.canonicalPrompt)?.name !== 'save' &&
                            (!assistant.available || assistant.cooldown > 0)) ||
                          processing ||
                          (!assistant.draft.trim() && !hasAttachments)
                        }
                        aria-label="Send message"
                        title="Send message"
                      >
                        <ArrowUp size={17} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </form>
          </>
          )}
        </div>

        {/* Dedicated Side Visual Window for Interactive Diagrams & Graphs */}
        {!floating && !isCompanionTab && visualPanelOpen && (
          <aside className="pip-visual-pane" aria-label="Visual window">
            <div className="pip-visual-pane-head">
              <div className="pip-visual-pane-title-group">
                <PanelRight size={15} className="shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="pip-visual-pane-title">Visual window</span>
                {conversationVisuals.length > 1 && (
                  <div className="pip-visual-pane-nav" aria-label="Switch diagram">
                    <button
                      type="button"
                      className="pip-icon"
                      disabled={activeVisualIndex <= 0}
                      onClick={() => {
                        const prevItem = conversationVisuals[activeVisualIndex - 1];
                        if (prevItem) setActiveVisualId(prevItem.id);
                      }}
                      aria-label="Previous diagram"
                      title="Previous diagram"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <span className="pip-visual-pane-counter tabular-nums">
                      {activeVisualIndex + 1} / {conversationVisuals.length}
                    </span>
                    <button
                      type="button"
                      className="pip-icon"
                      disabled={activeVisualIndex >= conversationVisuals.length - 1}
                      onClick={() => {
                        const nextItem = conversationVisuals[activeVisualIndex + 1];
                        if (nextItem) setActiveVisualId(nextItem.id);
                      }}
                      aria-label="Next diagram"
                      title="Next diagram"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>

              <div className="pip-visual-pane-actions">
                <button
                  type="button"
                  aria-pressed={autoOpenVisualWindow}
                  onClick={toggleAutoOpenVisualWindow}
                  title="Automatically open new interactive diagrams and graphs in this side window"
                  className={`pip-visual-auto-btn ${autoOpenVisualWindow ? 'pip-visual-auto-active' : ''}`}
                >
                  {autoOpenVisualWindow && <Check size={12} className="shrink-0" />}
                  <span>Auto-open</span>
                </button>
                <button
                  type="button"
                  className="pip-icon"
                  onClick={() => setVisualPanelOpen(false)}
                  aria-label="Close visual window"
                  title="Close visual window"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="pip-visual-pane-body">
              {activeVisual?.kind === 'interactive' && activeVisual.spec ? (
                <InteractiveWidget
                  key={activeVisual.id}
                  spec={activeVisual.spec}
                  visualId={activeVisual.id}
                  variant="panel"
                  busy={assistant.busy}
                  onSendPrompt={(promptText) => {
                    follow.current = true;
                    void assistant.send(false, promptText);
                  }}
                />
              ) : activeVisual?.kind === 'svg' && activeVisual.svgMarkup ? (
                <AssistantDiagram
                  key={activeVisual.id}
                  markup={activeVisual.svgMarkup}
                  variant="panel"
                />
              ) : (
                <div className="pip-visual-empty">
                  <PanelRight size={22} style={{ color: 'var(--accent)' }} />
                  <h3>Dedicated space for interactive diagrams</h3>
                  <p>
                    Interactive graphs, sliders, and diagrams can open here beside the chat so
                    live readouts and controls stay completely visible while you talk with Pip.
                  </p>
                  <button
                    type="button"
                    aria-pressed={autoOpenVisualWindow}
                    onClick={toggleAutoOpenVisualWindow}
                    className={`pip-toggle-btn ${autoOpenVisualWindow ? 'pip-toggle-active' : ''}`}
                  >
                    {autoOpenVisualWindow && <Check size={13} className="shrink-0" />}
                    <span>
                      {autoOpenVisualWindow
                        ? 'Auto-open new diagrams enabled'
                        : 'Auto-open new diagrams here'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </section>
    </InteractiveValuesContext.Provider>
  );
}
