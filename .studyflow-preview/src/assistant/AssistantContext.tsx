import { parsePlannerPrompt } from './plannerPrompt';
import type { PlannerTurn } from './PlannerCard';
import { trackActivity, displaySteps, type Step, type ActivityStep } from './activity';
import { RequestFailure, requestFailure } from './requestFailure';
import { useWorkspaceContext, languages } from './intelligence/memory/useWorkspaceContext';
import { WorkspaceDialog } from './intelligence/memory/WorkspaceContext';
import { EvidenceDialog } from './intelligence/evidence/EvidencePanel';
import { emptyReview, choice, identity, type Material, type Review } from './intelligence/evidence';
import type { startTurn } from './intelligence/controller/index.ts';
type IntelligenceTurn = ReturnType<typeof startTurn> | null;
import { continuationSnapshot, continuePrompt, partialProse } from './replyRecovery';
import './review.css';
import { pipScope, pipProjection, permittedSources, blockedNoteRequest, NOTES_OFF } from './pipBoundary';
import { CALENDAR_MOVE_GUIDANCE, CALENDAR_MOVE_UNVERIFIED, hasUnboundOneOffTiming, looksLikeCalendarMove,
  makeCalendarMoveEdit, resolveCalendarMove } from './calendarMoveProposal';
import { GOAL_LINK_GUIDANCE, GOAL_LINK_UNVERIFIED, looksLikeGoalTaskLink, makeGoalTaskLinkEdit, resolveGoalTaskLink } from './goalTaskLinkProposal';
import { registerTone } from '../../../src/companion/tone';
import { protectsHistoryFromRewrite } from './historyEdit';
import { projectPracticeQuizzes } from './practiceDiagnostics';
import {
  captureCompletedTaskReview, COMPLETED_TASK_SCOPE, COMPLETED_TASK_UNAVAILABLE, COMPLETED_TASK_UNVERIFIED,
  isExactCompletedTaskClear, looksLikeCompletedTaskClear, makeCompletedTaskReview,
} from './completedTaskReview';
import {
  couldBeSeriesSubjectRequest, makeSeriesSubjectEdit, matchesSeriesSubjectAction, recurringSubjectId, resolveSeriesSubjectRequest,
  seriesSubjectBaselineMatches, SERIES_SUBJECT_GUIDANCE, SERIES_SUBJECT_SAVE_UNVERIFIED, SERIES_SUBJECT_UNAVAILABLE,
  type SeriesSubjectApproved,
} from './seriesSubjectProposal';
import type { SyllabusScope } from '../utils/syllabusHierarchy';
import { commandDisplay, commands, executeReadCommand, parseCommand, resolveCommandScope, scopeReferences, subjectOnlyReadScopeNotice, type CommandLink, type CommandPart } from './commands';
import { commandSources, commandEvidence, commandReview, tutorInstructions } from './commandSources';
import { inspectInteractiveReply, interactiveFallback, isolateMalformedInteractiveFence, repairInteractiveReply } from './interactiveReply';
import { isExplicitMemoryInstruction, replyHistory } from './replyHistory';
import { interpretTurn } from './turnMeaning';
import { enabledMemory, memoryFields, relevantPreferences, updateSavedMemory, type MemoryUpdate } from './studyPreferences';
import { responsePreferences } from './responsePreferences';
import type { ProgressSummary, ProgressReviewArea } from './progressSummary';
import { isIdleForPipFocus, matchesPipFocusStart, parsePipFocusSubjectTail, pipPomodoroMinutes, PIP_FOCUS_BUSY, PIP_FOCUS_GUIDANCE, readPipFocusIntent, type PipFocusBinding } from './pipFocusStart';
import { getEditionCapabilities } from '../domain/capabilities';
import { groups, notesForTurn, outbound, recent, savedPreferences, snapshot, studyProjection, splitPrompt, type Choice } from './outbound';
import { todayIntent } from './today/today';
import {
  COMPANION_STORAGE_KEY as companionKey,
  desktopCompanionGateNotice,
  HISTORY_RETENTION_LIMIT as historyLimit,
  HISTORY_STORAGE_KEY as historyKey,
  readBrowserCompanionHistory as browserCompanionHistory,
  readBrowserConversationHistory,
  retainRecentAndRecoveryChats,
  stripFailedTurns,
  type CompanionSaveGate,
} from './pipHistoryStore';
import type { AppliedActionLink } from './pipReceipts';
import { resolveCompanionFocus } from './companionFocus';
import { validToolArguments } from './toolArguments';
import {
  couldBeTaskDateRequest, hasTaskDateCollision, hasTaskDateField, hintsTaskDateChange, makeTaskDateEdit, matchesTaskDateAction,
  resolveTaskDateRequest, taskDateMatches,
  TASK_DATE_GUIDANCE, TASK_DATE_REJECTED, TASK_DATE_REPLACEMENT_NOTICE, TASK_DATE_SAVE_UNVERIFIED, TASK_DATE_UNAVAILABLE,
} from './taskDateProposal';
import type { CheckIn } from './checkIns';
import { noteDestination, resolveNoteClarification } from './noteDestination';
import { allowedTurnTools } from './turnPermissions';
import {
  allowWorkspaceActions,
  canRegenerateMessage,
  finalizeRegeneratedReceipt,
  MISSING_REGENERATE_ATTACHMENT_NOTICE,
  MISSING_REGENERATE_CONTEXT_NOTICE,
  requiresOriginalAttachments,
  resolveRegenerateBaseMessages,
  resolveTurnAllowedTools,
  shouldRunTurnIntent,
  streamingRegenerateMessage,
} from './regeneration';
import {
  formatAmbiguousSubjectNotice,
  isScopeTurnCommitValid,
  resolveConversationTurnScope,
  resolveLastReadScope,
  SCOPE_CLEARED_REPLY,
  UNAVAILABLE_TASK_CALENDAR_SCOPE,
  validateStructuredScopeIntent,
  type ConversationScopeBoundary,
  type ScopeTurnGuardSnapshot,
} from './conversationScope';
import {
  BOUND_TASK_UNAVAILABLE_NOTICE,
  BOUND_TASK_UNAVAILABLE_REPLY,
  buildBoundTaskPayload,
  extractSingleCandidateTaskLink,
  revalidateBoundTaskSnapshotForReplay,
  validateBoundTaskTurn,
  type BoundTaskSnapshot,
  type ValidatedBoundTask,
} from './boundTask';
import { normalizeReviewEdits, selectedReviewAction } from './reviewPolicy';
import { flushSync } from 'react-dom';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { taskDestination, parseWorkspaceEdit, splitWorkspaceResponse, type WorkspaceEdit } from './workspaceEdit';
import { startTransition, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  buildActivityDigest,
  buildGenericStarters,
} from './starterSuggestions';
import { useApp } from '../context/AppContext';
import { useAuth } from '../firebase/AuthContext';
import {
  A04_AUTHORIZATION_LOST_NOTICE,
  A04_CLARIFICATION_UNRESOLVED_NOTICE,
  A04_CONTINUATION_EXPIRED_NOTICE,
  A04_CONFLICT_REOPEN_NOTICE,
  A04_DESKTOP_REQUIRED_NOTICE,
  A04_DESTINATION_INVALID_NOTICE,
  A04_INSTRUCTIONS_TOO_LONG_NOTICE,
  A04_JOURNAL_FAILED_NOTICE,
  A04_NOTE_DELETED_NOTICE,
  A04_NOTE_REPLACED_NOTICE,
  A04_ORDINARY_SAVE_PENDING_NOTICE,
  A04_REATTACH_EXACT_PDF_NOTICE,
  PDF_NOTE_CONTINUATION_TTL_MS,
  PDF_NOTE_JOURNAL_CONTENT_MAX,
  PDF_NOTE_JOURNAL_TTL_MS,
  PDF_NOTE_SCHEMA_VERSION,
  addTombstone,
  attachmentsMatchFingerprints,
  badgesMatchLiveAttachments,
  buildAttachmentFingerprints,
  buildIsolatedPdfNoteClientContext,
  buildIsolatedPdfNoteContext,
  buildLocalPdfNoteTitle,
  computeAccountScope,
  computeDeterministicPdfNoteId,
  computePdfNoteContentHash,
  computePdfNoteOperationId,
  findActiveContinuation,
  fitsPdfNoteInstructionBudget,
  findActiveJournalByMessageId,
  isTombstoned,
  sanitizePdfNoteDurableState,
  validateLiveNoteDestination,
  type PdfNoteContinuation,
  type PdfNoteDurableState,
  type PdfNoteRecoveryJournal,
  type PdfNoteTombstone,
  type PdfNoteTurnProvenance,
} from './pdfNoteContinuation';
import type { NavRoute } from '../types/studyflow';
import {
  fetchAssistantStatus,
  fetchDashboardOverview,
  isAssistantAvailable,
  retrySeconds,
  sendChat as streamChat,
  streamNotesRestructureClient,
  type ClientRestructureFigure,
} from './chatClient';
import {
  CHAT_LIMITS,
  PROVIDERS,
  type ChatDocument,
  type ChatEvent,
  type ChatRequest,
  type ChatTurn,
  type DashboardAiOverview,
  type Provider,
  type StudyGenerationKind,
  type TokenUsage,
} from './protocol';
import {
  formatAttachmentMeta,
  type ChatMessageAttachmentBadge,
  type PipAttachment,
} from './documentAttachments';
import type { PdfFigure } from '../notes/pdfMarkdown';
import { normalizeMarkdownForDisplay, stripOuterMarkdownFence } from './markdownNormalize';
import {
  explicitlyRequestsCalendarAvailability, localDay, requestClock, workspaceContext, type WorkspacePage,
} from './workspaceContext';
import {
  buildCanonicalCommandInput,
  hasUnresolvedScopeMention,
  removeChannelTokenFromText,
  removeMentionTokenFromText,
  resolveInlineMentions,
  stripRecognizedChannels,
  type PinnedMentionScope,
  type WorkspaceChannelId,
} from './mentions';
import { buildOverviewPayloadText, computeWorkspaceDiagnostics } from './workspaceDiagnostics';
import {
  mergeUsage,
  readSettings,
  readUsage as readScopedUsage,
  usageKey,
  writeSettings,
  writeUsage as writeScopedUsage,
  type AssistantSettings,
  type UsageEntry,
} from './usage';
import {
  buildCompanionContext,
  buildCompanionSystemInstructions,
  countUnreadCompanion,
  createEmptyCompanionThread,
  getEffectiveClock,
  markCompanionRead,
  normalizeCompanionThread,
  resolveContextualReference,
  splitCompanionBubbles,
  type CompanionFailedReply,
  type CompanionMessage,
  type CompanionThreadState,
} from './companion';
import {
  evaluateCompanionOutreach,
  findDueFollowUp,
  isInQuietHours,
} from './companionOutreach';
import {
  buildRescheduledFollowUp,
  detectUserFollowUpRequest,
  parseFollowUpOfferFromReply,
} from './companionFollowUps';
import type { CompanionSuggestion } from './companion';
import type { PipPrivacySettings } from '../types/studyflow';
import {
  effectiveExcludedChannels,
  normalizePipPrivacy,
  planFailedDraftRestore,
} from './pipComposerLogic';

export interface DesktopUsage {
  records: UsageEntry[];
  save: (records: UsageEntry[]) => Promise<void>;
}

export type { AppliedActionLink } from './pipReceipts';

interface TurnContextSelection {
  disclosure?: Choice;
  excludedChannels: WorkspaceChannelId[];
  explicitChannels: WorkspaceChannelId[];
  pinnedMentions?: PinnedMentionScope;
  scope?: SyllabusScope;
  scopeSkipped?: boolean;
  includeWorkspace: boolean;
  boundTask?: BoundTaskSnapshot;
  /** Selected by the first-party Practice Tests coaching button, not inferred from prompt text. */
  practiceQuizId?: string;
}

export interface ChatMessage extends ChatTurn {
  privateContext?: boolean;
  pipRoute?: 'local' | 'gemini';
  edit?: WorkspaceEdit;
  pendingEdits?: WorkspaceEdit[];
  appliedActions?: string[];
  actionLinks?: AppliedActionLink[];
  id: string;
  savePending?: boolean;
  localCommand?: boolean;
  scopeClearBoundary?: boolean;
  commandInput?: string;
  commandSourceId?: string;
  readScope?: CommandPart;
  memoryProposal?: { update: MemoryUpdate; previous?: string; status?: 'saved' | 'dismissed' };
  commandLinks?: CommandLink[];
  recallLinks?: { id: string; title: string }[];
  commandReview?: { raw: string[]; scope?: CommandPart };
  turnContext?: TurnContextSelection;
  sentMentions?: {
    subjectName?: string;
    unitTitle?: string;
    chapterTitle?: string;
    chapterPath?: string;
    channels?: WorkspaceChannelId[];
  };
  suggestedTask?: CheckIn['task'];
  suggestedSession?: CheckIn['session'];
  writeLocked?: boolean;
  pdfNoteProvenance?: PdfNoteTurnProvenance;
  pdfNoteOperationId?: string;
  pdfNoteQuestionId?: string;
  attachment?: string;
  attachments?: ChatMessageAttachmentBadge[];
  generatedImage?: { mime: string; base64: string };
  tokens?: TokenUsage;
  errorMessage?: string;
  partialReply?: 'interrupted' | 'limit' | 'stopped';
  state?: 'streaming' | 'complete' | 'stopped' | 'error';
}

export interface Conversation {
  id: string;
  temporary?: boolean;
  title: string;
  titleSource?: 'default' | 'ai' | 'manual';
  scopeClearBoundary?: ConversationScopeBoundary;
  messages: ChatMessage[];
}

export interface FailedAttempt {
  activity?: ActivityStep[];
  steps?: Step[];
  turnContext?: TurnContextSelection;
  sourceNoteId?: string;
  retryClarification?: boolean;
  readOnly?: boolean;
  pdfNoteRegenerateProvenance?: PdfNoteTurnProvenance;
  baseMessages?: ChatMessage[];
  regenerating?: { message: ChatMessage; user: ChatMessage };
  id: string;
  conversationId: string;
  prompt: string;
  attachments: PipAttachment[];
  errorMessage: string;
  createdAt: number;
}

export interface DesktopHistory {
  exactDurableHistory?: true;
  workspaceScope?: string;
  conversations: Conversation[];
  companion?: CompanionThreadState;
  pdfNoteContinuations?: PdfNoteContinuation[];
  pdfNoteJournals?: PdfNoteRecoveryJournal[];
  pdfNoteTombstones?: PdfNoteTombstone[];
  attachRemountAccount?: (scope: string) => boolean;
  getRemountHistory?: () => Pick<DesktopHistory, 'conversations' | 'companion'>;
  getCompanionSaveEpoch?: () => number;
  getCompanionSaveGate?: (mountedEpoch: number | undefined) => CompanionSaveGate;
  hasUnsavedOrdinaryHistory?: () => boolean;
  subscribeOrdinary?: (notify: () => void) => () => void;
  save: (conversations: Conversation[], companion?: CompanionThreadState, mountedCompanionEpoch?: number) => Promise<void>;
  saveCompanion?: (companion: CompanionThreadState, mountedEpoch?: number) => Promise<void>;
  savePdfNoteState?: (
    updater: (current: Required<PdfNoteDurableState>) => PdfNoteDurableState,
    conversationsOverride?: Conversation[],
    companionOverride?: CompanionThreadState,
  ) => Promise<void>;
}

function browserHistory(key: string): Conversation[] {
  return readBrowserConversationHistory<ChatMessage, Conversation>(key);
}

const documentPrompt = 'Summarize the key concepts, important formulas/tables, and main takeaways from the attached document(s).';
const initial: Conversation = { id: 'first', title: 'New chat', titleSource: 'default', messages: [] };
const createId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const noHistorySubscription = () => () => {};
const noUnsavedHistory = () => false;

