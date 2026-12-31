import { WorkspaceContext } from './window/ContextMount';
import { DesktopActions } from './window/DesktopActions';
import { ScheduleReply } from './ChatBubble';
import { type ActivityStep, ActivityList, DraftInput, ExecutionActivity, MessageBubble, MessageTime, SendControl } from '../components/ui/pip/Conversation';
import { History } from '../components/ui/pip/History';
import { Suggestions, Welcome } from '../components/ui/pip/Welcome';
import { AttachmentPreview, ChatOptions } from '../components/ui/pip/Options';
import { SquareSlash, MessageCircleDashed, SquarePen, History as HistoryIcon } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent, PopoverHost } from '../components/ui/pip/popover';
import { ChartNoAxesCombined, ListChecks, CircleHelp, Settings2 as SetupIcon } from 'lucide-react';
import { Button } from '../components/ui/button';
import { readProfile } from './portrait/profile';
import { memoryFields } from './studyPreferences';
import { ProgressCard } from './ProgressCard';
import { matchesSyllabusScope } from '../utils/syllabusHierarchy';
import { commandResultLines, commands, isLocalCommand, parseCommand, resolveCommandScope, type CommandLink } from './commands';
import {
  buildCanonicalCommandInput,
  buildComposerPopover,
  composerAllowsChildScope,
  getWorkspaceChannelDef,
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
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  AtSign,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  FilePlus2,
  Hash,
  Maximize2,
  PanelRight,
  Paperclip,
  Pencil,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { isImeComposingEvent } from './pipComposerLogic';
import { useApp } from '../context/AppContext';
import { useAuth } from '../firebase/AuthContext';
import { useAssistant, type ChatMessage, type Conversation } from './AssistantContext';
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
import type { ActivityStarterItem } from './starterSuggestions';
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
import '../components/ui/pip/workspace.css';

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

// #150 ships these exports alongside activityFor and sentAttachment. Lazy resolution
// lets both entry points run against the earlier controller during integration.
type Details = {
  TurnActivity: React.ComponentType<{steps:readonly ActivityStep[];render:(steps:readonly ActivityStep[])=>ReactNode}>;
  SentAttachments: React.ComponentType<{message:ChatMessage}>;
};
function loadDetails(name: 'TurnDetails'): Promise<Details> {
  return import(`./components/${name}.tsx`);
}
const TurnActivity = lazy(async()=>({default:(await loadDetails('TurnDetails')).TurnActivity}));
const SentAttachments = lazy(async()=>({default:(await loadDetails('TurnDetails')).SentAttachments}));

function Activity({steps}: {steps?:readonly ActivityStep[]}) {
  if (!steps?.length) return null;
  return <Suspense fallback={<ExecutionActivity steps={steps}/>}>
    <TurnActivity steps={steps} render={items=><ActivityList steps={items}/>}/>
  </Suspense>;
}

const AssistantMarkdown = lazy(() => import('./AssistantMarkdown'));

const StudyTools = lazy(() => import('./learning/StudyTools'));

export type AssistantChatProps = { onClose?: () => void; detached?: boolean };

export function AssistantChat({ onClose, detached = false }: AssistantChatProps) {
  const floating = !detached && !!onClose;
  const [studyOpen, setStudyOpen] = useState<{ chat: string; reply?: string }>();
  const app = useApp();
  const { user, cloudProfile } = useAuth();
  const assistant = useAssistant();
  // The integration base may predate the #150 event stream.
  const { activityFor } = assistant as typeof assistant & {
    activityFor?: (id: string) => readonly ActivityStep[];
  };

  const [surface, setSurface] = useState<HTMLElement | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [processingLabel, setProcessingLabel] = useState('');
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState('');
  const [savedNoteMsgId, setSavedNoteMsgId] = useState('');
  const historyToggle = useRef<HTMLButtonElement>(null);
  function cancelEdit() {
    const id=editingMessageId;
    setEditingMessageId(null);
    requestAnimationFrame(()=>chatContent.current?.ownerDocument.getElementById(pickerListId+'-edit-'+id)?.focus());
  }
  const [times, setTimes] = useState<Map<string,number>>(()=>new Map());
  const previous = useRef(assistant.active);
  useLayoutEffect(()=>{
    // Only timestamp turns appended while this thread is on screen, never a restored transcript.
    const before = previous.current;
    previous.current = assistant.active;
    if (before.id !== assistant.active.id) {
      setTimes(new Map());
      return;
    }
    const added = assistant.active.messages.slice(before.messages.length);
    if (!added.length) return;
    const now = Date.now();
    setTimes(old => {
      const next = new Map(old);
      for (const message of added) next.set(message.id, now);
      return next;
    });
  },[assistant.active]);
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
  const chatContent = useRef<HTMLDivElement>(null);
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

  const processing = Boolean(processingLabel);
  const filesAllowed = assistant.pipPrivacy.files;
  const canAttach = filesAllowed && configured && !assistant.busy && assistant.available;
  const hasAttachments = filesAllowed && assistant.attachments.length > 0;
  const hasDocuments = filesAllowed && assistant.attachments.some((item) => item.kind !== 'image');
  const imageId = assistant.attachments.find((item) => item.kind === 'image')?.id;
  const hasImage = filesAllowed && !!imageId;
  const currentImageId = useRef(imageId);
  useLayoutEffect(() => { currentImageId.current = imageId; }, [imageId]);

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
      scroller.current.scrollTop = scroller.current.scrollHeight;
      setShowScrollBottom(false);
    }
  }, [assistant.active.messages, historyOpen]);

  useEffect(() => {
    follow.current = true;
    setEditingMessageId(null);
    setShowScrollBottom(false);
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [assistant.activeId, assistant.pipTab]);

  // Invalidate slow decoders before stale results can repopulate the composer.
  useLayoutEffect(() => {
    setProcessingLabel('');
    dragDepth.current = 0;
    setDragging(false);
    return () => { fileRequest.current++; };
  }, [assistant.activeId, assistant.pipTab, canAttach, user?.uid, assistant.settings.provider]);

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

  // Follow late Markdown, images and composer resizes only while reading the latest turn.
  useLayoutEffect(() => {
    const feed = scroller.current;
    if (!feed || !assistant.active.messages.length) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) feed.scrollTop = feed.scrollHeight;
    });
    observer.observe(feed);
    observer.observe(feed.lastElementChild!);
    return () => observer.disconnect();
  }, [assistant.pipTab, assistant.active.messages.length]);

  function closeOverlayHistory() {
    if (!chatContent.current?.clientWidth) {
      setHistoryOpen(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  function scrollToBottom() {
    follow.current = true;
    setShowScrollBottom(false);
    scroller.current?.scrollTo({
      top: scroller.current.scrollHeight,
      behavior: app.preferences.reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  async function attachFiles(fileList?: FileList | File[] | null) {
    if (!fileList || !canAttach) return;
    const files = Array.from(fileList).filter(Boolean);
    if (!files.length) return;

    const request = ++fileRequest.current;
    assistant.setNotice('');

    let selectedImage = false;
    let existingDocs = assistant.attachments.filter((item) => item.kind !== 'image').length;
    const errors: string[] = [];

    for (const file of files) {
      if (request !== fileRequest.current) return;
      const isImg = file.type.startsWith('image/') || /\.(?:png|jpe?g|webp)$/i.test(file.name);
      if (isImg && selectedImage) {
        errors.push('Only one image can be attached at a time. Kept the first image.');
        continue;
      }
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
        if (prepared.kind === 'image' && currentImageId.current !== imageId) {
          errors.push('The attached image changed. Review the current image before sending.');
          continue;
        }
        assistant.addAttachment(prepared);
        if (prepared.kind === 'image') selectedImage = true;
        else existingDocs++;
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
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (!canAttach) return;
    dragDepth.current++;
    setDragging(true);
  }

  function handleDragOver(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = canAttach ? 'copy' : 'none';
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
    const owner = input.current?.ownerDocument;
    const view = owner?.defaultView;
    if (!owner || !view) return;
    const close = (event: MouseEvent) => {
      const path = event.composedPath();
      if (path.some(node => node === popoverRef.current || node === input.current ||
        (node instanceof view.Element && node.matches('.pip-trigger-btn')))) return;
      setDismissedPopoverKey(popoverKey);
      setBrowse(false);
    };
    // Dismissing on pointerdown can move the next button before its click fires.
    owner.addEventListener('click', close);
    return () => owner.removeEventListener('click', close);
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
  const sendDisabled = assistant.busy || processing || assistant.draft.length > CHAT_LIMITS.prompt || (!assistant.draft.trim() && !hasAttachments) ||
    (!filesAllowed && assistant.attachments.length > 0) ||
    (!isLocalCommand(canonicalDraft.canonicalPrompt) &&
      !(editionCaps.pipTodayBrief && todayIntent(assistant.draft)) &&
      draftCommand?.name !== 'save' && (!assistant.available || assistant.cooldown > 0));

  function sendDraft() {
    if (sendDisabled) return;
    follow.current = true;
    void assistant.send(false, undefined, canChooseSource && sourceId ? { sourceNoteId: sourceId } : undefined);
  }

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
    sendDraft();
  }

  function handleStarterClick(item: ActivityStarterItem) {
    if (item.kind === 'file') {
      if (canAttach) picker.current?.click();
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
  const empty = !assistant.active.messages.length;
  const shortcuts = [
    {icon:CalendarClock, title:"Today's agenda", command:'/agenda'},
    {icon:ListChecks, title:'Upcoming deadlines', command:'/due this week'},
    {icon:ChartNoAxesCombined, title:'Study progress', command:'/progress'},
    {icon:BookOpen, title:'Browse syllabus', command:'/syllabus'},
  ];
  const canRead = assistant.includeContext && assistant.pipPrivacy.study;
  const suggested = localComposer ? canRead ? shortcuts : [{icon:CircleHelp,title:'Explore commands',command:'/help'}]
    : canRead ? shortcuts.slice(0,1) : [];
  const starterItems = configured && assistant.available && assistant.online
    ? assistant.activityStarters.filter(item => item.kind !== 'file' || canAttach) : [];
  const title = isCompanionTab ? petName : assistant.active.temporary ? 'Temporary chat' : headerTitle;


  return (
    <InteractiveValuesContext.Provider value={sharedVisualValues}>
    <PopoverHost.Provider value={surface?.ownerDocument.body}>
    <section
      ref={detached ? setSurface : undefined}
      className={`pip-chat flow-workspace ${floating ? 'pip-chat-floating' : 'pip-chat-page'}${
        !floating && !isCompanionTab && visualPanelOpen ? ' pip-visual-open' : ''
      }`}
      data-detached={detached}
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

      <header className="pip-header flow-top">
        <div className="flow-identity">
          {!isCompanionTab && <button type="button" ref={historyToggle} className="pip-icon" aria-expanded={historyOpen}
            onClick={() => setHistoryOpen(open=>!open)} aria-label="Toggle chat history" title="Chat history">
            <HistoryIcon size={18}/>
          </button>}
          <h1 title={title}>{title}</h1>
        </div>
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
                tabIndex={isCompanionTab ? -1 : 0} aria-selected={!isCompanionTab}
                onClick={() => assistant.setPipTab('study')}
                className={`pip-mode-tab ${!isCompanionTab ? 'pip-mode-tab-active' : ''}`}
              >
                Study Chats
              </button>
              <button
                type="button"
                role="tab"
                tabIndex={isCompanionTab ? 0 : -1} aria-selected={isCompanionTab}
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


        <div className="flow-utilities">
          {!isCompanionTab && <>
            <WorkspaceContext />
            <DesktopActions />
            {!assistant.active.temporary && <button type="button" className="pip-icon" disabled={assistant.busy}
              aria-label="Temporary chat" onClick={()=>{assistant.newTemporaryChat();closeOverlayHistory();requestAnimationFrame(()=>input.current?.focus())}}
              title="Temporary chat stays out of saved history"><MessageCircleDashed size={18}/></button>}
            <button type="button" className="flow-new" aria-label="New chat" title="New chat"
              disabled={assistant.busy || (empty && !assistant.active.temporary)}
              onClick={()=>{assistant.newChat();closeOverlayHistory();requestAnimationFrame(()=>input.current?.focus())}}>
              <SquarePen size={16}/><span>New chat</span>
            </button>
          </>}
          <ChatOptions workspace={isCompanionTab?undefined:{enabled:assistant.includeContext,toggle:()=>assistant.setIncludeContext(!assistant.includeContext)}}
            visual={floating||isCompanionTab?undefined:{enabled:visualPanelOpen,toggle:toggleVisualWindow}}
            extra={!isCompanionTab && editionCaps.localBackupImport ? <RecoveryButton/> : undefined}
            onSettings={detached ? undefined : assistant.openSettings}/>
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
      </header>

      <div className={`pip-chat-body${!isCompanionTab && historyOpen ? ' pip-history-open' : ''}`}>
        {/* Threads Sidebar */}
        {!isCompanionTab && historyOpen && (
          <History active={assistant.activeId} disabled={assistant.busy} query={historyQuery} search={setHistoryQuery}
            threads={filteredConversations.filter(chat=>!chat.temporary).map(chat=>({
              id:chat.id, title:displayTitle(chat), turns:chat.messages.filter(message=>message.role==='user').length,
            }))}
            rename={assistant.renameChat} remove={assistant.removeChat}
            close={()=>{setHistoryOpen(false);historyToggle.current?.focus()}}
            select={id=>{if(id!==assistant.activeId)assistant.switchChat(id); closeOverlayHistory()}}/>
        )}

        {/* Main Chat Window (Inside Mode Switcher + Study Chat or Companion Stream) */}
        <div ref={chatContent} className="pip-chat-content" data-empty={!isCompanionTab && empty && !activeFailedAttempts.length}>
          {editionCaps.pipTodayBrief && assistant.todayView && (
            <TodayPanel
              app={app}
              timezone={assistant.settings.timezone}
              intent={assistant.todayView}
              paused={
                !assistant.includeContext ||
                assistant.draftMentions.dismissedChannels.some((channel) =>
                  ['calendar', 'tasks', 'syllabus', 'focus'].includes(channel),
                )
              }
              close={() => assistant.setTodayView(null)}
            >
              {!detached && editionCaps.localCompanionSync && (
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
            role="region"
            aria-label="Conversation"
            tabIndex={0}
            ref={scroller}
            onScroll={(event) => {
              const el = event.currentTarget;
              const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              follow.current = distanceFromBottom < 90;
              setShowScrollBottom(distanceFromBottom > 140);
            }}
          >
            <div className="sr-only" role="status">
              {copied ? 'Message copied' : savedNoteMsgId ? (app.durableWorkspace ? 'Note saved' : 'Note added to preview') : ''}
            </div>
            <div className="pip-messages-inner">
              {empty && !activeFailedAttempts.length && <Welcome face={<PetFace/>} temporary={!!assistant.active.temporary} local={localComposer}/>}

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
                        <MessageBubble side="user" label={userDisplayName}>
                          {msgAttachments.length > 0 && ('sentAttachment' in assistant ? (
                            <Suspense fallback={<span role="status">Opening file details…</span>}>
                              <SentAttachments message={message}/>
                            </Suspense>
                          ) : (
                            <div className="pip-message-files">
                              {msgAttachments.map((file, idx) => (
                                <div key={idx} className="pip-message-file-card">
                                  <AttachmentKindIcon kind={file.kind} className="w-4 h-4 shrink-0"/>
                                  <div className="min-w-0">
                                    <div className="pip-message-file-name">{file.name}</div>
                                    <div className="pip-message-file-meta">Preview unavailable · Reattach to inspect</div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ))}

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
                                  if (isImeComposingEvent(e)) return;
                                  if (e.key === 'Escape') {
                                    e.stopPropagation(); cancelEdit();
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
                                  onClick={cancelEdit}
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
                            <p className="pip-user-text" dir="auto">
                              {renderHighlightedUserText(message.text, message.sentMentions)}
                            </p>
                          )}

                        </MessageBubble>

                        {!isEditingThisUser && !assistant.busy && (
                          <div className="pip-user-actions">
                            <MessageTime at={times.get(message.id)}/>
                            {message.text && <button type="button" className="pip-copy-btn" aria-label="Copy message"
                              title="Copy message" onClick={async()=>{
                                try {await navigator.clipboard.writeText(message.text);setCopied(message.id)}
                                catch {assistant.setNotice('Could not copy the message. Select its text to copy it.')}
                              }}>{copied===message.id?<Check size={14}/>:<Clipboard size={14}/>}</button>}
                            <button
                              type="button"
                              className="pip-copy-btn"
                              aria-label="Edit message"
                              title="Edit and resend message"
                              id={pickerListId+'-edit-'+message.id}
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

                const activity = activityFor?.(message.id) ?? [];
                const bubbles = message.state === 'complete' ? replyBubbles(message.text) : [message.text];
                const result = message.localCommand && message.readScope?.name!=='example' ? commandResultLines(message.text, message.commandLinks ?? []) : undefined;
                const resultLinks = result?.remaining ?? message.commandLinks ?? [];
                return (
                  <div key={message.id} className="pip-row pip-row-assistant">
                    <PipChatAvatar working={message.state === 'streaming'} />

                    <div className="pip-assistant-batch">
                    <MessageBubble side="assistant" label={petName} at={times.get(message.id)}>
                      <Activity steps={activity}/>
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
                          <Suspense fallback={<p className="flow-format">{bubbles[0]}</p>}>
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
                        message.state === 'streaming' ? (activity.length ? null :
                          <span role="status" className="sr-only">Reply in progress</span>) :
                          <p role="status">{message.errorMessage || 'Reply stopped.'}</p>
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
                                aria-label={copied===message.id?'Copied reply':'Copy reply'}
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
                    </MessageBubble>
                    {bubbles.slice(1).map((bubble, index) => <MessageBubble key={index} side="assistant" label={petName} follow>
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
                    </MessageBubble>)}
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
                          <Activity steps={(item as { activity?: ActivityStep[] }).activity}/>
                          <div className="pip-failed-error">{item.errorMessage} <MessageTime at={item.createdAt}/></div>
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

              {assistant.draft.length > CHAT_LIMITS.prompt * .9 && <p role="status" className="flow-limit">
                {assistant.draft.length.toLocaleString()} / {CHAT_LIMITS.prompt.toLocaleString()} characters
              </p>}
              {assistant.cooldown > 0 && (
                <p className="pip-notice" role="status">
                  Try again in {assistant.cooldown}s.
                </p>
              )}
              {assistant.notice && (
                <p className="pip-notice" role="status">
                  {assistant.notice}
                  {!detached && assistant.notice.startsWith('Connect a provider')&&<button type="button" className="pip-connect-btn" onClick={assistant.openSettings}>Pip Settings</button>}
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

              {processing && <ExecutionActivity steps={[{id:'prepare',label:processingLabel,state:'running'}]}/>}
              {/* Attached Files Strip */}
              {hasAttachments && (
                <div className="pip-attachments-strip" role="group" aria-label="Attachments" aria-live="polite">
                  {assistant.attachments.map((item) => (
                    <div key={item.id} className="pip-attachment-tile">
                      {item.image || item.document?.text ? (
                        <AttachmentPreview name={item.name} text={item.document?.text}
                          src={item.image?`data:${item.image.mime};base64,${item.image.base64}`:undefined} />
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
                        {item.image && (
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
                      </div>
                      <button
                        type="button"
                        className="pip-icon"
                        onClick={() => {
                          assistant.removeAttachment(item.id);
                          input.current?.focus();
                        }}
                        aria-label={`Remove ${item.name}`}
                        title="Remove attachment"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {localComposer && !assistant.notice && assistant.draft.trim() && !isLocalCommand(canonicalDraft.canonicalPrompt) &&
                <div role="status" className="text-xs flex items-center justify-between gap-2">
                  <span>Local mode · Try /agenda or /tasks. Other questions may need an online connection.</span>
                  {!detached && <Button type="button" size="sm" variant="outline" onClick={assistant.openSettings}>Pip settings</Button>}
                </div>}
              {(!assistant.includeContext || assistant.active.temporary) && <div className="flow-scope">
                {assistant.active.temporary && <span>Temporary · History off</span>}
                {!assistant.includeContext && <button type="button" onClick={()=>assistant.setIncludeContext(true)}>Workspace paused · Resume</button>}
              </div>}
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

                <DraftInput
                  ref={input}
                  maxLength={CHAT_LIMITS.prompt}
                  aria-label={`Message ${petName}`}
                  aria-description="Enter to send. Shift + Enter for a new line."
                  aria-autocomplete="list"
                  aria-haspopup="listbox"
                  aria-controls={showPopover ? pickerListId : undefined}
                  aria-activedescendant={showPopover && popover && activeMenuIndex >= 0
                    ? pickerOptionId(popover.items[activeMenuIndex].key)
                    : undefined}
                  placeholder={
                    hasDocuments
                      ? 'Ask about your files or press Enter to summarize…'
                      : hasImage ? 'Ask a question or send the image on its own…'
                      : localComposer ? 'Type / for commands or @ for a subject…' : `Ask ${petName} anything…`
                  }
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
                        if(event.repeat){event.preventDefault();return;}
                        if (popover.items.length > 0) {
                          event.preventDefault();
                          insertPopoverItem(popover.items[Math.max(0, activeMenuIndex)]);
                          return;
                        }
                      }
                    }
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      if (!event.repeat) sendDraft();
                    }
                  }}
                  onPaste={(event) => {
                    const files = Array.from(event.clipboardData.files);
                    if (files.length && canAttach) {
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
                      title={!filesAllowed ? 'Enable Attached files in Context and privacy controls' :
                        configured ? hasImage ? 'Attach a document or replace the image' : 'Attach a document or image' :
                        'Enable online replies to attach a file'}
                      aria-label="Attach PDF, document, or image"
                      disabled={!canAttach || processing}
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



                    {canAttach && !activeFailedAttempts.length && assistant.previousAttachments.length > 0 &&
                      !hasAttachments &&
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
                            ? 'Local commands such as /tasks stay on this PC. Choose what to share online. Excluded groups stay private.'
                            : 'Choose what to share online. Changes save automatically.'}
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
                    {configured && (
                      <select
                        aria-label="Select chat model"
                        title="Select chat model"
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
                            {item.label.replace(/^Gemini /i, '')}
                            {item.tier === 'paid' ? ' (Paid)' : ''}
                          </option>
                        ))}
                      </select>
                    )}

                    <SendControl busy={assistant.busy} onStop={assistant.stop} disabled={sendDisabled}
                      title={hasImage && !hasDocuments && !assistant.draft.trim() ? 'Send image (Enter)' : 'Send message (Enter)'}/>
                  </div>
                </div>
              </div>
            </div>
          </form>
          {empty && !hasAttachments && !activeFailedAttempts.length && (
            <Suggestions items={starterItems} choose={handleStarterClick} disabled={assistant.busy || processing}
              shortcuts={suggested.map(({icon,title,command})=>({icon,title,onClick:()=>void assistant.send(false,command)}))}
              extra={!detached && !configured && assistant.available && assistant.keyStorage!=='loading' ?
                <Button type="button" variant="ghost" onClick={assistant.openSettings}><SetupIcon/>Set up online replies</Button>
                : !assistant.available ? <p role="status">Online replies are unavailable.</p> : undefined}/>
          )}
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
    </PopoverHost.Provider>
    </InteractiveValuesContext.Provider>
  );
}