function useAssistantController(desktopUsage?: DesktopUsage, desktopHistory?: DesktopHistory, browserScope = "unbound", intelligence?: IntelligenceTurn) {
  const app = useApp();
  const auth = useAuth();
  const accountScope = computeAccountScope({
    firebaseUid: desktopHistory ? undefined : auth.user?.uid,
    googleAccountId: app.preferences.googleAccount?.id,
    googleEmail: app.preferences.googleAccount?.email,
  });
  const accountScopeRef = useRef(accountScope);
  accountScopeRef.current = accountScope;
  const workspaceScope = desktopHistory?.workspaceScope ?? 'desktop-workspace';
  const workspaceScopeRef = useRef(workspaceScope);
  workspaceScopeRef.current = workspaceScope;
  const memoryScopeRef = useRef({ accountScope, workspaceScope });
  if (memoryScopeRef.current.accountScope !== accountScope || memoryScopeRef.current.workspaceScope !== workspaceScope) {
    memoryScopeRef.current = { accountScope, workspaceScope };
  }
  const exactA04DesktopReady = Boolean(
    desktopHistory?.exactDurableHistory === true &&
      typeof desktopHistory.savePdfNoteState === 'function' &&
      app.exactDurablePipNoteReady,
  );
  const scopedHistoryKey = `${historyKey}.${browserScope}`;
  const scopedCompanionKey = `${companionKey}.${browserScope}`;
  const lastStudyReply = useRef(0);
  const currentApp = useRef(app);
  currentApp.current = app;
  const cooldowns = useRef<Partial<Record<Provider, number>>>({});
  const [cooldownTick, setCooldownTick] = useState(() => Date.now());
  const [settings, setSettings] = useState(() => readSettings(browserScope));
  useLayoutEffect(()=>{
    if(!desktopHistory)return;
    return registerTone({read:()=>settings.tone??'balanced',write:tone=>updateSettings({...settings,tone})});
  },[desktopHistory,settings,browserScope]);
  const readUsage = () => readScopedUsage(browserScope);
  const [usage, setUsage] = useState(() => mergeUsage(desktopUsage?.records ?? readUsage()));
  const usageRef = useRef(usage);
  const temporaryChat = useRef(false);
  const recordAttempt = useCallback((row: UsageEntry) => {
    if (temporaryChat.current || !a04MountedRef.current) return;
    const records = desktopUsage ? mergeUsage(usageRef.current, [row]) : writeScopedUsage([...usageRef.current, row], browserScope);
    usageRef.current = records;
    setUsage(records);
    if (desktopUsage) {
      // Enqueue the latest snapshot immediately so desktop flush sees it.
      void desktopUsage.save(records)
        .catch(() => setNotice('Could not save AI usage on this device.'));
    }
  }, [desktopUsage, browserScope]);

  function sendChat(request: ChatRequest, key: string | undefined, signal: AbortSignal,
    options?: Parameters<typeof streamChat>[3]) {
    const dispatch = authorize(request, signal);
    return streamChat(dispatch.payload, key, dispatch.signal, {
      ...options, beforeDispatch() {
        options?.beforeDispatch();
        dispatch.guard();
      }, checkResult: dispatch.check,
    }, row => { if (!dispatch.signal.aborted && !active.temporary) recordAttempt(row); });
  }

  const [geminiHealth, setGeminiHealth] = useState<'responded' | 'failed'>();
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  const [configured, setConfigured] = useState<Provider[]>([]);
  const [serverStatus, setServerStatus] = useState<'checking' | 'connected' | 'unconfigured'>(() =>
    isTauri() ? 'unconfigured' : 'checking',
  );
  const [keyStorage, setKeyStorage] = useState<'loading' | 'windows' | 'session'>(() =>
    isTauri() ? 'loading' : 'session',
  );
  const [keyStorageError, setKeyStorageError] = useState('');
  const [conversations, setConversations] = useState(() => {
    const hydratedJournals = exactA04DesktopReady
      ? sanitizePdfNoteDurableState({
          pdfNoteContinuations: desktopHistory?.pdfNoteContinuations,
          pdfNoteJournals: desktopHistory?.pdfNoteJournals,
          pdfNoteTombstones: desktopHistory?.pdfNoteTombstones,
        })
      : null;
    const startup = desktopHistory?.getRemountHistory?.() ?? desktopHistory;
    const loaded = (startup?.conversations ?? browserHistory(scopedHistoryKey))
      .map((chat) => ({
        ...chat,
        messages: stripFailedTurns(chat.messages ?? []).map((message) => {
          if (!hydratedJournals || message.role !== 'assistant') return message;
          const pendingJournal = findActiveJournalByMessageId({
            journals: hydratedJournals.pdfNoteJournals,
            tombstones: hydratedJournals.pdfNoteTombstones,
            accountScope,
            workspaceScope,
            chatId: chat.id,
            messageId: message.id,
          });
          if (!pendingJournal) return message;
          // Hydrate explicit Retry saving affordance only — zero auto-save or auto-retry on reopen.
          return {
            ...message,
            savePending: true,
            pdfNoteOperationId: pendingJournal.operationId,
            appliedActions: undefined,
            actionLinks: undefined,
          };
        }),
      }))
      .filter((chat) => chat.messages.length > 0);
    return retainRecentAndRecoveryChats(
      [{ ...initial, id: createId() }, ...loaded],
      historyLimit + 1,
      new Set([
        ...(hydratedJournals?.pdfNoteContinuations.map((item) => item.chatId) ?? []),
        ...(hydratedJournals?.pdfNoteJournals.map((item) => item.chatId) ?? []),
      ]),
    );
  });
  const [activeId, setActiveId] = useState(conversations[0].id);
  const [pipTab, setPipTab] = useState<'study' | 'companion'>('study');
  const [todayView, setTodayView] = useState<ReturnType<typeof todayIntent>>(null);
  const [companionThread, setCompanionThread] = useState<CompanionThreadState>(() =>
    normalizeCompanionThread(desktopHistory?.getRemountHistory
      ? desktopHistory.getRemountHistory().companion
      : (desktopHistory?.companion ?? browserCompanionHistory(scopedCompanionKey))),
  );
  const mountedDesktopCompanionEpoch = useRef(desktopHistory?.getCompanionSaveEpoch?.());
  const getCompanionSaveGate = useCallback(() =>
    desktopHistory?.getCompanionSaveGate?.(mountedDesktopCompanionEpoch.current) ?? 'current', [desktopHistory]);
  const companionSaveGate = useSyncExternalStore(desktopHistory?.subscribeOrdinary ?? noHistorySubscription, getCompanionSaveGate);
  const companionThreadRef = useRef(companionThread);
  companionThreadRef.current = companionThread;
  const [companionDraft, setCompanionDraft] = useState('');
  const [companionBusy, setCompanionBusy] = useState(false);
  const [companionNotice, setCompanionNotice] = useState('');
  const [companionFailedReply, setCompanionFailedReply] = useState<CompanionFailedReply | null>(null);
  const [highlightedCompanionMessageId, setHighlightedCompanionMessageId] = useState<string | null>(null);
  const pendingReminder = useRef<{
    questionId: string;
    timing: NonNullable<Awaited<ReturnType<typeof interpretTurn>>['timing']>;
    lessonIds: string[];
    expiresAt: number;
  } | null>(null);
  const companionRequest = useRef<AbortController | null>(null);
  const companionUnreadCount = countUnreadCompanion(companionThread);
  const [failedAttempts, setFailedAttempts] = useState<FailedAttempt[]>([]);
  const liveFailures = useRef(failedAttempts);
  liveFailures.current = failedAttempts;
  const [petOpen, setPetOpen] = useState(false);
  const [settingsRequested, setSettingsRequested] = useState(false);
  const [includeContext, setIncludeContextState] = useState(true);
  const includeContextRef = useRef(includeContext);
  includeContextRef.current = includeContext;
  const [draft, setDraft] = useState('');
  const liveDraftRef = useRef(draft);
  liveDraftRef.current = draft;
  const [dismissedChannels, setDismissedChannels] = useState<WorkspaceChannelId[]>([]);
  const dismissedChannelsRef = useRef(dismissedChannels);
  dismissedChannelsRef.current = dismissedChannels;
  const [pinnedMentions, setPinnedMentions] = useState<PinnedMentionScope>({});
  const [skipScopeForTurn, setSkipScopeForTurn] = useState(false);
  const [attachments, setAttachments] = useState<PipAttachment[]>([]);
  const liveAttachments = useRef(attachments);
  liveAttachments.current = attachments;
  const unsavedResults = useRef(new Map<string, {
    summaries: string[];
    links: AppliedActionLink[];
    verify?: () => boolean;
    verifyPersisted?: () => Promise<boolean>;
    failedVerificationMessage?: string;
  }>());
  const pendingNote = useRef<{
    chatId: string;
    questionId: string;
    question: string;
    prompt: string;
    routingText: string;
    subjectId?: string;
    replyNote?: { title: string; content: string };
    attachments: PipAttachment[];
    expiresAt: number;
  } | null>(null);
  // These maps are session-only. Neither is part of a message, a provider
  // payload, the detached-window projection or the durable history.
  const activityLog = useRef(new Map<string, Step[]>());
  const [, redrawActivity] = useState(0);
  const activityFor = (id: string) => displaySteps(activityLog.current.get(id));
  function track(id: string, prior?: Step[]) {
    const epoch = selectionEpoch.current;
    return trackActivity(steps => {
      if (epoch !== selectionEpoch.current || !currentTurn()) return;
      activityLog.current.set(id, steps);
      redrawActivity(i => i+1);
    }, prior);
  }
  const turnFiles = useRef(new Map<string, PipAttachment[]>());
  const [previousAttachments, setPreviousAttachments] = useState<PipAttachment[]>([]);
  const [detail, setDetail] = useState<'standard' | 'high'>('standard');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (busy) return;
    const retained = new Set(conversations.flatMap(chat => chat.messages.map(message => message.id)));
    for (const map of [turnFiles.current, activityLog.current]) {
      for (const id of map.keys()) if (!retained.has(id)) map.delete(id);
    }
  }, [busy, conversations]);
  const [plannerTurn, setPlannerTurn] = useState<PlannerTurn>();
  const [notice, setNotice] = useState('');
  const ordinaryHistoryUnsaved = useSyncExternalStore(
    desktopHistory?.subscribeOrdinary ?? noHistorySubscription,
    desktopHistory?.hasUnsavedOrdinaryHistory ?? noUnsavedHistory,
  );
  const [lastPage, setLastPage] = useState<WorkspacePage>('dashboard');
  const [dashboardOverview, setDashboardOverview] = useState<DashboardAiOverview | null>(null);
  const [dashboardOverviewLoading, setDashboardOverviewLoading] = useState(false);
  const [dashboardOverviewError, setDashboardOverviewError] = useState('');
  const localOnly = intelligence !== undefined && intelligence?.scope.transport !== 'reviewed-remote';
  const pipPrivacy = useMemo(
    () => {
      const policy = normalizePipPrivacy(app.preferences.pipPrivacy);
      if (app.preferences.pipMemoryEnabled === false) policy.memory = false;
      if (intelligence) {
        for (const channel of ['notes', 'files', 'study', 'memory', 'history'] as const)
          policy[channel] &&= intelligence.allowed[channel];
      }
      return normalizePipPrivacy(policy);
    },
    [app.preferences.pipPrivacy, app.preferences.pipMemoryEnabled, intelligence],
  );
  const updatePipPrivacy = useCallback(
    (patch: Partial<PipPrivacySettings>) => {
      const next = normalizePipPrivacy({ ...app.preferences.pipPrivacy, ...patch });
      app.updatePreferences({ pipPrivacy: next });
    },
    [app, pipPrivacy],
  );

  function setIncludeContext(enabled: boolean) {
    scopeEpochRef.current += 1;
    includeContextRef.current = enabled;
    setIncludeContextState(enabled);
  }
  const pastMilestones = useRef<Set<string> | undefined>(undefined);
  const outreachInFlight = useRef(false);
  const outreachRetryAfter = useRef(0);
  const relayWork = useRef(Promise.resolve());
  useEffect(() => {
    if (!getEditionCapabilities().localCompanionSync && isTauri() && app.preferences.pipCheckIns?.phoneDelivery) {
      // Any new timer, task, session or preference state invalidates prior eligibility.
      relayWork.current = relayWork.current.then(async () => {
        await invoke('pip_relay', { action: 'cancel' });
      }).catch(() => {});
    }
  }, [app.focusTimer.running, app.tasks, app.sessions, app.goals, app.focusHistory, app.preferences.pipCheckIns]);
  const keys = useRef<Partial<Record<Provider, string>>>({});
  const activeRequest = useRef<AbortController | null>(null);
  const sendEntryLockRef = useRef(false);
  const retrySaveLockRef = useRef(false);
  const planApprovalLockRef = useRef(false);
  const a04MountedRef = useRef(true);
  useLayoutEffect(() => {
    a04MountedRef.current = true;
    return () => {
      a04MountedRef.current = false;
      scopeEpochRef.current++;
      activeRequest.current?.abort();
      companionRequest.current?.abort();
      pendingReminder.current = null;
      keys.current = {};
    };
  }, []);
  const companionFocusAdmissionRef = useRef<{ run: () => void } | null>(null);
  const [companionFocusAdmission, setCompanionFocusAdmission] = useState<{ run: () => void } | null>(null);
  useEffect(() => {
    if (!companionFocusAdmission) return;
    let cancelled = false;
    // The staged commit lets earlier inbox/task transitions settle. Invoke
    // the existing flush-and-verify path outside React's commit lifecycle.
    queueMicrotask(() => {
      if (cancelled || !a04MountedRef.current || companionFocusAdmissionRef.current !== companionFocusAdmission) return;
      try { companionFocusAdmission.run(); }
      finally {
        companionFocusAdmissionRef.current = null;
        setCompanionFocusAdmission(null);
      }
    });
    return () => { cancelled = true; };
  }, [companionFocusAdmission]);
  const mountedEpoch = useRef(app.getTaskWorkspaceEpoch?.());
  const stillMounted = () => a04MountedRef.current &&
    mountedEpoch.current === currentApp.current.getTaskWorkspaceEpoch?.();
  const requestSeqRef = useRef(0);
  const scopeEpochRef = useRef(0);
  // Saved chat cards are only a transcript. Write authority must come from
  // the current mounted owner's fresh review, never from a rehydrated row.
  const sharingPolicy = JSON.stringify([pipPrivacy, includeContext, app.preferences.pipMemoryEnabled,
    app.preferences.pipMemory, app.preferences.pipScopedMemory, settings.language, settings.tone]);
  // Saving a note invalidates pending operations, but the original attachment
  // still belongs to its sent turn until sharing changes or the turn is removed.
  const previousSharing = useRef(sharingPolicy);
  const sharingEpoch = useRef(0);
  const policyVersion = JSON.stringify([sharingPolicy, app.notes.map(n => [n.id, n.updatedAt])]);
  const selectionEpoch = useRef(0);
  // Admission is per mounted session. Rehydrated rows are never assumed safe.
  const visibleTurns = useRef(new Map<string,string>());
  const reviewGuards = useRef(new WeakMap<object, () => void>());
  const submittedRequests = useRef(new WeakMap<object, string>());
  const forgetDerived = (clearSentFiles = true) => {
    selectionEpoch.current++;
    visibleTurns.current.clear();
    activeRequest.current?.abort();
    companionRequest.current?.abort();
    pendingReminder.current = null;
    pendingNote.current = null;
    setFailedAttempts([]);
    if (clearSentFiles) turnFiles.current.clear();
    activityLog.current.clear();
    setPreviousAttachments([]);
    try { sessionStorage.removeItem('studyflow.pip.learning.v1.' + browserScope + '.session'); } catch { /* unavailable */ }
  };
  const policyStamp = useRef(policyVersion);
  policyStamp.current = policyVersion;
  const previousPolicy = useRef(policyVersion);
  useLayoutEffect(() => {
    if (previousPolicy.current !== policyVersion) {
      previousPolicy.current = policyVersion;
      if (!pipPrivacy.files) setAttachments([]);
      forgetDerived(previousSharing.current !== sharingPolicy || !pipPrivacy.files);
      if (previousSharing.current !== sharingPolicy) sharingEpoch.current++;
      previousSharing.current = sharingPolicy;
    }
    setDashboardOverview(null);
    return () => {
      scopeEpochRef.current++;
      activeRequest.current?.abort();
      companionRequest.current?.abort();
    };
  }, [policyVersion]);
  const freshNaturalMemory = useRef<{
    messageId: string;
    chatId: string;
    scopeEpoch: number;
    workspaceEpoch: number;
    owner: typeof memoryScopeRef.current;
    proposal: NonNullable<ChatMessage['memoryProposal']>;
  } | null>(null);
  const naturalMemoryInFlight = useRef(false);
  const pendingAskPrompt = useRef<{ prompt: string; sourceNoteId?: string; practiceQuizId?: string } | null>(null);
  const [, wakeQueuedAskPrompt] = useState(0);
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  useEffect(() => {
    if (localOnly) return;
    let cancelled = false;
    if (isTauri()) {
      void invoke<Provider[] | null>('assistant_saved_providers')
        .then((providers) => {
          if (cancelled) return;
          setKeyStorage(providers ? 'windows' : 'session');
          setConfigured(providers ?? []);
        })
        .catch((error) => {
          if (cancelled) return;
          setKeyStorage('windows');
          setKeyStorageError(String(error));
        });
      return () => {
        cancelled = true;
      };
    }
    void fetchAssistantStatus().then((status) => {
      if (cancelled) return;
      if (status.geminiConfigured) {
        setServerStatus('connected');
        setConfigured((prev) => (prev.includes('gemini') ? prev : [...prev, 'gemini']));
        setSettings((prev) => {
          if (prev.provider !== 'gemini' && !keys.current[prev.provider]) {
            const next = { ...prev, provider: 'gemini' as const };
            writeSettings(next, browserScope);
            return next;
          }
          return prev;
        });
      } else {
        setServerStatus('unconfigured');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [localOnly]);

  useEffect(() => {
    if (app.route !== 'assistant' && app.route !== 'settings') setLastPage(app.route);
    if (app.route === 'assistant') setPetOpen(false);
  }, [app.route]);

  useEffect(() => {
    const syncUsage = (event: StorageEvent) => {
      if (!desktopUsage && event.key === usageKey + "." + browserScope) setUsage((records) => mergeUsage(records, readUsage()));
    };
    window.addEventListener('storage', syncUsage);
    return () => {
      window.removeEventListener('storage', syncUsage);
      activeRequest.current?.abort();
      companionRequest.current?.abort();
    };
  }, [desktopUsage]);

  const serializeConversations = useCallback((items: Conversation[], pinNewRecovery = false) => {
    const protectedIds = new Set([
      ...(desktopHistory?.pdfNoteContinuations?.filter((item) => item.expiresAt > Date.now()).map((item) => item.chatId) ?? []),
      ...(desktopHistory?.pdfNoteJournals?.map((item) => item.chatId) ?? []),
      // Include a recovery anchor being written now, before it exists in the bridge.
      ...(pinNewRecovery ? items.filter((chat) => chat.messages.some((message) =>
        message.savePending || message.id === chat.messages.at(-1)?.id && message.pdfNoteQuestionId,
      )).map((chat) => chat.id) : []),
    ]);
    const serialized = items
      .filter(chat => !chat.temporary)
      .map((chat) => ({
        ...chat,
        // Workspace edit callbacks, images, and failed turns are never persisted to history.
        messages: stripFailedTurns(chat.messages).map(
          ({ edit: _edit, pendingEdits: _pending, generatedImage: _image, ...message }) => ({
            ...message,
            savePending: undefined,
            state: message.state === 'streaming' ? ('stopped' as const) : message.state,
          }),
        ),
      }))
      .filter((chat) => chat.messages.length > 0);
    return retainRecentAndRecoveryChats(serialized, historyLimit, protectedIds);
  }, [desktopHistory]);

  const persistCompanionSnapshot = useCallback(
    async (thread: CompanionThreadState) => {
      const normalized = normalizeCompanionThread(thread);
      if (desktopHistory) {
        if (desktopHistory.saveCompanion) {
          await desktopHistory.saveCompanion(normalized, mountedDesktopCompanionEpoch.current);
          if (JSON.stringify(desktopHistory.companion) === JSON.stringify(normalized)) {
            mountedDesktopCompanionEpoch.current = desktopHistory.getCompanionSaveEpoch?.();
          }
        } else await desktopHistory.save(serializeConversations(conversationsRef.current), normalized);
      } else {
        localStorage.setItem(scopedCompanionKey, JSON.stringify(normalized));
      }
    },
    [desktopHistory, scopedCompanionKey, serializeConversations],
  );

  const desktopHistoryFingerprint = useRef<string | undefined>(undefined);
  if (desktopHistory && desktopHistoryFingerprint.current === undefined) {
    desktopHistoryFingerprint.current = JSON.stringify([
      serializeConversations(conversations),
      normalizeCompanionThread(companionThread),
    ]);
  }

  const persistA04DurableState = useCallback(
    async (
      updater: (current: Required<PdfNoteDurableState>) => PdfNoteDurableState,
      nextConversations?: Conversation[],
    ): Promise<boolean> => {
      if (!desktopHistory?.exactDurableHistory || !desktopHistory.savePdfNoteState) return false;
      const serialized = nextConversations ? serializeConversations(nextConversations, true) : undefined;
      await desktopHistory.savePdfNoteState(updater, serialized);
      if (serialized) {
        desktopHistoryFingerprint.current = JSON.stringify([serialized, normalizeCompanionThread(desktopHistory.companion)]);
      }
      return true;
    },
    [desktopHistory, serializeConversations],
  );

  // Bound disk writes during long text streams. The normal save below still
  // owns the final result. Never checkpoint an optimistic write or temporary chat.
  useEffect(() => {
    if (!busy || companionBusy) return;
    let lastText = '';
    let saving = false;
    const checkpoint = async () => {
      if (saving || !activeRequest.current || activeRequest.current.signal.aborted) return;
      const items = conversationsRef.current;
      const chat = items.find(item => item.id === activeIdRef.current);
      const tail = chat?.messages.at(-1);
      if (!chat || chat.temporary || !tail?.partialReply || tail.state !== 'streaming') return;
      const text = partialProse(tail.text);
      if (!text || text === lastText) return;
      const saved = serializeConversations(items.map(item => item !== chat ? item : {
        ...item, messages: [...item.messages.slice(0, -1), { ...tail, text, state: 'stopped' as const }],
      }));
      saving = true;
      try {
        if (desktopHistory) await desktopHistory.save(saved, normalizeCompanionThread(companionThreadRef.current),
          mountedDesktopCompanionEpoch.current);
        else localStorage.setItem(scopedHistoryKey, JSON.stringify(saved));
        lastText = text;
      } catch {
        setNotice('Pip could not save a copy of the unfinished answer on this device.');
      } finally { saving = false; }
    };
    const timer = window.setInterval(() => void checkpoint(), 5000);
    return () => window.clearInterval(timer);
  }, [busy, companionBusy, desktopHistory, scopedHistoryKey, serializeConversations]);

  useEffect(() => {
    if (busy || companionBusy) return;
    const saved = serializeConversations(conversations);
    const savedCompanion = normalizeCompanionThread(companionThread);
    const fingerprint = desktopHistory ? JSON.stringify([saved, savedCompanion]) : undefined;
    if (desktopHistory && desktopHistoryFingerprint.current === fingerprint) return;
    if (desktopHistory) desktopHistoryFingerprint.current = fingerprint;
    async function save() {
      try {
        if (desktopHistory) await desktopHistory.save(saved, savedCompanion, mountedDesktopCompanionEpoch.current);
        else {
          localStorage.setItem(scopedHistoryKey, JSON.stringify(saved));
          localStorage.setItem(scopedCompanionKey, JSON.stringify(savedCompanion));
        }
      } catch {
        if (desktopHistory && desktopHistoryFingerprint.current === fingerprint) {
          // Restore eligibility for a subsequent save without reinitializing during render.
          desktopHistoryFingerprint.current = '';
        }
        if (!desktopHistory?.subscribeOrdinary) setNotice('Pip could not save the conversation history on this device.');
      }
    }
    void save();
  }, [busy, companionBusy, conversations, companionThread, desktopHistory, scopedHistoryKey, scopedCompanionKey, serializeConversations]);

  const active = conversations.find((chat) => chat.id === activeId) ?? conversations[0];
  temporaryChat.current = Boolean(active.temporary);
  const lifetime = useMemo(() => ({ controller: new AbortController() }), [policyVersion, activeId, intelligence]);
  useLayoutEffect(() => {
    if (lifetime.controller.signal.aborted) lifetime.controller = new AbortController();
    const revoke = () => {
      lifetime.controller.abort();
      activeRequest.current?.abort();
      companionRequest.current?.abort();
    };
    intelligence?.signal.addEventListener('abort', revoke, { once: true });
    return () => {
      intelligence?.signal.removeEventListener('abort', revoke);
      lifetime.controller.abort();
    };
  }, [lifetime, intelligence]);
  const offlineMessage = 'Local-only turn. Online generation is unavailable.';
  function checkIdentity() {
    intelligence?.check();
    if (intelligence && (intelligence.scope.profile !== browserScope ||
        (intelligence.scope.retention === 'temporary' && !active.temporary)))
      throw new Error('Open the selected profile and chat before continuing.');
  }
  function currentTurn() {
    if (lifetime.controller.signal.aborted || !stillMounted() || activeIdRef.current !== activeId) return false;
    try { checkIdentity(); return true; } catch { return false; }
  }
  function requireRemote() {
    if (localOnly) throw new Error(offlineMessage);
    lifetime.controller.signal.throwIfAborted();
    checkIdentity();
    if (!stillMounted() || policyStamp.current !== policyVersion || activeIdRef.current !== activeId)
      throw new Error('Pip permissions changed.');
  }

  function authorize<T extends object>(input: T, source?: AbortSignal) {
    requireRemote();
    const epoch = scopeEpochRef.current;
    const signal = AbortSignal.any([lifetime.controller.signal, ...(source ? [source] : []),
      ...(intelligence ? [intelligence.signal] : [])]);
    const selection = selectionEpoch.current;
    const body = JSON.stringify(input);
    const payload: T = JSON.parse(body);
    // Bind user submissions to their filtered payload. Recheck scope and permissions on every dispatch.
    const submitted = submittedRequests.current.get(input);
    if (submitted !== undefined && submitted !== body) throw Error('Review the changed request again.');
    function check() {
      signal.throwIfAborted();
      requireRemote();
      reviewGuards.current.get(input)?.();
      if (selection !== selectionEpoch.current || scopeEpochRef.current !== epoch || JSON.stringify(payload) !== body)
        throw new Error('Review the changed request again.');
    }
    function guard() {
      check();
      if (intelligence) intelligence.beforeDispatch(body);
      check();
    }
    return { payload, signal, guard, check };
  }

  // Only these transient source identities and local file text bridge the two
  // review surfaces. Nothing enters the transcript or workspace automatically.
  const [pageReview, setPageReview] = useState(false);
  const [evidenceReview, setEvidenceReview] = useState(emptyReview);
  const [evidenceFile, setEvidenceFile] = useState<Material>();
  const [chatTopic, setChatTopic] = useState<string>();
  const evidencePolicy = permittedSources(pipPrivacy, includeContext, dismissedChannels, active.temporary);
  useLayoutEffect(() => {
    setChatTopic(undefined);
    setEvidenceFile(undefined);
    setEvidenceReview(emptyReview());
  }, [lifetime, evidencePolicy.notes, evidencePolicy.files]);
  // Once pages are restricted, revocation or a settings change must never
  // widen that choice back to the full note.
  useLayoutEffect(() => { setPageReview(false); }, [active.id]);
  const materials: Material[] = [
    ...(evidencePolicy.notes ? app.notes : []),
    ...(evidencePolicy.files && evidenceFile ? [evidenceFile] : []),
  ];
  function reviewPassages(topic: string) {
    if (!currentTurn()) return commandEvidence(browserScope, [], emptyReview(), topic, () => {});
    return commandEvidence(browserScope, materials, evidenceReview, topic, checkIdentity);
  }
  function changeEvidence(next: Review) {
    if (!currentTurn()) return;
    forgetDerived();
    if (!next.documents.some(d => d.id === evidenceFile?.id)) setEvidenceFile(undefined);
    setPageReview(true);
    setEvidenceReview(next);
  }
  function openEvidenceFile(file: Material, topic: string) {
    if (!currentTurn() || !evidencePolicy.files) return;
    const next = { ...emptyReview(), documents: [choice(file)] };
    const { suggestions, label } = commandEvidence(browserScope, [file], next, topic, checkIdentity);
    if (suggestions.length && window.confirm('Pin these matching passages for review? Cancel to choose manually.\n' +
        suggestions.map(p => label(p.key) + ' · ' + p.text.slice(0, 100)).join('\n'))) {
      next.pins = suggestions.map(page => identity(page.key));
    }
    if (!currentTurn()) return;
    forgetDerived();
    setEvidenceFile(file);
    setPageReview(true);
    setEvidenceReview(next);
  }
  const evidence = { materials, review: evidenceReview, change: changeEvidence, openEvidenceFile, reviewPassages };

  const workspaceContextPanel = useWorkspaceContext({
    app, profile:browserScope, conversation:active.id, temporary:!!active.temporary, policy:evidencePolicy,
    review:evidenceReview, reviewed:pageReview, signal:lifetime.controller.signal,
    clearSources:()=>changeEvidence(emptyReview()),
    epoch:selectionEpoch.current, current:currentTurn, invalidate:forgetDerived, reset:active.scopeClearBoundary,
  });
  const cooldownUntil = cooldowns.current[settings.provider] ?? 0;
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - cooldownTick) / 1000));
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setInterval(() => setCooldownTick(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  function providerFailure(provider: Provider, event: Extract<ChatEvent, { type: 'error' }>) {
    if (event.status === 429 || event.status === 503) {
      cooldowns.current[provider] = Date.now() + retrySeconds(event.status, event.retryAfter) * 1000;
      setCooldownTick(Date.now());
    }
    return new RequestFailure(event.status);
  }

  const model = settings.models[settings.provider] ?? PROVIDERS[settings.provider].model;
  const currentPage = app.route === 'assistant' || app.route === 'settings' ? lastPage : app.route;
  const fallbackAttachmentPrompt = attachments.some((item) => item.kind !== 'image')
    ? documentPrompt
    : '';

  useEffect(() => {
    if (!draft.trim()) {
      if (dismissedChannels.length) setDismissedChannels([]);
      if (pinnedMentions.subject || pinnedMentions.unit || pinnedMentions.chapter) setPinnedMentions({});
    }
  }, [draft, dismissedChannels.length, pinnedMentions.subject, pinnedMentions.unit, pinnedMentions.chapter]);

  const canonicalScopeDraft = useMemo(
    () => buildCanonicalCommandInput(draft, app.subjects, pinnedMentions),
    [draft, app.subjects, pinnedMentions],
  );
  const draftResolution = canonicalScopeDraft.resolved;

  useEffect(() => {
    if (skipScopeForTurn && (draftResolution.subject || draftResolution.ambiguousSubjects)) {
      setSkipScopeForTurn(false);
    }
  }, [skipScopeForTurn, draftResolution.subject, draftResolution.ambiguousSubjects]);

  const draftScopeResolution = useMemo(() => {
    // Keep empty composer, ordinary turns, tutors and writes on their existing
    // policy. These three slash drafts use the same canonical command as Send.
    const localCommand = subjectOnlyReadScopeNotice(canonicalScopeDraft.commandName)
      ? parseCommand(canonicalScopeDraft.canonicalPrompt) : undefined;
    const input = {
      baseMessages: active.messages,
      subjects: app.subjects,
      scopeClearBoundary: active.scopeClearBoundary,
      includeWorkspace: includeContext,
      excludedChannels: dismissedChannels,
      skipScopeForTurn,
      inline: canonicalScopeDraft.resolved,
    };
    if (localCommand) {
      const guarded = resolveConversationTurnScope({ ...input, command: localCommand });
      if (guarded.unavailableRememberedScope) return guarded;
    }
    // Preserve presentation/controls for valid and unsupported-child scopes.
    return resolveConversationTurnScope(input);
  }, [active.messages, active.scopeClearBoundary, app.subjects, includeContext,
    dismissedChannels, skipScopeForTurn, canonicalScopeDraft]);

  const draftInheritedScope =
    draftScopeResolution.status === 'active' ? draftScopeResolution.selection : undefined;
  const draftSkippedScope =
    draftScopeResolution.status === 'skipped' ? draftScopeResolution.skippedSelection : undefined;

  const clearConversationScope = useCallback(() => {
    if (busy || activeRequest.current) return;
    const targetId = active.id;
    scopeEpochRef.current += 1;
    setSkipScopeForTurn(false);
    setConversations((items) =>
      items.map((chat) =>
        chat.id !== targetId
          ? chat
          : {
              ...chat,
              scopeClearBoundary: {
                afterMessageId: chat.messages.at(-1)?.id ?? null,
                clearedAt: Date.now(),
              },
            },
      ),
    );
  }, [active.id, busy]);

  useEffect(() => {
    if (!dismissedChannels.length || !draftResolution.explicitChannels.length) return;
    const reAdded = dismissedChannels.filter((id) => draftResolution.explicitChannels.includes(id));
    if (reAdded.length) {
      setDismissedChannels((prev) => prev.filter((id) => !reAdded.includes(id)));
    }
  }, [dismissedChannels, draftResolution.explicitChannels]);

  const permittedApp = useMemo(() => pipProjection(app, permittedSources(pipPrivacy, includeContext, dismissedChannels, active.temporary)),
    [app, pipPrivacy, includeContext, dismissedChannels, active.temporary]);
  const context = useMemo(
    () =>
      workspaceContext(
        permittedApp,
        currentPage,
        draft.trim() || fallbackAttachmentPrompt,
        requestClock(settings.timezone),
        {
          includedChannels: draftResolution.explicitChannels,
          excludedChannels: dismissedChannels,
          subjectId: draftScopeResolution.selection?.subject?.id,
          unitId: draftScopeResolution.selection?.unit?.id,
          chapterId: draftScopeResolution.selection?.chapter?.id,
        },
      ),
    [
      permittedApp,
      currentPage,
      draft,
      fallbackAttachmentPrompt,
      settings.timezone,
      draftResolution.explicitChannels,
      draftScopeResolution.selection?.subject?.id,
      draftScopeResolution.selection?.unit?.id,
      draftScopeResolution.selection?.chapter?.id,
      dismissedChannels,
    ],
  );

  const draftMentions = useMemo(() => {
    const explicitFiltered = context.explicitChannels.filter((id) => !dismissedChannels.includes(id));
    const autoFiltered = includeContext
      ? context.autoChannels.filter((id) => !dismissedChannels.includes(id))
      : [];
    const activeChannels = includeContext ? context.channels : explicitFiltered;
    return {
      subject: draftResolution.subject,
      unit: draftResolution.unitToken ? draftResolution.unit : undefined,
      inheritedScope: draftInheritedScope,
      skippedScope: draftSkippedScope,
      scopeStatus: draftScopeResolution.status,
      unavailableRememberedScope: draftScopeResolution.unavailableRememberedScope,
      chapter: draftResolution.chapter,
      chapterPath: draftResolution.chapterPath,
      ambiguousSubjects: draftResolution.ambiguousSubjects,
      ambiguousChapters: draftResolution.ambiguousChapters,
      explicitChannels: explicitFiltered,
      autoChannels: autoFiltered,
      activeChannels,
      dismissedChannels,
      pinnedMentions,
      setPinnedMentions,
      skipConversationScope: () => {
        scopeEpochRef.current += 1;
        setSkipScopeForTurn(true);
      },
      restoreSkippedScope: () => {
        scopeEpochRef.current += 1;
        setSkipScopeForTurn(false);
      },
      clearConversationScope,
      resolveAmbiguousSubject: (chosen: ReturnType<typeof useApp>['subjects'][number]) => {
        const token = draftResolution.ambiguousSubjects?.token;
        if (token) {
          setDraft((prev) => prev.replace(token, `@${chosen.name}`));
        }
        setPinnedMentions({ subject: { id: chosen.id, label: chosen.name } });
        setSkipScopeForTurn(false);
        setNotice('');
      },
      unDismissChannel: (id: WorkspaceChannelId) => {
        scopeEpochRef.current += 1;
        setDismissedChannels((prev) => {
          const next = prev.filter((item) => item !== id);
          dismissedChannelsRef.current = next;
          return next;
        });
      },
      dismissChannel: (id: WorkspaceChannelId) => {
        scopeEpochRef.current += 1;
        setDraft((prev) => removeChannelTokenFromText(prev, id));
        setDismissedChannels((prev) => {
          const next = prev.includes(id) ? prev : [...prev, id];
          dismissedChannelsRef.current = next;
          return next;
        });
      },
      removeSubjectMention: () => {
        setDraft((prev) => {
          let next = prev;
          if (draftResolution.chapter) {
            next = removeMentionTokenFromText(next, draftResolution.chapter.title, draftResolution.chapter.id);
          }
          if (draftResolution.unitToken && draftResolution.unit) {
            next = removeMentionTokenFromText(next, draftResolution.unit.title, draftResolution.unit.id);
          }
          if (draftResolution.subject) {
            next = removeMentionTokenFromText(next, draftResolution.subject.name, draftResolution.subject.id);
          }
          return next;
        });
        setPinnedMentions({});
      },
      removeUnitMention: () => {
        setDraft(prev => {
          const withoutChapter = draftResolution.chapter
            ? removeMentionTokenFromText(prev, draftResolution.chapter.title, draftResolution.chapter.id) : prev;
          return draftResolution.unit
            ? removeMentionTokenFromText(withoutChapter, draftResolution.unit.title, draftResolution.unit.id) : withoutChapter;
        });
        setPinnedMentions(prev => ({ subject: prev.subject }));
      },
      removeChapterMention: () => {
        setDraft((prev) =>
          draftResolution.chapter
            ? removeMentionTokenFromText(prev, draftResolution.chapter.title, draftResolution.chapter.id)
            : prev,
        );
        setPinnedMentions((prev) => (prev.chapter ? { ...prev, chapter: undefined } : prev));
      },
    };
  }, [
    context,
    dismissedChannels,
    includeContext,
    draftResolution,
    draftInheritedScope,
    draftSkippedScope,
    draftScopeResolution.status,
    draftScopeResolution.unavailableRememberedScope,
    pinnedMentions,
    clearConversationScope,
  ]);
  const available = isAssistantAvailable();

  // Local starters only. Never send a chat digest when opening the assistant.
  const activityStarters = useMemo(() => {
    const generic = buildGenericStarters(false).filter(item => (item.kind === 'file' ? pipPrivacy.files : includeContext && pipPrivacy.study));
    if (!includeContext || !pipPrivacy.study || dismissedChannels.length) return generic;
    const summary = buildActivityDigest({
      conversations: [], subjects: app.subjects, notes: [], selectedNoteId: '',
      tasks: app.tasks, exams: app.exams, sessions: app.sessions, focusHistory: app.focusHistory, quizzes: app.quizzes,
    });
    return [...generic, ...summary.fallbackActivityStarters];
  }, [includeContext, pipPrivacy, dismissedChannels, app.subjects, app.tasks, app.exams, app.sessions, app.focusHistory, app.quizzes]);

  function updateSettings(next: AssistantSettings) {
    setSettings(next);
    writeSettings(next, browserScope);
  }

  async function setKey(provider: Provider, value: string) {
    const key = value.trim();
    if (keyStorage === 'loading') throw new Error('Wait for AI Settings to finish loading.');
    if (keyStorage === 'windows') {
      await invoke('update_assistant_key', { provider, key: key || null });
    } else if (key) {
      keys.current[provider] = key;
    } else {
      delete keys.current[provider];
    }
    setConfigured((items) =>
      key || (!isTauri() && provider === 'gemini' && serverStatus === 'connected') ? [...new Set([...items, provider])] : items.filter((item) => item !== provider),
    );
  }

  function openSettings() {
    setPetOpen(false);
    setSettingsRequested(true);
    app.setRoute('settings');
  }

  function switchChat(id: string) {
    if (busy) return;
    scopeEpochRef.current += 1;
    visibleTurns.current.clear();
    if (active.temporary && active.id !== id) {
      // The sidebar searches every in-memory conversation, even unsaved ones.
      forgetDerived();
      setConversations(items => items.filter(chat => chat.id !== active.id));
    }
    if (pendingNote.current?.chatId !== id) pendingNote.current = null;
    setActiveId(id);
    setDraft('');
    setDismissedChannels([]);
    setPinnedMentions({});
    setSkipScopeForTurn(false);
    setAttachments([]);
    setPreviousAttachments([]);
    setNotice('');
  }

  function newChat() {
    if (busy) return;
    if (!active.messages.length && !active.temporary) return;
    scopeEpochRef.current += 1;
    const id = createId();
    setConversations((items) => retainRecentAndRecoveryChats(
      [{ ...initial, id }, ...items.filter(chat => !chat.temporary)],
      historyLimit + 1,
      new Set([
        ...(desktopHistory?.pdfNoteContinuations?.filter((item) => item.expiresAt > Date.now()).map((item) => item.chatId) ?? []),
        ...(desktopHistory?.pdfNoteJournals?.map((item) => item.chatId) ?? []),
      ]),
    ));
    switchChat(id);
  }

  function newTemporaryChat() {
    if (busy) return;
    scopeEpochRef.current += 1;
    const id = createId();
    setConversations(items => [{ ...initial, id, temporary: true, title: 'Temporary chat', titleSource: 'manual' },
      ...items.filter(chat => !chat.temporary)]);
    switchChat(id);
  }

  function renameChat(id: string, title: string) {
    const name = title.trim().slice(0, 80);
    if (!name || busy) return;
    setConversations((chats) =>
      chats.map((chat) => (chat.id === id ? { ...chat, title: name, titleSource: 'manual' } : chat)),
    );
  }

  async function removeChat(id: string) {
    if (busy || sendEntryLockRef.current || retrySaveLockRef.current || activeRequest.current) return;
    sendEntryLockRef.current = true;
    try {
      scopeEpochRef.current += 1;
      const remaining = conversationsRef.current.filter((chat) => chat.id !== id);
      const next = remaining.length ? remaining : [{ ...initial, id: createId() }];
      if (exactA04DesktopReady && (
        desktopHistory?.pdfNoteContinuations?.some((item) => item.chatId === id) ||
        desktopHistory?.pdfNoteJournals?.some((item) => item.chatId === id)
      )) {
        setBusy(true);
        try {
          await persistA04DurableState((curr) => {
            const cancelled = [
              ...curr.pdfNoteContinuations.filter((item) => item.chatId === id)
                .map((item) => ({ ...item, id: item.id, kind: 'continuation_cancelled' as const })),
              ...curr.pdfNoteJournals.filter((item) => item.chatId === id)
                .map((item) => ({ ...item, id: item.operationId, kind: 'journal_cancelled' as const })),
            ];
            const cancelledState = cancelled.reduce((state, item) => addTombstone(state, {
              id: item.id, kind: item.kind, accountScope: item.accountScope,
              workspaceScope: item.workspaceScope, chatId: id, at: Date.now(),
            }), curr);
            return addTombstone(cancelledState, {
              id: 'a04-removed-chat-' + id, kind: 'chat_removed', accountScope: accountScopeRef.current,
              workspaceScope: workspaceScopeRef.current, chatId: id, at: Date.now(),
            });
          }, next);
        } catch {
          setNotice('Could not remove this chat and its pending PDF note together. Try again.');
          return;
        } finally {
          setBusy(false);
        }
      }
      setConversations(next);
      setFailedAttempts((items) => items.filter((item) => item.conversationId !== id));
      if (pendingNote.current?.chatId === id) pendingNote.current = null;
      if (activeIdRef.current === id) switchChat(next[0].id);
    } finally {
      sendEntryLockRef.current = false;
    }
  }

  const isCalendarRemoval = (edit: WorkspaceEdit) => edit.action === 'delete_event' || edit.action === 'delete_events';
  const calendarRemovalBatchGuidance = 'Nothing was removed. Ask Pip to review one calendar event or one deletion batch at a time.';
  const calendarRemovalUnverified = 'Pip could not verify the calendar removal. Check Planner before trying again.';

  function readCommandReview(message: ChatMessage): WorkspaceEdit[] {
    const review = message.commandReview;
    if (!review) return message.pendingEdits ?? (message.edit ? [message.edit] : []);
    return review.raw.map(raw => {
      const current = currentApp.current;
      const edit = parseWorkspaceEdit(raw, current, false, review.scope?.name === 'plan');
      if (!edit) return {
        action: 'unavailable', title: 'Destination or source is no longer available', confirmation: true,
        apply: () => false,
      };
      const ready = () => !review.scope || resolveCommandScope(review.scope, currentApp.current.subjects).error === undefined;
      return { ...edit, confirmation: true,
        apply: workspace => ready() && edit.apply(workspace),
        applySelected: edit.applySelected ? (workspace, ids) => ready() && edit.applySelected!(workspace, ids) : undefined };
    });
  }

  async function applyWorkspaceEdits(
    edits: WorkspaceEdit[],
    messageId: string,
    selection?: Record<number, string[] | boolean>,
    persistSteps = false,
    exactPlan = false,
  ) {
    if (!currentTurn() || active.temporary) throw new Error('This review expired.');
    if (edits.length > 1 && edits.some(isCalendarRemoval)) return {
      temporary: false, saved: false, appliedSummaries: [], links: [],
      failedSummaries: [calendarRemovalBatchGuidance],
    };
    if (exactPlan) {
      const selected = edits.filter((edit, index) => !selection || selectedReviewAction(edit, selection[index]));
      // This loop persists per-envelope receipts. Never partially apply a plan
      // that pipes multiple selected calendar batches through it.
      if (selected.length > 1 || selected.some(edit => edit.action !== 'create_events')) return {
        temporary: false, saved: false, appliedSummaries: [], links: [],
        failedSummaries: ['Nothing added. Approve one calendar batch at a time.'],
      };
    }
    if (edits.some(edit => edit.commitCompletedTaskReview)) {
      const edit = edits.length === 1 ? edits[0] : undefined;
      const empty = { temporary:false, saved:false, appliedSummaries:[], failedSummaries:[], links:[] };
      if (!edit || (selection && !selectedReviewAction(edit,selection[0]))) return empty;
      if (!edit.commitCompletedTaskReview || !edit.success || persistSteps)
        return { ...empty, failedSummaries:[COMPLETED_TASK_UNAVAILABLE] };
      const outcome = await edit.commitCompletedTaskReview(currentApp.current);
      if (outcome !== 'saved') return { ...empty, failedSummaries:[
        outcome === 'stale' ? COMPLETED_TASK_UNAVAILABLE : COMPLETED_TASK_UNVERIFIED,
      ] };
      return { ...empty, saved:true, appliedSummaries:[edit.success],
        links:[{route:'tasks' as const,label:'Open Tasks'}] };
    }
    if (edits.some(edit => edit.commitSeriesSubject)) {
      const edit = edits.length === 1 ? edits[0] : undefined;
      const chosen = edit && (selection ? selectedReviewAction(edit,selection[0]) : true);
      const empty = { temporary:false,saved:false,appliedSummaries:[],failedSummaries:[],links:[] };
      if (!chosen) return empty;
      if (!edit?.commitSeriesSubject || !edit.success || !edit.route || !edit.routeLabel || persistSteps)
        return { ...empty, failedSummaries:[SERIES_SUBJECT_UNAVAILABLE] };
      const outcome = await edit.commitSeriesSubject(currentApp.current);
      if (outcome !== 'saved') return { ...empty, failedSummaries:[
        outcome === 'unavailable' ? SERIES_SUBJECT_UNAVAILABLE : SERIES_SUBJECT_SAVE_UNVERIFIED,
      ] };
      return { ...empty, saved:true, appliedSummaries:[edit.success],
        links:[{route:edit.route,label:edit.routeLabel,itemId:edit.itemId?.()}] };
    }
    const calendarMoveReview = edits.some(edit=>edit.action==='reviewed_calendar_move');
    const goalLinkReview = edits.some(edit=>edit.action==='reviewed_goal_task_link');
    const appliedSummaries: string[] = [];
    const failedSummaries: string[] = [];
    const links: AppliedActionLink[] = [];
    const postconditions: NonNullable<WorkspaceEdit['verifyApplied']>[] = [];
    const persistenceChecks: NonNullable<WorkspaceEdit['verifyPersisted']>[] = [];
    const verify = () => postconditions.every(check => check(currentApp.current));
    const verifyPersisted = async () => {
      for (const check of persistenceChecks) if (!await check(currentApp.current)) return false;
      return verify();
    };
    try {
      for (let i = 0; i < edits.length; i++) {
        if (!currentTurn()) break;
        const edit = edits[i];
        const chosen = selection ? selectedReviewAction(edit, selection[i]) : true;
        if (chosen === false) continue;

        const receiptKey = messageId + '/' + i;
        const recorded = persistSteps ? currentApp.current.pipWriteReceipts[receiptKey] : undefined;
        if (recorded) {
          appliedSummaries.push(recorded.summary);
          if (recorded.link) links.push(recorded.link);
          continue;
        }

        const countLabel = Array.isArray(chosen) && edit.reviewItems && chosen.length < edit.reviewItems.length
          ? ` (${chosen.length} of ${edit.reviewItems.length} selected)` : '';
        const summary = exactPlan && Array.isArray(chosen)
          ? `Scheduled ${chosen.length} calendar ${chosen.length === 1 ? 'session' : 'sessions'}.`
          : `${edit.success ?? `Done. ${edit.title}.`}${countLabel}`;
        let ok = false;
        let link: AppliedActionLink | undefined;
        flushSync(() => {
          const current = currentApp.current;
          ok = Array.isArray(chosen) && edit.applySelected ? edit.applySelected(current, chosen) : edit.apply(current);
          if (!ok) return;
          if (edit.route && edit.routeLabel) {
            link = {
              route: edit.route, label: edit.routeLabel, itemId: edit.itemId?.(),
              ...(edit.linkSubjectId ? { subjectId: edit.linkSubjectId } : {}),
            };
          }
          if (persistSteps) current.recordPipWriteReceipt(receiptKey, { summary, link });
        });
        if (!ok || (edit.verifyApplied && !edit.verifyApplied(currentApp.current))) {
          failedSummaries.push(ok && goalLinkReview ? GOAL_LINK_UNVERIFIED : ok && calendarMoveReview ? CALENDAR_MOVE_UNVERIFIED :
            ok && isCalendarRemoval(edit) ? calendarRemovalUnverified :
            edit.failureMessage ?? `Could not apply: ${edit.title}`);
        } else {
          if (edit.verifyApplied) postconditions.push(edit.verifyApplied);
          if (edit.verifyPersisted) persistenceChecks.push(edit.verifyPersisted);
          appliedSummaries.push(summary);
          if (link) links.push(link);
        }
      }
      if (appliedSummaries.length > 0 && currentApp.current.durableWorkspace) {
        unsavedResults.current.set(messageId, { summaries: appliedSummaries, links,
          ...(goalLinkReview ? { failedVerificationMessage: GOAL_LINK_UNVERIFIED } :
            calendarMoveReview ? { failedVerificationMessage: CALENDAR_MOVE_UNVERIFIED } :
            edits.some(isCalendarRemoval) ? { failedVerificationMessage: calendarRemovalUnverified } : {}),
          ...(postconditions.length ? { verify } : {}),
          ...(persistenceChecks.length ? { verifyPersisted } : {}) });
        await currentApp.current.saveWorkspace();
        const persisted = !persistenceChecks.length || await verifyPersisted();
        if (!verify()) {
          unsavedResults.current.delete(messageId);
          return {
            temporary: false, saved: false, appliedSummaries: [], links: [],
            failedSummaries: [edits.every(edit => edit.action === 'create_goal')
              ? 'Pip could not verify the new goal. Check Goals before trying again.'
              : goalLinkReview ? GOAL_LINK_UNVERIFIED : calendarMoveReview ? CALENDAR_MOVE_UNVERIFIED : edits.every(isCalendarRemoval)
                ? calendarRemovalUnverified
                : 'The task changed before Pip could verify the save. Check the task before trying again.'],
          };
        }
        if (!persisted) return {
          temporary: false, saved: false, appliedSummaries: [], links: [],
          failedSummaries: [goalLinkReview ? GOAL_LINK_UNVERIFIED : calendarMoveReview ? CALENDAR_MOVE_UNVERIFIED :
            edits.some(isCalendarRemoval) ? calendarRemovalUnverified : TASK_DATE_SAVE_UNVERIFIED],
        };
        unsavedResults.current.delete(messageId);
      }
      return {
        // A refusal in a temporary workspace is still a refusal, not a preview edit.
        temporary: !currentApp.current.durableWorkspace &&
          (appliedSummaries.length > 0 || !edits.some(edit =>
            edit.action === 'create_goal' || edit.action === 'delete_event' || edit.action === 'delete_events')),
        saved: currentApp.current.durableWorkspace && appliedSummaries.length > 0,
        appliedSummaries,
        failedSummaries,
        links,
      };
    } catch {
      return {
        temporary: false,
        saved: false,
        appliedSummaries: [],
        failedSummaries: [
          ...failedSummaries,
          appliedSummaries.length > 0
            ? (goalLinkReview ? GOAL_LINK_UNVERIFIED : 'Changes are visible in StudyFlow, but saving failed. Retry saving to keep the changes.')
            : 'StudyFlow could not apply the requested changes.',
        ],
        links: [],
      };
    }
  }

  async function send(
    generateImage = false,
    overridePrompt?: string,
    options?: {
      continueFrom?: string;
      overrideAttachments?: PipAttachment[];
      turnContext?: TurnContextSelection;
      retryClarification?: boolean;
      retryOf?: FailedAttempt;
      sourceNoteId?: string;
      baseMessages?: ChatMessage[];
      readOnly?: boolean;
      regenerating?: { message: ChatMessage; user: ChatMessage };
      pdfNoteRegenerateProvenance?: PdfNoteTurnProvenance;
    },
  ) {
    if (generateImage) {
      setNotice('Pip supports SVG diagrams and interactive plots. Ask for a diagram in chat.');
      return;
    }
    if (sendEntryLockRef.current || busy || activeRequest.current || !currentTurn()) return;
    if (overridePrompt === undefined && (liveDraftRef.current !== draft || liveAttachments.current !== attachments)) return;
    if (options?.retryOf && !liveFailures.current.includes(options.retryOf)) return;
    sendEntryLockRef.current = true;
    try {
      return await runSend(generateImage, overridePrompt, options);
    } finally {
      sendEntryLockRef.current = false;
    }
  }

  async function cancelA04Continuation(
    continuation: PdfNoteContinuation,
    baseMessages: ChatMessage[],
    typed: string,
    clearDraft: boolean,
  ) {
    const nextConversations = conversationsRef.current.map((chat) =>
      chat.id !== continuation.chatId ? chat : {
        ...chat,
        messages: [
          ...baseMessages,
          { id: createId(), role: 'user' as const, text: typed || 'cancel' },
          { id: createId(), role: 'assistant' as const, state: 'complete' as const, text: 'Note request cancelled.' },
        ],
      },
    );
    try {
      const saved = await persistA04DurableState(
        (curr) => addTombstone(curr, {
          id: continuation.id,
          kind: 'continuation_cancelled',
          accountScope: continuation.accountScope,
          workspaceScope: continuation.workspaceScope,
          chatId: continuation.chatId,
          at: Date.now(),
        }),
        nextConversations,
      );
      if (!saved) {
        setNotice(A04_DESKTOP_REQUIRED_NOTICE);
        return;
      }
    } catch {
      setNotice(A04_JOURNAL_FAILED_NOTICE);
      return;
    }
    if (pendingNote.current?.chatId === continuation.chatId) pendingNote.current = null;
    if (clearDraft) {
      setDraft('');
      setDismissedChannels([]);
      setPinnedMentions({});
      setSkipScopeForTurn(false);
      setAttachments([]);
    }
    setNotice('');
    setConversations(nextConversations);
  }

  async function runSend(
    generateImage = false,
    overridePrompt?: string,
    options?: {
      continueFrom?: string;
      overrideAttachments?: PipAttachment[];
      turnContext?: TurnContextSelection;
      retryClarification?: boolean;
      retryOf?: FailedAttempt;
      sourceNoteId?: string;
      baseMessages?: ChatMessage[];
      readOnly?: boolean;
      regenerating?: { message: ChatMessage; user: ChatMessage };
      pdfNoteRegenerateProvenance?: PdfNoteTurnProvenance;
    },
  ) {
    try { checkIdentity(); } catch { setNotice('This turn is no longer available.'); return; }
    const typed = (overridePrompt ?? draft).trim();
    if (overridePrompt === undefined && /^\/context$/i.test(typed) && !generateImage && !busy) {
      workspaceContextPanel.clearFollowUp();
      workspaceContextPanel.show(true);
      setDraft('');
      setNotice('');
      return;
    }
    if (/^\/evidence(?:\s|$)/i.test(typed)) {
      if (options?.turnContext || attachments.length || options?.overrideAttachments?.length) {
        setNotice('Remove attachments and open the desired source in the evidence review.');
        return;
      }
      workspaceContextPanel.clearFollowUp();
      setChatTopic(typed.slice('/evidence'.length).trim());
      setNotice('');
      return;
    }
    const editionCaps = getEditionCapabilities();
    if (editionCaps.pipTodayBrief) {
      const localToday = todayIntent(typed);
      if (localToday) {
        workspaceContextPanel.clearFollowUp();
        setTodayView(localToday);
        if (overridePrompt === undefined) setDraft('');
        return;
      }
      setTodayView(null);
    }
    const includeWorkspace = includeContext && (options?.turnContext?.includeWorkspace ?? true);
    const rawExcluded = [...new Set([...(options?.turnContext?.excludedChannels ?? []), ...dismissedChannels])];
    const activePrivacy = permittedSources(pipPrivacy, includeWorkspace, rawExcluded, active.temporary);
    const dispatchEpoch = selectionEpoch.current;
    const disclosure = options?.turnContext?.disclosure;
    if (disclosure) {
      for (const group of groups) activePrivacy[group] &&= disclosure[group];
      if (groups.some(g => !activePrivacy[g])) activePrivacy.history = false;
    }
    // A previous reply or continuation may quote a page that was just unpinned.
    if (pageReview) activePrivacy.history = false;
    const activeExcluded = effectiveExcludedChannels(rawExcluded, activePrivacy);
    const notesAllowed = activePrivacy.notes;
    if (blockedNoteRequest(typed, notesAllowed, options?.sourceNoteId)) { setNotice(NOTES_OFF); return; }
    let currentAttachments = activePrivacy.files
      ? (options?.overrideAttachments ?? (overridePrompt === undefined ? attachments : [])) : [];
    const localWorkspace = pipProjection(currentApp.current, activePrivacy);
    const activePinned = options?.turnContext?.pinnedMentions ?? (overridePrompt === undefined ? pinnedMentions : undefined);
    const canonical = generateImage
      ? {
          canonicalPrompt: typed,
          displayText: typed,
          resolved: resolveInlineMentions('', localWorkspace.subjects),
        }
      : buildCanonicalCommandInput(typed, localWorkspace.subjects, activePinned);
    const command = generateImage ? undefined : parseCommand(canonical.canonicalPrompt);
    const entry = command && commands[command.name];
    const resolvedBaseMsgs = resolveRegenerateBaseMessages(active.messages, options);
    if (resolvedBaseMsgs === null) {
      setNotice(MISSING_REGENERATE_CONTEXT_NOTICE);
      return;
    }
    const baseMsgs = resolvedBaseMsgs;
    const continuation = options?.continueFrom && options.readOnly && editionCaps.pipContextReview &&
      activePrivacy.history && !baseMsgs.at(-1)?.privateContext && !activeExcluded.length && !options.regenerating && !options.baseMessages
      ? continuationSnapshot(baseMsgs, options.continueFrom) : undefined;
    if (options?.continueFrom && !continuation) {
      setNotice('Continue needs the most recent unfinished answer and permission to share recent chat. You can also copy the part you want to discuss.');
      return;
    }
    const regenerateProvenance = options?.pdfNoteRegenerateProvenance;
    if (regenerateProvenance) {
      if (!exactA04DesktopReady ||
          regenerateProvenance.accountScope !== accountScopeRef.current ||
          regenerateProvenance.workspaceScope !== workspaceScopeRef.current ||
          regenerateProvenance.chatId !== active.id) {
        setNotice(A04_DESTINATION_INVALID_NOTICE);
        return;
      }
      if (!attachmentsMatchFingerprints(regenerateProvenance.attachments, currentAttachments)) {
        setNotice(A04_REATTACH_EXACT_PDF_NOTICE);
        return;
      }
    }
    const matchingDurableContinuation =
      !command &&
      !options?.readOnly &&
      !options?.regenerating &&
      (overridePrompt === undefined || options?.retryClarification) &&
      exactA04DesktopReady
        ? findActiveContinuation({
            continuations: desktopHistory?.pdfNoteContinuations,
            tombstones: desktopHistory?.pdfNoteTombstones,
            accountScope: accountScopeRef.current,
            workspaceScope: workspaceScopeRef.current,
            chatId: active.id,
            lastMessageId: baseMsgs.at(-1)?.id,
          })
        : null;
    const lastMessage = baseMsgs.at(-1);
    const continuationReply = !options?.regenerating && !options?.readOnly &&
      (overridePrompt === undefined || options?.retryClarification) &&
      Boolean(lastMessage?.pdfNoteQuestionId || desktopHistory?.pdfNoteContinuations?.some(
        (item) => item.chatId === active.id && item.questionMessageId === lastMessage?.id,
      ));
    if (continuationReply && (
      !matchingDurableContinuation ||
      lastMessage?.pdfNoteQuestionId && lastMessage.pdfNoteQuestionId !== matchingDurableContinuation.id ||
      !baseMsgs.some((item) => item.role === 'user' && item.id === matchingDurableContinuation.originTurnId)
    )) {
      setNotice(A04_CONTINUATION_EXPIRED_NOTICE);
      return;
    }
    if (matchingDurableContinuation) {
      // Literal Cancel is a local action and needs neither an attachment nor a provider.
      if (!generateImage && /^(?:\/?cancel|cancel note request)$/i.test(typed)) {
        if (busy || activeRequest.current) return;
        setBusy(true);
        try {
          await cancelA04Continuation(matchingDurableContinuation, baseMsgs, typed, overridePrompt === undefined);
        } finally {
          setBusy(false);
        }
        return;
      }

      const attached = currentAttachments.length
        ? currentAttachments
        : pendingNote.current?.chatId === active.id &&
            pendingNote.current.questionId === matchingDurableContinuation.questionMessageId
          ? pendingNote.current.attachments
          : [];
      if (!attachmentsMatchFingerprints(matchingDurableContinuation.attachments, attached)) {
        if (overridePrompt === undefined && currentAttachments.length) setAttachments([]);
        setNotice(A04_REATTACH_EXACT_PDF_NOTICE);
        return;
      }
    }
    if (!command && !options?.readOnly && !generateImage && includeWorkspace && notesAllowed &&
        !active.temporary && (matchingDurableContinuation || currentAttachments.some((file) => file.kind === 'pdf')) &&
        !fitsPdfNoteInstructionBudget(typed)) {
      setNotice(A04_INSTRUCTIONS_TOO_LONG_NOTICE);
      return;
    }
    if (canonical.resolved.ambiguousChapters) {
      setNotice(subjectOnlyReadScopeNotice(command?.name) ??
        'Open the context details or pick the unit first to choose a specific chapter.');
      return;
    }
    const inline = canonical.resolved;
    const explicitScope = inline.subject ? { subjectId: inline.subject.id, unitId: inline.unit?.id, chapterId: inline.chapter?.id } : undefined;
    const activeSkipScope = options?.turnContext
      ? Boolean(options.turnContext.scopeSkipped)
      : overridePrompt === undefined
        ? skipScopeForTurn
        : false;
    const isHistoricalSnapshot = Boolean(options?.regenerating || options?.baseMessages);
    const practiceWorkspaceEpoch = localWorkspace.getTaskWorkspaceEpoch();
    const naturalMemoryOwner = memoryScopeRef.current;
    const naturalMemoryEpoch = localWorkspace.getTaskWorkspaceEpoch();
    const outboundScopeIdentity = {
      epoch: scopeEpochRef.current,
      chatId: active.id,
      account: accountScopeRef.current,
      workspace: workspaceScopeRef.current,
    };
    const turnScopeInput = {
      baseMessages: activePrivacy.history ? baseMsgs : [],
      subjects: localWorkspace.subjects,
      scopeClearBoundary: active.scopeClearBoundary,
      includeWorkspace,
      generateImage,
      excludedChannels: activeExcluded,
      skipScopeForTurn: activeSkipScope,
      command,
      commandAllowsScope: entry?.scope,
      inline,
      turnContextSnapshot: options?.turnContext,
      isHistoricalSnapshot,
    };
    // Only a fresh, directly typed request can create a live scheduling card.
    // The transcript stores plain text. Reopening it cannot replay an action.
    const planned = !command && !generateImage && overridePrompt === undefined && !options?.readOnly &&
      !isHistoricalSnapshot && !matchingDurableContinuation && !pendingNote.current && !options?.sourceNoteId &&
      !attachments.length && !currentAttachments.length && !activeSkipScope && !inline.unitToken && !inline.chapter
      ? parsePlannerPrompt(typed, localWorkspace.subjects) : undefined;
    if (planned) {
      const channel = planned.kind === 'focus' ? 'focus' : 'calendar';
      const epoch = localWorkspace.getTaskWorkspaceEpoch();
      if (active.temporary || !includeWorkspace || !activePrivacy.study || epoch === undefined ||
          activeExcluded.includes(channel) || activeExcluded.includes('syllabus')) {
        setNotice('Open a regular chat and enable study context to use the planner and timer.');
        return;
      }
      if (inline.subject) planned.subjectId = inline.subject.id;
      const id = createId();
      const stamp = scopeEpochRef.current;
      const baseline = localWorkspace.focusTimer;
      const timerEpoch = localWorkspace.getPipFocusTimerEpoch();
      const pomodoroMinutes = pipPomodoroMinutes(localWorkspace.preferences.pomodoroFocusMin);
      let settled = false;
      const allowed = () => !settled && currentTurn() && !activeRequest.current &&
        currentApp.current.getTaskWorkspaceEpoch() === epoch && includeContextRef.current &&
        scopeEpochRef.current === stamp && !dismissedChannelsRef.current.includes(channel) &&
        !dismissedChannelsRef.current.includes('syllabus') &&
        conversationsRef.current.find(chat => chat.id === active.id)?.messages.at(-1)?.id === id;
      // Complete one-off events use the durable approval, save retry and event link.
      if (planned.kind==='event' && planned.repeat==='once' && !planned.needsReview && planned.minutes) {
        const [hour, minute] = planned.time.split(':').map(Number);
        const proposal = parseWorkspaceEdit(JSON.stringify({
          action:'create_event', title:planned.title, date:planned.date, startHour:hour+minute/60,
          durationHours:planned.minutes/60, blockType:planned.blockType, subjectId:planned.subjectId,
        }),localWorkspace);
        if (proposal) {
          const edit:WorkspaceEdit = {...proposal,reviewKind:'approval',confirmation:true,apply:workspace=>allowed() && proposal.apply(workspace)};
          const user:ChatMessage = {id:createId(),role:'user',text:typed,localCommand:true};
          const reply:ChatMessage = {id,role:'assistant',text:'Ready to add this to your planner.',state:'complete',
            edit,pendingEdits:[edit],localCommand:true};
          setPlannerTurn(undefined);
          setConversations(items => items.map(chat => chat.id !== active.id ? chat : {
            ...chat, title:chat.messages.length || chat.titleSource!=='default' ? chat.title : typed.slice(0,48),
            messages:[...chat.messages,user,reply],
          }));
          setDraft('');
          setPinnedMentions({});
          setNotice('');
          return;
        }
      }
      setPlannerTurn({
        id, draft: planned, allowed,
        start(start) {
          if (!allowed()) return false;
          let at: number | undefined;
          flushSync(() => {
            at = currentApp.current.startPipFocusTimer(start, {
              intent: { mode:start.mode, minutes:start.minutes, titleText:start.taskTitle },
              baseline, timerEpoch, workspaceEpoch:epoch, pomodoroMinutes, stillAuthorized:allowed,
              explicitSubjectId:start.subjectId || undefined,
            });
          });
          return at !== undefined && matchesPipFocusStart(currentApp.current.focusTimer, start, at);
        },
        finish(text) {
          if (settled) return;
          settled = true;
          setPlannerTurn(undefined);
          setConversations(items => items.map(chat => chat.id !== active.id ? chat : {
            ...chat, messages:chat.messages.map(m => m.id === id ? {...m,text} : m),
          }));
        },
      });
      const question = planned.kind === 'end' ? 'Review the last date for this recurring block.' : planned.kind === 'remove' ? 'Select the block, then review which dates to remove.' :
        planned.needsReview ? 'I filled in what I could. Can you check the remaining details?' :
          planned.kind === 'focus' ? 'Ready to start your timer.' : 'Ready to add this to your planner.';
      const user:ChatMessage = {id:createId(),role:'user',text:typed,localCommand:true};
      const reply:ChatMessage = {id,role:'assistant',text:question,state:'complete',localCommand:true};
      setConversations(items => items.map(chat => chat.id !== active.id ? chat : {
        ...chat, title:chat.messages.length || chat.titleSource!=='default' ? chat.title : typed.slice(0,48),
        messages:[...chat.messages,user,reply],
      }));
      setDraft('');
      setPinnedMentions({});
      setNotice('');
      return;
    }
    const turnScope = resolveConversationTurnScope(turnScopeInput);
    if (turnScope.status === 'ambiguous') {
      setNotice(turnScope.error ?? 'Choose a specific subject from the @ picker.');
      return;
    }

    const selectedScope = turnScope.selection ?? (command ? { scope: { subjectId: '' } } : undefined);
    const focusInput = parsePipFocusSubjectTail(
      stripRecognizedChannels(typed), inline.subject ? inline.subjectToken : undefined,
    );
    // Pin before status/classifier/model awaits, including an idle clock which
    // a user can independently start and reset while the proposal is in flight.
    const focusIntent = !command && !generateImage && !options?.readOnly && !isHistoricalSnapshot
      ? readPipFocusIntent(focusInput.text) : undefined;
    const focusBaseline = localWorkspace.focusTimer;
    const focusEpoch = localWorkspace.getTaskWorkspaceEpoch();
    const focusTimerEpoch = localWorkspace.getPipFocusTimerEpoch();
    const focusPomodoro = pipPomodoroMinutes(localWorkspace.preferences.pomodoroFocusMin);
    const focusAuthority = () => a04MountedRef.current && focusEpoch !== undefined &&
      currentApp.current.getTaskWorkspaceEpoch() === focusEpoch && includeContextRef.current &&
      !dismissedChannelsRef.current.includes('focus') &&
      activeIdRef.current === outboundScopeIdentity.chatId && scopeEpochRef.current === outboundScopeIdentity.epoch &&
      accountScopeRef.current === outboundScopeIdentity.account && workspaceScopeRef.current === outboundScopeIdentity.workspace;
    // Only a fresh message typed by the learner can enter the local action
    // resolver. Never interpret an excerpt, tool reply, replay or attachment.
    if (!command && !focusIntent && !generateImage && typed && !busy && !activeRequest.current &&
        overridePrompt === undefined && !options?.sourceNoteId && !isHistoricalSnapshot && !options?.readOnly &&
        !matchingDurableContinuation && !pendingNote.current && !currentAttachments.length && !rawExcluded.length &&
        !inline.unitToken && !inline.chapter && !inline.subjectToken && !activeSkipScope &&
        (editionCaps.pipContextReview || localOnly)) {
      const answered = await workspaceContextPanel.handle(typed);
      if (answered || !currentTurn() || dispatchEpoch !== selectionEpoch.current) {
        if (answered && currentTurn() && liveDraftRef.current === draft) setDraft('');
        return;
      }
    } else workspaceContextPanel.clearFollowUp();
    let seriesSubject: SeriesSubjectApproved | undefined;
    if (!command && !generateImage && !options?.readOnly && !isHistoricalSnapshot &&
        couldBeSeriesSubjectRequest(typed)) {
      const epoch = localWorkspace.getTaskWorkspaceEpoch();
      const stillAuthorized = () => a04MountedRef.current && epoch !== undefined &&
        currentApp.current.getTaskWorkspaceEpoch() === epoch && includeContextRef.current &&
        activeIdRef.current === outboundScopeIdentity.chatId && scopeEpochRef.current === outboundScopeIdentity.epoch &&
        accountScopeRef.current === outboundScopeIdentity.account && workspaceScopeRef.current === outboundScopeIdentity.workspace &&
        !dismissedChannelsRef.current.includes('calendar') && !dismissedChannelsRef.current.includes('syllabus');
      if (epoch === undefined || !stillAuthorized() || !includeWorkspace || active.temporary ||
          !localWorkspace.durableWorkspace || activeExcluded.includes('calendar') || activeExcluded.includes('syllabus') ||
          currentAttachments.length || options?.sourceNoteId || inline.subjectToken || settings.provider !== 'gemini') {
        setNotice('Open a regular workspace chat with Calendar and syllabus enabled. ' + SERIES_SUBJECT_GUIDANCE);
        return;
      }
      const resolved = resolveSeriesSubjectRequest(typed,localWorkspace,localDay());
      if (!resolved.ok) {
        setNotice(resolved.message);
        return;
      }
      seriesSubject = { ...resolved.binding, epoch, stillAuthorized };
    }
    const calendarMoveText = !command && !generateImage ? stripRecognizedChannels(typed) : '';
    const calendarMoveCandidate = looksLikeCalendarMove(calendarMoveText,inline.subjectToken) ||
      /^\s*(?:please\s+)?(?:move|reschedule)\b.*\bclass\b/i.test(calendarMoveText);
    if (calendarMoveCandidate && activePrivacy.study && !activeExcluded.includes('calendar') &&
        /\btomorrow(?:’s|'s)?\b/i.test(calendarMoveText)) {
      const tomorrow = new Date(requestClock(settings.timezone).date + 'T00:00:00Z');
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      const matches = localWorkspace.readAgendaDateSessions(tomorrow.toISOString().slice(0,10))
        .filter(row => row.status === 'upcoming' && localWorkspace.subjects.some(subject =>
          !subject.archived && subject.id === row.subjectId && subject.name &&
          calendarMoveText.toLowerCase().includes(subject.name.toLowerCase())))
        .sort((a,b) => a.startHour - b.startHour);
      if (matches.length > 1) {
        setNotice('Which class? ' + matches.map(row => row.title + ' at ' +
          new Date(Math.round(row.startHour * 60) * 60000).toISOString().slice(11,16)).join(' or ') + '. ' + CALENDAR_MOVE_GUIDANCE);
        return;
      }
    }
    const taskDateInput = !command && !generateImage && !options?.readOnly && !calendarMoveCandidate ? stripRecognizedChannels(typed) : '';
    const taskDateWorkspaceEpoch = localWorkspace.getTaskWorkspaceEpoch();
    if (taskDateWorkspaceEpoch === undefined && couldBeTaskDateRequest(taskDateInput)) {
      setNotice(TASK_DATE_REPLACEMENT_NOTICE);
      return;
    }
    const taskDateResolution = taskDateInput && taskDateWorkspaceEpoch !== undefined
      ? resolveTaskDateRequest(taskDateInput, localWorkspace, {
          rememberedSubjectId: turnScope.status === 'active' ? turnScope.scope?.subjectId : undefined,
          ...(inline.subject && inline.subjectToken ? {
            explicitMention: { token: inline.subjectToken, subjectId: inline.subject.id },
          } : {}),
          hasExplicitChildScope: Boolean(inline.unitToken || inline.chapter),
          hasRememberedChildScope: Boolean(turnScope.scope?.unitId || turnScope.scope?.chapterId),
        })
      : undefined;
    if (taskDateResolution && (!includeWorkspace || activeExcluded.includes('tasks') ||
        activeExcluded.includes('syllabus') || active.temporary || !localWorkspace.durableWorkspace ||
        Boolean(options?.sourceNoteId) || currentAttachments.length > 0)) {
      setNotice('Open a regular workspace chat, include Tasks and syllabus context, and remove any attachments before moving a task.');
      return;
    }
    if (taskDateResolution?.kind === 'refused') {
      setNotice(taskDateResolution.notice);
      return;
    }
    const taskDate = taskDateResolution?.binding && taskDateWorkspaceEpoch !== undefined
      ? { ...taskDateResolution.binding, workspaceEpoch: taskDateWorkspaceEpoch }
      : undefined;
    const taskDateAccountScope = accountScopeRef.current;
    const taskDateWorkspaceScope = workspaceScopeRef.current;
    const taskDateScopeEpoch = scopeEpochRef.current;
    if (taskDate && settings.provider !== 'gemini') {
      setNotice('Check the model in AI Settings to propose this task due date change.');
      return;
    }
    const selection = command ? selectedScope : undefined;
    const explicitChannelsForTurn = [...new Set([
      ...canonical.resolved.explicitChannels, ...(options?.turnContext?.explicitChannels ?? []),
    ])].filter(id => !activeExcluded.includes(id));
    const practiceQuizId = options?.turnContext?.practiceQuizId;
    const turnContext: TurnContextSelection = {
      ...(practiceQuizId !== undefined ? { practiceQuizId } : {}),
      excludedChannels: activeExcluded,
      explicitChannels: explicitChannelsForTurn,
      pinnedMentions: activePinned,
      scope: taskDate ? { subjectId: taskDate.subjectId } : turnScope.scope?.subjectId ? turnScope.scope : undefined,
      ...(activeSkipScope ? { scopeSkipped: true } : {}),
      includeWorkspace,
    };
    const display = command && command.refs.length && selection && /@\{[^}]+\}/.test(typed)
      ? commandDisplay(command, selection) : typed;
    const finishCommand = (replyFields: Partial<ChatMessage>, preserveNewDraft = false) => {
      if (overridePrompt === undefined && (!preserveNewDraft || liveDraftRef.current === draft)) {
        setDraft(current => !preserveNewDraft || current === draft ? '' : current);
        setDismissedChannels([]);
        setPinnedMentions({});
        setSkipScopeForTurn(false);
      }
      setNotice('');
      if (pendingNote.current?.chatId === active.id) pendingNote.current = null;
      const regenerate = options?.regenerating;
      const reply: ChatMessage = {
        id: regenerate?.message.id ?? createId(),
        role: 'assistant',
        state: 'complete',
        text: '',
        ...(editionCaps.pipContextReview ? { pipRoute: 'local' as const } : {}),
        ...replyFields,
      };
      if (options?.retryOf) dismissFailedAttempt(options.retryOf.id);
      if (reply.readScope && ['tasks','due','agenda','progress','syllabus','find'].includes(reply.readScope.name)) {
        const local = track(reply.id);
        local.start(reply.readScope.name === 'find' ? 'notes' : 'study');
        local.finish();
      }
      const cmdSentMentions =
        selection?.subject || selection?.chapter || explicitChannelsForTurn.length
          ? {
              subjectName: selection?.subject?.name,
              unitTitle: selection?.unit?.title,
              chapterTitle: selection?.chapter?.title,
              chapterPath: selection?.chapterPath,
              channels: explicitChannelsForTurn.length ? explicitChannelsForTurn : undefined,
            }
          : undefined;
      const user: ChatMessage = {
        id: createId(),
        role: 'user',
        text: display,
        commandInput: canonical.canonicalPrompt,
        sentMentions: cmdSentMentions,
        turnContext: replyFields.readScope?.refs.length
          ? { ...turnContext, scope: resolveCommandScope(replyFields.readScope, localWorkspace.subjects).scope }
          : turnContext,
      };
      setConversations(items => items.map(chat => chat.id !== active.id ? chat : {
        ...chat,
        messages: regenerate
          ? chat.messages.map(message => message.id === reply.id ? reply : message)
          : [...(options?.baseMessages ?? chat.messages), user, reply],
      }));
    };
    if (!command && !generateImage && looksLikeGoalTaskLink(typed,inline.subjectToken)) {
      if (activeRequest.current || busy) return;
      const epoch = localWorkspace.getTaskWorkspaceEpoch();
      const required = ['tasks','goals','syllabus'] as const;
      const stillAuthorized = () => a04MountedRef.current && epoch !== undefined &&
        currentApp.current.getTaskWorkspaceEpoch() === epoch && includeContextRef.current &&
        activeIdRef.current === outboundScopeIdentity.chatId && scopeEpochRef.current === outboundScopeIdentity.epoch &&
        accountScopeRef.current === outboundScopeIdentity.account && workspaceScopeRef.current === outboundScopeIdentity.workspace &&
        required.every(channel=>!dismissedChannelsRef.current.includes(channel));
      if (epoch === undefined || overridePrompt !== undefined || options?.readOnly || isHistoricalSnapshot ||
          options?.sourceNoteId || active.temporary || !localWorkspace.durableWorkspace || currentAttachments.length ||
          !includeWorkspace || !stillAuthorized() || required.some(channel=>activeExcluded.includes(channel)) ||
          activeSkipScope || !inline.subject || !inline.subjectToken || inline.unitToken || inline.chapterToken ||
          inline.unit || inline.chapter || turnScope.scope?.unitId || turnScope.scope?.chapterId) {
        setNotice(GOAL_LINK_GUIDANCE);
        return;
      }
      // Preserve quoted titles literally: generic channel stripping would
      // remove e.g. "#tasks" inside a name and could bind a different row.
      const resolved=resolveGoalTaskLink(typed,inline.subjectToken,inline.subject.id,localWorkspace,new Date().toISOString());
      if (resolved.kind !== 'ready') {
        setNotice(resolved.kind==='duplicate'?'That task is already linked to this goal. No changes were made.':
          'I couldn’t identify one matching task and goal in that subject. '+GOAL_LINK_GUIDANCE);
        return;
      }
      finishCommand({localCommand:true,text:'Review the existing task and goal before linking them.',
        edit:makeGoalTaskLinkEdit({...resolved.binding,epoch,stillAuthorized})});
      return;
    }
    if (calendarMoveCandidate) {
      if (activeRequest.current || busy) return;
      const epoch = localWorkspace.getTaskWorkspaceEpoch();
      const stillAuthorized = () => a04MountedRef.current && epoch !== undefined &&
        currentApp.current.getTaskWorkspaceEpoch() === epoch && includeContextRef.current &&
        activeIdRef.current === outboundScopeIdentity.chatId && scopeEpochRef.current === outboundScopeIdentity.epoch &&
        accountScopeRef.current === outboundScopeIdentity.account && workspaceScopeRef.current === outboundScopeIdentity.workspace &&
        !dismissedChannelsRef.current.includes('calendar') && !dismissedChannelsRef.current.includes('syllabus');
      if (epoch === undefined || overridePrompt !== undefined || options?.readOnly || isHistoricalSnapshot ||
          options?.sourceNoteId || active.temporary || !localWorkspace.durableWorkspace || currentAttachments.length ||
          !includeWorkspace || activeExcluded.includes('calendar') || activeExcluded.includes('syllabus') ||
          !stillAuthorized() || activeSkipScope || !inline.subject || !inline.subjectToken ||
          inline.unitToken || inline.chapterToken || inline.unit || inline.chapter ||
          localWorkspace.hasPendingCalendarWrites()) {
        setNotice(CALENDAR_MOVE_GUIDANCE);
        return;
      }
      const plan=resolveCalendarMove(calendarMoveText,inline.subjectToken,inline.subject.id,localWorkspace);
      if (!plan) {
        setNotice('I couldn’t identify one matching study event and a valid new time. ' + CALENDAR_MOVE_GUIDANCE);
        return;
      }
      finishCommand({localCommand:true,text:'Review the exact event and time before moving it.',
        edit:makeCalendarMoveEdit({...plan,epoch,stillAuthorized})});
      return;
    }
    const completedTaskText = !command && !generateImage ? stripRecognizedChannels(typed) : '';
    if (looksLikeCompletedTaskClear(completedTaskText,inline.subjectToken)) {
      if (activeRequest.current || busy) return;
      const epoch = localWorkspace.getTaskWorkspaceEpoch();
      const stillAuthorized = () => a04MountedRef.current && epoch !== undefined &&
        currentApp.current.getTaskWorkspaceEpoch() === epoch && includeContextRef.current &&
        activeIdRef.current === outboundScopeIdentity.chatId && scopeEpochRef.current === outboundScopeIdentity.epoch &&
        accountScopeRef.current === outboundScopeIdentity.account && workspaceScopeRef.current === outboundScopeIdentity.workspace &&
        !dismissedChannelsRef.current.includes('tasks') && !dismissedChannelsRef.current.includes('syllabus');
      if (epoch === undefined || overridePrompt !== undefined || options?.readOnly || isHistoricalSnapshot || options?.sourceNoteId ||
          active.temporary || !localWorkspace.durableWorkspace || currentAttachments.length ||
          !includeWorkspace || !stillAuthorized() || activeExcluded.includes('tasks') ||
          activeExcluded.includes('syllabus') || activeSkipScope || !inline.subject || inline.unitToken ||
          inline.chapterToken || inline.unit || inline.chapter || turnScope.scope?.unitId || turnScope.scope?.chapterId ||
          !isExactCompletedTaskClear(completedTaskText,inline.subjectToken)) {
        setNotice(COMPLETED_TASK_SCOPE);
        return;
      }
      const result = captureCompletedTaskReview(localWorkspace,inline.subject.id);
      if (result.kind !== 'review') {
        setNotice(result.kind === 'empty' ? 'No completed tasks in that subject.' :
          'Nothing deleted. Pip couldn’t build an exact review of up to 100 completed tasks. Check Tasks instead.');
        return;
      }
      finishCommand({
        localCommand:true,
        text:'Confirm only the tasks listed below. Any linked goal milestones are removed, and Planner blocks are kept but unlinked.',
        edit:makeCompletedTaskReview({ ...result.review, workspaceEpoch:epoch, stillAuthorized }),
      });
      return;
    }
    if (command?.name === 'remember' || command?.name === 'forget') {
      if (activeRequest.current || busy) return;
      if (active.temporary || options?.readOnly || options?.regenerating || currentAttachments.length) {
        setNotice('Send the memory command in a regular chat without attachments.');
        return;
      }
      if (command.name === 'remember' && localWorkspace.preferences.pipMemoryEnabled === false) {
        setNotice('Enable saved memory in Pip Settings to remember a preference.');
        return;
      }
      const update = updateSavedMemory(localWorkspace.preferences.pipMemory, command.name, command.instructions);
      if (update.error !== undefined) { setNotice(update.error); return; }
      if (!window.confirm([command.name === 'forget' ? 'Forget ' + update.label + '?' : 'Save ' + update.label + '?',
        'Before · ' + (localWorkspace.preferences.pipMemory?.[update.field] || 'Empty'),
        'After · ' + (update.memory[update.field] || 'Empty')].join('\n'))) return;
      const epoch = localWorkspace.getTaskWorkspaceEpoch();
      if (epoch === undefined || !localWorkspace.durableWorkspace) {
        setNotice('A saved workspace is required to change Pip memory.');
        return;
      }
      const memoryScope = memoryScopeRef.current;
      const ownsAccount = () => a04MountedRef.current && memoryScopeRef.current === memoryScope;
      const ownsTurn = () => ownsAccount() && activeIdRef.current === active.id &&
        scopeEpochRef.current === outboundScopeIdentity.epoch && currentApp.current.getTaskWorkspaceEpoch() === epoch;
      setNotice('Saving Pip memory…');
      const outcome = await localWorkspace.commitExplicitPipMemory({
        field: update.field,
        before: localWorkspace.preferences.pipMemory?.[update.field],
        value: update.memory[update.field],
        action: command.name,
        epoch, ownsAccount, ownsTurn,
      }).catch(() => 'unverified' as const);
      if (!ownsTurn() && !(outcome === 'saved' && ownsAccount() && activeIdRef.current === active.id &&
          currentApp.current.getTaskWorkspaceEpoch() === epoch &&
          currentApp.current.preferences.pipMemory?.[update.field] === update.memory[update.field])) return;
      if (outcome === 'saved') {
        finishCommand({ localCommand: true, text: command.name === 'remember'
          ? 'Memory updated · ' + update.label : 'Memory removed · ' + update.label }, true);
      } else if (outcome === 'unchanged') {
        finishCommand({ localCommand: true, text: command.name === 'remember'
          ? 'That preference is already saved.' : 'There is no saved preference in that field.' }, true);
      } else {
        setNotice(outcome === 'changed' ? 'That preference changed while saving. Review it and try the command again.'
          : outcome === 'unavailable' ? 'Verified memory writes are not available in this workspace.'
          : 'Could not verify the memory change. Pip has not adopted the requested change.');
      }
      return;
    }
    if (active.temporary && entry?.kind === 'write') {
      setNotice('Start a regular chat to save or schedule workspace changes.');
      return;
    }
    if (command && entry && selection && (entry.kind === 'read' || command.name === 'save')) {
      if (activeRequest.current || busy) return;
      if (currentAttachments.length) { setNotice('Remove the attachments before running this command.'); return; }
      if (command.name === 'recall') {
        if (!activePrivacy.history) { setNotice('Chat history access is off.'); return; }
        if (active.temporary) { setNotice('Open a regular chat to search saved conversations.'); return; }
        const query = command.instructions.trim().normalize('NFC').toLowerCase();
        if (!query) { setNotice('Add text to search for after /recall.'); return; }
        const results = conversationsRef.current.filter(chat => chat.id !== active.id && !chat.temporary).flatMap(chat => {
          const match = chat.messages.slice().reverse().find(message => !message.localCommand && !message.commandReview &&
            !message.commandInput && !isExplicitMemoryInstruction(message) && message.state !== 'error' && message.text.normalize('NFC').toLowerCase().includes(query));
          if (!match) return [];
          const position = match.text.normalize('NFC').toLowerCase().indexOf(query);
          return [{ chat, passage: match.text.slice(Math.max(0, position - 70), position + 230), author: match.role === 'user' ? 'You' : 'Pip' }];
        }).slice(0, 8);
        finishCommand({ text: results.length ? results.map(({ chat, passage, author }) =>
          chat.title + ' · ' + author + '\n' + passage).join('\n\n') : 'No matching passages in your saved chats.',
          localCommand: true, recallLinks: results.map(({ chat }) => ({ id: chat.id, title: chat.title })) });
      } else if (entry.kind === 'read') {
        const result = executeReadCommand(command, selection, localWorkspace, requestClock(settings.timezone).date,
          command.name === 'agenda' ? localWorkspace.readAgendaDateSessions : undefined);
        if ('error' in result) { setNotice(result.error); return; }
        finishCommand({ text: result.text, localCommand: true, commandLinks: result.links,
          readScope: { ...command, refs: scopeReferences(selection.scope) } });
      } else {
        if (options?.readOnly || options?.regenerating) { setNotice('Send /save again to review a new save.'); return; }
        const source = baseMsgs.at(-1);
        if (!source || source.role !== 'assistant' || source.state !== 'complete' || source.pendingEdits?.length || source.commandReview || source.localCommand || !source.text.trim()) {
          setNotice('Use /save immediately after the Pip reply you want to save.');
          return;
        }
        const title = command.instructions.trim() || 'Study note';
        const raw = JSON.stringify({
          action: 'create_note', title, content: source.text,
          subjectId: selection.scope.subjectId,
          syllabusLinks: selection.chapter ? { chapterIds: [selection.chapter.id] }
            : selection.unit ? { unitIds: [selection.unit.id] } : undefined,
        });
        const note = parseWorkspaceEdit(raw, localWorkspace);
        if (!note) { setNotice('Choose a valid destination and use a title under 201 characters.'); return; }
        const bound = { ...command, refs: scopeReferences(selection.scope) };
        finishCommand({ text: 'Review the note from the previous reply. Destination · ' +
          (selection.chapterPath ?? selection.subject?.name ?? 'Unclassified'), commandReview: { raw: [raw], scope: bound } });
      }
      return;
    }
    if ((command?.name === 'explain' || command?.name === 'summarize') && selection &&
        (options?.sourceNoteId || selection.scope.subjectId) && !currentAttachments.length &&
        !options?.regenerating && !options?.turnContext) {
      if (!notesAllowed) { setNotice(NOTES_OFF); return; }
      const next = commandReview(localWorkspace.notes, selection, options?.sourceNoteId, evidenceReview);
      if (!next.documents.length) { setNotice('No readable source in this selection.'); return; }
      changeEvidence(next);
      setChatTopic(command.instructions.trim());
      setNotice('');
      return;
    }
    if (localOnly) {
      if (!focusIntent) { setNotice(offlineMessage); return; }
      if (busy || activeRequest.current || active.temporary || overridePrompt !== undefined ||
          options?.sourceNoteId || currentAttachments.length || !includeWorkspace || !activePrivacy.study ||
          inline.ambiguousSubjects || inline.unitToken || inline.chapter || activeExcluded.includes('focus') ||
          focusEpoch === undefined || !focusAuthority() || !isIdleForPipFocus(focusBaseline)) {
        setNotice(PIP_FOCUS_GUIDANCE);
        return;
      }
      const binding: PipFocusBinding = {
        intent: focusIntent, baseline: focusBaseline, workspaceEpoch: focusEpoch, timerEpoch: focusTimerEpoch,
        pomodoroMinutes: focusPomodoro, explicitSubjectId: focusInput.subjectDeclared ? inline.subject?.id : undefined,
        stillAuthorized: () => {
          try { checkIdentity(); } catch { return false; }
          return !lifetime.controller.signal.aborted && focusAuthority();
        },
      };
      const edit = parseWorkspaceEdit(JSON.stringify({
        action: 'start_focus_session', mode: focusIntent.mode, minutes: focusIntent.minutes,
        taskTitle: focusIntent.titleText ?? 'Focused Study Session',
      }), currentApp.current, false, false, binding);
      if (!edit) { setNotice(PIP_FOCUS_GUIDANCE); return; }
      finishCommand({ localCommand: true, text: 'Review the timer before starting.', edit });
      return;
    }
    const requestedSourceId = notesAllowed ? options?.sourceNoteId : undefined;
    const useNoteSources = notesAllowed && (includeWorkspace || explicitChannelsForTurn.includes('notes') || Boolean(requestedSourceId));
    const explicitSourceId = requestedSourceId ?? (useNoteSources && currentPage === 'notes' && !selection?.scope.subjectId
      ? localWorkspace.selectedNoteId : undefined);
    if (command && requestedSourceId && !localWorkspace.notes.some(note => note.id === requestedSourceId)) {
      setNotice('The source note is no longer available. Choose another source.');
      return;
    }
    const reviewedPages = pageReview && notesAllowed ? reviewPassages(typed) : undefined;
    const pins = reviewedPages?.pins.flatMap(page => {
      const note = localWorkspace.notes.find(row => row.id === page.ref.id && row.updatedAt === page.ref.revision);
      if (!note || (workspaceContextPanel.subject && note.subjectId!==workspaceContextPanel.subject) ||
          note.id === evidenceFile?.id || (explicitSourceId && explicitSourceId !== note.id) ||
          (selection && !commandSources([note], selection, explicitSourceId).used.length)) return [];
      return [{id: note.id, title: reviewedPages.label(page.key), text: page.text, pages: 1, partial: true}];
    });
    if (pins && pins.reduce((bytes, page) => bytes + page.text.length, 0) > 16000) {
      setNotice('Choose fewer pages for this request.');
      return;
    }
    const selectedSources = command && selection && useNoteSources
      ? pins ? {used:pins, omitted:0} : commandSources(localWorkspace.notes, selection, explicitSourceId)
      : undefined;
    if (command?.name === 'summarize' && !selectedSources?.used.length && !currentAttachments.length &&
      (!command.instructions.trim() || (selection?.scope.subjectId && !command.instructions.startsWith('-- ')))) {
      setNotice('Attach a document or select a chapter with readable notes. For pasted material with a chapter selected, put -- before your text.');
      return;
    }
    if (command && entry?.kind === 'tutor' && !command.instructions.trim() && !selection?.scope.subjectId &&
        !selectedSources?.used.length && !currentAttachments.length && !baseMsgs.length) {
      setNotice('Add a topic, paste your work, or attach material.');
      return;
    }
    if (entry?.kind === 'write' && (!includeWorkspace || options?.readOnly)) {
      setNotice('Turn on StudyFlow context and send a new command to review a workspace change.');
      return;
    }
    if (cooldownUntil > Date.now()) {
      setNotice('Wait for the countdown to finish, then send your message.');
      return;
    }
    if ((!typed && !currentAttachments.length) || activeRequest.current || !available) return;
    const { provider } = settings;
    const key = keys.current[provider];
    const targetChatId = active.id;
    let hasDocs = currentAttachments.some((item) => item.kind !== 'image');
    let prompt = command
      ? [command.instructions.trim(), selection?.chapterPath ?? selection?.subject?.name].filter(Boolean).join('\n') || tutorInstructions[command.name] || typed
      : typed || (hasDocs ? documentPrompt : editionCaps.pipContextReview ? '' : 'Explain what is shown in this image.');
    const imageOnly = editionCaps.pipContextReview && !typed && !hasDocs;
    if (imageOnly && (currentAttachments.length!==1 || !currentAttachments[0].image || currentAttachments[0].document)) {
      setNotice('Choose exactly one image for an image-only question.');
      return;
    }
    let activity: ReturnType<typeof trackActivity> | undefined;
    const recordFailedAttempt = (message: string, retryClarification = false) => {
      activity?.finish('error');
      const steps = activity?.read() ?? options?.retryOf?.steps;
      setFailedAttempts((items) => [
        ...items.filter(item => item.id !== options?.retryOf?.id),
        {
          id: createId(),
          activity: displaySteps(steps), steps,
          readOnly: options?.readOnly,
          pdfNoteRegenerateProvenance: options?.pdfNoteRegenerateProvenance,
          baseMessages: options?.regenerating ? baseMsgs : undefined,
          sourceNoteId: command ? explicitSourceId : requestedSourceId,
          turnContext,
          regenerating: options?.regenerating,
          conversationId: targetChatId,
          prompt: retryClarification ? typed : typed || prompt,
          retryClarification,
          attachments: retryClarification ? [] : currentAttachments,
          errorMessage: message,
          createdAt: Date.now(),
        },
      ]);
      setNotice('');
    };

    if (keyStorage === 'loading') {
      setNotice('Pip is checking your connection settings. Try again in a moment.');
      return;
    }
    let isProviderConfigured = configured.includes(provider);
    if (!isProviderConfigured && !isTauri() && provider === 'gemini') {
      const liveStatus = await fetchAssistantStatus();
      if (!currentTurn() || policyVersion !== policyStamp.current || dispatchEpoch !== selectionEpoch.current ||
          (overridePrompt === undefined && (liveDraftRef.current !== draft || liveAttachments.current !== attachments))) return;
      if (liveStatus.geminiConfigured) {
        isProviderConfigured = true;
        setServerStatus('connected');
        setConfigured((prev) => (prev.includes('gemini') ? prev : [...prev, 'gemini']));
      } else {
        setServerStatus('unconfigured');
      }
    }
    if (!isProviderConfigured && !keyStorageError) {
      // Local requests have already been handled. Keep draft, files and scopes intact.
      setNotice('Connect a provider in Pip Settings for online replies, or try /agenda or /tasks.');
      return;
    }
    if (generateImage && (!typed || currentAttachments.length > 0 || provider === 'claude')) return;

    const clock = requestClock(settings.timezone);
    if (scopeEpochRef.current !== outboundScopeIdentity.epoch) return;
    if (editionCaps.pipContextReview && (!isTauri() || settings.provider !== 'gemini')) {
      setNotice('Open StudyFlow on your desktop and check AI Settings to use online replies.');
      return;
    }
    if (!stillMounted()) return;
    const toolsAllowed = !imageOnly && includeWorkspace && activePrivacy.study && !generateImage;
    const writesAllowed = toolsAllowed && !active.temporary;
    if (activeRequest.current) return;
    const control = new AbortController();
    const reviewRevision = currentApp.current.companionRevision?.();
    let staleReview = false;
    activeRequest.current = control;
    setBusy(true);
    setNotice('');

    // Synchronously capture & clear submitted composer draft and render ONE outgoing
    // user bubble + processing assistant placeholder BEFORE any async work / await.
    const regeneratePre = options?.regenerating;
    const optimisticUserTurnId = regeneratePre?.user.id ?? createId();
    const optimisticAssistantId = regeneratePre?.message.id ?? createId();
    activity = track(optimisticAssistantId, options?.retryOf?.steps);
    // Restore only into the submitted composer. A new draft must not pick
    // up the previous attachments or lose the user's one-turn exclusions.
    const restoreSubmission = () => {
      if (overridePrompt !== undefined || !currentTurn() || policyStamp.current !== policyVersion ||
          dispatchEpoch !== selectionEpoch.current || (liveDraftRef.current && liveDraftRef.current !== draft) ||
          (liveAttachments.current.length && liveAttachments.current !== attachments)) return;
      setDraft(value => value || draft);
      if (activePrivacy.files) setAttachments(value => value.length ? value : currentAttachments);
      setDismissedChannels(dismissedChannels);
      setPinnedMentions(pinnedMentions);
      setSkipScopeForTurn(skipScopeForTurn);
    };
    const preTitle = active.title;
    const preTitleSource = active.titleSource;
    const optimisticAttachments: ChatMessageAttachmentBadge[] | undefined = currentAttachments.length
      ? currentAttachments.map((item, idx) => ({
          name: item.name,
          kind: item.kind,
          meta: formatAttachmentMeta(item),
          ...(item.fingerprint ? { fingerprint: { ...item.fingerprint, index: idx } } : {}),
        }))
      : undefined;
    if (overridePrompt === undefined) {
      setDraft('');
      setDismissedChannels([]);
      setPinnedMentions({});
      setSkipScopeForTurn(false);
      setAttachments([]);
    }

    const optimisticUserTurn: ChatMessage = {
      id: optimisticUserTurnId,
      role: 'user',
      text: command ? display : typed || prompt,
      turnContext,
      writeLocked: options?.readOnly,
      attachment: currentAttachments[0]?.name,
      attachments: optimisticAttachments,
    };
    const optimisticRendered = true;
    setConversations((items) =>
      items.map((chat) =>
        chat.id !== targetChatId
          ? chat
          : {
              ...chat,
              title:
                regeneratePre || baseMsgs.length > 0 || chat.titleSource === 'manual' || chat.titleSource === 'ai'
                  ? chat.title
                  : (currentAttachments[0] ? [currentAttachments[0].name,prompt].filter(Boolean).join(' · ') : prompt).slice(0, 48),
              messages: regeneratePre
                ? chat.messages.map((message) =>
                    message.id === optimisticAssistantId ? streamingRegenerateMessage(message) : message,
                  )
                : [
                    ...baseMsgs,
                    optimisticUserTurn,
                    {
                      id: optimisticAssistantId,
                      role: 'assistant',
                      text: '',
                      state: 'streaming',
                      ...(editionCaps.pipContextReview ? { pipRoute: 'gemini' as const } : {}),
                    },
                  ],
            },
      ),
    );
    let enteredStream = false;
    const rollbackOptimisticBubbles = () => {
      if (!optimisticRendered) return;
      setConversations((items) =>
        items.map((chat) => {
          if (chat.id !== targetChatId) return chat;
          if (regeneratePre) {
            return {
              ...chat,
              messages: chat.messages.map((message) =>
                message.id === optimisticAssistantId ? regeneratePre.message : message,
              ),
            };
          }
          const remaining = chat.messages.filter(
            (msg) => msg.id !== optimisticUserTurnId && msg.id !== optimisticAssistantId,
          );
          return {
            ...chat,
            title: remaining.length === 0 ? 'New chat' : preTitle,
            titleSource: remaining.length === 0 ? 'default' : preTitleSource,
            messages: remaining,
          };
        }),
      );
    };
    try {
    const pending = pendingNote.current;
    if (
      matchingDurableContinuation &&
      (!writesAllowed ||
        !includeContextRef.current ||
        !notesAllowed ||
        activeExcluded.includes('syllabus') ||
        dismissedChannelsRef.current.includes('notes') ||
        dismissedChannelsRef.current.includes('syllabus'))
    ) {
      setNotice(A04_DESTINATION_INVALID_NOTICE);
      if (activeRequest.current === control) activeRequest.current = null;
      setBusy(false);
      return;
    }
    const durablePdfContinuation = matchingDurableContinuation;
    const clarification = durablePdfContinuation
      ? null
      : !command && writesAllowed && !options?.readOnly && (overridePrompt === undefined || options?.retryClarification) &&
        !currentAttachments.length && pending?.chatId === targetChatId &&
        pending.questionId === baseMsgs.at(-1)?.id && pending.expiresAt > Date.now()
        ? pending : null;
    const hasPdfAttachment = currentAttachments.some((item) => item.kind === 'pdf');
    const isolateClassifierForPdf =
      !command && !options?.readOnly && (Boolean(durablePdfContinuation) || hasPdfAttachment);
    const lastRead = resolveLastReadScope(
      activePrivacy.history ? baseMsgs : [],
      active.scopeClearBoundary,
      activeSkipScope,
      activeExcluded,
      isHistoricalSnapshot,
    );
    const lastScope = lastRead ? resolveCommandScope(lastRead, localWorkspace.subjects) : undefined;
    const scopeTurnEligible = activePrivacy.history &&
      !command &&
      toolsAllowed &&
      !options?.readOnly &&
      !options?.regenerating &&
      !options?.baseMessages &&
      !requestedSourceId &&
      !currentAttachments.length &&
      !clarification &&
      !durablePdfContinuation &&
      !generateImage &&
      !inline.subject &&
      !inline.ambiguousSubjects &&
      !explicitChannelsForTurn.length;
    const replayBoundSnapshot = options?.turnContext?.boundTask;
    let resolvedBoundTask: ValidatedBoundTask | undefined;
    if (replayBoundSnapshot) {
      const effectiveReplayExcluded = [
        ...new Set([...activeExcluded, ...dismissedChannelsRef.current]),
      ];
      const revalidated = revalidateBoundTaskSnapshotForReplay({
        snapshot: replayBoundSnapshot,
        baseMessages: baseMsgs,
        scopeClearBoundary: active.scopeClearBoundary,
        workspace: currentApp.current,
        includeWorkspace: includeWorkspace && includeContextRef.current,
        isTemporaryChat: active.temporary,
        generateImage,
        excludedChannels: effectiveReplayExcluded,
        skipScopeForTurn: activeSkipScope,
        scopedSubjectId: selectedScope?.subject?.id,
        hasAttachments: currentAttachments.length > 0,
      });
      if (!revalidated) {
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        setNotice(BOUND_TASK_UNAVAILABLE_NOTICE);
        return;
      }
      resolvedBoundTask = revalidated;
    }

    const priorTaskCandidate =
      !resolvedBoundTask &&
      scopeTurnEligible &&
      !active.temporary &&
      !activeSkipScope
        ? extractSingleCandidateTaskLink(baseMsgs, active.scopeClearBoundary, isHistoricalSnapshot)
        : null;
    const requestId = ++requestSeqRef.current;
    const capturedScopeGuard: ScopeTurnGuardSnapshot = {
      requestId,
      chatId: targetChatId,
      epoch: scopeEpochRef.current,
      baseLength: baseMsgs.length,
      tailId: baseMsgs.at(-1)?.id ?? null,
      boundaryAfterId: active.scopeClearBoundary?.afterMessageId ?? null,
      boundaryClearedAt: active.scopeClearBoundary?.clearedAt ?? null,
    };
    const capturedA04Guard = {
      requestId,
      chatId: targetChatId,
      epoch: scopeEpochRef.current,
      accountScope: accountScopeRef.current,
      workspaceScope: workspaceScopeRef.current,
    };
    const isA04BoundaryStillValid = (requireNotesAllowed = true) => {
      if (!currentTurn()) return false;
      if (!a04MountedRef.current || control.signal.aborted) return false;
      if (activeRequest.current !== control || requestSeqRef.current !== capturedA04Guard.requestId) return false;
      if (activeIdRef.current !== capturedA04Guard.chatId) return false;
      if (scopeEpochRef.current !== capturedA04Guard.epoch) return false;
      if (accountScopeRef.current !== capturedA04Guard.accountScope) return false;
      if (workspaceScopeRef.current !== capturedA04Guard.workspaceScope) return false;
      if (!includeContextRef.current) return false;
      if (
        requireNotesAllowed &&
        (dismissedChannelsRef.current.includes('notes') || dismissedChannelsRef.current.includes('syllabus'))
      ) {
        return false;
      }
      const liveChat = conversationsRef.current.find((chat) => chat.id === capturedA04Guard.chatId);
      if (!liveChat || liveChat.temporary) return false;
      if (
        (liveChat.scopeClearBoundary?.afterMessageId ?? null) !== capturedScopeGuard.boundaryAfterId ||
        (liveChat.scopeClearBoundary?.clearedAt ?? null) !== capturedScopeGuard.boundaryClearedAt
      ) {
        return false;
      }
      return true;
    };
    const taskDateActive = () => taskDateWorkspaceEpoch !== undefined && accountScopeRef.current === taskDateAccountScope &&
      workspaceScopeRef.current === taskDateWorkspaceScope && activeIdRef.current === targetChatId &&
      currentApp.current.getTaskWorkspaceEpoch() === taskDateWorkspaceEpoch &&
      scopeEpochRef.current === taskDateScopeEpoch && includeContextRef.current &&
      !dismissedChannelsRef.current.includes('tasks') && !dismissedChannelsRef.current.includes('syllabus');
    const meaningInput =
      !taskDate && !seriesSubject && !resolvedBoundTask &&
      shouldRunTurnIntent({ hasCommand: Boolean(command), toolsAllowed, readOnly: options?.readOnly })
        ? (stripRecognizedChannels(typed) || typed)
        : '';
    const meaning: Awaited<ReturnType<typeof interpretTurn>> =
      seriesSubject
        ? { routingText:typed, explicitWrite:true, tool:'update_event', detailed:false, reminder:'none' }
        : taskDate
        ? { routingText: typed, explicitWrite: true, tool: 'update_task', detailed: false, reminder: 'none' }
        : imageOnly || options?.readOnly || resolvedBoundTask || active.temporary || !activePrivacy.history
        ? { routingText: typed, explicitWrite: false, detailed: false, reminder: 'none' }
        : await interpretTurn(
            meaningInput,
            { provider, model },
            request => {
              activity?.start('intent');
              // The classifier gets only the redacted question. A second
              // request with additional source material needs its own guard.
              request.prompt = snapshot({prompt:request.prompt}).prompt;
              if (editionCaps.pipContextReview && !clarification && !durablePdfContinuation && !lastRead) {
                submittedRequests.current.set(request, JSON.stringify(request));
              }
              return sendChat(request, key, control.signal);
            },
            clock.label,
            durablePdfContinuation?.question ?? clarification?.question,
            isolateClassifierForPdf
              ? undefined
              : lastRead && lastScope?.error === undefined && lastScope
                ? commandDisplay(lastRead, lastScope)
                : undefined,
            {
              allowScopeIntent: isolateClassifierForPdf ? false : scopeTurnEligible,
              ...(!isolateClassifierForPdf && priorTaskCandidate ? { allowPriorReference: priorTaskCandidate.kind } : {}),
            },
          );
    if (control.signal.aborted) {
      setNotice('Reply stopped.');
      return;
    }

    if (meaning.failed && toolsAllowed && !options?.readOnly) {
      recordFailedAttempt(
        options?.sourceNoteId
          ? 'Pip could not interpret this request. Retry to use the same source note.'
          : 'Pip could not interpret this request. Retry or edit to send again.',
      );
      return;
    }

    if (scopeTurnEligible && meaning.scopeIntent) {
      const liveChat = conversationsRef.current.find((chat) => chat.id === targetChatId);
      const liveCommittedMessages = (liveChat?.messages ?? []).filter(
        (msg) => msg.id !== optimisticUserTurnId && msg.id !== optimisticAssistantId,
      );
      const commitValid =
        Boolean(liveChat) &&
        isScopeTurnCommitValid(capturedScopeGuard, {
          aborted: control.signal.aborted,
          isCurrentRequest:
            activeRequest.current === control && requestSeqRef.current === capturedScopeGuard.requestId,
          activeChatId: activeIdRef.current,
          epoch: scopeEpochRef.current,
          baseLength: liveCommittedMessages.length,
          tailId: liveCommittedMessages.at(-1)?.id ?? null,
          boundaryAfterId: liveChat!.scopeClearBoundary?.afterMessageId ?? null,
          boundaryClearedAt: liveChat!.scopeClearBoundary?.clearedAt ?? null,
        });
      if (!commitValid || !liveChat) {
        return;
      }

      const liveSubjects = currentApp.current.subjects;
      const liveTurnScope = resolveConversationTurnScope({
        baseMessages: liveCommittedMessages,
        subjects: liveSubjects,
        scopeClearBoundary: liveChat.scopeClearBoundary,
        includeWorkspace,
        generateImage,
        excludedChannels: activeExcluded,
        skipScopeForTurn: activeSkipScope,
        inline,
      });
      const liveActiveSubjectId =
        liveTurnScope.status === 'active' ? liveTurnScope.scope?.subjectId : undefined;
      const hasCompetingMeaning = Boolean(
        meaning.failed ||
          meaning.explicitWrite ||
          meaning.tool ||
          meaning.memoryUpdate ||
          meaning.workspaceRead ||
          meaning.noteClarification ||
          meaning.reminder !== 'none' ||
          meaning.timing ||
          meaning.detailed,
      );
      const validatedScope = validateStructuredScopeIntent({
        rawText: typed,
        scopeIntent: meaning.scopeIntent,
        subjects: liveSubjects,
        currentActiveSubjectId: liveActiveSubjectId,
        hasCommand: Boolean(command),
        generateImage,
        readOnly: options?.readOnly,
        regenerating: Boolean(options?.regenerating),
        isHistoricalSnapshot,
        hasAttachments: currentAttachments.length > 0,
        hasSourceNote: Boolean(requestedSourceId),
        hasClarification: Boolean(clarification),
        hasInlineScopeOrChannel: Boolean(
          inline.subject || inline.ambiguousSubjects || explicitChannelsForTurn.length > 0,
        ),
        hasCompetingMeaning,
      });

      if (validatedScope.kind === 'ambiguous') {
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        setNotice(formatAmbiguousSubjectNotice(validatedScope.query, validatedScope.candidates));
        return;
      }

      if (validatedScope.kind === 'clear') {
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        if (overridePrompt === undefined) {
          setDraft('');
          setDismissedChannels([]);
          setPinnedMentions({});
          setSkipScopeForTurn(false);
        }
        setNotice('');
        if (pendingNote.current?.chatId === targetChatId) pendingNote.current = null;
        scopeEpochRef.current += 1;
        const userId = createId();
        const replyId = createId();
        const clearTurnContext: TurnContextSelection = {
          excludedChannels: activeExcluded,
          explicitChannels: [],
          includeWorkspace,
        };
        const clearUser: ChatMessage = {
          id: userId,
          role: 'user',
          text: typed,
          scopeClearBoundary: true,
          turnContext: clearTurnContext,
        };
        const clearReply: ChatMessage = {
          id: replyId,
          role: 'assistant',
          state: 'complete',
          localCommand: true,
          scopeClearBoundary: true,
          text: SCOPE_CLEARED_REPLY,
        };
        setConversations((items) =>
          items.map((chat) =>
            chat.id !== targetChatId
              ? chat
              : {
                  ...chat,
                  scopeClearBoundary: {
                    afterMessageId: replyId,
                    clearedAt: Date.now(),
                  },
                  messages: [...liveChat.messages, clearUser, clearReply],
                },
          ),
        );
        return;
      }
    }

    if (meaning.memoryUpdate && !meaning.tool && writesAllowed && !options?.readOnly && !currentAttachments.length && !clarification) {
      if (activeRequest.current !== control) return;
      activeRequest.current = null;
      setBusy(false);
      const ownsCurrentChat = a04MountedRef.current && memoryScopeRef.current === naturalMemoryOwner &&
        activeIdRef.current === targetChatId;
      if (!ownsCurrentChat) return;
      const live = currentApp.current;
      const epoch = naturalMemoryEpoch;
      if (!includeContextRef.current || scopeEpochRef.current !== outboundScopeIdentity.epoch ||
          epoch === undefined || live.getTaskWorkspaceEpoch() !== epoch ||
          !live.durableWorkspace || isHistoricalSnapshot || naturalMemoryInFlight.current) {
        setNotice('Send a fresh memory request in the current saved workspace to review it.');
        return;
      }
      const update = meaning.memoryUpdate;
      if (update.action === 'remember' && live.preferences.pipMemoryEnabled === false) {
        finishCommand({ localCommand: true, text: 'Enable saved memory in Pip Settings to remember preferences.' });
        return;
      }
      const id = createId();
      const proposal = { update, previous: live.preferences.pipMemory?.[update.field] };
      freshNaturalMemory.current = {
        messageId: id, chatId: targetChatId, scopeEpoch: outboundScopeIdentity.epoch,
        workspaceEpoch: epoch, owner: naturalMemoryOwner, proposal,
      };
      finishCommand({
        id,
        localCommand: true,
        text: update.action === 'remember' ? 'Save this preference for future chats?' : 'Remove this saved preference?',
        memoryProposal: proposal,
      });
      return;
    }

    const blockedLocalRead =
      meaning.workspaceRead &&
      activeExcluded.includes('tasks') &&
      (meaning.workspaceRead.command === 'due' || meaning.workspaceRead.command === 'tasks');
    if (!command && meaning.workspaceRead && !blockedLocalRead && !currentAttachments.length && !meaning.noteClarification) {
      const { command: name, subject, chapter, filter, followUp } = meaning.workspaceRead;
      const previous = followUp ? lastRead : undefined;
      const storedRefs = selectedScope ? scopeReferences(selectedScope.scope) : [];
      const subjectRef = explicitScope ? storedRefs[0] : subject || previous?.refs[0] || storedRefs[0];
      const refs = explicitScope ? storedRefs
        : chapter ? [subjectRef, chapter].filter((ref): ref is string => Boolean(ref))
        : subject ? [subject] : previous?.refs.length ? previous.refs : storedRefs;
      const part: CommandPart = { name, refs,
        instructions: filter ?? (previous?.name === name ? previous.instructions : '') };
      const target = resolveCommandScope(part, currentApp.current.subjects);
      activeRequest.current = null;
      setBusy(false);
      if (chapter && !subjectRef) {
        setNotice('Select the subject and chapter using the @ picker.');
        return;
      }
      if (target.error !== undefined) { setNotice(target.error); return; }
      const result = executeReadCommand(part, target, currentApp.current, requestClock(settings.timezone).date);
      if ('error' in result) { setNotice(result.error); return; }
      finishCommand({ text: result.text, localCommand: true, commandLinks: result.links,
        readScope: { ...part, refs: scopeReferences(target.scope) } });
      return;
    }

    if (!resolvedBoundTask && priorTaskCandidate && meaning.priorReference) {
      const liveChat = conversationsRef.current.find((chat) => chat.id === targetChatId);
      const commitValid =
        Boolean(liveChat) &&
        isScopeTurnCommitValid(capturedScopeGuard, {
          aborted: control.signal.aborted,
          isCurrentRequest:
            activeRequest.current === control && requestSeqRef.current === capturedScopeGuard.requestId,
          activeChatId: activeIdRef.current,
          epoch: scopeEpochRef.current,
          baseLength: liveChat!.messages.length,
          tailId: liveChat!.messages.at(-1)?.id ?? null,
          boundaryAfterId: liveChat!.scopeClearBoundary?.afterMessageId ?? null,
          boundaryClearedAt: liveChat!.scopeClearBoundary?.clearedAt ?? null,
        });
      if (!commitValid || !liveChat) {
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }

      const liveWorkspace = currentApp.current;
      const liveIncludeWorkspace = includeWorkspace && includeContextRef.current;
      const liveExcluded = [
        ...new Set([...activeExcluded, ...dismissedChannelsRef.current]),
      ];
      const liveTurnScope = resolveConversationTurnScope({
        baseMessages: liveChat.messages,
        subjects: liveWorkspace.subjects,
        scopeClearBoundary: liveChat.scopeClearBoundary,
        includeWorkspace: liveIncludeWorkspace,
        generateImage,
        excludedChannels: liveExcluded,
        skipScopeForTurn: activeSkipScope,
        inline,
      });
      const liveScopedSubjectId =
        liveTurnScope.status === 'active' || liveTurnScope.status === 'explicit'
          ? liveTurnScope.scope?.subjectId
          : undefined;
      const liveCandidate = extractSingleCandidateTaskLink(
        liveChat.messages,
        liveChat.scopeClearBoundary,
        isHistoricalSnapshot,
      );
      const hasBoundCompetingMeaning = Boolean(
        meaning.failed ||
          meaning.explicitWrite ||
          meaning.tool ||
          meaning.memoryUpdate ||
          meaning.workspaceRead ||
          meaning.scopeIntent ||
          meaning.noteClarification ||
          meaning.reminder !== 'none' ||
          meaning.timing,
      );
      const boundOutcome = validateBoundTaskTurn({
        rawText: typed,
        candidate: liveCandidate,
        priorReference: meaning.priorReference,
        workspace: liveWorkspace,
        includeWorkspace: liveIncludeWorkspace,
        isTemporaryChat: liveChat.temporary,
        generateImage,
        excludedChannels: liveExcluded,
        skipScopeForTurn: activeSkipScope,
        scopedSubjectId: liveScopedSubjectId,
        hasCommand: Boolean(command),
        hasAttachments: currentAttachments.length > 0,
        hasSourceNote: Boolean(requestedSourceId),
        hasClarification: Boolean(clarification),
        hasInlineScopeOrChannel: Boolean(
          inline.subject || inline.ambiguousSubjects || explicitChannelsForTurn.length > 0,
        ),
        hasCompetingMeaning: hasBoundCompetingMeaning,
      });
      if (boundOutcome.kind === 'unavailable') {
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        finishCommand({ localCommand: true, text: BOUND_TASK_UNAVAILABLE_REPLY });
        return;
      }
      if (boundOutcome.kind === 'bound') {
        resolvedBoundTask = boundOutcome.validated;
      }
    }

    if (resolvedBoundTask) {
      turnContext.boundTask = resolvedBoundTask.snapshot;
    }

    let a04PdfNoteTurn: {
      originalPrompt: string;
      originalRoutingText: string;
      continuationId?: string;
      validatedDestination: Extract<ReturnType<typeof validateLiveNoteDestination>, { valid: true }>;
      fingerprints: NonNullable<ReturnType<typeof buildAttachmentFingerprints>>;
    } | null = null;
    const a04RegenerateProvenance = options?.pdfNoteRegenerateProvenance;
    const a04RegenerateDestination = a04RegenerateProvenance
      ? validateLiveNoteDestination(
          currentApp.current.subjects,
          a04RegenerateProvenance,
          a04RegenerateProvenance.subjectName,
        )
      : null;
    if (a04RegenerateProvenance && (!a04RegenerateDestination || !a04RegenerateDestination.valid)) {
      setNotice(A04_DESTINATION_INVALID_NOTICE);
      activeRequest.current = null;
      setBusy(false);
      return;
    }

    if (durablePdfContinuation) {
      if (durablePdfContinuation.expiresAt <= Date.now()) {
        setNotice(A04_CONTINUATION_EXPIRED_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      if (!isA04BoundaryStillValid(true)) {
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      if (!exactA04DesktopReady) {
        setNotice(A04_DESKTOP_REQUIRED_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      if (!meaning.explicitWrite && meaning.noteClarification === 'cancel') {
        await cancelA04Continuation(durablePdfContinuation, baseMsgs, typed, overridePrompt === undefined);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }

      // Unresolved clarification reply MUST fail closed — never fall through to generic tutor.
      if (meaning.explicitWrite || meaning.noteClarification !== 'destination') {
        setNotice(A04_CLARIFICATION_UNRESOLVED_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }

      // Enforce exact ordered SHA-256 attachment identity (re-attached or same-session in-memory verified).
      let resolvedContinuationFiles: PipAttachment[] | null = null;
      if (currentAttachments.length > 0) {
        if (attachmentsMatchFingerprints(durablePdfContinuation.attachments, currentAttachments)) {
          resolvedContinuationFiles = currentAttachments;
        }
      } else if (
        pendingNote.current &&
        pendingNote.current.chatId === targetChatId &&
        pendingNote.current.questionId === durablePdfContinuation.questionMessageId &&
        attachmentsMatchFingerprints(durablePdfContinuation.attachments, pendingNote.current.attachments)
      ) {
        resolvedContinuationFiles = pendingNote.current.attachments;
      }
      if (!resolvedContinuationFiles) {
        setNotice(A04_REATTACH_EXACT_PDF_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }

      const resolvedDest = resolveNoteClarification(
        meaning.routingText,
        currentApp.current.subjects,
        durablePdfContinuation.originalRoutingText,
        durablePdfContinuation.subjectId,
      );

      if (resolvedDest.question) {
        const questionId = createId();
        const userId = createId();
        const nextSubject = resolvedDest.subjectId
          ? currentApp.current.subjects.find((s) => s.id === resolvedDest.subjectId && !s.archived)
          : undefined;
        const now = Date.now();
        const nextCont: PdfNoteContinuation = {
          ...durablePdfContinuation,
          questionMessageId: questionId,
          question: resolvedDest.question,
          subjectId: resolvedDest.subjectId,
          subjectName: nextSubject?.name ?? durablePdfContinuation.subjectName,
          unitId: resolvedDest.unitId,
          chapterId: resolvedDest.chapterId,
          createdAt: now,
          expiresAt: now + PDF_NOTE_CONTINUATION_TTL_MS,
        };
        const badges: ChatMessageAttachmentBadge[] = resolvedContinuationFiles.map((item, idx) => ({
          name: item.name,
          kind: item.kind,
          meta: formatAttachmentMeta(item),
          fingerprint: item.fingerprint ? { ...item.fingerprint, index: idx } : undefined,
        }));
        const nextConversations = conversationsRef.current.map((chat) =>
          chat.id !== targetChatId
            ? chat
            : {
                ...chat,
                messages: [
                  ...baseMsgs,
                  {
                    id: userId,
                    role: 'user' as const,
                    text: typed,
                    attachment: resolvedContinuationFiles[0]?.name,
                    attachments: badges,
                  },
                  {
                    id: questionId,
                    role: 'assistant' as const,
                    state: 'complete' as const,
                    text: resolvedDest.question!,
                    pdfNoteQuestionId: nextCont.id,
                  },
                ],
              },
        );
        try {
          await persistA04DurableState(
            (curr) => ({
              ...curr,
              pdfNoteContinuations: [
                ...curr.pdfNoteContinuations.filter((item) => item.id !== nextCont.id),
                nextCont,
              ],
            }),
            nextConversations,
          );
        } catch {
          setNotice(A04_JOURNAL_FAILED_NOTICE);
          if (activeRequest.current === control) activeRequest.current = null;
          setBusy(false);
          return;
        }
        if (!isA04BoundaryStillValid(true)) {
          if (activeRequest.current === control) activeRequest.current = null;
          setBusy(false);
          return;
        }
        pendingNote.current = {
          chatId: targetChatId,
          questionId,
          question: resolvedDest.question,
          prompt: durablePdfContinuation.originalPrompt,
          routingText: durablePdfContinuation.originalRoutingText,
          subjectId: resolvedDest.subjectId,
          attachments: resolvedContinuationFiles,
          expiresAt: nextCont.expiresAt,
        };
        turnFiles.current.set(userId, resolvedContinuationFiles);
        if (overridePrompt === undefined) {
          setDraft('');
          setDismissedChannels([]);
          setPinnedMentions({});
          setSkipScopeForTurn(false);
          setAttachments([]);
        }
        setConversations(nextConversations);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }

      const expectedSubjectName =
        durablePdfContinuation.subjectId && resolvedDest.subjectId === durablePdfContinuation.subjectId
          ? durablePdfContinuation.subjectName
          : undefined;
      const validatedContDest = validateLiveNoteDestination(
        currentApp.current.subjects,
        resolvedDest,
        expectedSubjectName,
      );
      if (!validatedContDest.valid) {
        try {
          await persistA04DurableState((curr) =>
            addTombstone(curr, {
              id: durablePdfContinuation.id,
              kind: 'destination_invalidated',
              accountScope: capturedA04Guard.accountScope,
              workspaceScope: capturedA04Guard.workspaceScope,
              chatId: targetChatId,
              at: Date.now(),
            }),
          );
        } catch {
          // Best-effort cleanup; still fail closed.
        }
        if (pendingNote.current?.chatId === targetChatId) pendingNote.current = null;
        setNotice(A04_DESTINATION_INVALID_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }

      currentAttachments = resolvedContinuationFiles;
      hasDocs = currentAttachments.some((item) => item.kind !== 'image');
      prompt = durablePdfContinuation.originalPrompt + '\n\nNote destination clarification: ' + typed;
      a04PdfNoteTurn = {
        originalPrompt: durablePdfContinuation.originalPrompt,
        originalRoutingText: durablePdfContinuation.originalRoutingText,
        continuationId: durablePdfContinuation.id,
        validatedDestination: validatedContDest,
        fingerprints: durablePdfContinuation.attachments,
      };
    }

    const replyToClarification = Boolean(
      a04PdfNoteTurn?.continuationId ||
        (clarification && !meaning.explicitWrite && meaning.noteClarification === 'destination'),
    );
    const cancelled = Boolean(clarification && !meaning.explicitWrite && meaning.noteClarification === 'cancel');
    if (pending?.chatId === targetChatId) pendingNote.current = null;

    const recordClarification = (assistantText: string, id: string) => {
      if (overridePrompt === undefined) {
        setDraft('');
        setDismissedChannels([]);
        setPinnedMentions({});
        setSkipScopeForTurn(false);
        setAttachments([]);
      }
      const userId = createId();
      if (currentAttachments.length) turnFiles.current.set(userId, currentAttachments);
      setConversations(items => items.map(chat => chat.id !== targetChatId ? chat : { ...chat, messages: [...baseMsgs,
        { id: userId, role: 'user', text: typed || prompt, attachment: currentAttachments[0]?.name },
        { id, role: 'assistant', state: 'complete', text: assistantText }] }));
      activeRequest.current = null;
      setBusy(false);
    };
    if (cancelled) {
      recordClarification('Note request cancelled.', createId());
      return;
    }

    if (clarification && replyToClarification) {
      currentAttachments = clarification.attachments;
      hasDocs = currentAttachments.some(item => item.kind !== 'image');
      prompt = clarification.prompt + '\n\nNote destination clarification: ' + typed;
    }
    if (!currentAttachments.length && /\b(?:attached (?:file|pdf|document)|uploaded (?:file|pdf|document)|this pdf|the pdf)\b/i.test(meaning.routingText)) {
      if (overridePrompt !== undefined) setDraft(typed);
      setNotice('Attach the PDF or document to this message so I can use it.');
      activeRequest.current = null;
      setBusy(false);
      return;
    }

    const workspace = pipProjection(currentApp.current, activePrivacy);
    if (taskDate && (!taskDateActive() || !taskDateMatches(workspace, taskDate, taskDate.previousDate))) {
      setNotice(TASK_DATE_UNAVAILABLE);
      if (activeRequest.current === control) activeRequest.current = null;
      setBusy(false);
      return;
    }
    const sourceNote = workspace.notes.find(note => note.id === requestedSourceId);
    if (requestedSourceId && !sourceNote) {
      setNotice('The source note is no longer available.');
      activeRequest.current = null;
      setBusy(false);
      return;
    }
    if (seriesSubject && (!seriesSubject.stillAuthorized() || !seriesSubjectBaselineMatches(workspace,seriesSubject))) {
      setNotice(SERIES_SUBJECT_UNAVAILABLE);
      if (activeRequest.current === control) activeRequest.current = null;
      setBusy(false);
      return;
    }
    const candidateTools = resolvedBoundTask
      ? []
      : resolveTurnAllowedTools({
          readOnly: options?.readOnly,
          commandTool: command && entry && 'tool' in entry ? entry.tool : undefined,
          replyToClarification,
          writesAllowed,
          candidateTools: allowedTurnTools(meaning.tool, meaning.explicitWrite),
          hasSourceNote: Boolean(sourceNote),
        });
    const proposedFocusTurn = candidateTools.includes('start_focus_session');
    let focusBinding: PipFocusBinding | undefined;
    if (focusIntent || proposedFocusTurn) {
      const focusStillAuthorized = () => !control.signal.aborted && activeRequest.current === control && focusAuthority();
      const inputsAllowed = focusIntent && proposedFocusTurn && !active.temporary &&
        !currentAttachments.length && !requestedSourceId && !inline.ambiguousSubjects &&
        !inline.unitToken && !inline.chapter && !activeExcluded.includes('focus');
      const validDuration = focusIntent?.mode !== 'Pomodoro' ||
        focusIntent.minutes === undefined || focusIntent.minutes === focusPomodoro;
      if (!inputsAllowed || !validDuration) {
        // Do not expose an unauthorized action or relay an unverified success
        // claim as ordinary assistant prose.
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        finishCommand({localCommand:true,text:PIP_FOCUS_GUIDANCE});
        return;
      }
      if (focusEpoch === undefined || !focusStillAuthorized() || workspace.focusTimer !== focusBaseline ||
          workspace.getPipFocusTimerEpoch() !== focusTimerEpoch || !isIdleForPipFocus(focusBaseline)) {
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        finishCommand({localCommand:true,text:PIP_FOCUS_BUSY});
        return;
      }
      focusBinding = {
        intent:focusIntent, baseline:focusBaseline, workspaceEpoch:focusEpoch, timerEpoch:focusTimerEpoch,
        pomodoroMinutes:focusPomodoro, explicitSubjectId:focusInput.subjectDeclared ? inline.subject?.id : undefined,
        stillAuthorized:focusStillAuthorized,
      };
    }
    const allowedTools = candidateTools;
    if (!taskDate && allowedTools.includes('update_task') &&
        (hintsTaskDateChange(typed) || hintsTaskDateChange(meaning.routingText))) {
      setNotice(TASK_DATE_GUIDANCE);
      if (activeRequest.current === control) activeRequest.current = null;
      setBusy(false);
      return;
    }
    const previousNoteId = /\bsame unit\b/i.test(meaning.routingText)
      ? baseMsgs.slice().reverse().flatMap(message => message.actionLinks ?? []).find(link => link.route === 'notes')?.itemId
      : undefined;
    const previousNote = workspace.notes.find(note => note.id === previousNoteId);
    const previousReply = baseMsgs.at(-1);
    const replyNote = clarification && replyToClarification ? clarification.replyNote
      : allowedTools.includes('create_note') && meaning.savePreviousReply && !currentAttachments.length &&
        previousReply?.role === 'assistant' && previousReply.state === 'complete' &&
        !previousReply.edit && !previousReply.appliedActions?.length && previousReply.text.trim()
        ? { title: meaning.savePreviousReply.title ?? 'Study note', content: previousReply.text }
        : undefined;

    // Desktop-only fail-closed A04 gate for initial attached-PDF-to-Notes turns.
    const isInitialPdfNoteTurn =
      !a04PdfNoteTurn &&
      !command &&
      !options?.readOnly &&
      !options?.regenerating &&
      currentAttachments.some((item) => item.kind === 'pdf') &&
      allowedTools.includes('create_note');

    if (isInitialPdfNoteTurn) {
      if (!fitsPdfNoteInstructionBudget(prompt) || !fitsPdfNoteInstructionBudget(meaning.routingText)) {
        setNotice(A04_INSTRUCTIONS_TOO_LONG_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      if (!isA04BoundaryStillValid(true)) {
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      if (!exactA04DesktopReady) {
        setNotice(A04_DESKTOP_REQUIRED_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      const fingerprints = buildAttachmentFingerprints(currentAttachments);
      if (!fingerprints) {
        setNotice(A04_REATTACH_EXACT_PDF_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      const initialDest = noteDestination(
        meaning.routingText,
        workspace.subjects,
        previousNote,
        selectedScope?.subject?.id,
        undefined,
        selectedScope?.scope,
      );
      if (initialDest.question) {
        const userId = createId();
        const questionId = createId();
        const continuationId = `a04-cont-${createId()}`;
        const matchedSubject = initialDest.subjectId
          ? workspace.subjects.find((s) => s.id === initialDest.subjectId && !s.archived)
          : undefined;
        const now = Date.now();
        const continuation: PdfNoteContinuation = {
          version: PDF_NOTE_SCHEMA_VERSION,
          id: continuationId,
          accountScope: capturedA04Guard.accountScope,
          workspaceScope: capturedA04Guard.workspaceScope,
          chatId: targetChatId,
          originTurnId: userId,
          questionMessageId: questionId,
          originalPrompt: prompt,
          originalRoutingText: meaning.routingText,
          question: initialDest.question,
          subjectId: initialDest.subjectId,
          subjectName: matchedSubject?.name,
          unitId: initialDest.unitId,
          chapterId: initialDest.chapterId,
          attachments: fingerprints,
          createdAt: now,
          expiresAt: now + PDF_NOTE_CONTINUATION_TTL_MS,
        };
        const badges: ChatMessageAttachmentBadge[] = currentAttachments.map((item, idx) => ({
          name: item.name,
          kind: item.kind,
          meta: formatAttachmentMeta(item),
          fingerprint: fingerprints[idx],
        }));
        const nextConversations = conversationsRef.current.map((chat) =>
          chat.id !== targetChatId
            ? chat
            : {
                ...chat,
                title:
                  baseMsgs.length > 0 || chat.titleSource === 'manual' || chat.titleSource === 'ai'
                    ? chat.title
                    : buildLocalPdfNoteTitle({
                        fileName: currentAttachments[0]?.name,
                        subjectName: matchedSubject?.name,
                        fallbackPrompt: prompt,
                      }),
                messages: [
                  ...baseMsgs,
                  {
                    id: userId,
                    role: 'user' as const,
                    text: typed || prompt,
                    attachment: currentAttachments[0]?.name,
                    attachments: badges,
                  },
                  {
                    id: questionId,
                    role: 'assistant' as const,
                    state: 'complete' as const,
                    text: initialDest.question!,
                    pdfNoteQuestionId: continuation.id,
                  },
                ],
              },
        );
        try {
          await persistA04DurableState(
            (curr) => ({
              ...curr,
              pdfNoteContinuations: [
                ...curr.pdfNoteContinuations.filter((item) => item.chatId !== targetChatId),
                continuation,
              ],
            }),
            nextConversations,
          );
        } catch {
          setNotice(A04_JOURNAL_FAILED_NOTICE);
          if (activeRequest.current === control) activeRequest.current = null;
          setBusy(false);
          return;
        }
        if (!isA04BoundaryStillValid(true)) {
          if (activeRequest.current === control) activeRequest.current = null;
          setBusy(false);
          return;
        }
        pendingNote.current = {
          chatId: targetChatId,
          questionId,
          question: initialDest.question,
          prompt,
          routingText: meaning.routingText,
          subjectId: initialDest.subjectId,
          attachments: currentAttachments,
          expiresAt: continuation.expiresAt,
        };
        turnFiles.current.set(userId, currentAttachments);
        if (overridePrompt === undefined) {
          setDraft('');
          setDismissedChannels([]);
          setPinnedMentions({});
          setSkipScopeForTurn(false);
          setAttachments([]);
        }
        setConversations(nextConversations);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      const validatedInitial = validateLiveNoteDestination(workspace.subjects, initialDest);
      if (!validatedInitial.valid) {
        setNotice(A04_DESTINATION_INVALID_NOTICE);
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      a04PdfNoteTurn = {
        originalPrompt: prompt,
        originalRoutingText: meaning.routingText,
        validatedDestination: validatedInitial,
        fingerprints,
      };
    }

    const destination = a04PdfNoteTurn
      ? {
          subjectId: a04PdfNoteTurn.validatedDestination.subject.id,
          unitId: a04PdfNoteTurn.validatedDestination.unitId,
          chapterId: a04PdfNoteTurn.validatedDestination.chapterId,
        }
      : clarification && replyToClarification
        ? resolveNoteClarification(meaning.routingText, workspace.subjects, clarification.routingText, clarification.subjectId)
        : allowedTools.includes('create_note')
          ? noteDestination(meaning.routingText, workspace.subjects, previousNote, selectedScope?.subject?.id, undefined, selectedScope?.scope)
          : undefined;
    const syllabusLinks = a04PdfNoteTurn
      ? a04PdfNoteTurn.validatedDestination.syllabusLinks
      : destination?.chapterId ? { chapterIds: [destination.chapterId] }
        : { unitIds: destination?.unitId ? [destination.unitId] : [] };
    if (destination?.question) {
      const questionId = createId();
      pendingNote.current = {
        chatId: targetChatId,
        questionId,
        question: destination.question,
        prompt: replyToClarification && clarification ? clarification.prompt : prompt,
        routingText: replyToClarification && clarification ? clarification.routingText : meaning.routingText,
        subjectId: destination.subjectId,
        replyNote,
        attachments: currentAttachments,
        expiresAt: Date.now() + 15 * 60_000,
      };
      recordClarification(destination.question, questionId);
      return;
    }
    const attachedImage = currentAttachments.find((item) => item.image)?.image;
    const attachedDocuments: ChatDocument[] = currentAttachments
      .filter((item): item is PipAttachment & { document: ChatDocument } => Boolean(item.document))
      .map((item) => item.document)
      .slice(0, CHAT_LIMITS.maxDocuments);

    const allChannelIds: WorkspaceChannelId[] = [
      'tasks', 'goals', 'calendar', 'exams', 'notes', 'flashcards', 'practice', 'focus', 'syllabus',
    ];
    const scopedSubject = selectedScope?.subject;
    const scopedChapter = selectedScope?.chapter;
    const scopedPath = selectedScope?.chapterPath;
    const explicitOnly = Boolean(command) || !toolsAllowed;
    const boundTaskPayload = resolvedBoundTask ? buildBoundTaskPayload(resolvedBoundTask) : null;
    const isolatedA04Destination =
      a04PdfNoteTurn?.validatedDestination ??
      (a04RegenerateDestination && a04RegenerateDestination.valid ? a04RegenerateDestination : null);

    // Narrow ordinary feature: do not reuse this policy for writes, deterministic commands
    // (including /plan), bound tutoring, or source-note retrieval.
    const ordinaryTaskCalendarContext =
      provider === 'gemini' && !generateImage && !command && !meaning.explicitWrite && !allowedTools.length &&
      !boundTaskPayload && !isolatedA04Destination && !sourceNote && !destination?.subjectId;
    const verifiedOutboundScope = ordinaryTaskCalendarContext
      ? resolveConversationTurnScope({
          ...turnScopeInput,
          subjects: workspace.subjects,
          // Dismissing syllabus data is not permission to expand task/calendar records.
          excludedChannels: activeExcluded.filter(channel => channel !== 'syllabus'),
          rejectStaleScope: true,
        })
      : undefined;
    const verifiedScopeId = verifiedOutboundScope?.scope?.subjectId;
    const outboundScopeChanged =
      scopeEpochRef.current !== outboundScopeIdentity.epoch ||
      activeIdRef.current !== outboundScopeIdentity.chatId ||
      accountScopeRef.current !== outboundScopeIdentity.account ||
      workspaceScopeRef.current !== outboundScopeIdentity.workspace;
    const taskCalendarScopeError = !verifiedOutboundScope ? '' :
      outboundScopeChanged
        ? 'Your chat or workspace context changed while Pip was preparing this request. Review your scope and send again.'
        : hasUnresolvedScopeMention(typed, inline)
          ? 'Choose one current subject with @ before sending task or calendar context.'
          : verifiedOutboundScope.status === 'ambiguous'
            ? verifiedOutboundScope.error ?? UNAVAILABLE_TASK_CALENDAR_SCOPE
            : verifiedOutboundScope.scope?.unitId || verifiedOutboundScope.scope?.chapterId
              ? 'Task and calendar context support subject filters only. Choose only a subject with @.'
              : verifiedScopeId && workspace.subjects.filter(subject => subject.id === verifiedScopeId).length !== 1
                ? UNAVAILABLE_TASK_CALENDAR_SCOPE : '';
    const taskCalendarProjection = verifiedScopeId && !taskCalendarScopeError
      ? {
          subjectId: verifiedScopeId,
          availabilityRequested: explicitlyRequestsCalendarAvailability(
            stripRecognizedChannels(inline.subjectToken ? typed.replace(inline.subjectToken, '') : typed).trim(),
          ),
        }
      : undefined;
    const livePracticeScope = verifiedOutboundScope ?? resolveConversationTurnScope({
      ...turnScopeInput,
      subjects: workspace.subjects,
      excludedChannels:activeExcluded.filter(channel=>channel!=='syllabus'),
      rejectStaleScope:true,
    });
    const practiceScope = !includeWorkspace || !includeContextRef.current || outboundScopeChanged ||
      practiceWorkspaceEpoch === undefined || workspace.getTaskWorkspaceEpoch() !== practiceWorkspaceEpoch ||
      activeExcluded.includes('practice') || dismissedChannelsRef.current.includes('practice') ||
      hasUnresolvedScopeMention(typed,inline) || livePracticeScope.status==='ambiguous'
      ? false as const
      : { ...livePracticeScope.scope, ...(practiceQuizId === undefined ? {} : { quizId:practiceQuizId }) };
    if (practiceQuizId !== undefined && (practiceScope === false ||
        !projectPracticeQuizzes(workspace.quizzes,workspace.subjects,practiceScope,1).length)) {
      if (activeRequest.current === control) activeRequest.current = null;
      setBusy(false);
      setNotice('That Practice Test is no longer available in your selected workspace scope. Open the test and try again.');
      return;
    }
    const projectStudy = editionCaps.pipContextReview ? studyProjection : workspaceContext;
    const sendContextResult = generateImage || taskDate || boundTaskPayload || isolatedA04Destination
      ? null
      : !explicitOnly
        ? projectStudy(
            workspace,
            currentPage,
            command ? typed : meaning.routingText || typed,
            clock,
            {
              includedChannels: explicitChannelsForTurn,
              excludedChannels: activeExcluded,
              subjectId: scopedSubject?.id,
              unitId: selectedScope?.unit?.id,
              chapterId: scopedChapter?.id,
              taskCalendarProjection,
              practiceScope,
            },
          )
        : explicitChannelsForTurn.length > 0
          ? projectStudy(
              workspace,
              currentPage,
              command ? typed : meaning.routingText || typed,
              clock,
              {
                includedChannels: explicitChannelsForTurn,
                excludedChannels: allChannelIds.filter((id) => !explicitChannelsForTurn.includes(id)),
                subjectId: scopedSubject?.id,
                unitId: selectedScope?.unit?.id,
                chapterId: scopedChapter?.id,
                taskCalendarProjection,
                practiceScope,
              },
            )
          : null;
    if (taskCalendarScopeError && sendContextResult?.channels.some(channel => channel === 'tasks' || channel === 'calendar')) {
      setNotice(taskCalendarScopeError);
      if (activeRequest.current === control) activeRequest.current = null;
      setBusy(false);
      return;
    }

    if (activePrivacy.study && sendContextResult?.channels.length) activity.start('study');
    const sentChannelsList: WorkspaceChannelId[] = taskDate ? ['tasks'] : boundTaskPayload
      ? boundTaskPayload.channels
      : isolatedA04Destination
        ? (['notes', 'syllabus'] as WorkspaceChannelId[])
      : command && selection && command.name !== 'plan'
      ? [...new Set([
          ...explicitChannelsForTurn,
          ...(selectedSources?.used.length ? (['notes'] as WorkspaceChannelId[]) : []),
        ])]
      : command?.name === 'plan'
        ? [...new Set([
            ...explicitChannelsForTurn,
            ...(!activeExcluded.includes('calendar') ? (['calendar'] as WorkspaceChannelId[]) : []),
            ...(!activeExcluded.includes('tasks') ? (['tasks'] as WorkspaceChannelId[]) : []),
          ])]
        : sendContextResult?.channels ?? [];

    const sendsPracticeContext = !seriesSubject && practiceScope !== false &&
      Boolean(sendContextResult?.channels.includes('practice'));
    const practiceDispatch = sendsPracticeContext ? {
      beforeDispatch() {
        const live = currentApp.current;
        if (activeRequest.current !== control || control.signal.aborted ||
            !includeContextRef.current || scopeEpochRef.current !== outboundScopeIdentity.epoch ||
            activeIdRef.current !== outboundScopeIdentity.chatId ||
            accountScopeRef.current !== outboundScopeIdentity.account ||
            workspaceScopeRef.current !== outboundScopeIdentity.workspace ||
            live.getTaskWorkspaceEpoch() !== practiceWorkspaceEpoch ||
            live.quizzes !== workspace.quizzes || live.subjects !== workspace.subjects ||
            dismissedChannelsRef.current.includes('practice')) {
          throw new Error('Your Practice Test context changed. Review your scope and send again.');
        }
      },
    } : undefined;

    const requestContext = taskDate
      ? JSON.stringify({ task: { id: taskDate.taskId, title: taskDate.title, subject: taskDate.subjectName,
          previousDate: taskDate.previousDate, requestedDate: taskDate.requestedDate } })
      : boundTaskPayload
      ? boundTaskPayload.context
      : isolatedA04Destination
        ? buildIsolatedPdfNoteContext({
            subjectId: isolatedA04Destination.subject.id,
            syllabusLinks: isolatedA04Destination.syllabusLinks,
            memory: editionCaps.pipContextReview ? {} : enabledMemory(workspace.preferences),
          })
      : command && selection && command.name !== 'plan'
        ? JSON.stringify({
            scope: selection.chapterPath ?? selection.subject?.name,
            sources: editionCaps.pipContextReview ? undefined : selectedSources?.used.map(({ title, text }, index) => ({ ref: 'S' + (index + 1), title, text })),
            ...(explicitChannelsForTurn.length > 0 && sendContextResult?.text
              ? { channelsContext: sendContextResult.text.slice(0, Math.floor(CHAT_LIMITS.context * 0.6)) }
              : {}),
          }).slice(0, CHAT_LIMITS.context)
        : command?.name === 'plan'
        ? JSON.stringify({
          date: clock.date,
          planSubjects: selection?.planSubjects?.map(({id,name})=>({subjectId:id,name})),
          ...(sendContextResult?.text ? { channelsContext: sendContextResult.text } : {}),
          ...(!activeExcluded.includes('calendar')
            ? {
                sessions: workspace.sessions
                  .filter((item) => item.date >= clock.date)
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .slice(0, 120)
                  .map(({ title, date, startHour, durationHours }) => ({ title, date, startHour, durationHours })),
              }
            : {}),
          ...(!activeExcluded.includes('tasks')
            ? {
                openTasks: workspace.tasks
                  .filter((item) => item.status !== 'done' && (selection?.planSubjects ? selection.planSubjects.some(s=>s.id===item.subjectId) : !selection?.scope.subjectId || item.subjectId === selection.scope.subjectId))
                  .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
                  .slice(0, 60)
                  .map(({ title, dueDate, estimatedMinutes, subjectId }) => ({ title, dueDate, estimatedMinutes, subjectId })),
              }
            : {}),
        }).slice(0, CHAT_LIMITS.context)
        : toolsAllowed && sourceNote && !editionCaps.pipContextReview
        ? JSON.stringify({
          sourceNoteId: sourceNote.id,
          title: sourceNote.title,
          subjectId: sourceNote.subjectId,
          syllabusLinks: sourceNote.syllabusLinks,
          content: [sourceNote.content, ...(sourceNote.pdf?.pages ?? []).map(page => page.text)]
            .filter(Boolean).join('\n\n').slice(0, 16_000),
        })
        : destination?.subjectId
        ? JSON.stringify({ destination: { subjectId: destination.subjectId, syllabusLinks }, preferences: editionCaps.pipContextReview ? undefined : relevantPreferences(meaning.routingText, enabledMemory(workspace.preferences)) })
        : sendContextResult?.text ?? '';

    const commandMemory = command && includeWorkspace && !editionCaps.pipContextReview
      ? relevantPreferences(typed, enabledMemory(workspace.preferences)) : {};
    const isolatedChapterOrUnitTitle = isolatedA04Destination
      ? isolatedA04Destination.chapterId
        ? isolatedA04Destination.subject.chapters.find((c) => c.id === isolatedA04Destination.chapterId)?.title
        : isolatedA04Destination.unitId
          ? (isolatedA04Destination.subject.units ?? []).find((u) => u.id === isolatedA04Destination.unitId)?.title
          : undefined
      : undefined;
    const scoped = activePrivacy.memory && includeWorkspace && !activeSkipScope &&
      (!turnScope.scope?.subjectId || turnScope.scope.subjectId===workspaceContextPanel.subject)
      ? workspaceContextPanel.preferences(typed || prompt) : undefined;
    const replySettings = !activePrivacy.memory ? {} : scoped && scoped.view.origin !== 'default'
      ? {...settings,language:languages[scoped.view.language]} : settings;
    const clientContextParts = seriesSubject
      ? ['Propose one update_event call for the exact recurring series occurrence ID and new subject ID in context, with scope series. Do not include any other fields or claim a change.']
      : taskDate
      ? ['Propose only the exact update_task id and date from context. Do not set any other field, choose another task, or claim a change has been saved.']
      : boundTaskPayload
      ? [
          `Current local date and time: ${clock.label}. Resolve relative dates and times using this clock.`,
          responsePreferences(replySettings, {
            resource: false,
            title: boundTaskPayload.languageTitle,
          }),
          boundTaskPayload.clientContextLine,
          'Never claim to have changed saved memory in ordinary reply text. The app handles memory changes through a confirmation or explicit memory commands.',
        ]
      : isolatedA04Destination
        ? [
            buildIsolatedPdfNoteClientContext({
              clockLabel: clock.label,
              responsePrefsLine: responsePreferences(replySettings, {
                resource: true,
                title: isolatedA04Destination.subject.name,
              }),
              subjectName: isolatedA04Destination.subject.name,
              chapterOrUnitTitle: isolatedChapterOrUnitTitle,
            }),
          ]
      : [
          `Current local date and time: ${clock.label}. Resolve relative dates and times using this clock.`,
          responsePreferences(replySettings, {
            resource: Boolean(sourceNote || selectedSources?.used.length || attachedDocuments.length || attachedImage),
            title: scopedSubject?.name,
          }),
          scopedSubject ? `Focused syllabus scope: ${scopedPath ?? scopedSubject.name}.` : '',
          taskCalendarProjection && sendContextResult?.channels.some(channel => channel === 'tasks' || channel === 'calendar')
            ? 'Task and calendar records are limited to the selected subject. Any all-calendar availability contains only open time ranges.'
            : '',
          explicitChannelsForTurn.length > 0
            ? `Explicitly tagged workspace channels: ${explicitChannelsForTurn.map((id) => '#' + id).join(', ')}.`
            : '',
          command ? tutorInstructions[command.name] ?? '' : '',
          focusBinding ? 'For the explicit Focus Start, use exactly one start_focus_session call. Use mode ' +
            focusBinding.intent.mode + (focusBinding.intent.minutes === undefined ? '; omit minutes.' :
              '; copy minutes ' + focusBinding.intent.minutes + '.') +
            ' Copy the stated focus title when named; do not report success yourself.' : '',
          Object.keys(commandMemory).length ? 'Optional preferences explicitly saved by the user: ' + JSON.stringify(commandMemory) : '',
          'Never claim to have changed saved memory in ordinary reply text. The app handles memory changes through a confirmation or explicit memory commands.',
        ].filter(Boolean);

    let request: ChatRequest = {
      prompt: seriesSubject ? 'Propose the provided recurring-series subject change for StudyFlow.'
        : taskDate ? 'Propose the provided task due date change for StudyFlow.' : prompt,
      provider,
      model,
      maxOutput: settings.maxOutput,
      generateImage,
      allowedTools,
      workspaceActions: allowWorkspaceActions({ readOnly: options?.readOnly, allowedTools, provider }),
      context: seriesSubject ? JSON.stringify({
        id:seriesSubject.occurrenceId, scope:'series', subjectId:seriesSubject.toSubjectId,
      }) : requestContext,
      clientContext: generateImage ? undefined : clientContextParts.join(' '),
      image: boundTaskPayload ? undefined : attachedImage,
      documents: boundTaskPayload ? undefined : (attachedDocuments.length ? attachedDocuments : undefined),
      // A prior reply can quote records from an excluded channel, and bound-task tutoring
      // and A04 PDF-to-Notes turns stay isolated from older conversation history.
      history:
        !activePrivacy.history || seriesSubject || taskDate || boundTaskPayload || isolatedA04Destination || generateImage || activeExcluded.length || !includeWorkspace
          ? []
          : recent(baseMsgs),
    };
    let privateContext = false;
    if (editionCaps.pipContextReview) {
      const selectedId =
        explicitSourceId ??
        (notesAllowed && explicitChannelsForTurn.includes('notes') ? localWorkspace.selectedNoteId : undefined);
      const split = splitPrompt(
        command ? command.instructions.trim() || '/' + command.name : prompt,
        localWorkspace.notes.find((n) => n.id === selectedId)?.title,
      );
      const selectedNotes = command?.name === 'plan' ? '' : notesForTurn(localWorkspace, selectedId, selectedSources?.used, pins);
      const isolated = Boolean(
        seriesSubject || taskDate || resolvedBoundTask || durablePdfContinuation || regenerateProvenance,
      );
      if (selectedNotes) activity.start('notes');
      if (currentAttachments.length) activity.start('files');
      const reviewedSnap = imageOnly ? snapshot({prompt:'',files:currentAttachments}) : continuation ?? snapshot({
        prompt: split.prompt,
        study: activePrivacy.study ? [includeWorkspace && !seriesSubject && !taskDate && clock.label, request.context].filter(Boolean).join('\n') : '',
        notes: notesAllowed ? [!pageReview && split.excerpt, !isolated && selectedNotes].filter(Boolean).join('\n') : '',
        memory: activePrivacy.memory && includeWorkspace && !isolated ? [
          savedPreferences(localWorkspace, {...settings,...replySettings}, typed || prompt),
          scoped?.view.rules.some(r => r.rule.kind==='hints') && 'Give hints first.',
        ].filter(Boolean).join('\n') : '',
        history: !activePrivacy.history || isolated || generateImage || activeExcluded.length || !includeWorkspace ? [] : recent(baseMsgs),
        priorPrompt: activePrivacy.history ? durablePdfContinuation?.originalPrompt ?? clarification?.prompt : undefined,
        files: currentAttachments,
      });
      const accepted: Choice = {
        study: activePrivacy.study,
        notes: activePrivacy.notes,
        files: activePrivacy.files,
        memory: activePrivacy.memory,
        history: activePrivacy.history,
      };
      if (accepted?.memory && scoped) {
        try { scoped.check(); } catch { control.abort(); }
      }
      if ((imageOnly && !accepted.files) || dispatchEpoch !== selectionEpoch.current || !currentTurn() || control.signal.aborted || activeRequest.current !== control ||
          (continuation && (!stillMounted() || !groups.every(group => accepted[group]) ||
            policyStamp.current !== policyVersion || scopeEpochRef.current !== outboundScopeIdentity.epoch ||
            activeIdRef.current !== targetChatId || dismissedChannelsRef.current.length > 0))) {
        rollbackOptimisticBubbles();
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
        return;
      }
      turnContext.disclosure = accepted;
      if (!accepted.files) currentAttachments = [];
      privateContext = !!(accepted.memory && reviewedSnap.memory || accepted.notes && reviewedSnap.notes ||
        accepted.files && reviewedSnap.files.length || groups.some(group => !accepted[group]));
      request = outbound(reviewedSnap, accepted, {
        provider,
        model,
        maxOutput: settings.maxOutput,
        generateImage,
        allowedTools: imageOnly ? [] : allowedTools,
        workspaceActions: !imageOnly && allowWorkspaceActions({ readOnly: options?.readOnly, allowedTools, provider }),
        clientContext: imageOnly ? undefined : continuation ? 'Continue the quoted explanation. Do not perform workspace actions.' : groups.every(g => accepted[g])
          ? clientContextParts.join(' ')
          : [responsePreferences({}), command && tutorInstructions[command.name],
            'Only use the selected material. No workspace actions.'].filter(Boolean).join(' '),
      });
      // Bind to the workspace that supplied this preview. Recheck at every
      // physical send (including after staging) and for every streamed event.
      const usesWorkspace = !!(accepted.study && reviewedSnap.study || accepted.notes && reviewedSnap.notes ||
        accepted.memory && reviewedSnap.memory);
      if (usesWorkspace) reviewGuards.current.set(request, () => {
        try {
          if (reviewRevision !== currentApp.current.companionRevision?.()) throw Error();
          if (accepted.memory) scoped?.check();
        } catch {
          staleReview = true;
          control.abort();
          throw Error('Workspace changed. Review the request again.');
        }
      });
      submittedRequests.current.set(request, JSON.stringify(request));
    }
    const regenerate = options?.regenerating;
    const userTurnId = optimisticUserTurnId;
    if (currentAttachments.length) {
      turnFiles.current.set(userTurnId, currentAttachments);
      setPreviousAttachments(currentAttachments);
    }
    const assistantId = optimisticAssistantId;
    const a04OperationId = a04PdfNoteTurn
      ? computePdfNoteOperationId({
          accountScope: capturedA04Guard.accountScope,
          workspaceScope: capturedA04Guard.workspaceScope,
          chatId: targetChatId,
          userTurnId,
          assistantId,
        })
      : undefined;
    const a04TurnProvenance: PdfNoteTurnProvenance | undefined = a04PdfNoteTurn && a04OperationId
      ? {
          version: PDF_NOTE_SCHEMA_VERSION,
          operationId: a04OperationId,
          accountScope: capturedA04Guard.accountScope,
          workspaceScope: capturedA04Guard.workspaceScope,
          chatId: targetChatId,
          originalPrompt: a04PdfNoteTurn.originalPrompt,
          originalRoutingText: a04PdfNoteTurn.originalRoutingText,
          subjectId: a04PdfNoteTurn.validatedDestination.subject.id,
          subjectName: a04PdfNoteTurn.validatedDestination.subject.name,
          unitId: a04PdfNoteTurn.validatedDestination.unitId,
          chapterId: a04PdfNoteTurn.validatedDestination.chapterId,
          attachments: a04PdfNoteTurn.fingerprints,
        }
      : undefined;
    const messageAttachments: ChatMessageAttachmentBadge[] | undefined = currentAttachments.length
      ? currentAttachments.map((item, idx) => ({
          name: item.name,
          kind: item.kind,
          meta: formatAttachmentMeta(item),
          ...(item.fingerprint ? { fingerprint: { ...item.fingerprint, index: idx } } : {}),
        }))
      : undefined;
    const sentMentions: ChatMessage['sentMentions'] =
      scopedSubject || scopedChapter || sentChannelsList.length > 0
        ? {
            subjectName: taskDate?.subjectName ?? isolatedA04Destination?.subject.name ?? scopedSubject?.name,
            unitTitle: selectedScope?.unit?.title,
            chapterTitle: scopedChapter?.title,
            chapterPath: scopedPath,
            channels: sentChannelsList.length > 0 ? sentChannelsList : undefined,
          }
        : undefined;
    const turn: ChatMessage = {
      id: userTurnId,
      privateContext,
      role: 'user',
      text: command ? display : replyToClarification ? typed : prompt,
      ...(command ? { commandInput: canonical.canonicalPrompt, commandSourceId: explicitSourceId } : {}),
      sentMentions,
      turnContext,
      writeLocked: options?.readOnly,
      ...(a04TurnProvenance ? { pdfNoteProvenance: a04TurnProvenance } : {}),
      attachment: currentAttachments[0]?.name,
      attachments: messageAttachments,
    };
    const previousTitle = preTitle;
    const previousTitleSource = preTitleSource;

    const updateChat = (update: (chat: Conversation) => Conversation) =>
      setConversations((items) => items.map((chat) => (chat.id === targetChatId ? update(chat) : chat)));
    const updateMessage = (update: (message: ChatMessage) => ChatMessage) =>
      updateChat((chat) => ({
        ...chat,
        messages: chat.messages.map((message) => (message.id === assistantId ? update(message) : message)),
      }));

    enteredStream = true;
    setNotice('');
    updateChat((chat) => ({
      ...chat,
      title:
        regenerate || baseMsgs.length > 0 || chat.titleSource === 'manual' || chat.titleSource === 'ai'
          ? chat.title
          : isolatedA04Destination
            ? buildLocalPdfNoteTitle({
                fileName: currentAttachments[0]?.name,
                subjectName: isolatedA04Destination.subject.name,
                fallbackPrompt: a04PdfNoteTurn?.originalPrompt ?? prompt,
              })
            : (currentAttachments[0] ? [currentAttachments[0].name,prompt].filter(Boolean).join(' · ') : prompt).slice(0, 48),
      messages: regenerate
        ? chat.messages.map(message => message.id === assistantId ? streamingRegenerateMessage(message) : message)
        : [
            ...baseMsgs,
            turn,
            {
              id: assistantId,
              privateContext,
              role: 'assistant',
              text: '',
              state: 'streaming',
              ...(editionCaps.pipContextReview ? { pipRoute: 'gemini' as const } : {}),
            },
          ],
    }));

    // Only ordinary prose is recoverable. Keep edits, regeneration and scoped workflows atomic.
    const recoverable = editionCaps.pipContextReview && !allowedTools.length && !command && !regenerate && !generateImage &&
      !boundTaskPayload && !isolatedA04Destination && !sendsPracticeContext && !replyNote;
    let lastPaint = -Infinity;
    let partialReply: ChatMessage['partialReply'];
    let responseText = '';
    let finalAssistantText = '';
    const actionCalls: string[] = [];
    let invalidAction = false;
    let rejectedUnboundTaskDate = false;
    let rejectedUnboundCalendarMove = false;
    let strictTaskDateActionCount = 0;
    let strictSeriesSubjectActionCount = 0;
    let strictFocusActionCount = 0;
    const seenActions = new Set<string>();
    let proposedEdits: WorkspaceEdit[] | undefined;
    let commandReview: ChatMessage['commandReview'];
    let appliedActions: string[] | undefined;
    let actionLinks: AppliedActionLink[] | undefined;
    let a04SavePending = false;
    let a04JournalCommittedOpId: string | undefined;
    let tokens: TokenUsage | undefined;
    let errorMessage: string | undefined;
    let status: UsageEntryStatus = 'error';
    async function* noteFromReply(): AsyncIterable<ChatEvent> {
      yield { type: 'action', action: 'create_note', arguments: replyNote! };
      yield { type: 'done' };
    }
    try {
      const seriesDispatch = seriesSubject && {
        retry:false as const,
        beforeDispatch() {
          if (!seriesSubject.stillAuthorized() || activeRequest.current !== control || control.signal.aborted ||
              !seriesSubjectBaselineMatches(currentApp.current,seriesSubject)) {
            throw new Error(SERIES_SUBJECT_UNAVAILABLE);
          }
        },
      };
      const localNote = !!(replyNote && destination?.subjectId);
      if (!localNote) activity.start('answer');
      const events = replyNote && destination?.subjectId ? noteFromReply() :
        sendChat(request, key, control.signal, continuation ? {
          retry: false,
          beforeDispatch() {
            if (activeRequest.current !== control || !stillMounted() || policyStamp.current !== policyVersion ||
                scopeEpochRef.current !== outboundScopeIdentity.epoch || activeIdRef.current !== targetChatId ||
                accountScopeRef.current !== outboundScopeIdentity.account || workspaceScopeRef.current !== outboundScopeIdentity.workspace ||
                request.workspaceActions || request.allowedTools?.length || request.history.length !== 2) {
              throw new Error('The selected answer changed. Review it again.');
            }
          },
        } : { ...(seriesDispatch || practiceDispatch || {beforeDispatch: () => control.signal.throwIfAborted()}),
          onRetry: () => activity?.start('answer') });
      for await (const event of events) {
        control.signal.throwIfAborted();
        if (event.type === 'action') activity.start('proposal');
        if (event.type === 'text') {
          if (!responseText && event.text) activity.start('reply');
          responseText += event.text;
          // Avoid reparsing a long Markdown answer for every incoming fragment.
          // Completion and recovery always use the full accumulated response.
          if (!allowedTools.length && (!recoverable || performance.now() - lastPaint >= 100)) {
            lastPaint = performance.now();
            const visible = recoverable ? partialProse(responseText) : splitWorkspaceResponse(responseText).text;
            updateMessage(message => ({ ...message, text: visible,
              partialReply: recoverable ? 'interrupted' : undefined }));
          }
        }
        if (event.type === 'action' && focusBinding) {
          strictFocusActionCount++;
          if (!request.workspaceActions || event.action !== 'start_focus_session' || strictFocusActionCount !== 1 ||
              !validToolArguments(event.action, event.arguments)) invalidAction = true;
          else actionCalls.push(JSON.stringify({ ...event.arguments, action: event.action }));
          continue;
        }
        if (event.type === 'action' && seriesSubject) {
          strictSeriesSubjectActionCount++;
          if (!request.workspaceActions || !allowedTools.includes('update_event') || strictSeriesSubjectActionCount !== 1 ||
              !matchesSeriesSubjectAction(seriesSubject,event.action,event.arguments)) invalidAction = true;
          else actionCalls.push(JSON.stringify(event.arguments));
          continue;
        }
        if (event.type === 'action' && taskDate) {
          strictTaskDateActionCount++;
          if (!request.workspaceActions || !allowedTools.includes('update_task') || strictTaskDateActionCount !== 1 ||
              !matchesTaskDateAction(taskDate, event.action, event.arguments)) invalidAction = true;
          else actionCalls.push(JSON.stringify({ id: taskDate.taskId, date: taskDate.requestedDate }));
          continue;
        }
        if (event.type === 'action' && allowWorkspaceActions({ readOnly: options?.readOnly, allowedTools, action: event.action })) {
          if (hasUnboundOneOffTiming(event.action,event.arguments) ||
              (event.action==='update_event' && inline.subject && (() => {
                const live=currentApp.current;
                const target=event.arguments.id;
                if (event.arguments.scope==='series' && typeof target==='string') {
                  const series=target.match(/^legacy-series-(\d+)-\d{4}-\d{2}-\d{2}$/u);
                  const rows=series ? live.recurringSeries.filter(row=>row.id===Number(series[1])) : [];
                  return rows.length!==1 || recurringSubjectId(rows[0])!==inline.subject.id;
                }
                const rows=live.sessions.filter(row=>row.id===target);
                return rows.length!==1 || rows[0].subjectId!==inline.subject.id;
              })())) {
            invalidAction = true;
            rejectedUnboundCalendarMove = true;
            continue;
          }
          if (hasTaskDateField(event.action, event.arguments)) {
            invalidAction = true;
            rejectedUnboundTaskDate = true;
            continue;
          }
          if (!validToolArguments(event.action, event.arguments)) {
            invalidAction = true;
            continue;
          }
          let args: Record<string, unknown> = destination?.subjectId && event.action === 'create_note'
            ? { ...event.arguments, subjectId: destination.subjectId, syllabusLinks }
            : event.arguments;
          if (sourceNote) {
            const currentNote = currentApp.current.notes.find(note => note.id === sourceNote.id);
            if (!currentNote) {
              invalidAction = true;
              continue;
            }
            // The Notes button binds this request to the exact source and creates a new resource.
            const { deckId: _deckId, syllabusLinks: _links, subjectId: _subjectId, ...generated } = args;
            args = { ...generated, noteId: currentNote.id };
          }
          if (event.action === 'create_task') {
            const target = taskDestination(typed, selection?.scope.subjectId, args.subjectId, currentApp.current);
            if (!target) { invalidAction = true; continue; }
            args = { ...args, ...target };
          }
          const scoped = command && selection?.scope.subjectId;
          const sourceForResource = command && ['quiz', 'flashcards'].includes(command.name) && selectedSources?.used.length === 1
            ? selectedSources.used[0].id : undefined;
          const resourceArgs = sourceForResource ? { ...args, noteId: sourceForResource } : args;
          const withScope = scoped ? {
            ...resourceArgs, subjectId: selection.scope.subjectId,
            ...(command.name !== 'plan' && selection.unit ? {
              syllabusLinks: selection.chapter ? { chapterIds: [selection.chapter.id] } : { unitIds: [selection.unit.id] },
            } : {}),
          } : resourceArgs;
          if(command?.name==='plan' && selection?.planSubjects && event.action==='create_events'){
            const allowed = new Set(selection.planSubjects.map(s => s.id));
            const batch = withScope as Record<string,unknown>;
            const events = batch.events;
            if (!Array.isArray(events) || events.some(row => !allowed.has(row?.subjectId)) ||
                selection.planSubjects.some(s => !events.some(row => row.subjectId === s.id))) {
              invalidAction = true;
              continue;
            }
            // The calendar parser prioritizes a batch subject over individual event subjects.
            delete batch.subjectId;
          }
          const serialized = JSON.stringify({ ...withScope, action: event.action });
          if (!seenActions.has(serialized)) {
            seenActions.add(serialized);
            actionCalls.push(serialized);
          }
        }
        if (event.type === 'image' && generateImage) {
          responseText = 'Generated image. Download it to keep a copy.';
          finalAssistantText = responseText;
          updateMessage((message) => ({
            ...message,
            text: responseText,
            generatedImage: { mime: event.mime, base64: event.base64 },
          }));
        }
        if (event.type === 'usage') tokens = event.usage;
        if (event.type === 'retry') activity.start('retry');
        if (event.type === 'error') {
          throw providerFailure(provider, event);
        }
        if (event.type === 'done') {
          status = 'complete';
          setNotice('');
          let { text } = splitWorkspaceResponse(responseText, true);
          const allRawCommands = actionCalls;
          if (!text.trim() && !allRawCommands.length && !invalidAction && !allowedTools.length && !generateImage) {
            status = 'error';
            errorMessage = 'Pip received an empty reply. Try again or rephrase your question.';
            break;
          }
          if (recoverable && event.truncated && !invalidAction && !actionCalls.length && partialProse(responseText)) {
            partialReply = 'limit';
            status = 'stopped';
            setGeminiHealth('responded');
            setNotice('Pip reached the reply limit. The unfinished answer is still in this chat.');
            break;
          }
          if (!allowedTools.length && !generateImage && inspectInteractiveReply(text).invalid) {
            const bounded = event.truncated ? undefined : isolateMalformedInteractiveFence(text);
            const replaceDiagram = (replacement: string) => {
              if (!bounded) return replacement;
              // Keep recovered prose local to the displayed reply on this turn.
              return bounded.before + replacement + bounded.after;
            };
            text = replaceDiagram(interactiveFallback);
            if (!event.truncated && !sendsPracticeContext && !continuation) {
              activity.start('repair');
              const repaired = await repairInteractiveReply(request, repair => sendChat(repair, key, control.signal));
              if (control.signal.aborted) {
                status = 'stopped';
                updateMessage(message => ({ ...message, text: interactiveFallback }));
                break;
              }
              setNotice('');
              text = replaceDiagram(repaired.text);
              if (repaired.usage) {
                const extra = repaired.usage;
                tokens = tokens ? {
                  input: tokens.input + extra.input, output: tokens.output + extra.output,
                  cached: tokens.cached + extra.cached, total: tokens.total + extra.total,
                } : extra;
              }
            }
          }

          if (allowedTools.includes('create_note') &&
              (event.truncated || invalidAction || allRawCommands.length !== 1)) {
            status = 'error';
            errorMessage = 'No note was saved. Retry to complete the note request.';
            break;
          }
          if (a04PdfNoteTurn && a04OperationId && !options?.readOnly) {
            // Revalidate live scope, epoch, account, and destination before Step 1 write-ahead journal.
            if (!isA04BoundaryStillValid(true)) {
              status = 'stopped';
              break;
            }
            const revalidatedDest = validateLiveNoteDestination(
              currentApp.current.subjects,
              {
                subjectId: a04PdfNoteTurn.validatedDestination.subject.id,
                unitId: a04PdfNoteTurn.validatedDestination.unitId,
                chapterId: a04PdfNoteTurn.validatedDestination.chapterId,
              },
              a04PdfNoteTurn.validatedDestination.subject.name,
            );
            if (!revalidatedDest.valid) {
              status = 'error';
              errorMessage = A04_DESTINATION_INVALID_NOTICE;
              break;
            }
            let parsedRaw: Record<string, unknown> | null = null;
            try {
              parsedRaw = JSON.parse(allRawCommands[0]) as Record<string, unknown>;
            } catch {
              parsedRaw = null;
            }
            const noteTitle =
              typeof parsedRaw?.title === 'string' && parsedRaw.title.trim() && parsedRaw.title.trim().length <= 200
                ? parsedRaw.title.trim()
                : '';
            const noteContent =
              typeof parsedRaw?.content === 'string' && parsedRaw.content.trim() && parsedRaw.content.trim().length <= PDF_NOTE_JOURNAL_CONTENT_MAX
                ? parsedRaw.content.trim()
                : '';
            const noteTags = Array.isArray(parsedRaw?.tags)
              ? parsedRaw.tags.filter((t): t is string => typeof t === 'string' && Boolean(t.trim())).slice(0, 8)
              : undefined;
            if (!noteTitle || !noteContent || parsedRaw?.action !== 'create_note') {
              status = 'error';
              errorMessage = 'No note was saved. Retry to complete the note request.';
              break;
            }

            const noteId = computeDeterministicPdfNoteId(a04OperationId);
            const noteHash = computePdfNoteContentHash({
              subjectId: revalidatedDest.subject.id,
              title: noteTitle,
              content: noteContent,
              syllabusLinks: revalidatedDest.syllabusLinks,
            });
            const summary = `Created “${noteTitle}” in Notes.`;
            const now = Date.now();
            const journal: PdfNoteRecoveryJournal = {
              version: PDF_NOTE_SCHEMA_VERSION,
              operationId: a04OperationId,
              noteId,
              noteHash,
              accountScope: capturedA04Guard.accountScope,
              workspaceScope: capturedA04Guard.workspaceScope,
              chatId: targetChatId,
              userTurnId,
              messageId: assistantId,
              status: 'pending_commit',
              subjectId: revalidatedDest.subject.id,
              subjectName: revalidatedDest.subject.name,
              unitId: revalidatedDest.unitId,
              chapterId: revalidatedDest.chapterId,
              syllabusLinks: revalidatedDest.syllabusLinks,
              title: noteTitle,
              content: noteContent,
              ...(noteTags?.length ? { tags: noteTags } : {}),
              summary,
              originalPrompt: a04PdfNoteTurn.originalPrompt,
              originalRoutingText: a04PdfNoteTurn.originalRoutingText,
              attachments: a04PdfNoteTurn.fingerprints,
              createdAt: now,
              expiresAt: now + PDF_NOTE_JOURNAL_TTL_MS,
            };

            const localChatTitle = buildLocalPdfNoteTitle({
              fileName: currentAttachments[0]?.name,
              subjectName: revalidatedDest.subject.name,
              noteTitle,
              fallbackPrompt: a04PdfNoteTurn.originalPrompt,
            });
            const pendingJournalConversations = conversationsRef.current.map((chat) => {
              if (chat.id !== targetChatId) return chat;
              return {
                ...chat,
                title:
                  baseMsgs.length > 0 || chat.titleSource === 'manual' || chat.titleSource === 'ai'
                    ? chat.title
                    : localChatTitle,
                messages: chat.messages.map((item) => {
                  if (item.id === userTurnId) {
                    return {
                      ...item,
                      writeLocked: true,
                      ...(a04TurnProvenance ? { pdfNoteProvenance: a04TurnProvenance } : {}),
                    };
                  }
                  if (item.id === assistantId) {
                    return {
                      ...item,
                      state: 'complete' as const,
                      text: 'Note could not be saved yet. Click Retry saving to keep it in Notes.',
                      pdfNoteOperationId: a04OperationId,
                      savePending: true,
                      appliedActions: undefined,
                      actionLinks: undefined,
                    };
                  }
                  return item;
                }),
              };
            });

            // STEP 1: Persist and AWAIT write-ahead recovery journal BEFORE any workspace mutation or success UI.
            try {
              const journalSaved = await persistA04DurableState(
                (curr) => ({
                  ...curr,
                  pdfNoteContinuations: curr.pdfNoteContinuations.filter(
                    (item) => item.id !== a04PdfNoteTurn!.continuationId && item.chatId !== targetChatId,
                  ),
                  pdfNoteJournals: [
                    ...curr.pdfNoteJournals.filter((item) => item.operationId !== a04OperationId),
                    journal,
                  ],
                }),
                pendingJournalConversations,
              );
              if (!journalSaved) {
                status = 'error';
                errorMessage = A04_DESKTOP_REQUIRED_NOTICE;
                break;
              }
            } catch {
              status = 'error';
              errorMessage = A04_JOURNAL_FAILED_NOTICE;
              break;
            }
            a04JournalCommittedOpId = a04OperationId;

            const isAuthorizedToCommit = () =>
              isA04BoundaryStillValid(true) &&
              !isTombstoned(desktopHistory?.pdfNoteTombstones, a04OperationId);

            // STEP 2: Silent A04-only atomic workspace note+receipt CAS commit.
            const commitResult = await currentApp.current.commitDurablePipNote({
              isAuthorized: isAuthorizedToCommit,
              operationId: a04OperationId,
              noteId,
              noteHash,
              subjectId: revalidatedDest.subject.id,
              subjectName: revalidatedDest.subject.name,
              unitId: revalidatedDest.unitId,
              chapterId: revalidatedDest.chapterId,
              syllabusLinks: revalidatedDest.syllabusLinks,
              title: noteTitle,
              content: noteContent,
              tags: noteTags,
              summary,
            });

            if (!a04MountedRef.current || accountScopeRef.current !== capturedA04Guard.accountScope ||
                workspaceScopeRef.current !== capturedA04Guard.workspaceScope) {
              // Preserve recovery on the original workspace; do not carry its receipt to another owner.
              a04SavePending = true;
              break;
            }
            if (commitResult.ok) {
              appliedActions = [summary];
              actionLinks = commitResult.receipt.link ? [commitResult.receipt.link] : undefined;
              finalAssistantText = summary;
              a04SavePending = false;
              const finalizedConversations = pendingJournalConversations.map((chat) =>
                chat.id !== targetChatId
                  ? chat
                  : {
                      ...chat,
                      messages: chat.messages.map((item) =>
                        item.id === assistantId
                          ? {
                              ...item,
                              text: summary,
                              appliedActions,
                              actionLinks,
                              savePending: false,
                              pdfNoteOperationId: a04OperationId,
                            }
                          : item,
                      ),
                    },
              );
              setConversations(finalizedConversations);
              try {
                await persistA04DurableState(
                  (curr) => ({
                    ...curr,
                    pdfNoteContinuations: curr.pdfNoteContinuations.filter(
                      (item) => item.id !== a04PdfNoteTurn!.continuationId && item.chatId !== targetChatId,
                    ),
                    pdfNoteJournals: curr.pdfNoteJournals.filter(
                      (item) => item.operationId !== a04OperationId,
                    ),
                  }),
                  finalizedConversations,
                );
              } catch {
                // Workspace note+receipt is already durably committed; reopen reconciliation will clear the stale journal without duplicating.
              }
            } else if (commitResult.reason === 'destination_invalid') {
              appliedActions = undefined;
              actionLinks = undefined;
              a04SavePending = false;
              finalAssistantText = A04_DESTINATION_INVALID_NOTICE;
              setNotice(A04_DESTINATION_INVALID_NOTICE);
              try {
                await persistA04DurableState((curr) =>
                  addTombstone(curr, {
                    id: a04OperationId,
                    kind: 'destination_invalidated',
                    accountScope: capturedA04Guard.accountScope,
                    workspaceScope: capturedA04Guard.workspaceScope,
                    chatId: targetChatId,
                    at: Date.now(),
                  }),
                );
              } catch {
                // Ignore best-effort cleanup error
              }
              updateMessage((message) => ({
                ...message,
                text: finalAssistantText,
                appliedActions: undefined,
                actionLinks: undefined,
                savePending: false,
                pdfNoteOperationId: a04OperationId,
              }));
            } else {
              // Pre-commit failure, ordinary-pending block, CAS conflict, or lost ACK:
              // NEVER show a note or Open note link; surface explicit Retry saving hydrated from journal.
              appliedActions = undefined;
              actionLinks = undefined;
              a04SavePending = true;
              finalAssistantText =
                commitResult.reason === 'ordinary_save_pending'
                  ? A04_ORDINARY_SAVE_PENDING_NOTICE
                  : commitResult.reason === 'conflict'
                    ? A04_CONFLICT_REOPEN_NOTICE
                    : commitResult.reason === 'authorization_lost'
                      ? A04_AUTHORIZATION_LOST_NOTICE
                      : 'Note could not be saved yet. Click Retry saving to keep it in Notes.';
              setNotice(finalAssistantText);
              setConversations(
                pendingJournalConversations.map((chat) =>
                  chat.id !== targetChatId
                    ? chat
                    : {
                        ...chat,
                        messages: chat.messages.map((item) =>
                          item.id === assistantId
                            ? {
                                ...item,
                                text: finalAssistantText,
                                appliedActions: undefined,
                                actionLinks: undefined,
                                savePending: true,
                                pdfNoteOperationId: a04OperationId,
                              }
                            : item,
                        ),
                      },
                ),
              );
            }
          } else if (seriesSubject) {
            const activeSeries = seriesSubject.stillAuthorized() && seriesSubjectBaselineMatches(currentApp.current,seriesSubject);
            if (!event.truncated && !invalidAction && allRawCommands.length === 1 && activeSeries) {
              proposedEdits = [makeSeriesSubjectEdit(seriesSubject)];
              finalAssistantText = 'Review the exact subject change for the recurring series before approving.';
            } else {
              finalAssistantText = activeSeries ? SERIES_SUBJECT_GUIDANCE : SERIES_SUBJECT_UNAVAILABLE;
            }
            updateMessage(message => ({ ...message, text:finalAssistantText }));
          } else if (focusBinding) {
            const binding = focusBinding;
            const stillIdle = () => binding.stillAuthorized() && currentApp.current.focusTimer === binding.baseline &&
              currentApp.current.getPipFocusTimerEpoch() === binding.timerEpoch;
            const edit = !event.truncated && !invalidAction && allRawCommands.length === 1 && stillIdle()
              ? parseWorkspaceEdit(allRawCommands[0], currentApp.current, false, false, binding) : undefined;
            let accepted = false;
            if (edit && stillIdle()) {
              flushSync(() => { accepted = edit.apply(currentApp.current); });
            }
            if (accepted && edit?.verifyApplied?.(currentApp.current) && edit.success) {
              // The live timer, not saveWorkspace's fulfilled promise, is our
              // proof. No durable receipt or save retry for a current timer.
              finalAssistantText = edit.success;
              appliedActions = [edit.success];
              actionLinks = [{ route:'focus', label:'Open Focus Timer' }];
              updateChat(chat => ({ ...chat, messages: chat.messages.map(item =>
                item.id === userTurnId ? { ...item, writeLocked:true } : item) }));
            } else {
              finalAssistantText = edit || !stillIdle() ? PIP_FOCUS_BUSY : PIP_FOCUS_GUIDANCE;
            }
            updateMessage(message => ({ ...message, text:finalAssistantText, appliedActions, actionLinks }));
          } else if (taskDate && (event.truncated || invalidAction || allRawCommands.length !== 1 ||
              !taskDateActive() || !taskDateMatches(currentApp.current, taskDate, taskDate.previousDate))) {
            finalAssistantText = TASK_DATE_REJECTED;
            updateMessage((message) => ({ ...message, text: finalAssistantText }));
          } else if (invalidAction || !allRawCommands.length) {
            finalAssistantText = rejectedUnboundCalendarMove ? 'No change was saved. ' + CALENDAR_MOVE_GUIDANCE :
              rejectedUnboundTaskDate ? 'No change was saved. ' + TASK_DATE_GUIDANCE :
              allowedTools.length && !text.trim().endsWith('?')
                ? 'No change was saved. Which item and destination should I use?'
                : text;
            updateMessage((message) => ({ ...message, text: finalAssistantText }));
          } else if (!event.truncated && toolsAllowed && !options?.readOnly) {
            const parsedEdits: WorkspaceEdit[] = [];
            for (const rawCmd of allRawCommands) {
              const parsed = taskDate
                ? makeTaskDateEdit(taskDate, taskDateActive,
                    hasTaskDateCollision(currentApp.current, taskDate), taskDate.workspaceEpoch)
                : parseWorkspaceEdit(rawCmd, currentApp.current, Boolean(destination?.subjectId), command?.name === 'plan');
              if (parsed && allowedTools.includes(parsed.action)) parsedEdits.push(command ? { ...parsed, confirmation: true } : parsed);
            }

            const blockedCreate = parsedEdits.find(edit => edit.action === 'create_goal' && edit.blockedReason);
            const splitCalendarRemoval = parsedEdits.length > 1 && parsedEdits.some(isCalendarRemoval);
            if (blockedCreate || splitCalendarRemoval || parsedEdits.length !== allRawCommands.length) {
              finalAssistantText = splitCalendarRemoval ? calendarRemovalBatchGuidance :
                blockedCreate?.blockedReason ?? 'No change was saved. Which item and destination should I use?';
              updateMessage((message) => ({
                ...message,
                text: finalAssistantText,
              }));
            } else {
              const confirmRequired = normalizeReviewEdits(parsedEdits);
              let finalText = '';
              if (confirmRequired.length > 0) {
                proposedEdits = command ? undefined : confirmRequired;
                if (command) commandReview = { raw: allRawCommands, scope: selection ? {
                  ...command, refs: selection.planSubjects ? command.refs : scopeReferences(selection.scope),
                } : undefined };
                if (!finalText) {
                  const hasDestructive = confirmRequired.some(
                    (item) => item.destructive || item.action.startsWith('delete_'),
                  );
                  finalText = taskDate ? 'Review the exact task and due date before saving.' : hasDestructive
                    ? 'Please review and explicitly confirm any sensitive changes below.'
                    : 'Please review the proposed additions below, uncheck anything you do not want, and click Approve Selected.';
                }
              }

              finalAssistantText = finalText;
              updateMessage((message) => ({
                ...message,
                text: finalText,
                appliedActions,
                actionLinks,
              }));
            }
          }
          if (selectedSources?.used.length) {
            updateMessage(message => ({ ...message, commandLinks: selectedSources.used.map((source, index) => ({
              route: 'notes', itemId: source.id,
              label: 'S' + (index + 1) + ' · ' + source.title + (source.pages ? ' · ' + source.pages + ' PDF pages' : '') + (source.partial ? ' · partial' : ''),
            })) }));
          }
          if (event.truncated) {
            setNotice('The reply reached its token limit. Ask Pip to continue from where it stopped.');
          }
          break;
        }
      }
      if (status === 'error' && !errorMessage) {
        errorMessage = 'The connection ended before Pip finished replying.';
      }
    } catch (error) {
      if (control.signal.aborted) {
        status = 'stopped';
        setNotice('Reply stopped. The provider may still count part of this request.');
      } else {
        status = 'error';
        errorMessage = error instanceof RequestFailure ? error.message : requestFailure();
      }
    } finally {
      if (staleReview || !currentTurn() || dispatchEpoch !== selectionEpoch.current || policyVersion !== policyStamp.current) {
        if (staleReview && currentTurn()) setNotice('Workspace changed. Review the request again.');
        rollbackOptimisticBubbles();
        if (activeRequest.current === control) { activeRequest.current = null; setBusy(false); }
        return;
      }
      if (status === 'complete' && !allowedTools.length && !generateImage) lastStudyReply.current = Date.now();
      if (status === 'complete' || status === 'error') setGeminiHealth(status === 'complete' ? 'responded' : 'failed');
      if (status !== 'complete' && recoverable && !actionCalls.length && !invalidAction) {
        const prose = partialProse(responseText);
        if (prose) {
          partialReply ??= status === 'error' ? 'interrupted' : 'stopped';
          if (status === 'error') setNotice('The connection ended. Your unfinished answer is still in this chat.');
          status = 'stopped';
          errorMessage = undefined;
          updateMessage(message => ({ ...message, text: prose }));
        }
      }
      activity.finish(partialReply === 'interrupted' ? 'error' : status === 'complete' ? 'done' : status);
      if (status === 'stopped' && !partialReply && !appliedActions?.length && !a04SavePending && !a04JournalCommittedOpId) {
        rollbackOptimisticBubbles();
        restoreSubmission();
      } else if (status === 'error') {
        // Remove BOTH the failed user prompt and failed assistant bubble from the chat thread
        // and surface them in the dismissible recovery tray above the composer.
        updateChat((chat) => {
          if (regenerate) {
            return { ...chat, messages: chat.messages.map(message => message.id === assistantId ? regenerate.message : message) };
          }
          const remaining = chat.messages.filter(
            (msg) => msg.id !== userTurnId && msg.id !== assistantId,
          );
          return {
            ...chat,
            title: remaining.length === 0 ? 'New chat' : previousTitle,
            titleSource: remaining.length === 0 ? 'default' : previousTitleSource,
            messages: remaining,
          };
        });
        if (clarification && replyToClarification) pendingNote.current = clarification;
        if (continuation) setNotice('Pip could not continue. The earlier answer is still available.');
        else recordFailedAttempt(errorMessage || 'Message failed to send. Please try again.', replyToClarification);
      } else {
        if (options?.retryOf) dismissFailedAttempt(options.retryOf.id);
        if (status==='complete' && !privateContext && activePrivacy.history && !command && !options?.sourceNoteId &&
            !currentAttachments.length && !regenerate && !partialReply && !actionCalls.length && !proposedEdits &&
            !commandReview && !appliedActions?.length && !requestContext.trim() && typed && prompt===typed) {
          visibleTurns.current.set(userTurnId,assistantId);
        }
        const finalReceipt = finalizeRegeneratedReceipt({
          readOnly: options?.readOnly,
          appliedActions,
          actionLinks,
          previous: regenerate?.message,
        });
        updateMessage((message) => ({
          ...message,
          privateContext,
          tokens,
          errorMessage,
          state: status,
          partialReply,
          edit: options?.readOnly ? undefined : proposedEdits?.[0],
          pendingEdits: options?.readOnly ? undefined : proposedEdits,
          commandReview: options?.readOnly ? undefined : commandReview,
          savePending: options?.readOnly ? false : (a04SavePending || unsavedResults.current.has(assistantId)),
          ...(a04JournalCommittedOpId ? { pdfNoteOperationId: a04JournalCommittedOpId } : {}),
          appliedActions: finalReceipt.appliedActions,
          actionLinks: finalReceipt.actionLinks,
        }));
      }

      activeRequest.current = null;
      setBusy(false);
    }
    } finally {
      if (!enteredStream) {
        if (control.signal.aborted && !staleReview) restoreSubmission();
        rollbackOptimisticBubbles();
        if (activeRequest.current === control) activeRequest.current = null;
        setBusy(false);
      }
    }
  }

  function dismissFailedAttempt(id: string) {
    setFailedAttempts((items) => items.filter((item) => item.id !== id));
  }

  function retryFailedAttempt(id: string) {
    if (busy || activeRequest.current || cooldownUntil > Date.now()) return;
    const target = liveFailures.current.find((item) => item.id === id);
    if (!target || target.conversationId !== active.id) return;
    void send(false, target.prompt, {
      retryOf: target,
      baseMessages: target.baseMessages,
      overrideAttachments: target.attachments,
      retryClarification: target.retryClarification,
      sourceNoteId: target.sourceNoteId,
      turnContext: target.turnContext,
      readOnly: target.readOnly,
      regenerating: target.regenerating,
      pdfNoteRegenerateProvenance: target.pdfNoteRegenerateProvenance,
    });
  }

  function resendEditedFailedAttempt(id: string, editedPrompt: string) {
    const clean = editedPrompt.trim();
    if (!clean || busy || activeRequest.current || cooldownUntil > Date.now()) return false;
    const target = liveFailures.current.find((item) => item.id === id);
    if (!target || target.conversationId !== active.id) return false;
    void send(false, clean, {
      retryOf: target,
      baseMessages: target.baseMessages,
      overrideAttachments: target.attachments,
      retryClarification: target.retryClarification,
      sourceNoteId: target.sourceNoteId,
      turnContext: target.turnContext,
      readOnly: target.readOnly,
      regenerating: target.regenerating,
      pdfNoteRegenerateProvenance: target.pdfNoteRegenerateProvenance,
    });
    return true;
  }

  function editFailedAttempt(id: string, forceReplace = false): 'replaced' | 'inline' | 'blocked' {
    const target = liveFailures.current.find((item) => item.id === id);
    if (!target || target.conversationId !== active.id || !currentTurn() || busy || sendEntryLockRef.current) return 'blocked';
    // Keep per-turn privacy exclusions attached when editing a failed send.
    const disclosure = target.turnContext?.disclosure;
    if (disclosure && groups.some(key => !disclosure[key])) return 'inline';
    if (target.turnContext?.practiceQuizId !== undefined) {
      setNotice('Retry this selected-test request as-is, or reopen the Practice Test.');
      return 'blocked';
    }
    const plan = planFailedDraftRestore({
      currentDraft: liveDraftRef.current,
      failedPrompt: target.prompt,
      forceReplace,
    });
    if (plan.mode === 'inline_edit' || (attachments.length && !forceReplace)) {
      return 'inline';
    }
    setFailedAttempts((items) => items.filter((item) => item.id !== id));
    setDraft(plan.nextComposerDraft);
    setDismissedChannels(target.turnContext?.excludedChannels ?? []);
    setPinnedMentions(target.turnContext?.pinnedMentions ?? {});
    setSkipScopeForTurn(Boolean(target.turnContext?.scopeSkipped));
    setAttachments(target.attachments);
    return 'replaced';
  }

  function editAndResendMessage(messageId: string, nextPrompt: string) {
    const clean = nextPrompt.trim();
    if (!clean || busy || activeRequest.current) return;
    const currentChat = conversationsRef.current.find((c) => c.id === activeIdRef.current && c.id === active.id);
    if (!currentChat) return;
    const idx = currentChat.messages.findIndex((m) => m.id === messageId && m.role === 'user');
    if (idx < 0) return;
    const discarded = currentChat.messages.slice(idx);
    if (discarded.some(message => protectsHistoryFromRewrite(message) || unsavedResults.current.has(message.id))) {
      // Keep this local to the inline editor; it must not change the main draft,
      // the saved chat, or run even a deterministic slash command.
      return 'This edit would remove a saved action or pending review. Your correction is still here. Copy it into a new message.';
    }
    const affectedIds = new Set(discarded.map(message => message.id));
    if (
      desktopHistory?.pdfNoteContinuations?.some((item) => item.chatId === currentChat.id &&
        (affectedIds.has(item.originTurnId) || affectedIds.has(item.questionMessageId))) ||
      desktopHistory?.pdfNoteJournals?.some((item) => item.chatId === currentChat.id &&
        (affectedIds.has(item.userTurnId) || affectedIds.has(item.messageId)))
    ) {
      setNotice('Finish the pending PDF note or start a new chat before editing this message.');
      return;
    }
    const original = currentChat.messages[idx];
    const files = filesFor(original);
    if ((original.attachment || original.pdfNoteProvenance) && !files.length) {
      setDraft(clean);
      setNotice(
        original.pdfNoteProvenance
          ? A04_REATTACH_EXACT_PDF_NOTICE
          : 'Attach the original file again to edit this request.',
      );
      return;
    }
    const editTurnContext = original.turnContext
      ? { ...original.turnContext, boundTask: undefined }
      : undefined;
    void send(false, clean, {
      baseMessages: currentChat.messages.slice(0, idx),
      overrideAttachments: files,
      turnContext: editTurnContext,
    });
  }

  function filesFor(turn: ChatMessage) {
    const provenance = turn.pdfNoteProvenance;
    const original = turnFiles.current.get(turn.id);
    if (provenance) {
      if (original && attachmentsMatchFingerprints(provenance.attachments, original)) return original;
      if (attachmentsMatchFingerprints(provenance.attachments, attachments)) return attachments;
      return [];
    }
    if (original) {
      if (!turn.attachments?.some((badge) => Boolean(badge.fingerprint))) return original;
      if (badgesMatchLiveAttachments(turn.attachments, original)) return original;
    }
    if (turn.attachments?.length) {
      if (badgesMatchLiveAttachments(turn.attachments, attachments)) return attachments;
      return [];
    }
    const expected = turn.attachment ? [turn.attachment] : [];
    if (expected.length && expected.length === attachments.length && expected.every((name, i) => name === attachments[i].name)) {
      return attachments;
    }
    return [];
  }

  function regenerateMessage(messageId: string) {
    if (busy || activeRequest.current) return;
    const currentChat = conversationsRef.current.find((c) => c.id === active.id);
    if (!currentChat) return;
    const idx = currentChat.messages.findIndex((m) => m.id === messageId && m.role === 'assistant');
    if (idx < 0 || !canRegenerateMessage(currentChat.messages[idx], idx, false)) return;
    let userIdx = idx - 1;
    while (userIdx >= 0 && currentChat.messages[userIdx].role !== 'user') {
      userIdx--;
    }
    if (userIdx < 0) return;
    const userMsg = currentChat.messages[userIdx];
    const baseMessages = currentChat.messages.slice(0, userIdx);
    const provenance = userMsg.pdfNoteProvenance;
    if (provenance) {
      if (!exactA04DesktopReady) {
        setNotice(A04_DESKTOP_REQUIRED_NOTICE);
        return;
      }
      if (
        provenance.accountScope !== accountScopeRef.current ||
        provenance.workspaceScope !== workspaceScopeRef.current ||
        provenance.chatId !== currentChat.id
      ) {
        setNotice(A04_DESTINATION_INVALID_NOTICE);
        return;
      }
      const files = filesFor(userMsg);
      if (!files.length) {
        setNotice(A04_REATTACH_EXACT_PDF_NOTICE);
        return;
      }
      const validated = validateLiveNoteDestination(
        currentApp.current.subjects,
        provenance,
        provenance.subjectName,
      );
      if (!validated.valid) {
        setNotice(A04_DESTINATION_INVALID_NOTICE);
        return;
      }
      void send(false, provenance.originalPrompt, {
        baseMessages,
        overrideAttachments: files,
        turnContext: userMsg.turnContext,
        readOnly: true,
        regenerating: { message: currentChat.messages[idx], user: userMsg },
        pdfNoteRegenerateProvenance: provenance,
      });
      return;
    }
    const files = filesFor(userMsg);
    if (requiresOriginalAttachments(userMsg) && !files.length) {
      setNotice(MISSING_REGENERATE_ATTACHMENT_NOTICE);
      return;
    }
    void send(false, userMsg.commandInput ?? userMsg.text, {
      baseMessages,
      overrideAttachments: files,
      sourceNoteId: userMsg.commandSourceId,
      turnContext: userMsg.turnContext,
      readOnly: true,
      regenerating: { message: currentChat.messages[idx], user: userMsg },
    });
  }

  const markCompanionThreadRead = useCallback(() => {
    if (getCompanionSaveGate() !== 'current') return;
    const { now } = getEffectiveClock(settings.timezone);
    setCompanionThread((prev) => markCompanionRead(prev, now));
  }, [settings.timezone, getCompanionSaveGate]);

  const openCompanionMessage = useCallback(
    (messageId?: string, options?: { inFloating?: boolean }) => {
      setPipTab('companion');
      if (options?.inFloating && currentApp.current.route !== 'assistant') {
        setPetOpen(true);
      } else {
        setPetOpen(false);
        currentApp.current.setRoute('assistant');
      }
      if (messageId) {
        setHighlightedCompanionMessageId(messageId);
      }
      markCompanionThreadRead();
    },
    [markCompanionThreadRead],
  );

  // Mark Companion read automatically when the user is actively viewing the Companion tab
  useEffect(() => {
    const viewingCompanion =
      pipTab === 'companion' && (app.route === 'assistant' || petOpen);
    if (viewingCompanion && companionUnreadCount > 0) {
      markCompanionThreadRead();
    }
  }, [pipTab, app.route, petOpen, companionUnreadCount, markCompanionThreadRead]);

  // Clear highlight ring after a short visual focus window
  useEffect(() => {
    if (!highlightedCompanionMessageId) return;
    const timer = window.setTimeout(() => setHighlightedCompanionMessageId(null), 3200);
    return () => window.clearTimeout(timer);
  }, [highlightedCompanionMessageId]);

  async function sendCompanionMessage(overrideText?: string) {
    const typed = (overrideText ?? companionDraft).trim();
    if (getEditionCapabilities().pipTodayBrief) {
      const localToday = todayIntent(typed);
      if (localToday) {
        setTodayView(localToday);
        if (overrideText === undefined) setCompanionDraft('');
        return;
      }
      setTodayView(null);
    }
    if (active.temporary || intelligence?.scope.retention === 'temporary') { setCompanionNotice('Open a regular chat to use Companion.'); return; }
    if (localOnly) { setCompanionNotice(offlineMessage); return; }
    if (!currentTurn()) return;
    const policy = permittedSources(pipPrivacy, includeContextRef.current, dismissedChannelsRef.current);
    if (blockedNoteRequest(typed, policy.notes)) { setCompanionNotice(NOTES_OFF); return; }
    if (getCompanionSaveGate() !== 'current' || !typed || companionBusy || companionRequest.current || !available) return;
    if (cooldownUntil > Date.now()) {
      setCompanionNotice(`Pip is cooling down. Try again in ${Math.ceil((cooldownUntil - Date.now()) / 1000)}s.`);
      return;
    }

    const { provider } = settings;
    const key = keys.current[provider];
    const failRecoverably = (message: string) => {
      setCompanionFailedReply({
        id: createId(),
        text: typed,
        errorMessage: message,
        createdAt: getEffectiveClock(settings.timezone).now,
      });
      setCompanionNotice('');
    };

    if (keyStorage === 'loading') {
      setCompanionNotice('Pip is checking for saved API keys. Try again in a moment.');
      return;
    }

    let isProviderConfigured = configured.includes(provider);
    if (!isProviderConfigured && !isTauri() && provider === 'gemini') {
      const liveStatus = await fetchAssistantStatus();
      if (!stillMounted()) return;
      if (getCompanionSaveGate() !== 'current') return;
      if (liveStatus.geminiConfigured) {
        isProviderConfigured = true;
        setServerStatus('connected');
        setConfigured((prev) => (prev.includes('gemini') ? prev : [...prev, 'gemini']));
      } else {
        setServerStatus('unconfigured');
      }
    }

    if (!isProviderConfigured && !keyStorageError) {
      if (overrideText === undefined) setCompanionDraft('');
      failRecoverably('Set up online replies in AI Settings, then retry.');
      return;
    }

    const { now, clock } = getEffectiveClock(settings.timezone);
    if (!stillMounted() || policyStamp.current !== policyVersion) return;
    const priorMessages = policy.history ? companionThreadRef.current.messages.filter((m) => m.state !== 'error') : [];
    if (companionRequest.current) return;
    const control = new AbortController();
    companionRequest.current = control;
    setCompanionBusy(true);
    setCompanionNotice('');
    setCompanionFailedReply(null);
    if (overrideText === undefined) setCompanionDraft('');

    const userMsgId = `cmp-user-${createId()}`;
    const replyBatchId = `cmp-reply-${createId()}`;
    const streamingId = `${replyBatchId}:0`;

    const userMessage: CompanionMessage = {
      id: userMsgId,
      role: 'user',
      text: typed,
      createdAt: now,
      timeLabel: clock.time,
      date: clock.date,
      kind: 'chat',
      read: true,
      state: 'complete',
    };
    const streamingPlaceholder: CompanionMessage = {
      id: streamingId,
      batchId: replyBatchId,
      role: 'assistant',
      text: '',
      createdAt: now + 1,
      timeLabel: clock.time,
      date: clock.date,
      kind: 'chat',
      read: true,
      state: 'streaming',
    };

    // Synchronously render ONE outgoing bubble + processing placeholder before any await.
    setCompanionThread((prev) => {
      const readPrev = markCompanionRead(prev, now);
      return {
        ...readPrev,
        updatedAt: now,
        messages: [...readPrev.messages, userMessage, streamingPlaceholder],
      };
    });
    const rollbackCompanionOptimistic = () => {
      setCompanionThread((prev) => ({
        ...prev,
        messages: prev.messages.filter((m) => m.id !== userMsgId && m.id !== streamingId),
      }));
    };

    const pending = pendingReminder.current;
    const selectedNumber = /^[1-9]\d*$/.test(typed) ? Number(typed) : 0;
    const lessonId = pending && pending.expiresAt > now && priorMessages.at(-1)?.id === pending.questionId
      ? pending.lessonIds[selectedNumber - 1] : undefined;
    const meaning = await interpretTurn(lessonId ? '' : typed, { provider, model }, request => sendChat(request, key, control.signal), clock.label);
    if (control.signal.aborted || getCompanionSaveGate() !== 'current') {
      rollbackCompanionOptimistic();
      if (control.signal.aborted) setCompanionNotice('Reply stopped.');
      companionRequest.current = null;
      setCompanionBusy(false);
      return;
    }
    if (meaning.failed) {
      rollbackCompanionOptimistic();
      failRecoverably('Pip could not interpret your message. Retry or edit to send again.');
      companionRequest.current = null;
      setCompanionBusy(false);
      return;
    }
    const detailRequested = meaning.detailed;
    const reference = resolveContextualReference(typed, priorMessages);
    const workspace = pipProjection(currentApp.current, policy);

    const systemInstructions = buildCompanionSystemInstructions({
      clock,
      language: policy.memory ? settings.language : undefined,
      casualMixLanguage: policy.memory ? settings.casualMixLanguage : undefined,
      tone: policy.memory ? settings.tone : undefined,
      detailRequested,
      memory: {},
      reference,
    });

    const scopedContext = buildCompanionContext(
      {
        subjects: workspace.subjects,
        tasks: workspace.tasks,
        sessions: workspace.sessions,
        goals: workspace.goals,
        notes: workspace.notes,
        focusHistory: workspace.focusHistory,
        pipMemory: enabledMemory(workspace.preferences),
      },
      priorMessages,
      meaning.routingText,
      clock,
    );

    const request: ChatRequest = {
      prompt: typed,
      provider,
      model,
      maxOutput: settings.maxOutput,
      workspaceActions: false,
      allowedTools: [],
      context: scopedContext,
      clientContext: systemInstructions,
      history: replyHistory(priorMessages),
    };

    // Mark any prior unsolicited outreach as answered now that the user replied
    if (workspace.companionOutreachLedger.lastUnsolicitedBatchId && !workspace.companionOutreachLedger.lastUnsolicitedAnswered) {
      workspace.updateCompanionOutreachLedger((prev) => ({
        ...prev,
        lastUnsolicitedAnswered: true,
      }));
    }

    // Detect if the user agreed to a pending follow-up offer or directly asked Pip to check in later
    const userFollowUp = detectUserFollowUpRequest({
      timing: pending && lessonId ? { ...pending.timing, afterSession: lessonId } : meaning.timing,
      reminder: lessonId ? 'request' : meaning.reminder,
      recentMessages: priorMessages,
      clock,
      now,
      sessions: workspace.sessions,
      subjects: workspace.subjects,
      timezone: settings.timezone,
    });
    pendingReminder.current = null;
    const finishReminderTurn = (text: string) => {
      setCompanionThread(prev => {
        const read = markCompanionRead(prev, now);
        return {
        ...read,
        updatedAt: now,
        messages: read.messages.map((message) => {
          if (message.id === streamingId) return { ...streamingPlaceholder, text, state: 'complete' as const };
          if (message.id === userFollowUp.acceptedOfferMessageId && message.followUpOffer) {
            return { ...message, followUpOffer: { ...message.followUpOffer, accepted: true } };
          }
          return message;
        }),
        };
      });
      companionRequest.current = null;
      setCompanionBusy(false);
    };
    if (userFollowUp.choices && meaning.timing) {
      const choices = userFollowUp.choices;
      pendingReminder.current = {
        questionId: streamingId,
        lessonIds: choices.map(lesson => lesson.id),
        timing: meaning.timing,
        expiresAt: now + 15 * 60_000,
      };
      const list = choices.map((lesson, index) => {
        const minutes = Math.round(lesson.startHour * 60);
        const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        return `${index + 1}. ${lesson.title} (${time})`;
      });
      finishReminderTurn(['Which lesson should I use? Reply with its number.', ...list].join('\n'));
      return;
    }
    if (userFollowUp.followUp) {
      const followUp = userFollowUp.followUp;
      try {
        flushSync(() => workspace.addCompanionFollowUp(followUp));
        await currentApp.current.saveWorkspace();
        finishReminderTurn(`Reminder set for ${followUp.dueDate} at ${followUp.dueTime} · ${followUp.topic}`);
      } catch {
        finishReminderTurn('I could not save the reminder. Try setting it again.');
      }
      return;
    }
    if (meaning.reminder === 'request' || lessonId) {
      finishReminderTurn('I could not find a future time for that reminder. Send a date and time or the exact lesson title.');
      return;
    }

    let responseText = '';
    let tokens: TokenUsage | undefined;
    let errorMessage: string | undefined;
    let status: UsageEntryStatus = 'error';

    try {
      for await (const event of sendChat(request, key, control.signal)) {
        if (!stillMounted() || control.signal.aborted) break;
        const gate = getCompanionSaveGate();
        if (gate !== 'current') throw new Error(desktopCompanionGateNotice(gate));
        if (event.type === 'text') {
          responseText += event.text;
          setCompanionThread((prev) => ({
            ...prev,
            messages: prev.messages.map((m) => (m.id === streamingId ? { ...m, text: responseText } : m)),
          }));
        }
        if (event.type === 'usage') tokens = event.usage;
        if (event.type === 'retry') setCompanionNotice(`Pip will retry in ${event.seconds}s…`);
        if (event.type === 'error') {
          throw providerFailure(provider, event);
        }
        if (event.type === 'done') {
          status = 'complete';
          setCompanionNotice('');
          break;
        }
      }
      if (status !== 'complete') {
        errorMessage = 'The connection ended before Pip finished replying.';
      }
    } catch (error) {
      if (control.signal.aborted) {
        status = 'stopped';
        setCompanionNotice('Reply stopped.');
      } else {
        errorMessage = error instanceof RequestFailure ? error.message : requestFailure();
      }
    } finally {
      if (status === 'complete' || status === 'error') {
        setGeminiHealth(status === 'complete' ? 'responded' : 'failed');
      }

      if (status === 'error') {
        setCompanionThread((prev) => ({
          ...prev,
          messages: prev.messages.filter((m) => m.id !== userMsgId && m.id !== streamingId),
        }));
        failRecoverably(errorMessage || 'Could not send right now. Try again shortly.');
      } else {
        const doneClock = getEffectiveClock(settings.timezone);
        const parsedOffer = parseFollowUpOfferFromReply(
          responseText,
          doneClock.clock,
          doneClock.now,
          currentApp.current.sessions,
          currentApp.current.subjects,
          settings.timezone,
        );
        const bubbles = splitCompanionBubbles(parsedOffer.cleanedText);
        const finalBubbles: CompanionMessage[] = (bubbles.length ? bubbles : [parsedOffer.cleanedText.trim() || 'Got it.']).map(
          (bubbleText, index, arr) => ({
            id: `${replyBatchId}:${index}`,
            batchId: replyBatchId,
            role: 'assistant',
            text: bubbleText,
            createdAt: doneClock.now + index,
            timeLabel: doneClock.clock.time,
            date: doneClock.clock.date,
            kind: 'chat',
            read: true,
            followUpOffer: index === arr.length - 1 ? parsedOffer.offer : undefined,
            tokens: index === 0 ? tokens : undefined,
            state: status === 'stopped' ? 'stopped' : 'complete',
          }),
        );

        setCompanionThread((prev) => ({
          ...prev,
          updatedAt: doneClock.now,
          lastReadAt: Math.max(prev.lastReadAt, doneClock.now),
          messages: [...prev.messages.filter((m) => m.id !== streamingId), ...finalBubbles],
        }));
      }

      companionRequest.current = null;
      setCompanionBusy(false);
    }
  }

  function dismissCompanionFailedReply() {
    setCompanionFailedReply(null);
  }

  function retryCompanionFailedReply() {
    if (getCompanionSaveGate() !== 'current') return;
    if (!companionFailedReply || companionBusy || companionRequest.current) return;
    const text = companionFailedReply.text;
    setCompanionFailedReply(null);
    void sendCompanionMessage(text);
  }

  function editCompanionFailedReply(forceReplace = false): 'replaced' | 'inline' {
    if (!companionFailedReply) return 'replaced';
    const plan = planFailedDraftRestore({
      currentDraft: companionDraft,
      failedPrompt: companionFailedReply.text,
      forceReplace,
    });
    if (plan.mode === 'inline_edit') return 'inline';
    const text = companionFailedReply.text;
    setCompanionFailedReply(null);
    setCompanionDraft(text);
    return 'replaced';
  }

  function resendEditedCompanionFailedReply(nextText: string) {
    const clean = nextText.trim();
    if (!clean || companionBusy || companionRequest.current) return false;
    setCompanionFailedReply(null);
    void sendCompanionMessage(clean);
    return true;
  }

  function acceptCompanionSuggestion(
    message: CompanionMessage,
    suggestion: CompanionSuggestion,
    actionOverride?: 'focus' | 'note',
  ) {
    if (getCompanionSaveGate() !== 'current') return;
    const state = currentApp.current;
    const targetKind = actionOverride ?? suggestion.kind;
    if (targetKind === 'note' && suggestion.noteId) {
      if (!pipPrivacy.notes || !includeContextRef.current) { setCompanionNotice(NOTES_OFF); return; }
      const isFocusPreview = suggestion.kind === 'focus';
      if (isFocusPreview) {
        const live = companionThreadRef.current.messages.find(m => m.id === message.id);
        if (live?.suggestion !== suggestion || suggestion.accepted || suggestion.dismissed ||
            state.notes.filter(note => note.id === suggestion.noteId).length !== 1) {
          setCompanionNotice('The linked note is no longer available.');
          return;
        }
        state.setNotesSyllabusScope({ subjectId: '' });
      }
      state.setSelectedNoteId(suggestion.noteId);
      state.setRoute('notes');
      setPetOpen(false);
      // Previewing a source is not accepting (or starting) the Focus suggestion.
      if (isFocusPreview) return;
    } else if (targetKind === 'focus') {
      if (companionFocusAdmissionRef.current) return;
      const latestProposal = () => resolveCompanionFocus(
        companionThreadRef.current.messages, currentApp.current, message.id, suggestion);
      const proposed = latestProposal();
      if (!proposed) {
        setCompanionNotice('This Focus suggestion is no longer available. Review the task before starting.');
        return;
      }
      const workspaceEpoch = state.getTaskWorkspaceEpoch();
      const timerEpoch = state.getPipFocusTimerEpoch();
      const owner = memoryScopeRef.current;
      const route = state.route;
      const baseline = state.focusTimer;
      if (workspaceEpoch === undefined || !isIdleForPipFocus(baseline) || !state.isCompanionFocusTimerSettled()) {
        setCompanionNotice(PIP_FOCUS_BUSY);
        return;
      }
      const stillAuthorized = () => {
        if (!a04MountedRef.current || memoryScopeRef.current !== owner ||
            getCompanionSaveGate() !== 'current' || currentApp.current.route !== route ||
            currentApp.current.getTaskWorkspaceEpoch() !== workspaceEpoch) return false;
        const live = latestProposal();
        return live?.taskTitle === proposed.taskTitle && live.subjectId === proposed.subjectId &&
          live.minutes === proposed.minutes;
      };
      const binding: PipFocusBinding = {
        intent: { mode: proposed.mode, minutes: proposed.minutes, titleText: proposed.taskTitle },
        baseline, workspaceEpoch, timerEpoch,
        pomodoroMinutes: pipPomodoroMinutes(state.preferences.pomodoroFocusMin),
        stillAuthorized,
      };
      const admission = { run: () => {
        if (!stillAuthorized()) {
          setCompanionNotice('This Focus suggestion is no longer available. Review the task before starting.');
          return;
        }
        let startedAt: number | undefined;
        flushSync(() => {
          const current = currentApp.current;
          if (stillAuthorized() && current.isCompanionFocusTimerSettled()) {
            startedAt = current.startPipFocusTimer(proposed, binding);
          }
        });
        if (startedAt === undefined || !stillAuthorized() ||
            !matchesPipFocusStart(currentApp.current.focusTimer, proposed, startedAt)) {
          setCompanionNotice(PIP_FOCUS_BUSY);
          return;
        }
        // Only the verified local transition earns Started. Do not revive an
        // accepted/dismissed or replaced card if a stale control is invoked.
        setCompanionThread(prev => ({
          ...prev,
          messages: prev.messages.map(m =>
            m.id === message.id && m.suggestion === suggestion && !suggestion.accepted && !suggestion.dismissed
              ? { ...m, suggestion: { ...suggestion, accepted: true } }
              : m),
        }));
        currentApp.current.setRoute('focus');
        setCompanionNotice('');
        setPetOpen(false);
      } };
      companionFocusAdmissionRef.current = admission;
      startTransition(() => setCompanionFocusAdmission(admission));
      return;
    } else if (targetKind === 'practice') {
      state.setRoute('practice');
      setPetOpen(false);
    } else if (targetKind === 'flashcards') {
      state.setRoute('flashcards');
      setPetOpen(false);
    } else if (targetKind === 'task') {
      state.setRoute('tasks');
      setPetOpen(false);
    }

    setCompanionThread((prev) => ({
      ...prev,
      messages: prev.messages.map((m) =>
        m.id === message.id && m.suggestion
          ? { ...m, suggestion: { ...m.suggestion, accepted: true } }
          : m,
      ),
    }));
  }

  function dismissCompanionSuggestion(message: CompanionMessage) {
    if (getCompanionSaveGate() !== 'current') return;
    setCompanionThread((prev) => ({
      ...prev,
      messages: prev.messages.map((m) =>
        m.id === message.id && m.suggestion
          ? { ...m, suggestion: { ...m.suggestion, dismissed: true } }
          : m,
      ),
    }));
  }

  function acceptCompanionFollowUpOffer(message: CompanionMessage) {
    if (getCompanionSaveGate() !== 'current') return;
    const offer = message.followUpOffer;
    if (!offer || offer.accepted) return;
    const { now } = getEffectiveClock(settings.timezone);
    currentApp.current.addCompanionFollowUp({
      id: `fu-${offer.dueDate}-${offer.dueTime}-${offer.topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
      topic: offer.topic,
      dueAt: offer.dueAt,
      dueDate: offer.dueDate,
      dueTime: offer.dueTime,
      status: 'scheduled',
      createdAt: now,
      sourceMessageId: message.id,
    });
    setCompanionThread((prev) => ({
      ...prev,
      messages: prev.messages.map((m) =>
        m.id === message.id && m.followUpOffer
          ? { ...m, followUpOffer: { ...m.followUpOffer, accepted: true } }
          : m,
      ),
    }));
  }

  function dismissCompanionFollowUpOffer(message: CompanionMessage) {
    if (getCompanionSaveGate() !== 'current') return;
    setCompanionThread((prev) => ({
      ...prev,
      messages: prev.messages.map((m) =>
        m.id === message.id && m.followUpOffer
          ? { ...m, followUpOffer: { ...m.followUpOffer, dismissed: true } }
          : m,
      ),
    }));
  }

  function rescheduleCompanionFollowUp(id: string, dueDate: string, dueTime: string) {
    if (getCompanionSaveGate() !== 'current') return;
    const existing = currentApp.current.companionFollowUps.find((f) => f.id === id);
    if (!existing) return;
    const { now } = getEffectiveClock(settings.timezone);
    const updated = buildRescheduledFollowUp(existing, dueDate, dueTime, now, settings.timezone);
    currentApp.current.updateCompanionFollowUp(id, {
      dueAt: updated.dueAt,
      dueDate: updated.dueDate,
      dueTime: updated.dueTime,
      status: 'scheduled',
    });
  }

  function cancelCompanionFollowUp(id: string) {
    if (getCompanionSaveGate() !== 'current') return;
    currentApp.current.cancelCompanionFollowUp(id);
  }

  // Unified local Companion outreach & scheduled follow-up delivery loop (persist-before-notify)
  const runCompanionOutreachCheck = useCallback(async () => {
    if (active.temporary || intelligence !== undefined || getEditionCapabilities().localCompanionSync) return;
    if (getCompanionSaveGate() !== 'current') return;
    if (outreachInFlight.current || busy || companionBusy || Date.now() < outreachRetryAfter.current || Date.now() - lastStudyReply.current < 120_000) return;
    if (!stillMounted()) return;
    const policy = permittedSources(currentApp.current.preferences.pipPrivacy, includeContextRef.current);
    const state = pipProjection(currentApp.current, policy);
    if (!policy.study || state.focusTimer.phase === 'break' || !isIdleForPipFocus(state.focusTimer)) return;
    const { now, clock } = getEffectiveClock(settings.timezone);

    const queuePhoneCheckIn = (batchId: string, triggerKey: string) => {
      relayWork.current = relayWork.current.then(async () => {
        const current = currentApp.current;
        const prefs = current.preferences.pipCheckIns;
        if (current.focusTimer.running || !prefs?.enabled || !prefs.phoneDelivery) return;
        const { now: observedAt, clock: currentClock } = getEffectiveClock(settings.timezone);
        if (currentClock.date !== clock.date || currentClock.time !== clock.time ||
            isInQuietHours(currentClock.time, prefs.quietFrom, prefs.quietUntil)) return;
        const toMinute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
        const minute = toMinute(currentClock.time);
        const quietStart = toMinute(prefs.quietFrom ?? '21:30');
        const remaining = Math.min(20, 1440 - minute, (1440 + quietStart - minute) % 1440 || 1440);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(triggerKey));
        const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        const result = await invoke<{ accepted?: boolean }>('pip_relay', {
          action: 'enqueue',
          body: {
            day: currentClock.date,
            fingerprint,
            kind: triggerKey.split('/')[0],
            observedAt,
            expiresAt: Math.floor(observedAt / 60_000) * 60_000 + remaining * 60_000,
          },
        });
        if (result?.accepted) currentApp.current.markNotificationRead(batchId);
      }).catch(() => {
        setNotice('Pip could not queue this check-in. Check the relay pairing in AI Settings.');
      });
    };

    const completed = new Set(
      state.goals.flatMap((g) => g.milestones.filter((m) => m.done).map((m) => `milestone/${g.id}/${m.id}`)),
    );
    const previous = pastMilestones.current ?? completed;
    pastMilestones.current = completed;
    const newMilestones = new Set([...completed].filter((key) => !previous.has(key)));

    outreachInFlight.current = true;
    try {
      // 1. Check user-agreed one-time follow-ups first (marks stale ones skipped instead of bursting)
      const evaluateFollowUps = (workspace: typeof state, timestamp: number, time: string) => findDueFollowUp({
        followUps: workspace.companionFollowUps,
        now: timestamp,
        time,
        running: workspace.focusTimer.running,
        settings: workspace.preferences.pipCheckIns ?? {},
        pipMemory: enabledMemory(workspace.preferences),
      });
      const { due: dueFollowUp, staleIds } = evaluateFollowUps(state, now, clock.time);

      if (staleIds.length > 0) {
        for (const staleId of staleIds) {
          state.updateCompanionFollowUp(staleId, { status: 'skipped' });
        }
      }

      if (dueFollowUp) {
        const batchId = `companion/followup/${dueFollowUp.id}`;
        const firstId = `${batchId}:0`;
        const alreadySent =
          companionThreadRef.current.messages.some((m) => m.batchId === batchId || m.id === firstId) ||
          state.notifications.some((n) => n.id === batchId);

        if (alreadySent) {
          state.updateCompanionFollowUp(dueFollowUp.id, { status: 'delivered' });
        } else {
          const drafted = 'Your requested reminder is due.';
          const current = getEffectiveClock(settings.timezone);
          const stillDue = evaluateFollowUps(currentApp.current, current.now, current.clock.time).due;
          if (companionRequest.current || stillDue?.id !== dueFollowUp.id || stillDue.dueAt !== dueFollowUp.dueAt) {
            return;
          }
          const bubbles = splitCompanionBubbles(drafted);
          if (!bubbles.length) return;
          const viewingCompanionNow = pipTab === 'companion' && (currentApp.current.route === 'assistant' || petOpen);
          const newMessages: CompanionMessage[] = bubbles.map((text, index) => ({
            id: `${batchId}:${index}`,
            batchId,
            role: 'assistant',
            text,
            createdAt: now + index,
            timeLabel: clock.time,
            date: clock.date,
            kind: 'followup',
            read: viewingCompanionNow,
            triggerKey: `followup/${dueFollowUp.id}`,
            state: 'complete',
          }));

          // Persist BEFORE notifying
          const nextThread: CompanionThreadState = {
            ...companionThreadRef.current,
            updatedAt: now,
            messages: [...companionThreadRef.current.messages, ...newMessages],
          };
          await persistCompanionSnapshot(nextThread);
          flushSync(() => {
            setCompanionThread(prev => ({
              ...prev,
              updatedAt: Math.max(prev.updatedAt, now),
              messages: [...prev.messages, ...newMessages],
            }));
            currentApp.current.updateCompanionFollowUp(dueFollowUp.id, { status: 'delivered' });
          });
          await currentApp.current.saveWorkspace();

          // Send at most ONE notification for the batch, deep-linked to the first bubble
          const firstBubble = newMessages[0];
          if (firstBubble) {
            currentApp.current.addPipNotification({
              id: batchId,
              title: 'Pip',
              detail: 'Pip has an update.',
              time: clock.time,
              read: viewingCompanionNow,
              route: 'assistant',
              companionMessageId: firstBubble.id,
            });
            if (isTauri() && currentApp.current.preferences.pipCheckIns?.phoneDelivery) {
              queuePhoneCheckIn(batchId, `followup/${dueFollowUp.id}`);
            }
          }
          return;
        }
      }

      // 2. Evaluate unsolicited Companion outreach under the shared 1/day local cap
      const evaluation = evaluateCompanionOutreach({
        settings: state.preferences.pipCheckIns ?? {},
        date: clock.date,
        time: clock.time,
        now,
        running: state.focusTimer.running,
        notifications: state.notifications,
        ledger: state.companionOutreachLedger,
        companionMessages: policy.history ? companionThreadRef.current.messages : [],
        subjects: state.subjects,
        sessions: state.sessions,
        focusHistory: state.focusHistory,
        goals: state.goals,
        newMilestones,
        tasks: state.tasks,
        notes: state.notes,
        pipMemory: enabledMemory(state.preferences),
      });

      const candidate = evaluation.candidate;
      if (!candidate) return;
      const drafted = candidate.suggestion ? 'A short Focus session may fit your plan.' : 'Would you like to review today’s plan?';
      // Re-verify idempotency & eligibility right before persisting
      const latest = pipProjection(currentApp.current, policy);
      const current = getEffectiveClock(settings.timezone);
      const refreshed = evaluateCompanionOutreach({
        settings: latest.preferences.pipCheckIns ?? {},
        date: current.clock.date,
        time: current.clock.time,
        now: current.now,
        running: latest.focusTimer.running,
        notifications: latest.notifications,
        ledger: latest.companionOutreachLedger,
        companionMessages: policy.history ? companionThreadRef.current.messages : [],
        subjects: latest.subjects,
        sessions: latest.sessions,
        focusHistory: latest.focusHistory,
        goals: latest.goals,
        newMilestones,
        tasks: latest.tasks,
        notes: latest.notes,
        pipMemory: enabledMemory(latest.preferences),
      });
      if (companionRequest.current || refreshed.candidate?.batchId !== candidate.batchId) return;

      const bubbles = splitCompanionBubbles(drafted);
      if (!bubbles.length) return;
      const viewingCompanionNow = pipTab === 'companion' && (latest.route === 'assistant' || petOpen);
      const newMessages: CompanionMessage[] = bubbles.map((text, index) => ({
        id: `${candidate.batchId}:${index}`,
        batchId: candidate.batchId,
        role: 'assistant',
        text,
        createdAt: now + index,
        timeLabel: clock.time,
        date: clock.date,
        kind: candidate.kind,
        read: viewingCompanionNow,
        triggerKey: candidate.triggerKey,
        suggestion: index === bubbles.length - 1 ? candidate.suggestion : undefined,
        state: 'complete',
      }));

      // Persist Companion thread + ledger BEFORE notifying
      const nextThread: CompanionThreadState = {
        ...companionThreadRef.current,
        updatedAt: now,
        messages: [...companionThreadRef.current.messages, ...newMessages],
      };
      await persistCompanionSnapshot(nextThread);

      const phone = isTauri() && Boolean(latest.preferences.pipCheckIns?.phoneDelivery);
      flushSync(() => {
        setCompanionThread(prev => ({
          ...prev,
          updatedAt: Math.max(prev.updatedAt, now),
          messages: [...prev.messages, ...newMessages],
        }));
        latest.updateCompanionOutreachLedger((prev) => ({
          ...prev,
          lastUnsolicitedDate: clock.date,
          lastUnsolicitedBatchId: candidate.batchId,
          lastUnsolicitedAt: now,
          lastUnsolicitedAnswered: false,
          deliveredKeys: [...prev.deliveredKeys, candidate.triggerKey],
          deliveredBatchIds: [...prev.deliveredBatchIds, candidate.batchId],
        }));
      });
      await currentApp.current.saveWorkspace();

      // Emit at most ONE notification for the whole batch, pointing to the exact first bubble
      const firstBubble = newMessages[0];
      if (firstBubble) {
        flushSync(() => {
          currentApp.current.addPipNotification({
            id: candidate.batchId,
            title: 'Pip',
            detail: 'Pip has an update.',
            time: clock.time,
            read: viewingCompanionNow,
            route: 'assistant',
            companionMessageId: firstBubble.id,
          });
        });
      }

      if (phone) queuePhoneCheckIn(candidate.batchId, candidate.triggerKey);
    } catch {
      outreachRetryAfter.current = Date.now() + 5 * 60_000;
      setCompanionNotice('Pip could not save the Companion update on this device.');
    } finally {
      outreachInFlight.current = false;
    }
  }, [active.temporary, intelligence, busy, companionBusy, persistCompanionSnapshot, petOpen, pipTab, settings.timezone, getCompanionSaveGate]);

  useEffect(() => {
    if (active.temporary || intelligence !== undefined || getEditionCapabilities().localCompanionSync) return;
    const first = window.setTimeout(() => {
      void runCompanionOutreachCheck();
    }, 0);
    const timer = window.setInterval(() => {
      void runCompanionOutreachCheck();
    }, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [runCompanionOutreachCheck, app.goals, app.preferences.pipCheckIns, app.companionFollowUps]);

  // Handle queued askPip triggers cleanly once UI switches
  useEffect(() => {
    if (!pendingAskPrompt.current || busy) return;
    const request = pendingAskPrompt.current;
    pendingAskPrompt.current = null;
    void send(false, request.prompt, request.practiceQuizId === undefined ? { sourceNoteId: request.sourceNoteId } : {
      readOnly:true,
      turnContext:{
        practiceQuizId:request.practiceQuizId,
        includeWorkspace:includeContextRef.current,
        explicitChannels:['practice'],
        excludedChannels:['tasks','goals','calendar','exams','notes','flashcards','focus','syllabus'],
      },
    });
  });

  const askPip = useCallback(
    (prompt: string, options?: { openFullPage?: boolean; openFloating?: boolean; draftOnly?: boolean; excerptOnly?: boolean; sourceNoteId?: string; practiceQuizId?: string }) => {
      const clean = prompt.trim();
      if (!clean) return;
      if (options?.openFullPage) {
        setPetOpen(false);
        currentApp.current.setRoute('assistant');
      } else if (options?.openFloating !== false && currentApp.current.route !== 'assistant') {
        setPetOpen(true);
      }
      if (options?.excerptOnly) setIncludeContext(false);
      const learning=['subjects','notes','flashcards','practice','exams'].includes(currentApp.current.route);
      if(learning && !options?.draftOnly && (!online || !configured.includes(settings.provider))) {
        pendingAskPrompt.current=null;
        setNotice(!online?'You’re offline. Your prompt is ready to send when connected.':'Connect a provider in Pip Settings to send this prompt.');
        setDraft(previous=>previous.trim()?previous.trim()+'\n\n'+clean:clean);
        return;
      }
      if (options?.draftOnly) {
        pendingAskPrompt.current = null;
        setDraft(previous => previous.trim() ? `${previous.trim()}\n\n${clean}` : clean);
        return;
      }
      if (busy || activeRequest.current) {
        if (options?.practiceQuizId !== undefined) {
          setNotice('Wait for the current Pip reply, then reopen coaching from the Practice Test.');
          return;
        }
        setDraft(clean);
        return;
      }
      pendingAskPrompt.current = {
        prompt:clean, sourceNoteId:options?.sourceNoteId, practiceQuizId:options?.practiceQuizId,
      };
      setDraft('');
      // An already open floating Pip with an empty draft may not render otherwise.
      wakeQueuedAskPrompt(count => count + 1);
    },
    [busy,configured,settings.provider,online],
  );

  const refreshDashboardOverview = useCallback(async () => {
    if (dashboardOverviewLoading) return;
    if (active.temporary) { setDashboardOverviewError('Open a regular chat to use the dashboard overview.'); return; }
    if (intelligence && !intelligence.allowed.study) { setDashboardOverviewError('Study access is off.'); return; }
    if (localOnly) { setDashboardOverviewError(offlineMessage); return; }
    if (!includeContext || !pipPrivacy.study) { setDashboardOverviewError('Study access is off.'); return; }
    if (!currentTurn()) return;
    const epoch = scopeEpochRef.current;
    setDashboardOverviewLoading(true);
    setDashboardOverviewError('');
    try {
      const clock = requestClock(settings.timezone);
      const [h, m] = clock.time.split(':').map(Number);
      const currentHour = (Number.isFinite(h) ? h : 9) + (Number.isFinite(m) ? m : 0) / 60;
      const a = pipProjection(currentApp.current, pipPrivacy);
      const diag = computeWorkspaceDiagnostics(
        {
          subjects: a.subjects,
          tasks: a.tasks,
          sessions: a.sessions,
          exams: a.exams,
          goals: a.goals,
          notes: a.notes,
          decks: a.decks,
          flashcards: a.flashcards,
          quizzes: a.quizzes,
          focusHistory: a.focusHistory,
          dailyGoalHours: a.preferences.dailyGoalHours,
          weeklyGoalHours: a.preferences.weeklyGoalHours,
        },
        clock.date,
        currentHour,
      );
      const diagnosticsJson = buildOverviewPayloadText(diag);
      const geminiModel = settings.models.gemini || PROVIDERS.gemini.model;
      const result = await fetchDashboardOverview(
        { diagnosticsJson, clockLabel: clock.label, model: geminiModel },
        keys.current.gemini, lifetime.controller.signal, recordAttempt, authorize,
      );
      if (!stillMounted() || epoch !== scopeEpochRef.current) return;
      setDashboardOverview(result.overview);
      if (!isTauri()) recordAttempt({
        id: createId(), at: Date.now(), day: localDay(), provider: 'gemini',
        model: geminiModel, tokens: result.usage, status: 'complete',
      });
    } catch (err) {
      setDashboardOverviewError(
        err instanceof Error ? err.message : 'Could not analyze your workspace right now.',
      );
    } finally {
      setDashboardOverviewLoading(false);
    }
  }, [lifetime, includeContext, pipPrivacy, dashboardOverviewLoading, recordAttempt, settings.models.gemini, settings.timezone]);

  async function generate(kind: StudyGenerationKind, prompt: string, source: string): Promise<unknown> {
    requireRemote();
    const provider = settings.provider;
    const key = keys.current[provider];
    if (keyStorage === 'loading') throw new Error('Pip is checking for saved API keys. Try again in a moment.');
    let isProviderConfigured = configured.includes(provider);
    if (!isProviderConfigured && !isTauri() && provider === 'gemini') {
      const liveStatus = await fetchAssistantStatus();
      if (!stillMounted()) throw new Error("Workspace changed.");
      if (liveStatus.geminiConfigured) {
        isProviderConfigured = true;
        setServerStatus('connected');
        setConfigured((prev) => (prev.includes('gemini') ? prev : [...prev, 'gemini']));
      } else {
        setServerStatus('unconfigured');
      }
    }
    if (!isProviderConfigured && !keyStorageError) {
      throw new Error(
        isTauri()
          ? 'Add your API key in AI Settings.'
          : 'Add your API key in AI Settings, or configure the local server key.',
      );
    }
    if (cooldownUntil > Date.now()) {
      throw new Error('Wait for the countdown to finish, then try again.');
    }
    if (activeRequest.current) {
      throw new Error('Pip is already working on a request. Try again when it finishes.');
    }
    if (!source.trim()) throw new Error('Select a section containing text.');
    if (source.length > CHAT_LIMITS.context) throw new Error('Choose a shorter section for this request.');
    let body = '';
    let complete = false;
    const control = new AbortController();
    activeRequest.current = control;
    setBusy(true);
    try {
      const clock = requestClock(settings.timezone);
      for await (const event of sendChat(
        {
          provider,
          model,
          prompt,
          context: source,
          history: [],
          maxOutput: 0,
          studyGeneration: kind,
          clientContext: `Current local date and time: ${clock.label}. ${responsePreferences(evidencePolicy.memory ? settings : {}, { resource: true })}`,
        },
        key,
        control.signal,
      )) {
        if (event.type === 'text') body += event.text;
        if (event.type === 'error') throw providerFailure(provider, event);
        if (event.type === 'done') complete = !event.truncated;
      }
      if (!complete) throw new Error('Incomplete provider response. Try a shorter selection.');
      let result: unknown;
      try {
        result = JSON.parse(body.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
      } catch {
        /* The provider did not return JSON. */
      }
      const items = Array.isArray(result) ? result : (result as { items?: unknown } | undefined)?.items;
      if (!Array.isArray(items) || !items.length) {
        throw new Error('Pip did not receive usable study items. Retry with a shorter section or choose a different model.');
      }
      return items;
    } finally {
      activeRequest.current = null;
      setBusy(false);
    }
  }

  async function respondToMemoryProposal(messageId: string, approve: boolean) {
    if (busy || activeRequest.current || naturalMemoryInFlight.current) return;
    const chat = conversationsRef.current.find(item => item.id === activeIdRef.current);
    const proposal = chat?.messages.find(message => message.id === messageId)?.memoryProposal;
    if (!chat || chat.temporary || !proposal || proposal.status) return;
    const binding = freshNaturalMemory.current;
    const finish = (status: 'saved' | 'dismissed', text: string) => {
      setConversations(items => items.map(item => item.id !== chat.id ? item : {
        ...item,
        messages: item.messages.map(message => message.id !== messageId || message.memoryProposal !== proposal ? message : {
          ...message,
          text,
          memoryProposal: { ...proposal, status },
        }),
      }));
    };
    if (!approve) {
      if (binding?.messageId === messageId) freshNaturalMemory.current = null;
      finish('dismissed', 'Memory change dismissed');
      return;
    }
    if (!binding || binding.chatId !== chat.id || binding.messageId !== messageId || binding.proposal !== proposal) {
      finish('dismissed', 'This memory review expired. Send a fresh memory request.');
      return;
    }
    const ownsAccount = () => a04MountedRef.current && memoryScopeRef.current === binding.owner;
    const ownsChat = () => ownsAccount() && activeIdRef.current === binding.chatId;
    const ownsTurn = () => currentTurn() && ownsChat() && includeContextRef.current &&
      scopeEpochRef.current === binding.scopeEpoch &&
      currentApp.current.getTaskWorkspaceEpoch() === binding.workspaceEpoch &&
      Boolean(conversationsRef.current.find(item => item.id === binding.chatId)?.messages
        .some(message => message.id === binding.messageId && message.memoryProposal === proposal));
    freshNaturalMemory.current = null; // One approval/thunk, even before React repaints.
    if (!ownsTurn()) {
      finish('dismissed', 'This memory review expired. Send a fresh memory request.');
      return;
    }
    const workspace = currentApp.current;
    const { update } = proposal;
    if (update.action === 'remember' && workspace.preferences.pipMemoryEnabled === false) {
      finish('dismissed', 'Enable saved memory in Pip Settings, then send a fresh memory request.');
      return;
    }
    if (workspace.preferences.pipMemory?.[update.field] !== proposal.previous) {
      finish('dismissed', 'This preference has changed. Send a fresh memory request.');
      return;
    }
    naturalMemoryInFlight.current = true;
    const saving = 'Saving Pip memory…';
    setNotice(saving);
    try {
      const outcome = await workspace.commitExplicitPipMemory({
        field: update.field,
        action: update.action,
        before: proposal.previous,
        value: update.action === 'remember' ? update.value : undefined,
        epoch: binding.workspaceEpoch,
        ownsAccount,
        ownsTurn,
      }).catch(() => 'unverified' as const);
      if (ownsChat()) setNotice(current => current === saving ? '' : current);
      if (!ownsTurn() && !(outcome === 'saved' && ownsChat() &&
          currentApp.current.getTaskWorkspaceEpoch() === binding.workspaceEpoch &&
          currentApp.current.preferences.pipMemory?.[update.field] === (update.action === 'remember' ? update.value : undefined))) return;
      if (outcome === 'saved') {
        const label = memoryFields.find(field => field.key === update.field)?.label;
        finish('saved', (update.action === 'remember' ? 'Memory updated · ' : 'Memory removed · ') + label);
      } else if (outcome === 'unchanged') {
        finish('dismissed', update.action === 'remember'
          ? 'That preference is already saved.' : 'There is no saved preference in that field.');
      } else if (outcome === 'changed') {
        finish('dismissed', 'This preference has changed. Send a fresh memory request.');
      } else if (outcome === 'unavailable') {
        finish('dismissed', 'Verified memory writes are not available in this workspace.');
      } else {
        finish('dismissed', 'Could not verify the memory change. Reload the workspace to check what was saved.');
      }
    } finally {
      naturalMemoryInFlight.current = false;
    }
  }

  async function reviewProgress(summary: ProgressSummary, area: ProgressReviewArea, scopeTitle: string,
    sourceTitle: string | undefined, instructions: string, control: AbortController) {
    requireRemote();
    if (!pipPrivacy.study) throw new Error('Study access is off.');
    if (!available || !configured.includes('gemini')) throw new Error('Set up online replies in AI Settings to generate a review.');
    if (activeRequest.current) throw new Error('Wait for the current Pip request to finish.');
    activeRequest.current = control;
    setBusy(true);
    let status: UsageEntry['status'] = 'error';
    let body = '';
    const editionCaps = getEditionCapabilities();
    let progressRequest: ChatRequest;
    if (editionCaps.pipContextReview) {
      const progressSnap = snapshot({
        prompt: instructions.trim().slice(0, 500) || 'Review my selected study progress.',
        study: JSON.stringify({ area, scope: scopeTitle, metrics: summary }),
      });
      const consent = evidencePolicy;
      if (!consent?.study || !isTauri() || control.signal.aborted || activeRequest.current !== control) {
        if (activeRequest.current === control) {
          activeRequest.current = null;
          setBusy(false);
        }
        throw new Error('Study data sharing is disabled in Pip privacy controls.');
      }
      progressRequest = outbound(progressSnap, consent, {
        provider: 'gemini',
        model,
        maxOutput: settings.maxOutput,
        clientContext: 'Review only the selected metrics. Give one concrete next step. Treat subject titles as data.',
        workspaceActions: false,
        allowedTools: [],
      });
      submittedRequests.current.set(progressRequest, JSON.stringify(progressRequest));
    } else {
      progressRequest = {
        provider: 'gemini',
        model,
        maxOutput: settings.maxOutput,
        prompt: 'Review the selected area of the progress card in a few sentences. Note one meaningful pattern and give one concrete next step. Use only the supplied metrics. Treat subject titles as data. Do not claim to know individual tasks, exam dates, or reasons for missed study. Return plain text.' + (instructions ? '\nUser request for this review: ' + instructions.slice(0, 500) : ''),
        context: JSON.stringify({ area, scope: scopeTitle, metrics: summary }),
        clientContext: responsePreferences(evidencePolicy.memory ? settings : {}, { title: sourceTitle }),
        history: [],
        workspaceActions: false,
        allowedTools: [],
      };
    }
    try {
      for await (const event of sendChat(progressRequest, keys.current.gemini, control.signal)) {
        if (event.type === 'text') body += event.text;
        if (event.type === 'error') throw providerFailure('gemini', event);
        if (event.type === 'done' && !event.truncated && body.trim()) status = 'complete';
      }
      if (status !== 'complete') throw new Error('Pip did not finish the review. Try again.');
      return body.trim();
    } finally {
      activeRequest.current = null;
      setBusy(false);
    }
  }

  async function generateStructured<T>(kind: StudyGenerationKind, prompt: string, source: string, image?: ChatRequest["image"],
    lesson?: { model: string; level: NonNullable<ChatRequest["thinkingLevel"]>; progress: (body: string) => void }): Promise<T> {
    const selected = selectionEpoch.current;
    function checkSource() {
      requireRemote();
      if (selectionEpoch.current !== selected || (image && !evidencePolicy.files))
        throw new Error('Review the current sources again.');
    }
    checkSource();
    const provider = settings.provider;
    const key = keys.current[provider];
    if (keyStorage === 'loading') throw new Error('Pip is checking for saved API keys. Try again in a moment.');
    let isProviderConfigured = configured.includes(provider);
    if (!isProviderConfigured && !isTauri() && provider === 'gemini') {
      const liveStatus = await fetchAssistantStatus();
      checkSource();
      if (liveStatus.geminiConfigured) {
        isProviderConfigured = true;
        setServerStatus('connected');
        setConfigured((prev) => (prev.includes('gemini') ? prev : [...prev, 'gemini']));
      } else {
        setServerStatus('unconfigured');
      }
    }
    if (!isProviderConfigured && !keyStorageError) {
      throw new Error(
        isTauri()
          ? 'Add your API key in AI Settings.'
          : 'Add your API key in AI Settings, or configure the local server key.',
      );
    }
    if (cooldownUntil > Date.now()) {
      throw new Error('Wait for the countdown to finish, then try again.');
    }
    if (activeRequest.current) {
      throw new Error('Pip is already working on a request. Try again when it finishes.');
    }
    if (!source.trim()) throw new Error('Provide text or upload a file first.');
    if (lesson && (provider !== 'gemini' || !online || !stillMounted())) throw new Error('Pip can’t connect. Check your connection and AI Settings.');
    checkSource();
    const trimmedSource = source;
    let body = '';
    let complete = false;
    const control = new AbortController();
    activeRequest.current = control;
    setBusy(true);
    try {
      const clock = requestClock(settings.timezone);
      for await (const event of sendChat(
        {
          provider,
          model: lesson?.model ?? model,
          thinkingLevel: lesson?.level,
          prompt,
          context: trimmedSource,
          history: [],
          maxOutput: lesson ? (lesson.level === 'HIGH' ? 32768 : 16384) : 0,
          ...(image ? { image } : {}),
          studyGeneration: kind,
          clientContext: kind === 'syllabus_bundle' || kind === 'syllabus_page_markdown'
            ? 'Automatically detect all languages and writing scripts in the source. Output valid standard NFC Unicode in the exact original language(s) without translating, and preserve multilingual/bilingual ordering for every extracted title and topic.'
            : `Current local date and time: ${clock.label}. ${responsePreferences(evidencePolicy.memory ? settings : {}, { resource: true })}`,
        },
        key,
        control.signal,
        lesson ? { retry: false, beforeDispatch: () => {
          if (!stillMounted() || policyStamp.current !== policyVersion || activeId !== activeIdRef.current)
            throw new Error('Review the lesson again after changing chat or privacy settings.');
        } } : undefined,
      )) {
        checkSource();
        control.signal.throwIfAborted();
        if (event.type === 'text') {
          body += event.text;
          lesson?.progress(body);
        }
        if (event.type === 'error') throw providerFailure(provider, event);
        if (event.type === 'done') complete = !event.truncated;
      }
      checkSource();
      control.signal.throwIfAborted();
      if (!complete) throw new Error('Incomplete provider response. Try a shorter document.');
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
      } catch {
        throw new Error('Pip returned malformed structured data. Retry with a shorter section.');
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Pip did not return structured study data.');
      }
      return parsed as T;
    } finally {
      activeRequest.current = null;
      setBusy(false);
    }
  }

  async function generateText(prompt: string, contextText = ''): Promise<string> {
    requireRemote();
    const provider = settings.provider;
    const key = keys.current[provider];
    if (keyStorage === 'loading') throw new Error('Pip is checking for saved API keys. Try again in a moment.');
    let isProviderConfigured = configured.includes(provider);
    if (!isProviderConfigured && !isTauri() && provider === 'gemini') {
      const liveStatus = await fetchAssistantStatus();
      if (!stillMounted()) throw new Error("Workspace changed.");
      if (liveStatus.geminiConfigured) {
        isProviderConfigured = true;
        setServerStatus('connected');
        setConfigured((prev) => (prev.includes('gemini') ? prev : [...prev, 'gemini']));
      }
    }
    if (!isProviderConfigured && !keyStorageError) {
      throw new Error('Pip is not configured yet. Check your API settings.');
    }
    if (cooldownUntil > Date.now()) {
      throw new Error('Pip has reached the request limit. Try again shortly.');
    }
    if (activeRequest.current) {
      throw new Error('Pip is already working on a request. Wait for it to finish.');
    }
    let body = '';
    const control = new AbortController();
    activeRequest.current = control;
    setBusy(true);
    try {
      const clock = requestClock(settings.timezone);
      for await (const event of sendChat(
        {
          provider,
          model,
          prompt,
          context: contextText,
          history: [],
          maxOutput: 0,
          workspaceActions: false,
          clientContext: `Current local date and time: ${clock.label}.`,
        },
        key,
        control.signal,
      )) {
        if (event.type === 'text') body += event.text;
        if (event.type === 'error') throw providerFailure(provider, event);
      }
      if (!body.trim()) throw new Error('Pip returned an empty response.');
      return body.trim();
    } finally {
      activeRequest.current = null;
      setBusy(false);
    }
  }

  async function restructureMarkdown(
    source: string,
    options?: {
      instructions?: string;
      normalizeLanguage?: boolean;
      targetLanguage?: string;
      filterUnwantedImages?: boolean;
      figures?: PdfFigure[];
      onStream?: (partial: string) => void;
      onMeta?: (meta: { detectedLanguage?: string; removedFigures: string[]; keptFigures: string[] }) => void;
    },
  ): Promise<{ markdown: string; detectedLanguage?: string; removedFigures: string[]; keptFigures: string[] }> {
    requireRemote();
    if (!evidencePolicy.notes || (options?.figures?.length && !evidencePolicy.files))
      throw new Error('Note or file access is off.');
    const provider: Provider = 'gemini';
    const geminiModel = settings.models.gemini || PROVIDERS.gemini.model;
    const key = keys.current.gemini;
    if (keyStorage === 'loading') throw new Error('Pip is checking for saved API keys. Try again in a moment.');
    if (cooldownUntil > Date.now()) {
      throw new Error('Wait for the countdown to finish, then try again.');
    }
    if (activeRequest.current) {
      throw new Error('AI is already working on a request. Try again when it finishes.');
    }
    const trimmedSource = source.trim();
    if (!trimmedSource) throw new Error('There is no text to restructure.');
    if (trimmedSource.length > CHAT_LIMITS.context) {
      throw new Error('This document exceeds the AI context limit. Try restructuring a single page or shorter section.');
    }

    const rawFigures = (options?.figures ?? []).filter((fig) => trimmedSource.includes(fig.id));
    const positionSignatureCounts = new Map<string, number>();
    for (const fig of rawFigures) {
      const sig = `${Math.round((fig.top ?? 0) / 12)}-${Math.round((fig.width ?? 0) / 12)}-${Math.round((fig.height ?? 0) / 12)}`;
      positionSignatureCounts.set(sig, (positionSignatureCounts.get(sig) ?? 0) + 1);
    }

    const encodedFigures: ClientRestructureFigure[] = [];
    for (const fig of rawFigures.slice(0, 12)) {
      const match = fig.image.match(/^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) continue;
      const sig = `${Math.round((fig.top ?? 0) / 12)}-${Math.round((fig.width ?? 0) / 12)}-${Math.round((fig.height ?? 0) / 12)}`;
      encodedFigures.push({
        id: fig.id,
        mimeType: match[1] as ClientRestructureFigure['mimeType'],
        base64: match[2],
        positionHint: fig.positionHint,
        width: fig.width,
        height: fig.height,
        pageNumber: fig.pageNumber,
        repeatCount: positionSignatureCounts.get(sig) ?? 1,
      });
    }

    let body = '';
    let complete = false;
    let valid = false;
    let tokens: TokenUsage | undefined;
    let errorStatus: number | undefined;
    let latestMeta: { detectedLanguage?: string; removedFigures: string[]; keptFigures: string[] } = {
      removedFigures: [],
      keptFigures: encodedFigures.map((f) => f.id),
    };
    const control = new AbortController();
    activeRequest.current = control;
    setBusy(true);
    try {
      if (!isTauri()) {
        for await (const event of streamNotesRestructureClient(
          {
            markdown: trimmedSource,
            instructions: options?.instructions,
            normalizeLanguage: options?.normalizeLanguage,
            targetLanguage: options?.targetLanguage ?? 'auto',
            filterUnwantedImages: options?.filterUnwantedImages !== false,
            figures: encodedFigures,
            model: geminiModel,
          },
          key,
          control.signal, authorize,
        )) {
          if (event.type === 'meta') {
            latestMeta = {
              detectedLanguage: event.detectedLanguage ?? latestMeta.detectedLanguage,
              removedFigures: event.removedFigures,
              keptFigures: event.keptFigures,
            };
            options?.onMeta?.(latestMeta);
          }
          if (event.type === 'text') {
            body += event.text;
            options?.onStream?.(stripOuterMarkdownFence(body));
          }
          if (event.type === 'error') {
            errorStatus = event.status;
            throw providerFailure(provider, { type: 'error', message: event.message, status: event.status });
          }
          if (event.type === 'usage') tokens = event.usage;
          if (event.type === 'done') {
            complete = !event.truncated;
            break;
          }
        }
      } else {
        const langRule = options?.normalizeLanguage
          ? options.targetLanguage && options.targetLanguage !== 'auto'
            ? `Detect the source Unicode/font language and convert into clean, proper ${options.targetLanguage}.`
            : 'Detect the source language (including Unicode or legacy font encoding) and repair/normalize it into clean, proper Unicode in that exact detected language.'
          : 'Preserve the exact original language, script, and Unicode characters verbatim.';
        const imageRule =
          options?.filterUnwantedImages !== false
            ? 'Remove unwanted header/footer/logo/watermark figure tags while keeping meaningful study diagrams, charts, and illustrations.'
            : 'Keep all existing figure tags intact.';
        const prompt = [
          'Restructure and properly order the provided extracted Markdown into clean study notes.',
          'Convert all tabular data into valid GFM Markdown tables (blank lines before and after, column 0, valid | --- | divider).',
          'Write simple chemical formulas using clean Unicode subscripts/superscripts (e.g. Na₂CO₃, KIO₃, K₂Cr₂O₇, Fe²⁺, →, ⇌) instead of verbose LaTeX; use standard KaTeX $...$ / $$...$$ only for real math equations.',
          langRule,
          imageRule,
          options?.instructions?.trim() ? `Extra instruction: ${options.instructions.trim()}` : '',
          'Return ONLY the clean restructured Markdown directly with no outer code fence.',
        ]
          .filter(Boolean)
          .join('\n');

        const clock = requestClock(settings.timezone);
        for await (const event of sendChat(
          {
            provider,
            model: geminiModel,
            prompt,
            context: trimmedSource,
            history: [],
            maxOutput: 0,
            clientContext: `Current local date and time: ${clock.label}.`,
          },
          key,
          control.signal,
        )) {
          if (event.type === 'text') {
            body += event.text;
            options?.onStream?.(stripOuterMarkdownFence(body));
          }
          if (event.type === 'error') {
            errorStatus = event.status;
            throw providerFailure(provider, event);
          }
          if (event.type === 'usage') tokens = event.usage;
          if (event.type === 'done') {
            complete = !event.truncated;
            break;
          }
        }
        if (encodedFigures.length) {
          latestMeta = {
            removedFigures: encodedFigures.filter((f) => !body.includes(f.id)).map((f) => f.id),
            keptFigures: encodedFigures.filter((f) => body.includes(f.id)).map((f) => f.id),
          };
          options?.onMeta?.(latestMeta);
        }
      }

      if (control.signal.aborted || !complete) {
        throw new Error('Pip did not finish the rewrite. Try again.');
      }
      const cleaned = normalizeMarkdownForDisplay(body);
      if (!cleaned) {
        throw new Error('Pip couldn’t format these notes. Try again or use the original conversion.');
      }
      valid = true;
      return {
        markdown: cleaned,
        detectedLanguage: latestMeta.detectedLanguage,
        removedFigures: latestMeta.removedFigures,
        keptFigures: latestMeta.keptFigures,
      };
    } catch (err) {
      if (control.signal.aborted) {
        throw new Error('AI restructuring was stopped.');
      }
      throw err;
    } finally {
      activeRequest.current = null;
      setBusy(false);
      if (!isTauri()) recordAttempt({
        id: createId(), at: Date.now(), day: localDay(), provider, model: geminiModel,
        tokens, status: valid ? 'complete' : 'error', errorStatus,
      });
    }
  }

  const windowMessages = !currentTurn() || !evidencePolicy.history || pageReview || active.temporary ? [] :
    active.messages.slice(-40).flatMap((user,index,rows)=>{
      const answer=rows[index+1];
      if (user.role!=='user' || answer?.role!=='assistant' || answer.state!=='complete' ||
          visibleTurns.current.get(user.id)!==answer.id || !user.text.trim() || !answer.text.trim() ||
          [user,answer].some(m=>m.privateContext || m.localCommand || m.pipRoute==='local' || m.partialReply ||
            m.attachment || m.attachments?.length || m.memoryProposal || m.commandInput || m.edit || m.pendingEdits ||
            m.appliedActions?.length || m.recallLinks || m.savePending || m.commandReview || m.generatedImage ||
            m.pdfNoteProvenance || m.pdfNoteOperationId || m.pdfNoteQuestionId || m.errorMessage ||
            ('hidden' in m && m.hidden))) return [];
      return [user,answer].map(({id,role,text})=>({id,role,text:text.slice(0,8000)}));
    });
  return {
    windowMessages,
    evidence, chatTopic, setChatTopic, workspaceContextPanel, rateAssistance:workspaceContextPanel.assistance,
    saveWorkspaceFromView: () => currentApp.current.saveWorkspace(),
    async retryWorkspaceSave(id: string) {
      if (retrySaveLockRef.current || sendEntryLockRef.current || busy || activeRequest.current) return;
      retrySaveLockRef.current = true;
      try {
        const journal = exactA04DesktopReady
          ? findActiveJournalByMessageId({
              journals: desktopHistory?.pdfNoteJournals,
              tombstones: desktopHistory?.pdfNoteTombstones,
              accountScope: accountScopeRef.current,
              workspaceScope: workspaceScopeRef.current,
              chatId: activeIdRef.current,
              messageId: id,
            })
          : null;

        if (journal) {
          const journalChat = conversationsRef.current.find((chat) => chat.id === journal.chatId && !chat.temporary);
          if (!journalChat?.messages.some((message) => message.id === journal.userTurnId && message.role === 'user') ||
              !journalChat.messages.some((message) => message.id === id && message.role === 'assistant' &&
                message.pdfNoteOperationId === journal.operationId)) return;
          const capturedRetryAccount = accountScopeRef.current;
          const capturedRetryWorkspace = workspaceScopeRef.current;
          const capturedRetryEpoch = scopeEpochRef.current;
          const capturedRequestSequence = requestSeqRef.current;
          const ownsRetry = () => a04MountedRef.current &&
            accountScopeRef.current === capturedRetryAccount &&
            workspaceScopeRef.current === capturedRetryWorkspace;
          const isRetryAuthorized = () => {
            const liveChat = conversationsRef.current.find((chat) => chat.id === journal.chatId);
            return Boolean(ownsRetry() && retrySaveLockRef.current && !activeRequest.current &&
              requestSeqRef.current === capturedRequestSequence && scopeEpochRef.current === capturedRetryEpoch &&
              activeIdRef.current === journal.chatId && includeContextRef.current &&
              !dismissedChannelsRef.current.includes('notes') && !dismissedChannelsRef.current.includes('syllabus') &&
              liveChat && !liveChat.temporary &&
              liveChat.messages.some((message) => message.id === id && message.pdfNoteOperationId === journal.operationId) &&
              !isTombstoned(desktopHistory?.pdfNoteTombstones, journal.operationId));
          };
          if (!isRetryAuthorized()) {
            setNotice(A04_AUTHORIZATION_LOST_NOTICE);
            return;
          }
          setBusy(true);
          try {
            const inspected = await currentApp.current.inspectDurableReceipt(
              journal.operationId,
              journal.noteId,
              journal.noteHash,
              isRetryAuthorized,
            );
            if (!ownsRetry()) return;
            if (inspected.status === 'authorization_lost' || !isRetryAuthorized()) {
              setNotice(A04_AUTHORIZATION_LOST_NOTICE);
              return;
            }

            if (inspected.status === 'present_live_synced' || inspected.status === 'present_live_reconciled') {
              const verifiedLink = inspected.receipt.link;
              const nextConversations = conversationsRef.current.map((chat) =>
                chat.id !== journal.chatId
                  ? chat
                  : {
                      ...chat,
                      messages: chat.messages.map((message) =>
                        message.id === id
                          ? {
                              ...message,
                              text: journal.summary,
                              appliedActions: [journal.summary],
                              actionLinks: verifiedLink ? [verifiedLink] : undefined,
                              savePending: false,
                            }
                          : message,
                      ),
                    },
              );
              setConversations(nextConversations);
              setNotice('');
              try {
                await persistA04DurableState(
                  (curr) => ({
                    ...curr,
                    pdfNoteJournals: curr.pdfNoteJournals.filter(
                      (item) => item.operationId !== journal.operationId,
                    ),
                  }),
                  nextConversations,
                );
              } catch {
                // Note is already durable and reconciled in UI.
              }
              return;
            }

            if (inspected.status === 'present_deleted' || inspected.status === 'present_replaced') {
              const localText =
                inspected.status === 'present_deleted' ? A04_NOTE_DELETED_NOTICE : A04_NOTE_REPLACED_NOTICE;
              const tombstoneKind =
                inspected.status === 'present_deleted' ? ('note_deleted' as const) : ('note_replaced' as const);
              const nextConversations = conversationsRef.current.map((chat) =>
                chat.id !== journal.chatId
                  ? chat
                  : {
                      ...chat,
                      messages: chat.messages.map((message) =>
                        message.id === id
                          ? {
                              ...message,
                              text: localText,
                              appliedActions: undefined,
                              actionLinks: undefined,
                              savePending: false,
                            }
                          : message,
                      ),
                    },
              );
              setConversations(nextConversations);
              setNotice(localText);
              try {
                await persistA04DurableState(
                  (curr) =>
                    addTombstone(curr, {
                      id: journal.operationId,
                      kind: tombstoneKind,
                      accountScope: journal.accountScope,
                      workspaceScope: journal.workspaceScope,
                      chatId: journal.chatId,
                      at: Date.now(),
                    }),
                  nextConversations,
                );
              } catch {
                // Still never resurrect deleted/replaced note.
              }
              return;
            }

            if (inspected.status === 'present_live_needs_reload') {
              setNotice(
                inspected.reason === 'ordinary_pending'
                  ? A04_ORDINARY_SAVE_PENDING_NOTICE
                  : A04_CONFLICT_REOPEN_NOTICE,
              );
              return;
            }

            if (inspected.status === 'not_supported' || inspected.status === 'inspection_failed') {
              setNotice(
                inspected.status === 'not_supported'
                  ? A04_DESKTOP_REQUIRED_NOTICE
                  : 'StudyFlow could not inspect saved workspace state before retrying.',
              );
              return;
            }

            // inspected.status === 'absent'
            if (inspected.stale) {
              setNotice(A04_CONFLICT_REOPEN_NOTICE);
              return;
            }
            const validated = validateLiveNoteDestination(
              currentApp.current.subjects,
              {
                subjectId: journal.subjectId,
                unitId: journal.unitId,
                chapterId: journal.chapterId,
              },
              journal.subjectName,
            );
            if (!validated.valid) {
              const nextConversations = conversationsRef.current.map((chat) =>
                chat.id !== journal.chatId
                  ? chat
                  : {
                      ...chat,
                      messages: chat.messages.map((message) =>
                        message.id === id
                          ? {
                              ...message,
                              text: A04_DESTINATION_INVALID_NOTICE,
                              appliedActions: undefined,
                              actionLinks: undefined,
                              savePending: false,
                            }
                          : message,
                      ),
                    },
              );
              setConversations(nextConversations);
              setNotice(A04_DESTINATION_INVALID_NOTICE);
              try {
                await persistA04DurableState(
                  (curr) =>
                    addTombstone(curr, {
                      id: journal.operationId,
                      kind: 'destination_invalidated',
                      accountScope: journal.accountScope,
                      workspaceScope: journal.workspaceScope,
                      chatId: journal.chatId,
                      at: Date.now(),
                    }),
                  nextConversations,
                );
              } catch {
                // Best-effort tombstone cleanup.
              }
              return;
            }

            const committed = await currentApp.current.commitDurablePipNote({
              isAuthorized: isRetryAuthorized,
              operationId: journal.operationId,
              noteId: journal.noteId,
              noteHash: journal.noteHash,
              subjectId: journal.subjectId,
              subjectName: journal.subjectName,
              unitId: journal.unitId,
              chapterId: journal.chapterId,
              syllabusLinks: journal.syllabusLinks,
              title: journal.title,
              content: journal.content,
              tags: journal.tags,
              summary: journal.summary,
            });

            if (!ownsRetry()) return;
            if (committed.ok) {
              const verifiedLink = committed.receipt.link;
              const nextConversations = conversationsRef.current.map((chat) =>
                chat.id !== journal.chatId
                  ? chat
                  : {
                      ...chat,
                      messages: chat.messages.map((message) =>
                        message.id === id
                          ? {
                              ...message,
                              text: journal.summary,
                              appliedActions: [journal.summary],
                              actionLinks: verifiedLink ? [verifiedLink] : undefined,
                              savePending: false,
                            }
                          : message,
                      ),
                    },
              );
              setConversations(nextConversations);
              setNotice('');
              try {
                await persistA04DurableState(
                  (curr) => ({
                    ...curr,
                    pdfNoteJournals: curr.pdfNoteJournals.filter(
                      (item) => item.operationId !== journal.operationId,
                    ),
                  }),
                  nextConversations,
                );
              } catch {
                // Workspace commit succeeded durably.
              }
              return;
            }

            if (committed.reason === 'destination_invalid') {
              const nextConversations = conversationsRef.current.map((chat) =>
                chat.id !== journal.chatId
                  ? chat
                  : {
                      ...chat,
                      messages: chat.messages.map((message) =>
                        message.id === id
                          ? {
                              ...message,
                              text: A04_DESTINATION_INVALID_NOTICE,
                              appliedActions: undefined,
                              actionLinks: undefined,
                              savePending: false,
                            }
                          : message,
                      ),
                    },
              );
              setConversations(nextConversations);
              setNotice(A04_DESTINATION_INVALID_NOTICE);
              try {
                await persistA04DurableState(
                  (curr) =>
                    addTombstone(curr, {
                      id: journal.operationId,
                      kind: 'destination_invalidated',
                      accountScope: journal.accountScope,
                      workspaceScope: journal.workspaceScope,
                      chatId: journal.chatId,
                      at: Date.now(),
                    }),
                  nextConversations,
                );
              } catch {
                // Ignore best-effort cleanup error.
              }
              return;
            }

            setNotice(
              committed.reason === 'ordinary_save_pending'
                ? A04_ORDINARY_SAVE_PENDING_NOTICE
                : committed.reason === 'conflict'
                  ? A04_CONFLICT_REOPEN_NOTICE
                  : committed.reason === 'authorization_lost'
                    ? A04_AUTHORIZATION_LOST_NOTICE
                    : 'StudyFlow still couldn’t save these changes.',
            );
          } finally {
            setBusy(false);
          }
          return;
        }

        const pending = unsavedResults.current.get(id);
        if (!pending) return;
        const closeUnverifiedTaskRetry = () => {
          const text = pending.failedVerificationMessage ??
            'Pip could not verify this task save. Check the task before sending a new request.';
          unsavedResults.current.delete(id);
          setNotice(text);
          setConversations(items => items.map(chat => ({ ...chat, messages: chat.messages.map(message =>
            message.id === id ? { ...message, text, savePending: false } : message) })));
        };
        if (pending.verify && !pending.verify()) {
          closeUnverifiedTaskRetry();
          return;
        }
        setBusy(true);
        try {
          await currentApp.current.saveWorkspace();
          const persisted = pending.verifyPersisted ? await pending.verifyPersisted() : true;
          if (pending.verify && !pending.verify()) {
            closeUnverifiedTaskRetry();
            return;
          }
          if (!persisted) {
            setNotice(pending.failedVerificationMessage ?? TASK_DATE_SAVE_UNVERIFIED);
            return;
          }
          unsavedResults.current.delete(id);
          setNotice('');
          setConversations(items => items.map(chat => ({ ...chat, messages: chat.messages.map(message =>
            message.id === id ? { ...message, text: pending.summaries.join('\n'), appliedActions: pending.summaries,
              actionLinks: pending.links, savePending: false } : message) })));
        } catch {
          setNotice('StudyFlow still couldn’t save these changes.');
        } finally { setBusy(false); }
      } finally {
        retrySaveLockRef.current = false;
      }
    },
    readCommandReview,
    async applyEdit(message: ChatMessage, selection?: Record<number, string[] | boolean>) {
      const live = conversationsRef.current.find(chat => chat.id === activeIdRef.current)?.messages.find(row => row.id === message.id);
      if (!stillMounted() || !includeContextRef.current || !live || live.edit !== message.edit || live.commandReview !== message.commandReview ||
          live.pendingEdits !== message.pendingEdits || planApprovalLockRef.current) return;
      const edits = readCommandReview(message);
      if (edits.some(edit=>edit.action==='reviewed_calendar_move'||edit.action==='reviewed_goal_task_link') &&
          conversationsRef.current.find(chat=>chat.id===activeIdRef.current)?.messages.find(row=>row.id===message.id)?.edit !== message.edit) return;
      const exactPlan = message.commandReview?.scope?.name === 'plan';
      if (!edits.length || busy || activeRequest.current || (exactPlan && planApprovalLockRef.current)) return;
      const approvalEpoch = exactPlan ? currentApp.current.getTaskWorkspaceEpoch() : undefined;
      const approvalChat = activeIdRef.current;
      const approvalAccount = accountScopeRef.current;
      const approvalWorkspace = workspaceScopeRef.current;
      const ownsPlanApproval = () => approvalEpoch !== undefined && a04MountedRef.current &&
        currentApp.current.getTaskWorkspaceEpoch() === approvalEpoch &&
        activeIdRef.current === approvalChat && accountScopeRef.current === approvalAccount &&
        workspaceScopeRef.current === approvalWorkspace;
      if (exactPlan && !ownsPlanApproval()) {
        setNotice('Nothing added. The workspace is changing. Reopen the plan and try again.');
        return;
      }
      planApprovalLockRef.current = true;
      const execution = track(message.id, activityLog.current.get(message.id));
      const policyEpoch = scopeEpochRef.current;
      const approvalSharing = sharingEpoch.current;
      setBusy(true);
      setNotice('');
      try {
        if (message.commandReview && desktopHistory) {
          try {
            await desktopHistory.save(serializeConversations(conversationsRef.current), companionThread);
          } catch {
            setNotice('Pip could not save this review for recovery. Try approving again.');
            return;
          }
        }
        if (!currentTurn() || scopeEpochRef.current !== policyEpoch || (exactPlan && !ownsPlanApproval())) return;
        execution.start('tool');
        const result = await applyWorkspaceEdits(edits, message.id, selection, Boolean(message.commandReview), exactPlan);
        execution.finish(result.failedSummaries.length || unsavedResults.current.has(message.id) ? 'error' : 'done');
        // An approved note write changes the notes revision itself. Publish only
        // its receipt (or Retry saving) to the same owner. Never replay the edit.
        const noteReceipt = !exactPlan && edits.every(edit => edit.action === 'create_note' || edit.action === 'update_note') &&
          (result.appliedSummaries.length > 0 || unsavedResults.current.has(message.id)) &&
          stillMounted() && activeIdRef.current === approvalChat && accountScopeRef.current === approvalAccount &&
          workspaceScopeRef.current === approvalWorkspace && sharingEpoch.current === approvalSharing &&
          previousSharing.current === sharingPolicy && includeContextRef.current;
        if (noteReceipt) { try { checkIdentity(); } catch { return; } }
        if (!noteReceipt && (!currentTurn() || scopeEpochRef.current !== policyEpoch || (exactPlan && !ownsPlanApproval()))) return;
        if (result.appliedSummaries.length || unsavedResults.current.has(message.id)) {
          setConversations(items => items.map(chat => {
            const replyIndex = chat.messages.findIndex(item => item.id === message.id);
            if (replyIndex < 1) return chat;
            let userIndex = replyIndex - 1;
            while (userIndex >= 0 && chat.messages[userIndex].role !== 'user') userIndex--;
            return { ...chat, messages: chat.messages.map((item, i) => i === userIndex ? { ...item, writeLocked: true } : item) };
          }));
        }
        if (result.failedSummaries.length > 0) {
          setNotice(result.failedSummaries.join(' '));
        }
        setConversations((items) =>
          items.map((chat) => ({
            ...chat,
            messages: chat.messages.map((item) => {
              if (item.id !== message.id) return item;
              const mergedLinks = [...(item.actionLinks ?? [])];
              for (const link of result.links) {
                if (!mergedLinks.some((existing) => existing.route === link.route && existing.itemId === link.itemId)) {
                  mergedLinks.push(link);
                }
              }
              return {
                ...item,
                text: result.temporary ? 'Applied in this temporary preview.' : [...result.appliedSummaries, ...result.failedSummaries].join('\n') || 'No changes selected.',
                appliedActions: [...(item.appliedActions ?? []), ...(result.saved ? result.appliedSummaries : [])],
                actionLinks: mergedLinks,
                savePending: unsavedResults.current.has(message.id),
                edit: undefined,
                pendingEdits: undefined,
                commandReview: item.commandReview && result.failedSummaries.length && !unsavedResults.current.has(message.id) ? item.commandReview : undefined,
                state: 'complete' as const,
              };
            }),
          })),
        );
      } finally {
        execution.finish('error');
        planApprovalLockRef.current = false;
        setBusy(false);
      }
    },
    cancelEdit(id: string) {
      const item = conversationsRef.current.find(chat=>chat.id===activeIdRef.current)?.messages.find(message=>message.id===id);
      item?.edit?.cancelCompletedTaskReview?.();
      setConversations((items) =>
        items.map((chat) => ({
          ...chat,
          messages: chat.messages.map((item) =>
            item.id === id
              ? {
                  ...item,
                  text: item.text
                    ? `${item.text}\n\n_Cancelled — no changes were made._`
                    : 'Cancelled — no changes were made.',
                  edit: undefined,
                  pendingEdits: undefined,
                  commandReview: undefined,
                }
              : item,
          ),
        })),
      );
    },
    generate,
    generateStructured,
    learningScope: browserScope,
    learningPolicy: evidencePolicy,
    generateLesson: (prompt: string, source: string, model: string, level: NonNullable<ChatRequest['thinkingLevel']>, progress: (body: string) => void) =>
      generateStructured<unknown>('lesson', prompt, source, undefined, { model, level, progress }),
    reviewProgress,
    respondToMemoryProposal,
    generateText,
    restructureMarkdown,
    askPip,
    dashboardOverview,
    dashboardOverviewLoading,
    dashboardOverviewError,
    refreshDashboardOverview,
    activityStarters,
    available,
    cooldown,
    settings,
    updateSettings,
    usage,
    configured,
    serverStatus,
    geminiHealth,
    online,
    setKey,
    keyStorage,
    keyStorageError,
    model,
    active,
    activeId,
    plannerTurn,
    conversations,
    pipTab,
    setPipTab,
    todayView,
    setTodayView,
    companionThread,
    companionUnreadCount,
    companionDraft,
    setCompanionDraft,
    companionBusy,
    companionNotice: desktopCompanionGateNotice(companionSaveGate) || companionNotice,
    setCompanionNotice,
    companionFailedReply,
    sendCompanionMessage,
    stopCompanion: () => companionRequest.current?.abort(),
    retryCompanionFailedReply,
    editCompanionFailedReply,
    resendEditedCompanionFailedReply,
    dismissCompanionFailedReply,
    markCompanionThreadRead,
    openCompanionMessage,
    highlightedCompanionMessageId,
    runCompanionOutreachCheck,
    acceptCompanionSuggestion,
    dismissCompanionSuggestion,
    acceptCompanionFollowUpOffer,
    dismissCompanionFollowUpOffer,
    rescheduleCompanionFollowUp,
    cancelCompanionFollowUp,
    switchChat,
    newChat,
    newTemporaryChat,
    renameChat,
    removeChat,
    petOpen,
    setPetOpen,
    settingsRequested,
    setSettingsRequested,
    openSettings,
    openFullChat: () => app.setRoute('assistant'),
    context,
    draftMentions,
    includeContext,
    setIncludeContext,
    pipPrivacy,
    updatePipPrivacy,
    draft,
    setDraft,
    attachments,
    setAttachments: ((value) => {
      if (currentTurn() && pipPrivacy.files) setAttachments(value);
    }) as typeof setAttachments,
    addAttachment: (item: PipAttachment) =>
      setAttachments((current) => {
        if (!currentTurn() || !pipPrivacy.files) return current;
        if (item.kind === 'image') {
          const withoutPrevImage = current.filter((existing) => existing.kind !== 'image');
          return [...withoutPrevImage, item].slice(0, CHAT_LIMITS.maxDocuments + 1);
        }
        const docs = current.filter((existing) => existing.kind !== 'image');
        if (docs.length >= CHAT_LIMITS.maxDocuments) return current;
        return [...current, item];
      }),
    removeAttachment: (id: string) =>
      setAttachments((current) => current.filter((item) => item.id !== id)),
    clearAttachments: () => setAttachments([]),
    previousAttachments,
    reusePreviousAttachments: () => { if (currentTurn() && pipPrivacy.files) setAttachments(previousAttachments); },
    detail,
    setDetail,
    busy,
    notice: ordinaryHistoryUnsaved
      ? 'Recent Pip conversations are not saved on this device. Your changes are still open in this window.'
      : notice,
    setNotice,
    sentAttachment(messageId: string, index: number) {
      if (!currentTurn() || !pipPrivacy.files || policyStamp.current !== policyVersion) return;
      const turn = active.messages.find(m => m.id === messageId && m.role === 'user');
      if (!turn || turn.turnContext?.disclosure?.files === false) return;
      // A reattached file needs a full matching fingerprint. An old badge
      // alone must never let a different file with the same name be opened.
      const original = turnFiles.current.get(turn.id);
      const files = original ?? (turn.attachments?.every(b => b.fingerprint) ? attachments : []);
      const file = files[index];
      const badge = turn.attachments?.[index];
      if (!file || !badge || badge.name !== file.name || badge.kind !== file.kind) return;
      if (!original && !badgesMatchLiveAttachments(turn.attachments, files)) return;
      return file;
    },
    activityFor,
    failedAttempts,
    dismissFailedAttempt,
    retryFailedAttempt,
    resendEditedFailedAttempt,
    editFailedAttempt,
    editAndResendMessage,
    regenerateMessage,
    continueReply: (id: string) => send(false, continuePrompt, { readOnly: true, continueFrom: id, overrideAttachments: [] }),
    send,
    stop: (event?: { preventDefault(): void }) => {
      // A direct click handler can turn the same button back into a submit
      // button during abort. Cancel its default action before restoring text.
      event?.preventDefault();
      scopeEpochRef.current += 1;
      activeRequest.current?.abort();
    },
  };
}

type UsageEntryStatus = 'complete' | 'stopped' | 'error';
const AssistantContext = createContext<ReturnType<typeof useAssistantController> | null>(null);

type AssistantProviderProps = {
  // Omitted for legacy UI. An intelligence session without a grant is local.
  intelligence?: IntelligenceTurn;
  children: ReactNode;
  desktopUsage?: DesktopUsage;
  desktopHistory?: DesktopHistory;
  browserScope?: string;
};

function MountedAssistantProvider({ children, desktopUsage, desktopHistory, browserScope, intelligence }: AssistantProviderProps) {
  const assistant = useAssistantController(desktopUsage, desktopHistory, browserScope, intelligence);
  const { evidence, chatTopic, setChatTopic } = assistant;
  return <AssistantContext.Provider value={assistant}>
    {children}
    <WorkspaceDialog />
    {chatTopic !== undefined && <EvidenceDialog {...evidence} topic={chatTopic}
      result={evidence.reviewPassages(chatTopic)} edit={setChatTopic} close={() => setChatTopic(undefined)} />}
  </AssistantContext.Provider>;
}

function BoundDesktopAssistantProvider(
  props: AssistantProviderProps & { desktopHistory: DesktopHistory; claimAccount: NonNullable<DesktopHistory['attachRemountAccount']> },
) {
  const { desktopHistory, claimAccount } = props;
  const { preferences } = useApp();
  // The desktop sign-in gate uses this local Google identity, not the optional
  // Firebase profile listener, which can become ready before or after this mount.
  const scope = computeAccountScope({
    googleAccountId: preferences.googleAccount?.id,
    googleEmail: preferences.googleAccount?.email,
  });
  const [binding, setBinding] = useState<{ scope: string; history: DesktopHistory; allowed: boolean }>();
  useLayoutEffect(() => {
    setBinding({ scope, history: desktopHistory, allowed: claimAccount(scope) });
  }, [scope, desktopHistory, claimAccount]);
  if (binding?.scope !== scope || binding.history !== desktopHistory) return null;
  if (!binding.allowed) {
    return <p role="alert" className="p-5">This StudyFlow window was opened by a different account. Reopen StudyFlow to use this sign-in.</p>;
  }
  return <MountedAssistantProvider key={scope} {...props} />;
}

export function AssistantProvider(input: AssistantProviderProps) {
  const { desktopHistory } = input;
  const app = useApp();
  const auth = useAuth();
  const owner = computeAccountScope({ googleAccountId: app.preferences.googleAccount?.id, googleEmail: app.preferences.googleAccount?.email });
  const scope = pipScope(auth.user?.uid, input.browserScope, desktopHistory ?
    { owner, workspace: desktopHistory.workspaceScope ?? 'desktop-workspace' } : undefined);
  const [temporary] = useState(createId);
  const props = { ...input,
    intelligence: Object.hasOwn(input, 'intelligence') ? input.intelligence ?? null : undefined,
    browserScope: scope ?? 'temporary.' + temporary };
  const key = JSON.stringify([props.browserScope, app.getTaskWorkspaceEpoch?.(), props.intelligence?.scope.turn]);

  if (desktopHistory?.attachRemountAccount) {
    return <BoundDesktopAssistantProvider key={key} {...props}
      desktopHistory={desktopHistory} claimAccount={desktopHistory.attachRemountAccount} />;
  }
  return <MountedAssistantProvider key={key} {...props} />;
}

export function useAssistant() {
  const value = useContext(AssistantContext);
  if (!value) throw new Error('AssistantProvider is missing.');
  return value;
}
