import { validSeriesEnd, endHint } from '../study/seriesEnd';
import { changeSeries, freshSeriesId, seriesSnapshot, type Scope } from '../study/seriesChange';
import { onDesktop, type Command } from '../../../src/companion/liveFocus';
import { pairedFocus } from '../../../src/companion/pairedFocus';
import {acceptHandoff, persistHandoff} from '../../../src/companion/handoff';
import {publishRows} from '../../../src/companion/coordinator';
import { inspectBatch, type Lookup } from '../assistant/intelligence/actions/reconcile';
import { commitBatch, previewBatch, type Batch, type BatchHost } from '../assistant/intelligence/actions/batch';
import { commitAction, feedback, previewAction, type StudyAction } from '../assistant/intelligence/actions';
import { commitRecovery, project as projectPractice, readRecovery,
  type Approval as PracticeApproval, type Operation as PracticeOperation } from '../assistant/intelligence/recovery';
import {siteRecovery,isSitesBuild} from '../siteMode';
import { freezeCheckpoint, recordedInterval } from '../utils/studyRecords';
import {useCabinet, type Cabinet} from '../achievements/useCabinet';
import type {Ledger as AchievementLedger} from '../achievements/ledger';
import {quietNow} from '../reminders/schedule';
import {getDeviceTimeZone} from '../utils/timezones';
import { hasOverlaySession } from '../utils/focusOverlay';
import { confirmPublication } from '../companion/publication';
import {projectHistory} from '../utils/focusCredits';
import { completedTaskReviewMatches, type ApprovedCompletedTaskReview, type CompletedTaskResult } from '../assistant/completedTaskReview';
import { patchMemoryField, type ExplicitMemoryCommit, type ExplicitMemoryOutcome } from '../assistant/studyPreferences';
import {
  applyLinkedMilestoneTaskPatch, hasExactLinkedMilestone, planLinkedMilestoneEdit,
  type LinkedMilestoneApply, type LinkedMilestoneTaskAnchor,
} from '../utils/linkedMilestoneTaskEdit';
import { patchSeriesSubjectRow, seriesSubjectBaselineMatches, type SeriesSubjectApproved, type SeriesSubjectCommit } from '../assistant/seriesSubjectProposal';
import {
  fixtureReviewedNote, sameReviewedNoteBinding,
  type ReviewedNoteFixtureIntent, type ReviewedNoteFixtureOutcome, type ReviewedNoteFixtureRequest,
  type ReviewedNoteFixtureTransport,
} from '../notes/reviewedNoteFixtureSave';
import { verifyExplicitReviewedPdfNoteDestination } from '../notes/reviewedPdfNoteDraft';

import { buildPipFocusStart, pipPomodoroMinutes, type PipFocusBinding, type PipFocusStart } from '../assistant/pipFocusStart';
import { matchesDurableNoteReceipt } from '../assistant/pipReceipts';
import { hasGoalMilestoneForAnyTask } from '../domain/plannerTaskGoalLinks';
import { createWorkspaceTransactionQueue } from '../services/workspaceTransactions';
import { collectRewards, rewardLedgerPoints, type RewardLedger } from '../utils/rewards';
import { hasGoalNameCollision, removeTaskLinks, reviewGoalTargetRebase, syncGoalsForTaskStatusChange, type GoalTargetRebaseIntent } from '../utils/goalProgress';
import type { GoalViewPreferences } from '../utils/goalFilters';
import {
  assertWorkspaceResetKeepsFocus, StudyResetFocusError, wipeWorkspace, WIPE_OPTIONS, type WipeSection,
} from '../desktop/wipeWorkspace';
import {
  captureTaskPlacement, detachPlannerTasks, plannerBlockStart, resolveTaskPlacement, scheduledPlannerTaskIds,
  type TaskPlacement,
} from '../utils/taskPlannerLink';
import React, { createContext, startTransition, useContext, useEffect, useLayoutEffect, useState, useCallback, useRef, useMemo } from 'react';
import { flushSync } from 'react-dom';
import {
  dropUnsentNativeBlock,
  enqueueOrdinaryBlockMutation,
  isOrdinaryPlannerBlock,
  normalizeNativeCalendarWorkspaceState,
  projectOrdinaryPlannerBlock,
  type NativeCalendarWorkspaceState,
} from '../integrations/googleCalendar/nativeOutbox';
import type {
  ActiveModalType,
  ChallengeItem,
  DashboardWidgetConfig,
  DensityMode,
  ExamItem,
  FlashcardDeck,
  FlashcardItem,
  FocusHistoryItem,
  GoalItem,
  NavRoute,
  NoteFolder,
  NoteItem,
  NotificationItem,
  PracticeAttempt,
  PracticeQuiz,
  StudyLabLaunchState,
  StudySession,
  Subject,
  TaskItem,
  ThemeId,
  TopicItem,
} from '../types/studyflow';
import {
  INITIAL_CARD_REVIEWS,
  INITIAL_CHALLENGES,
  INITIAL_DASHBOARD_WIDGETS,
  INITIAL_DECKS,
  INITIAL_EXAMS,
  INITIAL_FLASHCARDS,
  INITIAL_FOCUS_HISTORY,
  INITIAL_FOLDERS,
  INITIAL_GOALS,
  INITIAL_NOTES,
  INITIAL_NOTIFICATIONS,
  INITIAL_QUIZZES,
  INITIAL_REWARD_LEDGER,
  INITIAL_SESSIONS,
  INITIAL_SUBJECTS,
  INITIAL_TASKS,
  INITIAL_XP_POINTS,
  THEME_OPTIONS,
} from '../data/mockData';
import { withLanWrite, ExactWriteBlockedError, type StoredSnapshot } from '../desktop/storage';
import { calendarMoveMatches, type CalendarMovePlan } from '../assistant/calendarMoveProposal';
import { goalTaskLinkMatches, type GoalTaskLinkPlan } from '../assistant/goalTaskLinkProposal';
import { planCompanionFocusSwitch, readCompanionSwitchRequest } from '../companion/focusSwitch';
import { commitCompanionSwitch, type CompanionSwitchCommitResult, type CompanionSwitchReceipt } from '../companion/focusSwitchCommit';

import {
  canonicalJsonSha256,
  computeDeterministicPdfNoteId,
  computePdfNoteContentHash,
  matchesCommittedPdfNote,
  validateLiveNoteDestination,
} from '../assistant/pdfNoteContinuation';
import { chooseLegacyBackup, legacyOccurrences, mapLegacyWorkspace, type LegacyArchive } from '../desktop/legacy';
import {
  buildRestoredWorkspaceSnapshot,
  computeWorkspaceBackupFingerprint,
} from '../integrations/googleDrive/serializer';
import {
  DriveBackupError,
  type DriveRestoreGuard,
  type SanitizedBackupWorkspace,
} from '../integrations/googleDrive/types';
import { localDay } from '../domain/dateTime';
import { resolveWorkspaceCapabilities } from '../domain/capabilities';
import { buildFocusInterval, buildSwitchHistoryEntry } from '../domain/focusLifecycle';
import { FocusRecovery } from '../components/focus/FocusRecovery';
import { reconcileDesktopFocus as reconcileFocusTimer, correctFocusEnd, needsFocusReview, recoveryKey, resumeForReview } from '../../../src/utils/focusRecovery';
import { localClock } from '../study/intervals';
import { defaultDurations, savedDurations, syncIdlePomodoro } from '../../../src/utils/pomodoro';
import { hydrateFocusClock, hydrateWorkspaceSubjects } from '../domain/workspaceHydration';
import type {
  DurablePipNoteCommitInput,
  DurablePipNoteCommitResult,
  DurableReceiptInspectionResult,
  FocusTimerState,
  PhoneFocusAction,
  PipWriteReceipt,
  ToastMessage,
  UserPreferences,
  WorkspaceSnapshot,
} from '../domain/workspaceTypes';
import type { ExactDesktopWorkspaceWriter, WorkspacePersistence } from '../domain/persistenceTypes';

export type {
  DurablePipNoteCommitInput,
  DurablePipNoteCommitResult,
  DurableReceiptInspectionResult,
  ExactDesktopWorkspaceWriter,
  FocusTimerState,
  PhoneFocusAction,
  PipWriteReceipt,
  ToastMessage,
  UserPreferences,
  WorkspacePersistence,
  WorkspaceSnapshot,
};
import {
  LOCAL_RECOVERY_FOCUS, LOCAL_RECOVERY_RELOAD, LOCAL_RECOVERY_STALE,
  localRecoveryHasEngagedFocus, localRecoveryRecurringSeries, type BrowserLocalRecovery, type LocalRecoveryControls,
  type LocalRecoveryPreview,
} from '../localRecovery';
import {
  createPortableStudyBackup, isPortableUndoCheckpoint, previewPortableStudyBackup, readPortableStudyBackup,
  type PortableBackupControls, type PortableRestorePreview,
} from '../portableStudyBackup';
import { completedPhoneHistory, resolveOfflineFocus, validOfflineRecord, type OfflineFocusRecord, type OfflineReceipts } from '../companion/offlineFocus';
import { applyExactFlashcardReview, type FlashcardReviewData } from '../utils/flashcardReviewHistory';
import { type TaskScope, type ReviewRating } from '../utils/studyLogic';
import { removeLegacySubject, unassignSubject } from '../utils/subjectReferences';
import { normalizeSyllabus, moveChapter, moveSyllabusItem, mergeImportedChapters, sanitizeSyllabusLinks, removeChapterLink, stripSyllabusNumberPrefix, type SyllabusScope, type SyllabusLinks, type IncomingChapter } from '../utils/syllabusHierarchy';
import { calendarProjectionDates, formatSessionDurationCompact } from '../utils/calendarLayout';
import { agendaSessionsOnDate, planCalendarOccupancyOnDate, type PlanCalendarOccupancy } from '../utils/agendaDate';
import { validateMicroReviewBatch, type ReviewedMicroReview } from '../utils/srsIntelligence';
import { plannedBlocksForDay } from '../utils/workspaceMetrics';
import {
  advanceFocusTimerState,
  autoLogPomodoro,
  finishedPomodoro,
  pomodoroBreakMinutes,
  clampBreakMinutes,
  clampFocusHoursMinutes,
  clampFocusMinutes,
  computeSwitchElapsedMinutes,
  currentStudySessionRemaining,
  detectPlannedSessionInterruption,
  endFocusBreakState,
  pendingFocusElapsedSeconds,
  prepareFocusCompletion,
  recordFocusCompletionOnce,
  restoreFocusCompletion,
  settleFocusTimerDispatch,
  stampRunningWallClock,
  type FocusTimerDispatchOrder,
  resolvePlannerFocusStart,
  studySessionRemainingSeconds,
  takeFocusBreakState,
  type PausedFocusSnapshot,
  type PlannerFocusStartResult,
  type PendingSessionPrompt,
} from '../utils/focusTimerLogic';
import { bindSoundPreferences, focusCue, stopMutedAudio, playSessionStartChime } from '../utils/soundAlert';
import {
  createEmptyOutreachLedger,
  normalizeCompanionFollowUps,
  normalizeOutreachLedger,
  type CompanionFollowUp,
  type CompanionOutreachLedger,
} from '../assistant/companion';



interface AppContextValue {
  cabinet?: Cabinet;
  pipWriteReceipts: Record<string, PipWriteReceipt>;
  recordPipWriteReceipt: (key: string, receipt: PipWriteReceipt) => void;
  durableWorkspace: boolean;
  exactDurablePipNoteReady: boolean;
  saveReviewedNoteFixture?: (request: ReviewedNoteFixtureRequest) => Promise<ReviewedNoteFixtureOutcome>;
  commitDurablePipNote: (input: DurablePipNoteCommitInput) => Promise<DurablePipNoteCommitResult>;
  inspectDurableReceipt: (
    operationId: string,
    expectedNoteId: string,
    expectedNoteHash: string,
    isAuthorized: () => boolean,
  ) => Promise<DurableReceiptInspectionResult>;
  saveWorkspace: () => Promise<void>;
  saveStudyRecord?: (row: FocusHistoryItem, original:FocusHistoryItem|undefined, complete:boolean)=>Promise<void>;
  readPipPractice?: () => {
    revision: number;
    ledger: WorkspaceSnapshot['pipRecovery'];
    rollback: WorkspaceSnapshot['pipRecovery'];
    progress: ReturnType<typeof projectPractice>;
  };
  previewPipBatch?: (batch: Batch, host: BatchHost) => ReturnType<typeof previewBatch>;
  inspectPipBatch?: (lookup: Lookup, host: BatchHost) => ReturnType<typeof inspectBatch>;
  commitPipBatch?: (batch: Batch, host: BatchHost, token: PracticeApproval['token']) => Promise<PipWriteReceipt>;
  previewPipAction?: (input: StudyAction, turn: PracticeApproval['turn'], expiresAt: number) => ReturnType<typeof previewAction>;
  commitPipAction?: (input: StudyAction, approval: PracticeApproval) => Promise<PipWriteReceipt>;
  pipFeedback?: (subject: string, turn: PracticeApproval['turn']) => ReturnType<typeof feedback>;
  commitPipPractice?: (operation: PracticeOperation, approval: PracticeApproval) => Promise<number>;
  commitImportedWorkspace: (next: WorkspaceSnapshot, revision: number) => Promise<number>;
  companionWorkspace: WorkspaceSnapshot;
  companionRevision:()=>number|undefined;
  applySharedFocus:(command:Command|null)=>void;
  commitCompanionRecords:(next:WorkspaceSnapshot,update:object,valid:()=>void)=>Promise<void>;
  confirmCompanionSnapshot: () => Promise<void>;
  getTaskWorkspaceEpoch: () => number | undefined;
  recoveryPending: () => boolean;
  hasPendingCalendarWrites: () => boolean;
  applyReviewedCalendarMove: (plan:CalendarMovePlan) => boolean;
  verifySavedCalendarMove: (plan:CalendarMovePlan) => Promise<boolean>;
  applyReviewedGoalTaskLink: (plan: GoalTaskLinkPlan) => boolean;
  verifySavedGoalTaskLink: (plan: GoalTaskLinkPlan) => Promise<boolean>;
  verifySavedCalendarRemoval: (epoch: number, ids: string[]) => Promise<boolean>;
  verifySavedTaskDate: (expected: {
    epoch: number; taskId: string; subjectId: string; title: string; dueDate: string; creation?: boolean;
  }) => Promise<boolean>;
  commitRecurringSubject: (binding: SeriesSubjectApproved) => Promise<SeriesSubjectCommit>;
  commitExplicitPipMemory: (input: ExplicitMemoryCommit) => Promise<ExplicitMemoryOutcome>;
  withGoogleWorkspaceSnapshot: <T>(work: (
    snapshot: WorkspaceSnapshot,
    saveCalendarLedger: (accountSub: string, ledger: NonNullable<UserPreferences['googleCalendarSync']>) => Promise<void>,
  ) => Promise<T>) => Promise<T>;
  nativeCalendarSync?: NativeCalendarWorkspaceState;
  readNativeCalendarSync: () => NativeCalendarWorkspaceState | undefined;
  prepareNativeCalendarDispatch: (request: {
    workspaceId: string;
    accountSub: string;
    calendarId: string | null;
    sourceId?: string;
    opRevision?: number;
  }) => Promise<boolean>;
  commitNativeCalendarSync: (
    updater: (
      current: NativeCalendarWorkspaceState | undefined,
    ) => NativeCalendarWorkspaceState | undefined,
  ) => Promise<void>;
  savedSessions: StudySession[];
  legacyArchive?: LegacyArchive;
  removedOccurrences: string[];
  recurringSeries: LegacyArchive[string];
  setCalendarProjectionAnchor?: (date: string | null) => void;
  readAgendaDateSessions: (date: string) => StudySession[];
  readPlanCalendarOccupancy: (date: string) => PlanCalendarOccupancy[];
  setSeriesEnd: (target: LegacyArchive[string][number], endDate: string) => boolean;
  removePlannerBlock: (session: StudySession, scope: Scope, epoch: number, snapshot: string) => boolean;
  updateRecurringSeries?: (id: number, title: string, startHour: number, durationHours: number, fields?: Pick<StudySession, 'blockType' | 'countsTowardStudy' | 'alarms'>, subjectId?: string, weekdays?: number[], from?: string, details?: Pick<StudySession, "notes" | "location">, endDate?: string) => void;
  restoreSiteBackup?: (next:WorkspaceSnapshot)=>Promise<void>;
  wipeData?: (sections: WipeSection[]) => Promise<void>;
  importLegacyBackup?: () => Promise<void>;
  localRecovery?: LocalRecoveryControls;
  portableBackup?: PortableBackupControls;
  getBackupWorkspaceState: () => { snapshot: WorkspaceSnapshot; revision: number };
  restoreWorkspaceFromBackup: (
    payload: SanitizedBackupWorkspace, guard: DriveRestoreGuard, verifyConnection?: () => Promise<void>,
  ) => Promise<void>;
  legacyCalendar: boolean;
  demo: boolean;
  cardReviews: Record<string, number>;
  exportWorkspace: () => void;
  loadDemoData: () => void;
  // Navigation & Shell
  route: NavRoute;
  desktopSession?: WorkspacePersistence['desktopSession'];
  leaveDesktop?: () => Promise<void>;
  setRoute: (r: NavRoute) => void;
  taskDueView: { scope: TaskScope; subjectId?: string; taskId?: string } | null;
  setTaskDueView: (view: { scope: TaskScope; subjectId?: string; taskId?: string } | null) => void;
  studyResourceToOpen: { route: 'flashcards' | 'practice'; id: string } | null;
  setStudyResourceToOpen: (target: { route: 'flashcards' | 'practice'; id: string } | null) => void;
  chapterToOpen: string | null;
  setChapterToOpen: (id: string | null) => void;
  selectedSubjectId: string | null;
  setSelectedSubjectId: (id: string | null) => void;
  selectedNoteId: string;
  setSelectedNoteId: (id: string) => void;
  notesSyllabusScope: SyllabusScope;
  setNotesSyllabusScope: (scope: SyllabusScope) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  mobileNavOpen: boolean;
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  topicDraft: {subjectId:string;topicId:string;title:string}|null;
  setTopicDraft: (value:AppContextValue['topicDraft'])=>void;
  cardDraftDeck:string;
  setCardDraftDeck:(id:string)=>void;
  examDraftSubject: string;
  setExamDraftSubject: (id: string) => void;
  activeModal: ActiveModalType;
  setActiveModal: (m: ActiveModalType) => void;

  // Theme & Density
  theme: ThemeId;
  setTheme: (t: ThemeId) => void;
  accentColor: string;
  setAccentColor: (hex: string) => void;
  density: DensityMode;
  setDensity: (d: DensityMode) => void;

  // Dashboard customization
  dashboardWidgets: DashboardWidgetConfig[];
  toggleDashboardWidget: (id: DashboardWidgetConfig['id']) => void;
  moveDashboardWidget: (id: DashboardWidgetConfig['id'], dir: 'up' | 'down') => void;
  resetDashboardWidgets: () => void;

  // Core Data
  subjects: Subject[];
  appendChapters: (id: string, chapters: IncomingChapter[]) => void;
  addSubject: (s: Omit<Subject, 'id' | 'chapters'>) => void;
  editSyllabus: (id:string, change:(subject:Subject)=>Subject) => void;
  updateSubject: (subjectId: string, patch: Partial<Omit<Subject, 'id' | 'chapters'>>) => void;
  deleteSubject: (subjectId: string) => void;
  toggleArchiveSubject: (subjectId: string) => void;
  toggleArchiveChapter: (subjectId: string, chapterId: string) => void;
  addUnit: (subjectId: string, title: string) => void;
  updateUnit: (subjectId: string, unitId: string, patch: { title?: string; archived?: boolean }) => void;
  reorderUnit: (subjectId: string, unitId: string, delta: -1 | 1) => void;
  reorderChapter: (subjectId: string, chapterId: string, delta: -1 | 1) => void;
  addChapter: (subjectId: string, title: string, topicTitles?: string[], unitId?: string) => void;
  updateChapter: (subjectId: string, chapterId: string, title: string, unitId?: string) => void;
  deleteChapter: (subjectId: string, chapterId: string) => void;
  addTopic: (subjectId: string, chapterId: string, title: string, difficulty?: TopicItem['difficulty']) => void;
  deleteTopic: (subjectId: string, chapterId: string, topicId: string) => void;
  toggleTopicCompletion: (subjectId: string, chapterId: string, topicId: string) => void;
  updateTopicConfidence: (subjectId: string, chapterId: string, topicId: string, confidence: number) => void;

  tasks: TaskItem[];
  addTask: (t: Omit<TaskItem, 'id'>, quiet?: boolean) => string;
  updateLinkedMilestoneTask: (anchor:LinkedMilestoneTaskAnchor,draft:{title:string;date:string}) => Promise<LinkedMilestoneApply>;
  updateTask: (id: string, patch: Partial<TaskItem>) => void;
  deleteTasks: (ids: string[]) => void;
  commitCompletedTaskReview: (binding: ApprovedCompletedTaskReview) => Promise<CompletedTaskResult>;
  toggleTaskStatus: (id: string) => void;
  toggleSubtask: (taskId: string, subtaskId: string) => void;

  sessions: StudySession[];
  addSession: (s: Omit<StudySession, 'id' | 'linkedTaskId'>, weekdays?: number[], quiet?: boolean, endDate?: string) => string | undefined;
  beginPlannerTaskPlacement: (task: TaskItem) => TaskPlacement | undefined;
  approveFlashcardMicroReviews: (selected: readonly ReviewedMicroReview[], epoch: number) => Promise<boolean>;
  addPlannerTaskSession: (placement: TaskPlacement, fields: Pick<StudySession, 'date' | 'startHour' | 'durationHours'>
    & Partial<Pick<StudySession, 'title' | 'location' | 'alarms' | 'notes'>>) => string | undefined;
  openPlannerLinkedTask: (sessionId: string, expectedTaskId: string) => void;
  calendarEventToOpen: { id: string; date: string } | null;
  openCalendarEvent: (id: string, date: string) => void;
  clearCalendarEventToOpen: () => void;
  updateSession: (id: string, patch: Partial<Omit<StudySession, 'linkedTaskId'>>) => void;
  deleteSession: (id: string) => void;

  goals: GoalItem[];
  addGoal: (g: Omit<GoalItem, 'id'>) => void;
  createPipGoal: (g: Omit<GoalItem, 'id'>, expectedEpoch: number) => string | undefined;
  updateGoal: (id: string, patch: Partial<GoalItem>, rebaseIntent?: GoalTargetRebaseIntent) => void;
  deleteGoal: (id: string) => void;

  createFolder: (name: string, subjectId?: string, unitId?: string) => string;
  renameFolder: (id: string, name: string) => void;
  folders: NoteFolder[];
  notes: NoteItem[];
  deleteNote: (id: string) => void;
  updateNote: (id: string, patch: Partial<NoteItem>) => void;
  createNote: (
    subjectId: string,
    folderId: string,
    draft?: Partial<Pick<NoteItem, 'title' | 'content' | 'attachments' | 'pdf' | 'originalFont' | 'fontMode' | 'tags' | 'syllabusLinks'>>
  ) => string;

  decks: FlashcardDeck[];
  updateDeckLinks: (id: string, subjectId: string, links: FlashcardDeck['syllabusLinks']) => void;
  addDeck: (deck: Omit<FlashcardDeck, 'id' | 'lastReviewed' | 'retentionRate'>) => string;
  deleteDeck: (id: string) => void;
  deleteFlashcard: (id: string) => void;
  flashcards: FlashcardItem[];
  addFlashcard: (card: Omit<FlashcardItem, 'id' | 'intervalDays' | 'easeFactor' | 'dueToday' | 'mastery'>) => void;
  importFlashcardsBulk: (deckId: string, cards: Array<{ front: string; back: string; hint?: string }>) => number;
  undoReview: (epoch: number | undefined) => boolean;
  reviewFlashcard: (card: FlashcardItem, rating: ReviewRating, epoch: number | undefined) => boolean;

  exams: ExamItem[];
  updateExam: (id: string, patch: Partial<Omit<ExamItem, 'id' | 'mockHistory'>>) => void;
  deleteExam: (id: string) => void;
  addExam: (exam: Omit<ExamItem, 'id' | 'mockHistory'>) => void;

  quizzes: PracticeQuiz[];
  updateQuizLinks: (id: string, subjectId: string, links: PracticeQuiz['syllabusLinks']) => void;
  addQuiz: (quiz:PracticeQuiz) => void;
  deleteQuiz: (id: string) => void;
  updateQuizQuestionExplanation: (quizId: string, questionId: string, explanation: string) => void;
  saveTestDraft: (quizId:string,draft:PracticeQuiz['draft'])=>void;
  recordQuizScore: (quizId: string, attempt: PracticeAttempt) => void;

  studyLabLaunch: StudyLabLaunchState | null;
  openStudyLab: (launch?: Partial<StudyLabLaunchState>) => void;
  clearStudyLabLaunch: () => void;

  focusTimer: FocusTimerState;
  focusClock: { at: number; timer: FocusTimerState };
  applyPhoneFocusAction: (command: PhoneFocusAction) => void;
  canCommitPhoneFocusSwitch: boolean;
  phoneFocusSwitchAuthority: string | undefined;
  companionSwitchReceipts: readonly CompanionSwitchReceipt[];
  commitPhoneFocusSwitch: (request: unknown, expiresAtMs?: number, authorizeDispatch?: () => Promise<boolean>) => Promise<CompanionSwitchCommitResult['status']>;

  setFocusMode: (mode: FocusTimerState['mode'], customMinutes?: number) => void;
  customDurationMinutes: number | undefined;
  setFocusDuration: (hours: number, minutes: number, mode?: 'Countdown' | 'Custom') => void;
  useCurrentSessionRemainder: () => void;
  startPlannerFocus: (eventId: string) => PlannerFocusStartResult;
  getPipFocusTimerEpoch: () => number;
  isCompanionFocusTimerSettled: () => boolean;
  startPipFocusTimer: (start: PipFocusStart, binding: PipFocusBinding) => number | undefined;
  startCurrentSessionFocus: () => void;
  toggleFocusRunning: () => void;
  takeFocusBreak: (breakMinutes?: number) => void;
  endFocusBreak: () => void;
  resetFocusTimer: () => void;
  setFocusContext: (subjectId: string, taskTitle: string, calendarSessionId?: string, taskId?: string) => void;
  setMiniTimerVisible: (visible: boolean) => void;
  focusOverlayOpen: boolean;
  setFocusOverlayOpen: (open: boolean) => void;
  overlayRequest: { key: string; choice: 'auto' | 'hide' | 'show'; expanded?: boolean };
  focusOverlayDismissed: boolean;
  openFocusOverlay: (expanded?: boolean) => Promise<void>;
  hideFocusOverlay: () => Promise<void>;
  triggerCompleteFocusSession: () => void;
  submitFocusCompletion: (rating: number, handoff?:boolean) => void;
  takePhoneHandoff:(id:string)=>void;
  dismissFocusCompletion: () => void;
  pendingSessionPrompt: PendingSessionPrompt | null;
  switchToPendingSession: () => void;
  dismissPendingSessionPrompt: () => void;
  focusHistory: FocusHistoryItem[];
  xpPoints: number;

  notifications: NotificationItem[];
  addPipNotification: (item: NotificationItem) => void;
  markAllNotificationsRead: () => void;
  snoozeReminder: (id:string, until:number) => void;
  deliverReminder: (item:NotificationItem) => void;
  markNotificationRead: (id: string) => void;

  companionOutreachLedger: CompanionOutreachLedger;
  updateCompanionOutreachLedger: (
    updater: (prev: CompanionOutreachLedger) => CompanionOutreachLedger,
  ) => void;
  companionFollowUps: CompanionFollowUp[];
  addCompanionFollowUp: (item: CompanionFollowUp) => void;
  updateCompanionFollowUp: (id: string, patch: Partial<CompanionFollowUp>) => void;
  cancelCompanionFollowUp: (id: string) => void;

  preferences: UserPreferences;
  updatePreferences: (patch: Partial<UserPreferences>) => void;

  toasts: ToastMessage[];
  pushToast: (text: string, replaceKey?: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(79, 70, 229, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}



function isExactDesktopWriter(
  writer: WorkspacePersistence['writer'] | undefined,
): writer is ExactDesktopWorkspaceWriter {
  return Boolean(
    writer &&
      writer.exactDurableCas === true &&
      typeof writer.hasPending === 'function' &&
      typeof writer.isBusy === 'function' &&
      typeof writer.getRevision === 'function' &&
      typeof writer.inspect === 'function' &&
      typeof writer.saveExact === 'function' &&
      typeof writer.adoptCommittedRevision === 'function',
  );
}

function snapshotsMatchCommittedA04Note(
  current: WorkspaceSnapshot,
  base: WorkspaceSnapshot,
  next: WorkspaceSnapshot,
  noteId: string,
  operationId: string,
): boolean {
  const nonNoteKeys: Array<keyof WorkspaceSnapshot> = [
    'pipRecovery',
    'legacyArchive',
    'rewardLedger', 'achievements', 'sampleWorkspace',
    'cardReviews',
    'focusClock',
    'removedOccurrences',
    'previousWorkspace',
    'theme',
    'accentColor',
    'density',
    'dashboardWidgets',
    'subjects',
    'tasks',
    'sessions',
    'goals',
    'folders',
    'decks',
    'flashcards',
    'exams',
    'quizzes',
    'focusHistory',
    'challenges',
    'xpPoints',
    'notifications',
    'companionOutreachLedger',
    'companionFollowUps',
    'nativeCalendarSync',
    'preferences',
  ];
  for (const key of nonNoteKeys) {
    if (!Object.is(current[key], base[key])) return false;
  }
  if (
    current.notes.length !== next.notes.length ||
    current.notes[0]?.id !== noteId ||
    !Object.is(current.notes[0], next.notes[0])
  ) {
    return false;
  }
  for (let i = 0; i < base.notes.length; i++) {
    if (!Object.is(current.notes[i + 1], base.notes[i])) return false;
  }
  const currentReceipts = current.pipWriteReceipts ?? {};
  const nextReceipts = next.pipWriteReceipts ?? {};
  const currentKeys = Object.keys(currentReceipts);
  const nextKeys = Object.keys(nextReceipts);
  if (currentKeys.length !== nextKeys.length) return false;
  for (const key of nextKeys) {
    if (!Object.is(currentReceipts[key], nextReceipts[key])) return false;
  }
  return Object.is(currentReceipts[operationId], nextReceipts[operationId]);
}

function makeGoalRow(g: Omit<GoalItem, 'id'>): GoalItem {
  const nowIso = new Date().toISOString();
  return {
    ...g,
    id: `g-${crypto.randomUUID()}`,
    createdAt: g.createdAt ?? nowIso,
    ...(g.target > 0 && g.current >= g.target ? { completedAt: g.completedAt ?? nowIso } : {}),
  };
}

// Reviewed links cannot overtake goal/task/subject edits previously issued to
// a lower-priority React lane. Ordinary writes keep their existing scheduling.
function useTrackedLinkRows<T>(seed: T[] | (() => T[])) {
  const [rows,setRows]=useState<T[]>(seed);
  const [settled,setSettled]=useState(0);
  const issued=useRef(0);
  const latestSettled=useRef(settled);
  latestSettled.current=settled;
  const write=useCallback<React.Dispatch<React.SetStateAction<T[]>>>(change=>{
    issued.current++;
    setRows(change);
    setSettled(value=>value+1);
  },[]);
  const pending=useCallback(()=>issued.current!==latestSettled.current,[]);
  return [rows,write,pending] as const;
}

export const AppProvider: React.FC<{ children: React.ReactNode; workspace?: WorkspacePersistence; demo?: boolean; browserUserId?: string }> = ({ children, workspace, demo = false, browserUserId }) => {
  const initial = workspace?.initial;
  const publisher = workspace?.desktopSession?.publisher;
  const reviewedFixture = !demo && !browserUserId ? workspace?.reviewedNoteFixtureTransport : undefined;
  const restoreBrowserWorkspace = reviewedFixture ? undefined : workspace?.writer.restoreBrowserWorkspace;
  const [previousWorkspace, setPreviousWorkspace] = useState(initial?.previousWorkspace);
  const [pipRecovery, setPipRecovery] = useState(initial?.pipRecovery);
  const [pipWriteReceipts, setPipWriteReceipts] = useState(initial?.pipWriteReceipts ?? {});
  const recordPipWriteReceipt = useCallback((key: string, receipt: PipWriteReceipt) => {
    setPipWriteReceipts(previous => ({ ...previous, [key]: receipt }));
  }, []);
  const desktop = !!workspace && !browserUserId;
  const browserScope = demo ? 'demo' : browserUserId ? `account.${browserUserId}` : undefined;
  const outreachKey = `studyflow.companion.ledger.v1.${browserScope}`;
  const followUpsKey = `studyflow.companion.followups.v1.${browserScope}`;
  const [taskDueView, setTaskDueView] = useState<{ scope: TaskScope; subjectId?: string; taskId?: string } | null>(null);
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [calendarEventToOpen, setCalendarEventToOpen] = useState<{ id: string; date: string } | null>(null);
  const clearCalendarEventToOpen = useCallback(() => setCalendarEventToOpen(null), []);
  const [studyResourceToOpen, setStudyResourceToOpen] = useState<AppContextValue['studyResourceToOpen']>(null);
  const [chapterToOpen, setChapterToOpen] = useState<string | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string>(() => (initial?.notes ?? (!demo ? [] : INITIAL_NOTES))[0]?.id ?? '');
  const [notesSyllabusScope, setNotesSyllabusScope] = useState<SyllabusScope>({subjectId: ''});
  useEffect(() => { if (route !== 'notes') setNotesSyllabusScope({subjectId: ''}); }, [route]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [topicDraft,setTopicDraft]=useState<AppContextValue['topicDraft']>(null);
  const [cardDraftDeck,setCardDraftDeck]=useState('');
  const [examDraftSubject, setExamDraftSubject] = useState('');
  const [activeModal, setActiveModal] = useState<ActiveModalType>(null);
  const [studyLabLaunch, setStudyLabLaunch] = useState<StudyLabLaunchState | null>(null);

  const [theme, setTheme] = useState<ThemeId>(initial?.theme ?? 'light');
  const [accentColor, setAccentColor] = useState<string>(initial?.accentColor ?? '#4F46E5');
  const [density, setDensity] = useState<DensityMode>(initial?.density ?? 'compact');

  const workspaceCaps = resolveWorkspaceCapabilities({
    capabilities: workspace?.capabilities,
    offlineAchievements: workspace?.offlineAchievements,
  });
  const [dashboardWidgets, setDashboardWidgets] = useState<DashboardWidgetConfig[]>(initial?.dashboardWidgets ?? INITIAL_DASHBOARD_WIDGETS);
  const [subjects, setSubjects, subjectLinkWritesPending] = useTrackedLinkRows<Subject>(() =>
    hydrateWorkspaceSubjects(initial?.subjects ?? (!demo ? [] : INITIAL_SUBJECTS)).map(normalizeSyllabus),
  );
  const [tasks, setTasks, taskLinkWritesPending] = useTrackedLinkRows<TaskItem>(initial?.tasks ?? (!demo ? [] : INITIAL_TASKS));
  const tasksRef = useRef<TaskItem[]>(tasks);
  tasksRef.current = tasks;
  const [savedSessions, setSavedSessions] = useState<StudySession[]>(initial?.sessions ?? (!demo ? [] : INITIAL_SESSIONS));
  const issuedCalendarWrites = useRef(0);
  const [settledCalendarWrites, settleCalendarWrite] = useState(0);
  const latestSettledCalendarWrites = useRef(settledCalendarWrites);
  latestSettledCalendarWrites.current = settledCalendarWrites;
  // Keep ordinary changes in their original React lanes. An approval must not
  // overtake an earlier, not yet rendered change to the calendar projection.
  const markCalendarWrite = useCallback(() => {
    issuedCalendarWrites.current++;
    settleCalendarWrite(count => count + 1);
  }, []);
  const setSessions = useCallback<typeof setSavedSessions>(update => {
    setSavedSessions(update);
    markCalendarWrite();
  }, [markCalendarWrite]);
  const [goals, setGoals, goalLinkWritesPending] = useTrackedLinkRows<GoalItem>(initial?.goals ?? (!demo ? [] : INITIAL_GOALS));
  const issuedGoalIdentityWrites = useRef(0);
  const [settledGoalIdentityWrites, settleGoalIdentityWrite] = useState(0);
  // A previously dispatched rename/create can still be in a lower-priority lane.
  // Keep ordinary edits in their original lane; only Pip's unique-name admission checks this frontier.
  const writeGoalIdentity = useCallback((update: React.SetStateAction<GoalItem[]>) => {
    issuedGoalIdentityWrites.current++;
    setGoals(update);
    settleGoalIdentityWrite(count => count + 1);
  }, []);
  const [folders, setFolders] = useState<NoteFolder[]>(initial?.folders ?? (!demo ? [{ id: 'notes', name: 'Notes' }] : INITIAL_FOLDERS));
  const [notes, setNotes] = useState<NoteItem[]>(initial?.notes ?? (!demo ? [] : INITIAL_NOTES));
  const [decks, setDecks] = useState<FlashcardDeck[]>(initial?.decks ?? (!demo ? [{ id: 'review', title: 'General Review', subjectId: '', description: '', lastReviewed: '', retentionRate: 0 }] : INITIAL_DECKS));
  // A rating publishes the SRS update and its daily tally in one snapshot.
  const [flashcardReview, setFlashcardReview] = useState<FlashcardReviewData & { settled: number }>(() => ({
    cards: initial?.flashcards ?? (!demo ? [] : INITIAL_FLASHCARDS),
    history: initial?.cardReviews ?? (!demo ? {} : INITIAL_CARD_REVIEWS),
    settled: 0,
  }));
  const { cards: storedFlashcards, history: cardReviews } = flashcardReview;
  const latestFlashcardReview = useRef(flashcardReview);
  latestFlashcardReview.current = flashcardReview;
  const issuedFlashcardUpdates = useRef(0);
  const dispatchFlashcardUpdate = useCallback((apply: (current: typeof flashcardReview) => FlashcardReviewData) => {
    issuedFlashcardUpdates.current++;
    setFlashcardReview(current => ({ ...apply(current), settled: current.settled + 1 }));
  }, []);
  const setFlashcards = useCallback((action: React.SetStateAction<FlashcardItem[]>) => {
    dispatchFlashcardUpdate(current => ({
      ...current, cards: typeof action === 'function' ? action(current.cards) : action,
    }));
  }, [dispatchFlashcardUpdate]);
  const setCardReviews = useCallback((history: Record<string, number>) => {
    dispatchFlashcardUpdate(current => ({ ...current, history }));
  }, [dispatchFlashcardUpdate]);
  const [exams, setExams] = useState<ExamItem[]>(()=> (initial?.exams ?? (!demo ? [] : INITIAL_EXAMS)).map(exam=>
    exam.id==='ex-1795616278426' && !exam.subjectIds && exam.syllabusTopics?.length===2 &&
    exam.syllabusTopics[0]==='Core Lectures' && exam.syllabusTopics[1]==='Problem Sets'
      ? {...exam,syllabusTopics:[]} : exam));
  const [quizzes, setQuizzes] = useState<PracticeQuiz[]>(initial?.quizzes ?? (!demo ? [] : INITIAL_QUIZZES));
  const [achievements, setAchievements] = useState(initial?.achievements);
  const [committedAwards, setCommittedAwards] = useState(initial?.achievements);
  const [sampleWorkspace, setSampleWorkspace] = useState(initial?.sampleWorkspace);
  const [rewardLedger, setRewardLedger] = useState<RewardLedger>(initial?.rewardLedger ?? (!demo ? {} : INITIAL_REWARD_LEDGER));
  const [challenges, setChallenges] = useState<ChallengeItem[]>(initial?.challenges ?? (!demo ? [] : INITIAL_CHALLENGES));
  const [notifications, setNotifications] = useState<NotificationItem[]>(initial?.notifications ?? (!demo ? [] : INITIAL_NOTIFICATIONS));
  const [companionOutreachLedger, setCompanionOutreachLedger] = useState<CompanionOutreachLedger>(() => {
    if (initial?.companionOutreachLedger) return normalizeOutreachLedger(initial.companionOutreachLedger);
    if (!desktop) {
      try {
        const raw = browserScope ? localStorage.getItem(outreachKey) : null;
        if (raw) return normalizeOutreachLedger(JSON.parse(raw));
      } catch { /* ignore */ }
    }
    return createEmptyOutreachLedger();
  });
  const [companionFollowUps, setCompanionFollowUps] = useState<CompanionFollowUp[]>(() => {
    if (initial?.companionFollowUps) return normalizeCompanionFollowUps(initial.companionFollowUps);
    if (!desktop) {
      try {
        const raw = browserScope ? localStorage.getItem(followUpsKey) : null;
        if (raw) return normalizeCompanionFollowUps(JSON.parse(raw));
      } catch { /* ignore */ }
    }
    return [];
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    if (desktop) return;
    try {
      if (browserScope) localStorage.setItem(outreachKey, JSON.stringify(companionOutreachLedger));
    } catch { /* ignore */ }
  }, [desktop, browserScope, outreachKey, companionOutreachLedger]);

  useEffect(() => {
    if (desktop) return;
    try {
      if (browserScope) localStorage.setItem(followUpsKey, JSON.stringify(companionFollowUps));
    } catch { /* ignore */ }
  }, [desktop, browserScope, followUpsKey, companionFollowUps]);

  const updateCompanionOutreachLedger = useCallback(
    (updater: (prev: CompanionOutreachLedger) => CompanionOutreachLedger) => {
      setCompanionOutreachLedger((prev) => normalizeOutreachLedger(updater(prev)));
    },
    [],
  );

  const addCompanionFollowUp = useCallback((item: CompanionFollowUp) => {
    setCompanionFollowUps((prev) =>
      normalizeCompanionFollowUps([...prev.filter((existing) => existing.id !== item.id), item]),
    );
  }, []);

  const updateCompanionFollowUp = useCallback((id: string, patch: Partial<CompanionFollowUp>) => {
    setCompanionFollowUps((prev) =>
      normalizeCompanionFollowUps(prev.map((item) => (item.id === id ? { ...item, ...patch } : item))),
    );
  }, []);

  const cancelCompanionFollowUp = useCallback((id: string) => {
    setCompanionFollowUps((prev) =>
      normalizeCompanionFollowUps(
        prev.map((item) => (item.id === id ? { ...item, status: 'cancelled' as const } : item)),
      ),
    );
  }, []);

  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    const saved = initial?.preferences;
    if (saved) return { ...saved, ...savedDurations(saved) };
    return {
      onboarding: desktop ? 'open' : undefined,
      name: 'Student',
      email: '',
      major: '',
      ...defaultDurations,
      breaksEnabled: true,
      autoStartBreaks: false,
      ambientSound: 'None',
      desktopNotifications: true,
      examReminders: true,
      weeklyDigest: true,
      reducedMotion: false,
      highContrastText: false,
      showFocusStreak: true,
      localBackupAuto: true,
    };
  });

  const studyResetRequests = useRef(0);
  const studyResetWriting = useRef(false);
  const localReplacementWriting = useRef(false);
  const localReplacementRequests = useRef(0);
  const showStudyResetFocusBlock = useRef<() => void>(() => {});
  // The ordinary writer observes each committed React snapshot. A rated
  // completion must never expose a consumed timer ahead of its log and XP.
  const issuedFocusTimerDispatch = useRef(0);
  const phoneSwitchWrite = useRef(false);
  const focusTickAnchor = useRef(0);
  const companionStartedAt = useRef<number | undefined>(undefined);

  const [{ timer: focusTimer, focusHistory, xpPoints, timerOrder, companionSwitchReceipts }, setFocusLedger] = useState<{
    timer: FocusTimerState;
    focusHistory: FocusHistoryItem[];
    xpPoints: number;
    timerOrder: FocusTimerDispatchOrder;
    companionSwitchReceipts: CompanionSwitchReceipt[];
  }>(() => ({
    timerOrder: { through: 0, ahead: [] },
    companionSwitchReceipts: initial?.companionSwitchReceipts?.slice(-32) ?? [],
    focusHistory: initial?.focusHistory ?? (!demo ? [] : INITIAL_FOCUS_HISTORY),
    xpPoints: initial?.xpPoints ?? (!demo ? 0 : INITIAL_XP_POINTS),
    timer: resumeForReview(initial?.focusClock, Date.now()) ?? syncIdlePomodoro(hydrateFocusClock(initial?.focusClock, {
      subjectId: subjects[0]?.id ?? '',
      taskTitle: !demo ? '' : (INITIAL_TASKS[0]?.title ?? ''),
      desktop,
      pomodoroFocusMin: preferences.pomodoroFocusMin,
      interruptedFocusRecovery: workspaceCaps.interruptedFocusRecovery && !(desktop && pairedFocus()),
    }), preferences.pomodoroFocusMin),
  }));
  const latestFocusTimerOrder = useRef(timerOrder);
  latestFocusTimerOrder.current = timerOrder;
  const setFocusHistory = useCallback((action: React.SetStateAction<FocusHistoryItem[]>) => {
    setFocusLedger(current => {
      const next = typeof action === 'function' ? action(current.focusHistory) : action;
      return current.focusHistory === next ? current : { ...current, focusHistory: next };
    });
  }, []);
  const setXpPoints = useCallback((action: React.SetStateAction<number>) => {
    setFocusLedger(current => {
      const next = typeof action === 'function' ? action(current.xpPoints) : action;
      return Object.is(current.xpPoints, next) ? current : { ...current, xpPoints: next };
    });
  }, []);
  const setUnfencedFocusTimer = useCallback((action: React.SetStateAction<FocusTimerState>) => {
    const sequence = ++issuedFocusTimerDispatch.current;
    setFocusLedger(current => {
      const next = typeof action === 'function' ? action(current.timer) : action;
      return { ...current, timer: next, timerOrder: settleFocusTimerDispatch(current.timerOrder, sequence) };
    });
  }, []);

  const pipFocusTimerEpoch = useRef(0);
  const setFocusTimer = useCallback((action: React.SetStateAction<FocusTimerState>) => {
    if (phoneSwitchWrite.current) return;
    // A Study Data reset can already be on its way to native storage. Do not
    // let a late Start/Resume replace the idle clock that reset just checked.
    if (studyResetWriting.current || localReplacementWriting.current) {
      showStudyResetFocusBlock.current();
      return;
    }
    // A lower-priority React update may not have reached current state yet.
    // Pip's stale check must observe the dispatch, not just the rendered clock.
    pipFocusTimerEpoch.current++;
    const apply = () => setUnfencedFocusTimer(current => {
      if (studyResetWriting.current || localReplacementWriting.current || phoneSwitchWrite.current) return current;
      const next = typeof action === 'function' ? action(current) : action;
      if (next===current || !desktop) return next;
      if (current.runId && !next.runId && !next.startedAtMs)
        return {...next,discardedRun:current.runId};
      if (next.runId && next.runId===current.runId &&
          (current.running!==next.running || current.phase!==next.phase))
        return {...next,liveVersion:(current.liveVersion??0)+1};
      return next;
    });
    // While a reset waits for earlier I/O, publish new Focus commands before
    // its asynchronous write admission can overtake React's default lane.
    if (studyResetRequests.current > 0 || localReplacementRequests.current > 0) flushSync(apply);
    else apply();
  }, []);

  const [removedOccurrences, setSavedOccurrences] = useState(initial?.removedOccurrences ?? []);
  const [archive, setSavedArchive] = useState(initial?.legacyArchive);
  const [nativeCalendarSync, setNativeCalendarSync] = useState<NativeCalendarWorkspaceState | undefined>(
    () => (initial?.nativeCalendarSync ? normalizeNativeCalendarWorkspaceState(initial.nativeCalendarSync) : workspace?.desktopSession?.newQueue),
  );
  const setRemovedOccurrences = useCallback<typeof setSavedOccurrences>(update => {
    setSavedOccurrences(update);
    markCalendarWrite();
  }, [markCalendarWrite]);
  const setArchive = useCallback<typeof setSavedArchive>(update => {
    setSavedArchive(update);
    markCalendarWrite();
  }, [markCalendarWrite]);
  const [calendarDay, setCalendarDay] = useState(() => localDay());
  const [calendarProjectionAnchor, setCalendarProjectionAnchor] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => setCalendarDay(localDay()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const sessions = useMemo(() => {
    if (!archive) return savedSessions;
    const dates = calendarProjectionDates(calendarDay, calendarProjectionAnchor ?? calendarDay);
    const overridden = new Set([...savedSessions.map(item => item.id), ...removedOccurrences]);
    return [...savedSessions, ...legacyOccurrences(archive, dates).filter(item => !overridden.has(item.id))];
  }, [archive, calendarDay, calendarProjectionAnchor, removedOccurrences, savedSessions]);

  // A display choice is scoped to this workspace's current run. A legacy run
  // without a stable ID can be dismissed in memory, never by guessing on restore.
  const activeOverlayRun = hasOverlaySession(focusTimer);
  const stableRun = activeOverlayRun ? focusTimer.mobileRunId || focusTimer.runId : undefined;
  const overlayKey = activeOverlayRun ? stableRun || `legacy:${focusTimer.startedAtMs ?? 'active'}` : 'idle';
  const [overlayIntent, setOverlayIntent] = useState<AppContextValue['overlayRequest']>(() => ({
    key: overlayKey,
    choice: stableRun && initial?.focusClock?.dismissedOverlayRunId === stableRun ? 'hide' : 'auto',
  }));
  const overlayRequest = useMemo<AppContextValue['overlayRequest']>(() => overlayIntent.key === overlayKey
    ? overlayIntent : { key: overlayKey, choice: 'auto' }, [overlayIntent, overlayKey]);
  useEffect(() => {
    if (overlayIntent.key !== overlayKey) setOverlayIntent(overlayRequest);
  }, [overlayKey, overlayIntent, overlayRequest]);
  const dismissedOverlayRunId = overlayRequest.choice === 'hide' ? stableRun : undefined;

  // Record timer commands and phase changes. The clock itself advances from the timestamp.
  const focusClock = useMemo(() => ({
    at: Date.now(), timer: focusTimer,
    ...(dismissedOverlayRunId ? { dismissedOverlayRunId } : {}),
  }), [
    dismissedOverlayRunId, focusTimer.reviewedFocusRun, focusTimer.creditedFocusRuns, focusTimer.completedRunIds, focusTimer.liveVersion, focusTimer.discardedRun, focusTimer.runId, focusTimer.taskId,
    workspaceCaps.periodicTimerCheckpoints && focusTimer.running ? Math.floor((focusTimer.phase === 'break' ? focusTimer.secondsLeft : focusTimer.elapsedSeconds) / 10) : 0,
    focusTimer.running, focusTimer.mode, focusTimer.phase, focusTimer.totalSeconds,
    focusTimer.subjectId, focusTimer.taskTitle, focusTimer.calendarSessionId, focusTimer.cycleCount, focusTimer.miniVisible,
    focusTimer.completionModalOpen, focusTimer.lastCompletedMinutes, focusTimer.startedAtMs, focusTimer.mobileRunId,
    focusTimer.pausedFocus, focusTimer.breakDurationMin, focusTimer.manualDurationOverride,
    focusTimer.running ? undefined : focusTimer.secondsLeft,
    focusTimer.running ? undefined : focusTimer.elapsedSeconds,
  ]);
  const latestPlannerFocusTimer = useRef(focusTimer);
  latestPlannerFocusTimer.current = focusTimer;
  const latestPlannerFocusSessions = useRef(sessions);
  latestPlannerFocusSessions.current = sessions;

  const flashcards = useMemo(() => storedFlashcards.map(card => card.nextReviewDate
    ? { ...card, dueToday: card.nextReviewDate <= calendarDay } : card), [storedFlashcards, calendarDay]);
  const ledgerPoints = useMemo(() => desktop ? rewardLedgerPoints(rewardLedger) : 0, [desktop, rewardLedger]);
  useEffect(() => {
    if (desktop) setRewardLedger(previous => collectRewards(previous, tasks, focusHistory, goals, cardReviews, new Date().toISOString()));
  }, [desktop, tasks, focusHistory, goals, cardReviews]);
  const snapshot = useMemo<WorkspaceSnapshot>(() => ({
    ...(achievements ? {achievements} : {}), ...(sampleWorkspace ? {sampleWorkspace} : {}),
    ...(pipRecovery ? { pipRecovery } : {}), pipWriteReceipts, focusClock, ...(companionSwitchReceipts.length ? { companionSwitchReceipts } : {}), legacyArchive: archive, previousWorkspace, removedOccurrences,
    ...(nativeCalendarSync ? { nativeCalendarSync } : {}),
    theme, accentColor, density, dashboardWidgets, subjects, tasks, sessions: savedSessions, goals, folders, notes, decks, flashcards: storedFlashcards, cardReviews, rewardLedger, exams, quizzes, focusHistory, challenges, xpPoints, notifications, companionOutreachLedger, companionFollowUps, preferences,
  }), [achievements, sampleWorkspace, pipRecovery, pipWriteReceipts, focusClock, companionSwitchReceipts, archive, previousWorkspace, removedOccurrences, nativeCalendarSync, theme, accentColor, density, dashboardWidgets, subjects, tasks, savedSessions, goals, folders, notes, decks, storedFlashcards, cardReviews, rewardLedger, exams, quizzes, focusHistory, challenges, xpPoints, notifications, companionOutreachLedger, companionFollowUps, preferences]);
  const [saveError, setSaveError] = useState('');
  const latestSnapshotRef = useRef<WorkspaceSnapshot>(snapshot);
  const localWorkspaceRevisionRef = useRef(0);
  if (latestSnapshotRef.current !== snapshot) {
    latestSnapshotRef.current = snapshot;
    localWorkspaceRevisionRef.current += 1;
  }
  const readAgendaDateSessions = useCallback((date: string) => agendaSessionsOnDate(latestSnapshotRef.current, date), []);
  const readPlanCalendarOccupancy = useCallback((date: string) => planCalendarOccupancyOnDate(latestSnapshotRef.current, date), []);
  const focusTimerRunningRef = useRef(focusTimer.running);
  focusTimerRunningRef.current = focusTimer.running;
  const savedSnapshot = useRef((workspaceCaps.offlineAchievements && !initial) || (initial?.focusClock?.timer?.running && !focusTimer.running) ? undefined : snapshot);

  const pendingSave = useRef<{ snapshot: WorkspaceSnapshot; promise: Promise<void> } | undefined>(undefined);
  const inFlightA04CommitRef = useRef<{ promise: Promise<void> } | null>(null);
  const txQueueRef = useRef(createWorkspaceTransactionQueue());
  const workspaceReplacementRef = useRef(false);
  const taskWorkspaceEpochRef = useRef(0);
  const taskWorkspaceReplacingRef = useRef(false);
  const liveFixturePort = useRef(reviewedFixture);
  liveFixturePort.current = reviewedFixture;
  const liveFixtureWorkspace = useRef(workspace);
  liveFixtureWorkspace.current = workspace;
  const liveFixtureRoute = useRef(route);
  liveFixtureRoute.current = route;
  const reviewedAttempt = useRef<{
    intent: ReviewedNoteFixtureIntent;
    draftScope: string;
    base: WorkspaceSnapshot;
    transport: ReviewedNoteFixtureTransport;
    merged: boolean;
  } | undefined>(undefined);

  const queueExclusiveWorkspaceWrite = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    return txQueueRef.current.enqueue(work);
  }, []);
  const lastAttemptedA04CommitRef = useRef<{
    operationId: string;
    noteId: string;
    noteHash: string;
    expectedRevision: number;
    canonicalSnapshotHash: string;
    note: NoteItem;
    receipt: PipWriteReceipt;
  } | null>(null);

  const exactWriter = desktop && workspace && !reviewedFixture && isExactDesktopWriter(workspace.writer) ? workspace.writer : null;
  const exactDurablePipNoteReady = Boolean(exactWriter);
  const mountedWorkspaceRef = useRef(true);
  const exactWriterRef = useRef(exactWriter);
  exactWriterRef.current = exactWriter;
  useLayoutEffect(() => {
    mountedWorkspaceRef.current = true;
    return () => { mountedWorkspaceRef.current = false; };
  }, []);

  const saveLatestOrdinaryWorkspace = useCallback(async (): Promise<void> => {
    if (!workspace) return;
    while (inFlightA04CommitRef.current) {
      await inFlightA04CommitRef.current.promise.catch(() => {});
    }
    if (workspaceReplacementRef.current || reviewedAttempt.current) return;
    const current = latestSnapshotRef.current;
    const hasQueued = Boolean(workspace.writer.hasPending?.());
    if (savedSnapshot.current === current && !hasQueued) return;
    if (pendingSave.current?.snapshot === current) return pendingSave.current.promise;
    const promise = workspace.writer.save(current).then(() => {
      savedSnapshot.current = current;
      setCommittedAwards(current.achievements);
      setSaveError('');
    }, error => {
      setSaveError(String(error));
      throw error;
    }).finally(() => {
      if (pendingSave.current?.promise === promise) pendingSave.current = undefined;
    });
    pendingSave.current = { snapshot: current, promise };
    return promise;
  }, [workspace]);

  const saveWorkspace = useCallback(async () => {
    if (!workspace) return;
    if (reviewedFixture) {
      // The disposable host never has an out-of-band ordinary save path. Do
      // not accumulate a queue of detached saves while one receipt is pending.
      if (reviewedAttempt.current) return;
      return queueExclusiveWorkspaceWrite(saveLatestOrdinaryWorkspace);
    }
    if (inFlightA04CommitRef.current) {
      return saveLatestOrdinaryWorkspace();
    }
    if (savedSnapshot.current === snapshot && !workspace.writer.hasPending?.()) return;
    return saveLatestOrdinaryWorkspace();
  }, [workspace, snapshot, saveLatestOrdinaryWorkspace, reviewedFixture, queueExclusiveWorkspaceWrite]);

  const confirmCompanionSnapshot = useCallback(() => confirmPublication(snapshot, saveWorkspace,
    () => workspace && mountedWorkspaceRef.current && liveFixtureWorkspace.current === workspace &&
      !workspace.desktopSession?.session.signal.aborted && !workspaceReplacementRef.current &&
      !taskWorkspaceReplacingRef.current && !reviewedAttempt.current ? latestSnapshotRef.current : undefined,
    () => workspace?.writer.hasPending?.() ? undefined : savedSnapshot.current,
  ), [workspace, snapshot, saveWorkspace]);

  const sameReviewedRecordOwner = (plan:Pick<CalendarMovePlan,'epoch'|'stillAuthorized'>) => Boolean(workspace) && mountedWorkspaceRef.current &&
    liveFixtureWorkspace.current === workspace && taskWorkspaceEpochRef.current === plan.epoch &&
    !taskWorkspaceReplacingRef.current && !workspaceReplacementRef.current && !reviewedAttempt.current &&
    plan.stillAuthorized();

  const applyReviewedCalendarMove: AppContextValue['applyReviewedCalendarMove'] = plan => {
    const snapshot=latestSnapshotRef.current;
    const timer=latestPlannerFocusTimer.current;
    if(!sameReviewedRecordOwner(plan) || !calendarMoveMatches(snapshot,plan,false) ||
        issuedCalendarWrites.current!==settledCalendarWrites ||
        latestFocusTimerOrder.current.through!==issuedFocusTimerDispatch.current ||
        (timer.calendarSessionId===plan.before.id && Boolean(timer.startedAtMs))) return false;
    const focusThrough=issuedFocusTimerDispatch.current;
    setSessions(previous => {
      if (!sameReviewedRecordOwner(plan) || issuedFocusTimerDispatch.current!==focusThrough ||
          !calendarMoveMatches({sessions:previous,subjects:latestSnapshotRef.current.subjects},plan,false)) return previous;
      return previous.map(row=>row.id===plan.before.id ? {...row,date:plan.after.date,
        startHour:plan.after.startHour,dayIndex:plan.after.dayIndex} : row);
    });
    return true;
  };

  const verifySavedCalendarMove: AppContextValue['verifySavedCalendarMove'] = async plan => {
    const holds = (data:WorkspaceSnapshot|undefined) => !!data && calendarMoveMatches(data,plan,true);
    const ready = () => sameReviewedRecordOwner(plan) && !workspace?.writer.hasPending?.() &&
      holds(savedSnapshot.current) && holds(latestSnapshotRef.current);
    if(!ready()) return false;
    try {
      if(exactWriter) {
        const stored=await exactWriter.inspect();
        return ready() && stored?.revision===exactWriter.getRevision() && holds(stored?.data);
      }
      const read=workspace?.writer.inspectSavedRecurringWorkspace;
      return Boolean(read && holds(await read()) && ready());
    } catch {return false;}
  };

  const sameGoalLinkOwner = (plan: GoalTaskLinkPlan) => sameReviewedRecordOwner(plan) &&
    Boolean(exactWriter || (browserUserId && workspace?.writer.inspectSavedRecurringWorkspace));
  const goalLinkWritesPendingNow = () =>
    subjectLinkWritesPending() || taskLinkWritesPending() || goalLinkWritesPending();
  const applyReviewedGoalTaskLink: AppContextValue['applyReviewedGoalTaskLink'] = plan => {
    if (!sameGoalLinkOwner(plan) || goalLinkWritesPendingNow() || !goalTaskLinkMatches(latestSnapshotRef.current,plan,false)) return false;
    setGoals(previous=>{
      if (!sameGoalLinkOwner(plan) || !goalTaskLinkMatches({...latestSnapshotRef.current,goals:previous},plan,false)) return previous;
      return previous.map(goal=>goal.id===plan.before.id ? plan.after : goal);
    });
    return true;
  };
  const verifySavedGoalTaskLink: AppContextValue['verifySavedGoalTaskLink'] = async plan => {
    const holds=(data:WorkspaceSnapshot|undefined)=>Boolean(data&&goalTaskLinkMatches(data,plan,true));
    const ready=()=>sameGoalLinkOwner(plan)&&!goalLinkWritesPendingNow()&&!workspace?.writer.hasPending?.()&&
      holds(latestSnapshotRef.current)&&holds(savedSnapshot.current);
    if (!ready()) return false;
    try {
      if (exactWriter) {
        const stored=await exactWriter.inspect();
        return ready()&&stored?.revision===exactWriter.getRevision()&&holds(stored?.data);
      }
      const read=workspace?.writer.inspectSavedRecurringWorkspace;
      return Boolean(read&&holds(await read())&&ready());
    } catch { return false; }
  };

  const verifySavedCalendarRemoval: AppContextValue['verifySavedCalendarRemoval'] = async (epoch, ids) => {
    const sameWriter = () => Boolean(workspace) && mountedWorkspaceRef.current &&
      liveFixtureWorkspace.current === workspace && taskWorkspaceEpochRef.current === epoch &&
      !taskWorkspaceReplacingRef.current && !workspaceReplacementRef.current && !reviewedAttempt.current &&
      !workspace?.writer.hasPending?.();
    const removed = (data: WorkspaceSnapshot | undefined) => Boolean(data &&
      ids.every(id => !data.sessions.some(session => session.id === id) &&
        (!id.startsWith('legacy-series-') || data.removedOccurrences?.includes(id))));
    if (!sameWriter() || !removed(savedSnapshot.current)) return false;
    try {
      if (exactWriter) {
        const stored = await exactWriter.inspect();
        return sameWriter() && stored?.revision === exactWriter.getRevision() &&
          removed(stored?.data) && removed(savedSnapshot.current);
      }
      const stored = await workspace?.writer.inspectSavedRecurringWorkspace?.();
      return sameWriter() && removed(stored) && removed(savedSnapshot.current);
    } catch {
      return false;
    }
  };

  const verifySavedTaskDate: AppContextValue['verifySavedTaskDate'] = async (expected) => {
    const sameWriter = () => Boolean(workspace) && mountedWorkspaceRef.current &&
      liveFixtureWorkspace.current === workspace && taskWorkspaceEpochRef.current === expected.epoch &&
      !workspaceReplacementRef.current && !reviewedAttempt.current &&
      !workspace?.writer.hasPending?.();
    const hasExpectedTask = (snapshot: WorkspaceSnapshot | undefined) => {
      const matches = snapshot?.tasks.filter(task => task.id === expected.taskId) ?? [];
      return matches.length === 1 && matches[0].subjectId === expected.subjectId &&
        matches[0].title === expected.title && matches[0].dueDate === expected.dueDate &&
        matches[0].dueLabel === (expected.creation && !expected.dueDate ? 'No due date' : expected.dueDate) &&
        ((expected.creation && !expected.subjectId) || Boolean(snapshot?.subjects.some(subject => subject.id === expected.subjectId && !subject.archived)));
    };
    // A fulfilled ordinary save can also mean deferred. Check its acknowledged snapshot,
    // not the optimistic AppProvider state; use the existing fresh SQLite read when available.
    if (!sameWriter() || !hasExpectedTask(savedSnapshot.current)) return false;
    if (!exactWriter) return true;
    try {
      const persisted = await exactWriter.inspect();
      return sameWriter() && persisted?.revision === exactWriter.getRevision() &&
        hasExpectedTask(persisted?.data) && hasExpectedTask(savedSnapshot.current);
    } catch {
      // A failed readback does not prove the write failed; do not claim either outcome.
      return false;
    }
  };

  const commitRecurringSubject = async (binding: SeriesSubjectApproved): Promise<SeriesSubjectCommit> => {
    const stillOwnsWriter = () => Boolean(workspace && (exactWriter || (browserUserId && workspace.writer.inspectSavedRecurringWorkspace))) &&
      mountedWorkspaceRef.current && liveFixtureWorkspace.current === workspace &&
      taskWorkspaceEpochRef.current === binding.epoch && !taskWorkspaceReplacingRef.current &&
      !workspaceReplacementRef.current && !reviewedAttempt.current && binding.stillAuthorized();
    const currentWorkspace = () => ({
      recurringSeries:latestSnapshotRef.current.legacyArchive?.recurring_events ?? [],
      legacyArchive:latestSnapshotRef.current.legacyArchive, subjects:latestSnapshotRef.current.subjects,
      savedSessions:latestSnapshotRef.current.sessions, sessions:latestPlannerFocusSessions.current,
    });
    if (!stillOwnsWriter() || !seriesSubjectBaselineMatches(currentWorkspace(), binding)) return 'unavailable';
    const updated = patchSeriesSubjectRow(binding);
    const expectedHash = canonicalJsonSha256(updated);
    const hasExpected = (data: WorkspaceSnapshot | undefined) => {
      const rows = data?.legacyArchive?.recurring_events.filter(row => row.id === binding.seriesId) ?? [];
      const subject = data?.subjects.filter(row => row.id === binding.toSubjectId) ?? [];
      return rows.length === 1 && canonicalJsonSha256(rows[0]) === expectedHash &&
        subject.length === 1 && !subject[0].archived && subject[0].name === binding.toSubjectLabel;
    };
    flushSync(() => {
      setArchive(previous => {
        if (!previous || !stillOwnsWriter()) return previous;
        const hits = previous.recurring_events.filter(row => row.id === binding.seriesId);
        if (hits.length !== 1 || hits[0] !== binding.baseline) return previous;
        return { ...previous, recurring_events:previous.recurring_events.map(row => row === binding.baseline ? updated : row) };
      });
    });
    if (!hasExpected(latestSnapshotRef.current)) return 'unavailable';
    try {
      // Use the latest-state writer. The use-render saveWorkspace callback can
      // see the pre-flush snapshot and return while the changed one is pending.
      await saveLatestOrdinaryWorkspace();
      // A fulfilled ordinary save can still mean deferred or skipped. The actual
      // acknowledged snapshot must contain this whole exact series template.
      const verified = () => {
        const projection = latestPlannerFocusSessions.current.filter(row => row.id === binding.occurrenceId);
        return stillOwnsWriter() && !workspace?.writer.hasPending?.() &&
          hasExpected(savedSnapshot.current) && hasExpected(latestSnapshotRef.current) &&
          projection.length === 1 && projection[0].subjectId === binding.toSubjectId &&
          projection[0].date === binding.occurrenceDate && projection[0].startHour === binding.start &&
          projection[0].durationHours === binding.duration;
      };
      if (!verified()) return 'unverified';
      if (!exactWriter) {
        const stored = await workspace?.writer.inspectSavedRecurringWorkspace?.();
        return verified() && hasExpected(stored) ? 'saved' : 'unverified';
      }
      const stored = await exactWriter.inspect();
      return verified() && stored?.revision === exactWriter.getRevision() && hasExpected(stored?.data) ? 'saved' : 'unverified';
    } catch {
      return 'unverified';
    }
  };

  const activePipMemory = useRef<{ binding: ExplicitMemoryCommit; invalidated: boolean } | undefined>(undefined);
  const commitExplicitPipMemory = async (binding: ExplicitMemoryCommit): Promise<ExplicitMemoryOutcome> => {
    const writer = workspace?.writer;
    const browserWrite = browserUserId && !reviewedFixture && writer?.inspectSavedRecurringWorkspace
      ? writer.commitPipMemoryWorkspace : undefined;
    const nativeWriter = exactWriter?.save.trackDeferredWrites && exactWriter.save.flushOrdinary ? exactWriter : undefined;
    if (!writer || (!browserWrite && !nativeWriter) || activePipMemory.current) return 'unavailable';
    const attempt = { binding, invalidated: false };
    activePipMemory.current = attempt;
    const ownsWriter = () => mountedWorkspaceRef.current && liveFixtureWorkspace.current === workspace &&
      liveFixtureWorkspace.current?.writer === writer && taskWorkspaceEpochRef.current === binding.epoch &&
      !taskWorkspaceReplacingRef.current;
    const currentField = () => latestSnapshotRef.current.preferences.pipMemory?.[binding.field];
    const sameField = () => !attempt.invalidated && currentField() === binding.before &&
      (binding.action === 'forget' || latestSnapshotRef.current.preferences.pipMemoryEnabled !== false);
    const canWrite = () => ownsWriter() && binding.ownsAccount() && binding.ownsTurn() && sameField();
    try {
      return await queueExclusiveWorkspaceWrite(async (): Promise<ExplicitMemoryOutcome> => {
        if (!canWrite() || workspaceReplacementRef.current || reviewedAttempt.current) return 'changed';
        let finishCloseWait: (error?: Error) => void = () => {};
        if (nativeWriter) {
          const closeWait = new Promise<void>((resolve, reject) => {
            finishCloseWait = error => { if (error) reject(error); else resolve(); };
          });
          void closeWait.catch(() => {});
          nativeWriter.save.trackDeferredWrites!(closeWait);
        }
        // Ordinary autosaves are paused only while the close-aware lane owns it.
        workspaceReplacementRef.current = true;
        let uncertain = false;
        try {
          // Publish the desktop close wait before yielding to older saves. A
          // public flush opened during this drain must also see this memory op.
          if (nativeWriter) await nativeWriter.save.flushOrdinary!();
          else await writer.flush();
          if (!canWrite()) return 'changed';
          const readSaved = async () => {
            if (nativeWriter) {
              const row = await nativeWriter.inspect();
              return { data: row?.data, revision: row?.revision ?? 0 };
            }
            return { data: await writer.inspectSavedRecurringWorkspace!(), revision: undefined };
          };
          const starting = await readSaved();
          if (!canWrite() || (nativeWriter && starting.revision !== nativeWriter.getRevision())) return 'changed';
          if (starting.data?.preferences.pipMemory?.[binding.field] !== binding.before) return 'changed';
          if (binding.before === binding.value) return 'unchanged';
          const baseline = starting.data ?? latestSnapshotRef.current;
          const intended: WorkspaceSnapshot = {
            ...baseline,
            preferences: { ...baseline.preferences, pipMemory: patchMemoryField(baseline.preferences.pipMemory, binding.field, binding.value) },
          };
          const authorizedBuild = () => {
            if (!canWrite()) throw new Error('The memory proposal is no longer current.');
            return intended;
          };
          if (!canWrite()) return 'changed';
          // Once dispatched, do not let an unrelated ordinary save overwrite a
          // possible commit until the stored account row is checked.
          uncertain = true;
          try {
            if (browserWrite) await browserWrite(authorizedBuild, authorizedBuild);
            else await nativeWriter!.saveExact(authorizedBuild());
          } catch { /* Neither a rejection nor an ACK alone settles this write. */ }
          if (!ownsWriter()) return 'changed';

          const actual = await readSaved();
          if (!ownsWriter()) return 'changed';
          const hash = (data: WorkspaceSnapshot | undefined) => data && canonicalJsonSha256(data);
          if (hash(actual.data) === hash(starting.data) && actual.revision === starting.revision) {
            uncertain = false;
            return canWrite() ? 'unverified' : 'changed';
          }
          let acknowledged = hash(actual.data) === hash(intended);
          if (acknowledged && nativeWriter) {
            const committed = starting.revision! + 1;
            acknowledged = actual.revision === committed && (nativeWriter.getRevision() === committed ||
              nativeWriter.adoptCommittedRevision(starting.revision!, committed));
          }
          if (!acknowledged || !binding.ownsAccount()) return 'unverified';

          // If a later edit changed this very field, preserve it. Otherwise
          // publish only the verified field, never the older whole snapshot.
          const mayAdopt = sameField();
          if (mayAdopt) flushSync(() => setPreferences(previous =>
            !attempt.invalidated && previous.pipMemory?.[binding.field] === binding.before
              ? { ...previous, pipMemory: patchMemoryField(previous.pipMemory, binding.field, binding.value) }
              : previous));
          const adopted = mayAdopt && !attempt.invalidated && currentField() === binding.value;
          const after = latestSnapshotRef.current;
          savedSnapshot.current = canonicalJsonSha256(after) === canonicalJsonSha256(intended) ? after : intended;
          uncertain = false;
          setSaveError('');
          return adopted && binding.ownsTurn() ? 'saved' : 'changed';
        } catch {
          return 'unverified';
        } finally {
          if (!ownsWriter()) {
            finishCloseWait(new Error('The active workspace changed during the memory write.'));
          } else {
            workspaceReplacementRef.current = uncertain;
            if (uncertain) {
              const message = 'The memory change could not be verified. Preserve any unsaved edits before reloading this workspace.';
              setSaveError(message);
              finishCloseWait(new Error(message));
            } else if (nativeWriter) {
              try {
                // Ordinary save(data) bypasses the token. Hold close until later
                // edits accepted by the renderer have reached the real writer.
                await saveLatestOrdinaryWorkspace();
                finishCloseWait();
              } catch {
                const message = 'Later workspace edits could not be saved after the memory write.';
                finishCloseWait(new Error(message));
                // The native writer still retains the ordinary retry. Future
                // close requests may flush it after this request sees failure.
                nativeWriter.save.trackDeferredWrites!(Promise.resolve());
              }
            } else {
              void saveLatestOrdinaryWorkspace().catch(() => {});
            }
          }
        }
      });
    } finally {
      if (activePipMemory.current === attempt) activePipMemory.current = undefined;
    }
  };

  function autosave() {
    void saveWorkspace().catch(() => {});
  }

  // Enqueue site writes before the new UI is painted. Keep the existing
  // asynchronous save path for desktop, demo and reviewed fixtures.
  useLayoutEffect(()=>{if(browserUserId)autosave()},[browserUserId,saveWorkspace]);
  useEffect(()=>{if(!browserUserId)autosave()},[browserUserId,saveWorkspace]);

  const saveReviewedNoteFixture = useCallback((request: ReviewedNoteFixtureRequest): Promise<ReviewedNoteFixtureOutcome> => {
    // Copy plain intent synchronously: a queued turn must not read mutable props.
    const draft = Object.freeze({
      title: request.draft.title.trim(), content: request.draft.content,
      destination: Object.freeze({...request.draft.destination}),
    });
    const draftScope = Object.freeze({...request.scope});
    const draftScopeKey = canonicalJsonSha256(draftScope);
    return queueExclusiveWorkspaceWrite(async () => {
      const blocked = {status: 'blocked'} as const;
      const pending = {status: 'pending'} as const;
      const sameHost = () => mountedWorkspaceRef.current && liveFixturePort.current === reviewedFixture &&
        liveFixtureWorkspace.current === workspace;
      const current = () => sameHost() && liveFixtureRoute.current === 'notes' && request.isCurrent();
      const placement = () => verifyExplicitReviewedPdfNoteDestination(
        latestSnapshotRef.current.subjects, draftScope, draft.destination,
      );
      if (!reviewedFixture || !current() || !placement() || workspaceReplacementRef.current ||
          !draft.title || !draft.content.trim() || draft.content.includes(String.fromCharCode(0))) return blocked;

      let attempt = reviewedAttempt.current;
      if (attempt) {
        // Only original editor scope + byte-identical reviewed draft can retry.
        if (attempt.transport !== reviewedFixture || attempt.draftScope !== draftScopeKey ||
            canonicalJsonSha256(draft) !== canonicalJsonSha256(attempt.intent.draft) || !request.resume) return pending;
      } else {
        if (request.resume) return blocked;
        try {
          await saveLatestOrdinaryWorkspace();
          if (!current() || !placement() || savedSnapshot.current !== latestSnapshotRef.current) return blocked;
          const base = latestSnapshotRef.current;
          const head = await reviewedFixture.readHead();
          if (!current() || !placement() || latestSnapshotRef.current !== base ||
              head.snapshotHash !== canonicalJsonSha256(base) || !head.binding.workspaceId || head.binding.generation < 1 ||
              !Number.isSafeInteger(head.binding.generation) ||
              head.pendingOperationId || !Number.isSafeInteger(head.revision) ||
              head.revision < 1 || head.revision >= Number.MAX_SAFE_INTEGER) return blocked;
          const intent = Object.freeze({
            binding: Object.freeze({...head.binding}), revision: head.revision,
            operationId: crypto.randomUUID(), draft,
          });
          attempt = {intent, draftScope: draftScopeKey, base, transport: reviewedFixture, merged: false};
          // Guard *before* dispatch. A rejected promise is not proof of non-commit.
          reviewedAttempt.current = attempt;
          try { await reviewedFixture.submit(intent); } catch { /* Resolve ambiguity through readback. */ }
        } catch {
          return reviewedAttempt.current ? pending : blocked;
        }
      }

      const {intent, base} = attempt;
      const expected = fixtureReviewedNote(intent);
      const diskSnapshot = {...base, notes: [expected, ...base.notes]};
      const expectedHash = canonicalJsonSha256(diskSnapshot);
      try {
        if (!current()) return pending;
        const {binding, revision, operationId} = intent;
        const proof = await reviewedFixture.inspect({binding, revision, operationId});
        const head = await reviewedFixture.readHead();
        // If the ACK response was lost, a fresh verified receipt with no pending
        // write can release only an attempt we already merged locally.
        const ackRecovered = attempt.merged && !head.pendingOperationId;
        if (!current() || !placement() || !sameReviewedNoteBinding(proof.binding, binding) ||
            !sameReviewedNoteBinding(head.binding, binding) || proof.operationId !== operationId ||
            proof.revision !== revision + 1 || head.revision !== proof.revision || head.snapshotHash !== expectedHash ||
            (!ackRecovered && head.pendingOperationId !== operationId) ||
            canonicalJsonSha256(proof.note) !== canonicalJsonSha256(expected)) return pending;

        const old = latestSnapshotRef.current.notes.filter(note => note.id === expected.id);
        if (old.length > 1 || (old.length === 1 && canonicalJsonSha256(old[0]) !== canonicalJsonSha256(expected))) return pending;
        if (ackRecovered && old.length !== 1) return pending;
        if (!old.length) flushSync(() => setNotes(previous => previous.some(note => note.id === expected.id)
          ? previous : [structuredClone(proof.note), ...previous]));
        const merged = latestSnapshotRef.current.notes.filter(note => note.id === expected.id);
        if (merged.length !== 1 || canonicalJsonSha256(merged[0]) !== canonicalJsonSha256(expected) || !current()) return pending;

        // No visible receipt before exact readback AND actual React merge AND an ACK readback.
        attempt.merged = true;
        if (!ackRecovered) await reviewedFixture.acknowledge(proof);
        const acknowledged = await reviewedFixture.readHead();
        const stillMerged = latestSnapshotRef.current.notes.filter(note => note.id === expected.id);
        if (!sameHost() || !sameReviewedNoteBinding(acknowledged.binding, binding) ||
            acknowledged.pendingOperationId || acknowledged.revision !== proof.revision ||
            acknowledged.snapshotHash !== expectedHash || stillMerged.length !== 1 ||
            canonicalJsonSha256(stillMerged[0]) !== canonicalJsonSha256(expected)) return pending;

        savedSnapshot.current = canonicalJsonSha256(latestSnapshotRef.current) === canonicalJsonSha256(diskSnapshot)
          ? latestSnapshotRef.current : diskSnapshot;
        reviewedAttempt.current = undefined;
        // Any ordinary edit received while fenced remains in React and goes
        // through this same lane only after ACK; never queue a stale snapshot.
        void queueExclusiveWorkspaceWrite(saveLatestOrdinaryWorkspace).catch(() => {});
        return current() ? {status: 'saved', noteId: expected.id} : blocked;
      } catch {
        return pending;
      }
    });
  }, [workspace, reviewedFixture, queueExclusiveWorkspaceWrite, saveLatestOrdinaryWorkspace]);

  const commitDurablePipNote = useCallback(
    (input: DurablePipNoteCommitInput): Promise<DurablePipNoteCommitResult> => {
      const execute = async (): Promise<DurablePipNoteCommitResult> => {
        if (!exactWriter) return { ok: false, reason: 'not_supported' };
        const isAuthorized = () => mountedWorkspaceRef.current && exactWriterRef.current === exactWriter &&
          input.isAuthorized();
        if (!isAuthorized()) return { ok: false, reason: 'authorization_lost' };
        if (workspaceReplacementRef.current) return { ok: false, reason: 'ordinary_save_pending' };
        if (input.noteId !== computeDeterministicPdfNoteId(input.operationId)) {
          return { ok: false, reason: 'conflict', error: 'Unexpected PDF note identity.' };
        }
        // Step 1: Never occupy, clear, or drop ordinary pending/dirty workspace changes.
        // Attempt to flush ordinary changes on the ordinary lane first; if they cannot flush cleanly, fail A04 closed.
        const needsOrdinaryFlush = () =>
          exactWriter.hasPending() ||
          exactWriter.isBusy() ||
          Boolean(pendingSave.current) ||
          savedSnapshot.current !== latestSnapshotRef.current;

        if (needsOrdinaryFlush()) {
          try {
            await saveLatestOrdinaryWorkspace();
          } catch (error) {
            return { ok: false, reason: 'ordinary_save_pending', error: String(error) };
          }
          if (needsOrdinaryFlush()) {
            return { ok: false, reason: 'ordinary_save_pending' };
          }
        }

        // Step 2: Synchronous preparation with zero await gap into saveExact.
        const baseSnapshot = latestSnapshotRef.current;
        if (baseSnapshot.pipWriteReceipts?.[input.operationId]) {
          return { ok: false, reason: 'already_recorded' };
        }
        if (baseSnapshot.notes.some((note) => note.id === input.noteId)) {
          return { ok: false, reason: 'conflict', error: 'A different note already owns this PDF note ID.' };
        }

        const validated = validateLiveNoteDestination(
          baseSnapshot.subjects,
          {
            subjectId: input.subjectId,
            unitId: input.unitId,
            chapterId: input.chapterId,
          },
          input.subjectName,
        );
        if (!validated.valid) {
          return { ok: false, reason: 'destination_invalid' };
        }

        const cleanTitle = input.title.trim();
        const cleanContent = input.content.trim();
        const newNote: NoteItem = {
          id: input.noteId,
          folderId: 'notes',
          subjectId: validated.subject.id,
          syllabusLinks: validated.syllabusLinks,
          title: cleanTitle,
          updatedAt: 'Just now',
          pinned: false,
          tags: input.tags?.length ? input.tags : ['Draft'],
          content: cleanContent,
          linkedResources: [],
          attachments: [],
          pdfHighlights: [],
        };
        const computedHash = computePdfNoteContentHash({
          subjectId: newNote.subjectId,
          title: newNote.title,
          content: newNote.content,
          syllabusLinks: newNote.syllabusLinks,
        });
        if (computedHash !== input.noteHash) {
          return { ok: false, reason: 'write_failed', error: 'Note content hash mismatch.' };
        }

        const receipt: PipWriteReceipt = {
          summary: input.summary,
          link: { route: 'notes', label: 'Open note', itemId: input.noteId },
          noteHash: input.noteHash,
        };
        const nextSnapshot: WorkspaceSnapshot = {
          ...baseSnapshot,
          notes: [newNote, ...baseSnapshot.notes],
          pipWriteReceipts: {
            ...(baseSnapshot.pipWriteReceipts ?? {}),
            [input.operationId]: receipt,
          },
        };
        const expectedRevision = exactWriter.getRevision();
        const canonicalSnapshotHash = canonicalJsonSha256(nextSnapshot);
        // The caller may revoke consent during the queue wait or ordinary flush. Check
        // the live synchronous guard at the actual CAS boundary, with no intervening await.
        if (!isAuthorized()) return { ok: false, reason: 'authorization_lost' };
        lastAttemptedA04CommitRef.current = {
          operationId: input.operationId,
          noteId: input.noteId,
          noteHash: input.noteHash,
          expectedRevision,
          canonicalSnapshotHash,
          note: newNote,
          receipt,
        };

        let releaseGate!: () => void;
        const gatePromise = new Promise<void>((resolve) => {
          releaseGate = resolve;
        });
        const gate = { promise: gatePromise };
        inFlightA04CommitRef.current = gate;

        try {
          const committedRevision = await exactWriter.saveExact(nextSnapshot, () => {
            // A submitted CAS can complete after unmount; never enqueue an old React snapshot
            // against the newly acknowledged revision. The disk receipt is still authoritative.
            if (!mountedWorkspaceRef.current || exactWriterRef.current !== exactWriter) return;
            flushSync(() => {
              setNotes((prev) => (prev.some((n) => n.id === input.noteId) ? prev : [newNote, ...prev]));
              setPipWriteReceipts((prev) => ({ ...prev, [input.operationId]: receipt }));
              setSelectedNoteId(input.noteId);
            });
            const afterCommitSnapshot = latestSnapshotRef.current;
            if (
              snapshotsMatchCommittedA04Note(
                afterCommitSnapshot,
                baseSnapshot,
                nextSnapshot,
                input.noteId,
                input.operationId,
              )
            ) {
              savedSnapshot.current = afterCommitSnapshot;
            } else {
              // Concurrent ordinary React edit occurred while saveExact was in flight.
              // Queue merged post-commit snapshot (containing BOTH the ordinary edit AND the committed note+receipt)
              // before exactRunning releases so close-time writer.flush() also persists both.
              if (inFlightA04CommitRef.current === gate) {
                inFlightA04CommitRef.current = null;
              }
              void saveLatestOrdinaryWorkspace().catch(() => {});
            }
          });
          return { ok: true, noteId: input.noteId, receipt, revision: committedRevision };
        } catch (error) {
          if (error instanceof ExactWriteBlockedError) {
            return { ok: false, reason: 'ordinary_save_pending', error: error.message };
          }
          const message = String(error);
          if (/conflict|another window/i.test(message)) {
            return { ok: false, reason: 'conflict', error: message };
          }
          return { ok: false, reason: 'write_failed', error: message };
        } finally {
          if (inFlightA04CommitRef.current === gate) {
            inFlightA04CommitRef.current = null;
          }
          releaseGate();
        }
      };

      return queueExclusiveWorkspaceWrite(execute);
    },
    [exactWriter, queueExclusiveWorkspaceWrite, saveLatestOrdinaryWorkspace],
  );

  const inspectDurableReceipt = useCallback(
    async (
      operationId: string,
      expectedNoteId: string,
      expectedNoteHash: string,
      isCallerAuthorized: () => boolean,
    ): Promise<DurableReceiptInspectionResult> => {
      if (!exactWriter) return { status: 'not_supported' };
      const isAuthorized = () => mountedWorkspaceRef.current && exactWriterRef.current === exactWriter &&
        isCallerAuthorized();
      if (!isAuthorized()) return { status: 'authorization_lost' };
      let durable: StoredSnapshot<WorkspaceSnapshot> | null;
      try {
        durable = await exactWriter.inspect();
      } catch (error) {
        return { status: 'inspection_failed', error: String(error) };
      }
      if (!isAuthorized()) return { status: 'authorization_lost' };
      const localRevision = exactWriter.getRevision();
      const diskRevision = durable?.revision ?? 0;
      const receipt = durable?.data?.pipWriteReceipts?.[operationId];
      if (!receipt) {
        return {
          status: 'absent',
          diskRevision,
          localRevision,
          stale: diskRevision !== localRevision,
        };
      }

      const noteId = expectedNoteId;
      const matchesExpectedReceipt = (candidate: PipWriteReceipt | undefined) =>
        matchesDurableNoteReceipt(candidate, expectedNoteId, expectedNoteHash);
      if (expectedNoteId !== computeDeterministicPdfNoteId(operationId) || !matchesExpectedReceipt(receipt)) {
        return { status: 'present_replaced', noteId, receipt };
      }
      const diskNote = durable?.data?.notes?.find((item) => item.id === noteId);
      if (!diskNote) {
        return { status: 'present_deleted', noteId, receipt };
      }
      const requiredHash = expectedNoteHash;
      if (!matchesCommittedPdfNote(diskNote, { noteId, noteHash: requiredHash })) {
        return { status: 'present_replaced', noteId, receipt };
      }

      // Already synced in React (e.g., fresh reopen after lost commit ACK) — zero adoption, zero writes.
      const localReceipt = latestSnapshotRef.current.pipWriteReceipts?.[operationId];
      const localNote = latestSnapshotRef.current.notes.find((item) => item.id === noteId);
      if (
        diskRevision === localRevision &&
        matchesExpectedReceipt(localReceipt) &&
        matchesCommittedPdfNote(localNote, { noteId, noteHash: requiredHash })
      ) {
        return { status: 'present_live_synced', noteId, receipt, diskRevision };
      }

      // Same-session lost commit ACK reconciliation:
      // NEVER adopt revision if ordinary pending/dirty state exists or if disk snapshot is foreign.
      if (
        exactWriter.hasPending() ||
        exactWriter.isBusy() ||
        Boolean(pendingSave.current) ||
        Boolean(inFlightA04CommitRef.current) ||
        savedSnapshot.current !== latestSnapshotRef.current
      ) {
        return {
          status: 'present_live_needs_reload',
          noteId,
          receipt,
          diskRevision,
          localRevision,
          reason: 'ordinary_pending',
        };
      }
      if (localNote && !matchesCommittedPdfNote(localNote, { noteId, noteHash: requiredHash })) {
        return { status: 'present_live_needs_reload', noteId, receipt, diskRevision, localRevision, reason: 'foreign_snapshot' };
      }
      if (diskRevision !== localRevision + 1) {
        return {
          status: 'present_live_needs_reload',
          noteId,
          receipt,
          diskRevision,
          localRevision,
          reason: 'revision_mismatch',
        };
      }
      const lastAttempt = lastAttemptedA04CommitRef.current;
      if (
        !lastAttempt ||
        lastAttempt.operationId !== operationId ||
        lastAttempt.expectedRevision !== localRevision ||
        !durable?.data ||
        canonicalJsonSha256(durable.data) !== lastAttempt.canonicalSnapshotHash
      ) {
        return {
          status: 'present_live_needs_reload',
          noteId,
          receipt,
          diskRevision,
          localRevision,
          reason: 'foreign_snapshot',
        };
      }

      // Repair only this device's representation of an already-durable commit. Keep ordinary
      // autosave fenced until React and the saved snapshot agree on the adopted disk revision.
      // Recheck the caller at the exact adoption boundary, not just before the awaited disk read.
      if (!isAuthorized()) return { status: 'authorization_lost' };
      let releaseGate!: () => void;
      const gate = { promise: new Promise<void>((resolve) => { releaseGate = resolve; }) };
      inFlightA04CommitRef.current = gate;
      try {
        if (!exactWriter.adoptCommittedRevision(localRevision, diskRevision)) {
          return {
            status: 'present_live_needs_reload',
            noteId,
            receipt,
            diskRevision,
            localRevision,
            reason: 'ordinary_pending',
          };
        }
        const beforeAdoption = latestSnapshotRef.current;
        flushSync(() => {
          setNotes((prev) => (prev.some((n) => n.id === noteId) ? prev : [diskNote, ...prev]));
          setPipWriteReceipts((prev) => ({ ...prev, [operationId]: receipt }));
        });
        const afterAdoption = latestSnapshotRef.current;
        // Suppress the synthetic autosave caused by local reconciliation, without claiming
        // unrelated pending edits as saved if another React update ran during flushSync.
        if (canonicalJsonSha256(afterAdoption) === lastAttempt.canonicalSnapshotHash) {
          savedSnapshot.current = afterAdoption;
        } else {
          savedSnapshot.current = beforeAdoption;
        }
        return { status: 'present_live_reconciled', noteId, receipt, diskRevision };
      } finally {
        if (inFlightA04CommitRef.current === gate) inFlightA04CommitRef.current = null;
        releaseGate();
      }
    },
    [exactWriter],
  );

  const addPipNotification = useCallback((item: NotificationItem) => {
    setNotifications(prev => prev.some(n => n.id === item.id) ? prev : [item, ...prev]);
  }, []);

  const toastTimerRef = useRef<Map<string, number>>(new Map());

  const pushToast = useCallback((text: string, replaceKey?: string) => {
    const id = replaceKey ? `toast-${replaceKey}` : `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const existingTimer = toastTimerRef.current.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
    }
    setToasts((prev) => {
      const filtered = replaceKey ? prev.filter((t) => t.replaceKey !== replaceKey) : prev;
      return [...filtered.slice(-2), { id, text, replaceKey }];
    });
    const timer = window.setTimeout(() => {
      toastTimerRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
    toastTimerRef.current.set(id, timer);
  }, []);

  useLayoutEffect(() => {
    showStudyResetFocusBlock.current = () => pushToast(localReplacementWriting.current
      ? 'Study backup restore is finishing. Wait before starting Focus.'
      : 'Study Data reset is finishing. Wait before starting Focus.', 'focus-reset-writing');
  }, [pushToast]);

  useEffect(() => {
    return () => {
      toastTimerRef.current.forEach((timerId) => window.clearTimeout(timerId));
      toastTimerRef.current.clear();
    };
  }, []);

  // Sync theme, dark class, density, and accent CSS variables on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-density', density);
    const meta = THEME_OPTIONS.find((t) => t.id === theme);
    if (meta?.isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.setProperty('--accent', accentColor);
    root.style.setProperty('--accent-hover', accentColor);
    root.style.setProperty('--accent-soft', hexToRgba(accentColor, meta?.isDark ? 0.18 : 0.10));
    root.style.setProperty('--accent-border', hexToRgba(accentColor, meta?.isDark ? 0.40 : 0.28));
  }, [theme, accentColor, density]);

  // Global Ctrl+K / Cmd+K command palette shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        // A second modal can steal Escape and discard the editor underneath.
        if (document.querySelector('dialog[open]:not(.sf-palette), [role="dialog"][aria-modal="true"]:not(.sf-palette)')) return;
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Authoritative wall-clock focus timer reconciliation (never relies on JS tick counts)
  const reconcileNow = useCallback(() => {
    if (phoneSwitchWrite.current) return;
    // Skip ledger writes and app-wide renders until the displayed second changes.
    const live = latestPlannerFocusTimer.current;
    if (live.running && live.phaseStartedAtMs != null && live.lastReconciledAtMs != null &&
        Math.floor((Date.now() - live.phaseStartedAtMs) / 1000) ===
        Math.floor((live.lastReconciledAtMs - live.phaseStartedAtMs) / 1000)) return;
    setFocusTimer((current) => {
      if (!current.running) return current;
      const now = Date.now();
      const configuredFocusSec = clampFocusMinutes(latestSnapshotRef.current.preferences.pomodoroFocusMin || 50) * 60;
      const pairedStart = companionStartedAt.current;
      const prepared: FocusTimerState =
        pairedStart !== undefined && current.startedAtMs === pairedStart && !current.phaseStartedAtMs
          ? {
              ...current,
              phaseStartedAtMs: pairedStart,
              phaseBaseSecondsLeft: current.secondsLeft,
              phaseBaseElapsedSeconds: current.elapsedSeconds,
            }
          : current;
      if (pairedStart !== undefined && current.startedAtMs === pairedStart) {
        companionStartedAt.current = undefined;
      }
      return reconcileFocusTimer(prepared, now, configuredFocusSec);
    });
  }, [setFocusTimer]);

  useEffect(() => {
    if (!focusTimer.running) return;
    focusTickAnchor.current = Date.now();
    reconcileNow();
    const interval = window.setInterval(reconcileNow, 250);
    const onWake = () => reconcileNow();
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);
    document.addEventListener('resume', onWake);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
      document.removeEventListener('resume', onWake);
    };
  }, [focusTimer.running, focusTimer.startedAtMs, reconcileNow]);

  useLayoutEffect(() => bindSoundPreferences(() => latestSnapshotRef.current.preferences), []);
  useLayoutEffect(() => { stopMutedAudio(); }, [preferences]);

  const previousFocus = useRef(focusTimer);
  useEffect(() => {
    const cue = focusCue(previousFocus.current, focusTimer, Date.now());
    previousFocus.current = focusTimer;
    if (cue) playSessionStartChime(cue);
  }, [focusTimer]);

  const overtimeReached = focusTimer.mode !== 'Stopwatch' && focusTimer.mode !== 'Pomodoro' && focusTimer.phase === 'focus' &&
    focusTimer.secondsLeft === 0 && focusTimer.elapsedSeconds >= focusTimer.totalSeconds;
  const overtimeNotified = useRef<number | undefined>(overtimeReached ? focusTimer.startedAtMs : undefined);
  useEffect(() => {
    if (!focusTimer.startedAtMs) { overtimeNotified.current = undefined; return; }
    if (overtimeReached && overtimeNotified.current !== focusTimer.startedAtMs) {
      overtimeNotified.current = focusTimer.startedAtMs;
      if (preferences.soundAlerts !== false && !quietNow(preferences)) playSessionStartChime();
    }
  }, [overtimeReached, focusTimer.startedAtMs, preferences.desktopNotifications, preferences.soundAlerts]);

  // Planned-session interruption watcher: chimes & prompts when a scheduled session starts during another timer
  const [pendingSessionPrompt, setPendingSessionPrompt] = useState<PendingSessionPrompt | null>(null);
  const alertedSessionKeysRef = useRef<Set<string>>(new Set());

  const isFocusEngaged =
    focusTimer.running || focusTimer.elapsedSeconds > 0 || Boolean(focusTimer.pausedFocus);

  useEffect(() => {
    if (!isFocusEngaged || preferences.sessionStartAlerts===false) {
      setPendingSessionPrompt(null);
      return;
    }

    const evaluate = () => {
      const now = new Date();
      // Keep an existing banner's remaining countdown fresh, or clear it once the session ends / matches current timer
      setPendingSessionPrompt((existing) => {
        if (!existing) return null;
        if (focusTimer.calendarSessionId === existing.session.id) return null;
        const freshRemaining = studySessionRemainingSeconds(existing.session, now);
        if (freshRemaining === null) return null;
        return { ...existing, remainingSeconds: freshRemaining };
      });

      const detected = detectPlannedSessionInterruption({
        sessions,
        timer: focusTimer,
        now,
        alertedKeys: alertedSessionKeysRef.current,
      });
      if (detected && !quietNow(preferences)) {
        alertedSessionKeysRef.current.add(detected.occurrenceKey);
        setPendingSessionPrompt(detected);
        if (preferences.soundAlerts !== false) playSessionStartChime();
      }
    };

    evaluate();
    const interval = window.setInterval(evaluate, 1000);
    return () => window.clearInterval(interval);
  }, [
    isFocusEngaged,
    focusTimer.running,
    focusTimer.elapsedSeconds,
    focusTimer.pausedFocus,
    focusTimer.calendarSessionId,
    focusTimer.phase,
    sessions,
    preferences.sessionStartAlerts, preferences.soundAlerts, preferences.quietHours, preferences.calendarZone,
  ]);

  const dismissPendingSessionPrompt = useCallback(() => {
    setPendingSessionPrompt(null);
  }, []);

  const switchToPendingSession = useCallback(() => {
    if (phoneSwitchWrite.current) return;
    if (studyResetWriting.current || localReplacementWriting.current) {
      showStudyResetFocusBlock.current();
      return;
    }
    if (!pendingSessionPrompt) return;
    const target = pendingSessionPrompt.session;
    const now = Date.now();
    const measuredTimer = focusTimer.running && focusTimer.phaseStartedAtMs != null
      ? reconcileFocusTimer(focusTimer, now, clampFocusMinutes(preferences.pomodoroFocusMin || 50) * 60)
      : focusTimer;
    const outgoingSeconds = measuredTimer.pausedFocus?.elapsedSeconds ?? measuredTimer.elapsedSeconds;
    const outgoingMinutes = computeSwitchElapsedMinutes(measuredTimer);
    const zone = preferences.calendarZone || getDeviceTimeZone();

    if (outgoingSeconds > 0) {
      const outgoingEntry = buildSwitchHistoryEntry({
        id: measuredTimer.mobileRunId || measuredTimer.runId || `fh-${now}`,
        timer: measuredTimer,
        elapsedSeconds: outgoingSeconds,
        endedAtMs: now,
        zone,
        localCompletedDay: localDay(new Date(now)),
      });
      if (outgoingEntry) {
        setFocusLedger((current) => {
          const result = recordFocusCompletionOnce(current.focusHistory, current.timer, outgoingEntry);
          if (!result.recorded) return current;
          return {
            ...current,
            focusHistory: result.history,
            xpPoints: current.xpPoints + (outgoingSeconds >= 60 ? 60 : 0),
            timer: { ...current.timer, completedRunIds: result.completedRunIds },
          };
        });
      }
    }

    const freshRemaining =
      studySessionRemainingSeconds(target, new Date(now)) ?? pendingSessionPrompt.remainingSeconds;

    setFocusTimer((prev) =>
      stampRunningWallClock(
        {
          ...prev,
          mode: 'Custom',
          phase: 'focus',
          running: true,
          pausedFocus: undefined,
          manualDurationOverride: false,
          completionModalOpen: false,
          startedAtMs: now,
          runId: undefined,
          mobileRunId: undefined,
          activeSpans: undefined,
          calendarSessionId: target.id,
          taskId: target.linkedTaskId,
          subjectId: target.subjectId,
          taskTitle: target.title,
          totalSeconds: freshRemaining,
          secondsLeft: freshRemaining,
          elapsedSeconds: 0,
        },
        now,
      ),
    );

    setPendingSessionPrompt(null);
    pushToast(
      outgoingMinutes >= 1
        ? `Logged ${outgoingMinutes}m & started ${target.title}`
        : `Started ${target.title}`
    );
  }, [pendingSessionPrompt, focusTimer, preferences.pomodoroFocusMin, preferences.calendarZone, pushToast]);

  const setFocusMode = useCallback((mode: FocusTimerState['mode'], customMinutes?: number) => {
    const mins =
      mode === 'Pomodoro'
        ? clampFocusMinutes(customMinutes ?? preferences.pomodoroFocusMin ?? 50)
        : mode === 'Countdown'
          ? clampFocusMinutes(customMinutes ?? 45)
          : mode === 'Custom'
            ? clampFocusMinutes(customMinutes ?? 35)
            : 0;
    const manualOverride = true;
    setFocusTimer((prev) => ({
      ...prev,
      mode,
      phase: 'focus',
      pausedFocus: undefined,
      manualDurationOverride: manualOverride,
      calendarSessionId: null,
      startedAtMs: undefined, mobileRunId: undefined,
      running: false,
      secondsLeft: mins * 60,
      totalSeconds: Math.max(60, mins * 60),
      elapsedSeconds: 0,
    }));
  }, [preferences.pomodoroFocusMin]);

  const [customDurationMinutes, rememberCustomDuration] = useState<number>();
  const setFocusDuration = useCallback((hours: number, minutes: number, mode: 'Countdown' | 'Custom' = 'Custom') => {
    const clamped = clampFocusHoursMinutes(hours, minutes);
    if (mode === 'Custom') rememberCustomDuration(clamped.totalSeconds / 60);
    setFocusTimer((prev) => ({
      ...prev,
      mode,
      phase: 'focus',
      pausedFocus: undefined,
      manualDurationOverride: true,
      calendarSessionId: null,
      startedAtMs: undefined,
      mobileRunId: undefined,
      running: false,
      secondsLeft: clamped.totalSeconds,
      totalSeconds: clamped.totalSeconds,
      elapsedSeconds: 0,
    }));
  }, []);

  const useCurrentSessionRemainder = useCallback(() => {
    const active = currentStudySessionRemaining(sessions);
    if (!active) return;
    setFocusTimer((prev) => ({
      ...prev,
      mode: 'Custom',
      phase: 'focus',
      pausedFocus: undefined,
      manualDurationOverride: false,
      startedAtMs: undefined,
      mobileRunId: undefined,
      running: false,
      calendarSessionId: active.session.id,
      subjectId: active.session.subjectId,
      taskTitle: active.session.title,
      totalSeconds: active.remainingSeconds,
      secondsLeft: active.remainingSeconds,
      elapsedSeconds: 0,
    }));
  }, [sessions]);

  const startPlannerFocus = useCallback((eventId: string): PlannerFocusStartResult => {
    if (workspaceReplacementRef.current) return { ok: false, reason: 'busy' };
    const baseline = latestPlannerFocusTimer.current;
    const liveSessions = latestPlannerFocusSessions.current;
    const selected = resolvePlannerFocusStart(baseline, liveSessions, eventId);
    if (!selected.ok) return selected;
    // Stamp before the guarded commit so immediate reconciliation preserves
    // object identity and cannot report a successful Dashboard start as busy.
    const started = stampRunningWallClock({ ...selected.timer, runId: undefined }, selected.timer.startedAtMs);
    // Commit one guarded local transition before navigation. If a pending timer
    // update wins, do not overwrite it or report that the selected block started.
    flushSync(() => {
      setFocusTimer(current => current === baseline && latestPlannerFocusSessions.current === liveSessions
        ? started : current);
    });
    return latestPlannerFocusTimer.current === started ? { ok: true, timer: started } : { ok: false, reason: 'busy' };
  }, []);

  const startPipFocusTimer = useCallback((start: PipFocusStart, binding: PipFocusBinding) => {
    const authorized = () => mountedWorkspaceRef.current && !workspaceReplacementRef.current &&
      !taskWorkspaceReplacingRef.current && !studyResetRequests.current && !studyResetWriting.current &&
      !localReplacementRequests.current && !localReplacementWriting.current &&
      taskWorkspaceEpochRef.current === binding.workspaceEpoch && binding.stillAuthorized() &&
      (!start.subjectId || subjects.filter(subject => subject.id === start.subjectId && !subject.archived).length === 1);
    const pomodoroMinutes = pipPomodoroMinutes(preferences.pomodoroFocusMin);
    if (!authorized() || pipFocusTimerEpoch.current !== binding.timerEpoch ||
        latestPlannerFocusTimer.current !== binding.baseline ||
        (start.mode === 'Pomodoro' && pomodoroMinutes !== binding.pomodoroMinutes)) return;
    const now = Date.now();
    const next = buildPipFocusStart(binding.baseline, start, pomodoroMinutes, now);
    if (!next) return;
    // Pip flushes and verifies this one guarded local transition. It is not a
    // phone command, calendar start, or acknowledgement from durable storage.
    setFocusTimer(current => current === binding.baseline && authorized() ? next : current);
    return now;
  }, [subjects, preferences.pomodoroFocusMin, setFocusTimer]);

  const startCurrentSessionFocus = useCallback(() => {
    const active = currentStudySessionRemaining(sessions);
    setFocusTimer((prev) => {
      if (prev.completionModalOpen) return prev;
      if (finishedPomodoro(prev)) return prepareFocusCompletion(prev);
      const now = Date.now();
      const base = prev.running ? reconcileFocusTimer(prev, now, clampFocusMinutes(preferences.pomodoroFocusMin || 50) * 60) : prev;
      if (base.completionModalOpen || base.phase !== prev.phase) return base;
      if (base.phase === 'break' || base.startedAtMs != null) {
        return stampRunningWallClock({ ...base, running: !base.running }, now);
      }
      const isIdle = !base.running && base.elapsedSeconds === 0 && !base.pausedFocus &&
        (base.mode === 'Stopwatch' || base.secondsLeft === base.totalSeconds);
      if (isIdle && active) {
        return stampRunningWallClock(
          {
            ...base,
            mode: 'Custom',
            phase: 'focus',
            running: true,
            pausedFocus: undefined,
            manualDurationOverride: false,
            startedAtMs: now,
            runId: undefined,
            mobileRunId: undefined,
            calendarSessionId: active.session.id,
            taskId: active.session.linkedTaskId,
            subjectId: active.session.subjectId,
            taskTitle: active.session.title,
            totalSeconds: active.remainingSeconds,
            secondsLeft: active.remainingSeconds,
            elapsedSeconds: 0,
          },
          now,
        );
      }
      return stampRunningWallClock(
        {
          ...base,
          running: !base.running,
          startedAtMs: !base.running && base.elapsedSeconds === 0 ? now : base.startedAtMs,
        },
        now,
      );
    });
  }, [sessions, preferences.pomodoroFocusMin]);

  const toggleFocusRunning = useCallback(() => {
    const active = currentStudySessionRemaining(sessions);
    setFocusTimer(prev => {
      if (prev.completionModalOpen) return prev;
      const now = Date.now();
      if (finishedPomodoro(prev)) return prepareFocusCompletion(prev);
      const base = prev.running ? reconcileFocusTimer(prev, now, clampFocusMinutes(preferences.pomodoroFocusMin || 50) * 60) : prev;
      if (base.completionModalOpen || base.phase !== prev.phase) return base;
      if (base.phase === 'break' || base.startedAtMs != null) {
        return stampRunningWallClock({ ...base, running: !base.running }, now);
      }
      if (base.manualDurationOverride && !base.running && base.elapsedSeconds === 0 && !base.pausedFocus) {
        return stampRunningWallClock(
          { ...base, running: true, startedAtMs: now, runId: base.runId?.startsWith("handoff:") ? base.runId : undefined, calendarSessionId: null, mobileRunId: undefined },
          now,
        );
      }
      const isFreshIdle = !base.running && base.phase === 'focus' && base.elapsedSeconds === 0 && !base.pausedFocus &&
        (base.mode === 'Stopwatch' || base.secondsLeft === base.totalSeconds) && base.calendarSessionId !== null;
      if (!isFreshIdle) {
        return stampRunningWallClock(
          {
            ...base,
            running: !base.running,
            startedAtMs: !base.running && base.elapsedSeconds === 0 ? now : base.startedAtMs,
          },
          now,
        );
      }
      if (active && !base.manualDurationOverride) {
        return stampRunningWallClock(
          {
            ...base,
            mode: base.mode === 'Stopwatch' ? 'Stopwatch' : 'Custom',
            running: true,
            startedAtMs: now,
            runId: undefined,
            mobileRunId: undefined,
            calendarSessionId: active.session.id,
            taskId: active.session.linkedTaskId,
            subjectId: active.session.subjectId,
            taskTitle: active.session.title,
            totalSeconds: active.remainingSeconds,
            secondsLeft: base.mode === 'Stopwatch' ? 0 : active.remainingSeconds,
          },
          now,
        );
      }
      return stampRunningWallClock(
        {
          ...base,
          running: true,
          startedAtMs: now,
          runId: undefined,
          mobileRunId: undefined,
          calendarSessionId: base.manualDurationOverride ? null : active?.session.id,
          taskId: base.manualDurationOverride || !active ? base.taskId : active.session.linkedTaskId,
          subjectId: base.manualDurationOverride ? base.subjectId : active?.session.subjectId ?? base.subjectId,
          taskTitle: base.manualDurationOverride ? base.taskTitle : active?.session.title ?? base.taskTitle,
        },
        now,
      );
    });
  }, [sessions, preferences.pomodoroFocusMin]);

  const takeFocusBreak = useCallback((breakMinutes?: number) => {
    if (studyResetWriting.current || localReplacementWriting.current) {
      showStudyResetFocusBlock.current();
      return;
    }
    const mins = clampBreakMinutes(breakMinutes ?? preferences.pomodoroBreakMin ?? 10);
    setFocusTimer((prev) => takeFocusBreakState(prev, mins));
    pushToast(`Break started (${mins} min) · session paused`);
  }, [preferences.pomodoroBreakMin, pushToast]);

  const endFocusBreak = useCallback(() => {
    if (studyResetWriting.current || localReplacementWriting.current) {
      showStudyResetFocusBlock.current();
      return;
    }
    setFocusTimer((prev) => endFocusBreakState(prev, clampFocusMinutes(preferences.pomodoroFocusMin || 50) * 60));
    pushToast(focusTimer.pausedFocus ? 'Returned to paused session — press Resume when ready' : 'Break skipped');
  }, [preferences.pomodoroFocusMin, focusTimer.pausedFocus, pushToast]);

  const [phoneSwitchHostId] = useState(() =>
    desktop && typeof globalThis.crypto?.randomUUID === 'function' ? crypto.randomUUID() : undefined);
  const currentPhoneSwitchAuthority = () => phoneSwitchHostId ? phoneSwitchHostId + ':' + taskWorkspaceEpochRef.current : undefined;
  const canCommitPhoneFocusSwitch = Boolean(phoneSwitchHostId && exactWriter?.save.trackDeferredWrites && exactWriter.save.flushOrdinary);

  const applyPhoneFocusAction = useCallback((command: PhoneFocusAction) => {
    if (phoneSwitchWrite.current) return;
    // The phone keeps retrying an offline record until a real Focus receipt.
    // During a confirmed Study Data reset, don't import/log an item or publish
    // an optimistic receipt that could make the phone discard its only copy.
    if (studyResetRequests.current > 0 || studyResetWriting.current || localReplacementWriting.current) return;
    if (command.action === 'offline_sync') {
      const record = command.record;
      if (!validOfflineRecord(record)) return;
      const prior = preferences.offlineFocusReceipts?.[record.id];
      if (prior === 'imported' || prior === 'pc-wins' || prior === 'adopted' && record.state !== 'completed') return;
      const now = Date.now();
      const decision = resolveOfflineFocus(record, focusTimer, focusHistory, now);
      const subject = subjects.find(s => s.id === record.subjectId) ??
        subjects.find(s => s.name.toLowerCase() === record.subjectName.toLowerCase() ||
          s.code.toLowerCase() === record.subjectName.toLowerCase());
      if (decision === 'imported' && record.state === 'completed') {
        const entry = completedPhoneHistory(record, subject?.id ?? '', localDay(new Date(record.endedAt)));
        if (!entry) return;
        setFocusHistory(prev => prev.some(h => h.id === entry.id) ? prev : [entry, ...prev]);
        setFocusTimer(prev => prev.mobileRunId !== record.id ? prev : {
          ...prev, running: false, elapsedSeconds: 0, secondsLeft: prev.totalSeconds,
          pausedFocus: undefined, completionModalOpen: false, startedAtMs: undefined, mobileRunId: undefined,
        });
      } else if (decision === 'adopted') {
        setFocusTimer(prev => ({
          ...prev, mode: 'Custom', phase: 'focus', pausedFocus: undefined,
          secondsLeft: record.remainingSeconds, totalSeconds: record.totalSeconds,
          elapsedSeconds: record.elapsedSeconds, running: record.state === 'running',
          subjectId: subject?.id ?? '', taskTitle: record.title,
          calendarSessionId: record.calendarSessionId ?? null,
          startedAtMs: record.startedAt, mobileRunId: record.id, completionModalOpen: false,
        }));
      }
      setPreferences(prev => ({ ...prev, offlineFocusReceipts: Object.fromEntries(
        Object.entries({ ...prev.offlineFocusReceipts, [record.id]: decision }).slice(-256)
      ) }));
      return;
    }
    const session = command.sessionId ? sessions.find(item => item.id === command.sessionId) : undefined;
    const active = currentStudySessionRemaining(sessions);
    setFocusTimer(prev => {
      const scope=command.scope;
      if (scope && (scope.authority !== currentPhoneSwitchAuthority() ||
          scope.startedAtMs !== (prev.startedAtMs ?? null) ||
          scope.calendarSessionId !== (prev.calendarSessionId ?? null) ||
          scope.phase !== prev.phase || scope.running !== prev.running)) return prev;
      switch (command.action) {
        case 'start': {
          if (prev.running) return prev;
          const nowDate = new Date();
          const targetSession = session ?? (prev.manualDurationOverride ? undefined : active?.session);
          const remainingSec = targetSession ? studySessionRemainingSeconds(targetSession, nowDate) : null;
          const isIdle = prev.elapsedSeconds === 0 && !prev.pausedFocus && prev.phase === 'focus';
          if (isIdle && targetSession && remainingSec !== null) {
            return {
              ...prev,
              mode: 'Custom',
              phase: 'focus',
              running: true,
              pausedFocus: undefined,
              manualDurationOverride: false,
              completionModalOpen: false,
              startedAtMs: Date.now(),
              calendarSessionId: targetSession.id,
              subjectId: targetSession.subjectId ?? '',
              taskTitle: targetSession.title,
              totalSeconds: remainingSec,
              secondsLeft: remainingSec,
              elapsedSeconds: 0,
            };
          }
          return {
            ...prev,
            running: true,
            completionModalOpen: false,
            startedAtMs: prev.elapsedSeconds === 0 ? Date.now() : prev.startedAtMs,
            ...(session ? { calendarSessionId: session.id, subjectId: session.subjectId ?? '', taskTitle: session.title } : {}),
          };
        }
        case 'pause':
          return prev.running ? { ...prev, running: false } : prev;
        case 'resume':
          return !prev.running && !prev.completionModalOpen
            ? { ...prev, running: true, startedAtMs: prev.startedAtMs ?? Date.now() } : prev;
        case 'take_break':
          return takeFocusBreakState(prev, clampBreakMinutes(preferences.pomodoroBreakMin ?? 10));
        case 'end_break':
          return endFocusBreakState(prev, clampFocusMinutes(preferences.pomodoroFocusMin || 50) * 60);
        case 'reset':
          return {
            ...prev,
            phase: 'focus',
            pausedFocus: undefined,
            manualDurationOverride: false,
            running: false,
            elapsedSeconds: 0,
            completionModalOpen: false,
            startedAtMs: undefined,
            mobileRunId: undefined,
            secondsLeft: prev.mode === 'Stopwatch' ? 0 : prev.totalSeconds,
          };
        case 'complete':
          return prepareFocusCompletion(prev);
        default:
          return prev;
      }
    });
  }, [sessions, subjects, focusTimer, focusHistory, preferences.offlineFocusReceipts, preferences.pomodoroBreakMin, preferences.pomodoroFocusMin, phoneSwitchHostId]);

  const commitPhoneFocusSwitch: AppContextValue['commitPhoneFocusSwitch'] = async (value, expiresAtMs, authorizeDispatch) => {
    const request = readCompanionSwitchRequest(value);
    const writer = exactWriter;
    const fresh = () => expiresAtMs === undefined || (Number.isSafeInteger(expiresAtMs) && expiresAtMs > Date.now());
    if (!request || request.authority !== currentPhoneSwitchAuthority() || !fresh() || !workspace || !writer?.save.trackDeferredWrites || !writer.save.flushOrdinary || phoneSwitchWrite.current) return 'stale';
    const epoch = taskWorkspaceEpochRef.current;
    const ownsWorkspace = () => mountedWorkspaceRef.current && liveFixtureWorkspace.current === workspace &&
      exactWriterRef.current === writer && taskWorkspaceEpochRef.current === epoch &&
      !taskWorkspaceReplacingRef.current && request.authority === currentPhoneSwitchAuthority();
    return queueExclusiveWorkspaceWrite(async () => {
      if (!ownsWorkspace() || workspaceReplacementRef.current || reviewedAttempt.current ||
          studyResetRequests.current || studyResetWriting.current || localReplacementRequests.current || localReplacementWriting.current) return 'stale';
      let completeWait!: (error?: Error) => void;
      const closeBarrier = new Promise<void>((resolve, reject) => {
        completeWait = error => error ? reject(error) : resolve();
      });
      void closeBarrier.catch(() => {});
      writer.save.trackDeferredWrites!(closeBarrier);
      let acquired = false;
      let uncertain = false;
      try {
        await saveLatestOrdinaryWorkspace();
        await writer.save.flushOrdinary!();
        if (!ownsWorkspace() || workspaceReplacementRef.current || reviewedAttempt.current ||
            studyResetRequests.current || studyResetWriting.current || localReplacementRequests.current || localReplacementWriting.current ||
            latestFocusTimerOrder.current.through !== issuedFocusTimerDispatch.current ||
            writer.hasPending() || writer.isBusy()) return 'stale';
        const current = latestPlannerFocusTimer.current;
        const calendarSettled = () => issuedCalendarWrites.current === settledCalendarWrites;
        if (!calendarSettled()) return 'stale';
        phoneSwitchWrite.current = true;
        workspaceReplacementRef.current = true;
        acquired = true;
        let adoptedPlan: ReturnType<typeof planCompanionFocusSwitch>;
        const result = await commitCompanionSwitch({
          writer, request, stillOwnsWorkspace: ownsWorkspace, authorizeDispatch,
          prepare(baseline) {
            if (!fresh() || !calendarSettled() || latestPlannerFocusTimer.current !== current ||
                latestFocusTimerOrder.current.through !== issuedFocusTimerDispatch.current) return;
            const savedClock = baseline.focusClock?.timer;
            if (!savedClock || savedClock.startedAtMs !== current.startedAtMs ||
                (savedClock.calendarSessionId ?? null) !== (current.calendarSessionId ?? null) ||
                savedClock.phase !== current.phase || savedClock.running !== current.running) return;
            const at = Date.now();
            // Count outgoing focus up to its durable handoff, not just
            // up to the last React tick before the storage fence.
            const focusSec = clampFocusMinutes(latestSnapshotRef.current.preferences.pomodoroFocusMin || 50) * 60;
            const carry = current.running && focusTickAnchor.current > 0
              ? Math.max(0, Math.floor((at - focusTickAnchor.current) / 1000)) : 0;
            const measured = current.running && current.phaseStartedAtMs != null
              ? reconcileFocusTimer(current, at, focusSec)
              : carry ? advanceFocusTimerState(current, carry, focusSec) : current;
            adoptedPlan = planCompanionFocusSwitch({
              request, current: measured, candidates: latestPlannerFocusSessions.current,
              activeSubjectIds: new Set(latestSnapshotRef.current.subjects.filter(subject => !subject.archived).map(subject => subject.id)),
              now: at, localCompletedDay: localDay(new Date(at)),
              zone: latestSnapshotRef.current.preferences.calendarZone || getDeviceTimeZone(),
            });
            return adoptedPlan ? {plan:adoptedPlan,at} : undefined;
          },
        });
        if (result.status === 'unverified') uncertain = true;
        if (result.status !== 'saved') return result.status;
        const plan = adoptedPlan;
        if (!plan || !ownsWorkspace() || latestPlannerFocusTimer.current !== current) {
          uncertain = true;
          return 'unverified';
        }
        const newReceipts = result.data.companionSwitchReceipts ?? [];
        companionStartedAt.current = plan.timer.startedAtMs;
        const sequence = ++issuedFocusTimerDispatch.current;
        pipFocusTimerEpoch.current++;
        flushSync(() => setFocusLedger(previous => ({
          ...previous, timer:plan.timer,
          focusHistory:plan.history && !previous.focusHistory.some(item => item.id === plan.history?.id)
            ? [plan.history, ...previous.focusHistory] : previous.focusHistory,
          xpPoints:previous.xpPoints + plan.xpDelta,
          companionSwitchReceipts:newReceipts,
          timerOrder:settleFocusTimerDispatch(previous.timerOrder,sequence),
        })));
        if (latestPlannerFocusTimer.current !== plan.timer) {
          uncertain = true;
          return 'unverified';
        }
        savedSnapshot.current = result.data;
        setSaveError('');
        setPendingSessionPrompt(null);
        return 'saved';
      } catch {
        uncertain = acquired;
        return acquired ? 'unverified' : 'not-saved';
      } finally {
        if (acquired && ownsWorkspace() && !uncertain) {
          workspaceReplacementRef.current = false;
          phoneSwitchWrite.current = false;
        }
        if (uncertain) {
          const warning = 'Could not verify the phone focus switch. Reopen StudyFlow before changing this timer.';
          if (ownsWorkspace()) setSaveError(warning);
          completeWait(new Error(warning));
        } else {
          try {
            if (acquired && ownsWorkspace()) await saveLatestOrdinaryWorkspace();
            completeWait();
          } catch {
            completeWait(new Error('Later StudyFlow changes could not be saved.'));
          }
        }
      }
    });
  };

  const resetFocusTimer = useCallback(() => {
    setFocusTimer((prev) => {
      const totalSeconds = prev.mode === 'Pomodoro'
        ? clampFocusMinutes(preferences.pomodoroFocusMin || 50) * 60 : prev.totalSeconds;
      return {
        ...prev,
        phase: 'focus',
        pausedFocus: undefined,
        activeSpans: undefined, runId: undefined, phaseStartedAtMs: undefined, phaseBaseSecondsLeft: undefined,
        phaseBaseElapsedSeconds: undefined, lastReconciledAtMs: undefined,
        running: false,
        completionModalOpen: false,
        startedAtMs: undefined, mobileRunId: undefined,
        totalSeconds,
        secondsLeft: prev.mode === 'Stopwatch' ? 0 : totalSeconds,
        elapsedSeconds: 0,
      };
    });
  }, [preferences.pomodoroFocusMin, setFocusTimer]);

  const setFocusContext = useCallback((subjectId: string, taskTitle: string, calendarSessionId?: string, taskId?: string) => {
    setFocusTimer((prev) => ({ ...prev, subjectId, taskTitle, taskId, calendarSessionId: calendarSessionId ?? null }));
  }, []);

  const setMiniTimerVisible = useCallback((visible: boolean) => {
    setOverlayIntent({key: overlayKey, choice: visible ? 'show' : 'hide'});
  }, [overlayKey]);

  const triggerCompleteFocusSession = useCallback(() => {
    if (studyResetWriting.current || localReplacementWriting.current) {
      showStudyResetFocusBlock.current();
      return;
    }
    if (workspaceReplacementRef.current) return;
    const current = latestPlannerFocusTimer.current;
    if (current.completionModalOpen) return;
    const now = Date.now();
    const measured = (timer: FocusTimerState) => timer.running && timer.phaseStartedAtMs != null
      ? reconcileFocusTimer(timer, now) : timer;
    const live = measured(current);
    if (prepareFocusCompletion(live) === live && !live.completionModalOpen) {
      pushToast('No measured focus time to log yet.');
      return;
    }
    setFocusTimer(timer => prepareFocusCompletion(measured(timer)));
  }, [pushToast, setFocusTimer]);

  // A timer transfer is a local ownership change. Serialize it with sync
  // and publish the clock, claim and history only after the exact save.
  const saveHandoff = useCallback((timer: FocusTimerState, history: FocusHistoryItem[], claims?: string[]) => {
    const base = snapshot;
    const writer = exactWriter;
    const current = () => mountedWorkspaceRef.current && exactWriterRef.current === writer &&
      latestSnapshotRef.current === base && !workspaceReplacementRef.current && !reviewedAttempt.current &&
      !taskWorkspaceReplacingRef.current && !phoneSwitchWrite.current && !inFlightA04CommitRef.current &&
      latestFocusTimerOrder.current.through === issuedFocusTimerDispatch.current;
    if (!writer || !current()) {
      pushToast('Save the current workspace before transferring the timer.');
      return;
    }
    const pending = queueExclusiveWorkspaceWrite(async () => {
      if (!current()) return 'retry';
      await saveLatestOrdinaryWorkspace();
      await writer.save.flushOrdinary?.();
      if (!current() || savedSnapshot.current !== base || writer.hasPending() || writer.isBusy()) return 'retry';
      const xp = claims ? 0 : 60;
      const next = {
        ...base, focusClock: { at: Date.now(), timer }, focusHistory: history, xpPoints: base.xpPoints + xp,
        preferences: claims ? { ...base.preferences, lanClaims: claims } : base.preferences,
      };
      phoneSwitchWrite.current = workspaceReplacementRef.current = true;
      const transfer = persistHandoff(writer, next, () => {
        if (!mountedWorkspaceRef.current || exactWriterRef.current !== writer) throw Error('Workspace changed');
        pipFocusTimerEpoch.current++;
        const sequence = ++issuedFocusTimerDispatch.current;
        flushSync(() => {
          if (claims) setPreferences(prev => ({ ...prev, lanClaims: claims }));
          setFocusLedger(prev => ({
            ...prev, timer, xpPoints: prev.xpPoints + xp,
            focusHistory: publishRows(base.focusHistory, history)(prev.focusHistory),
            timerOrder: settleFocusTimerDispatch(prev.timerOrder, sequence),
          }));
        });
        if (latestPlannerFocusTimer.current !== timer) throw Error('Clock changed');
        savedSnapshot.current = next;
      });
      writer.save.trackDeferredWrites?.(transfer.then(() => {}));
      const result = await transfer;
      if (result === 'unverified') {
        setSaveError('Reopen StudyFlow to verify the timer transfer before editing.');
        return result;
      }
      phoneSwitchWrite.current = workspaceReplacementRef.current = false;
      // Flush any unrelated edits that arrived during the exact write.
      void saveLatestOrdinaryWorkspace().catch(() => {});
      return result;
    });
    void pending.then(result => pushToast(result === 'saved'
      ? claims ? 'Remaining time is ready in Focus. Start when ready.' : 'Time saved. Review the transfer on next sync.'
      : result === 'retry' ? 'Transfer not saved. Check storage and try again.' : 'Reopen StudyFlow to verify the transfer.'),
      () => pushToast('Transfer not saved. Check storage and try again.'));
  }, [snapshot, exactWriter, queueExclusiveWorkspaceWrite, saveLatestOrdinaryWorkspace, pushToast]);

  const submitFocusCompletion = useCallback(
    (rating: number, handoff=false, recoveryEnd?: number) => {
      if (phoneSwitchWrite.current) return;
      if (studyResetWriting.current || localReplacementWriting.current) {
        showStudyResetFocusBlock.current();
        return;
      }
      if (!mountedWorkspaceRef.current || workspaceReplacementRef.current || latestPlannerFocusTimer.current !== focusTimer ||
          !Number.isInteger(rating) || rating < (recoveryEnd != null || pairedFocus() || autoLogPomodoro(focusTimer, preferences) ? 0 : 1) || rating > 5) return;
      const now = Date.now();
      // Revalidate against the live run at click time. Never persist a transient
      // shortened timer or publish a review before its history and XP are ready.
      const measured = recoveryEnd == null ? focusTimer
        : correctFocusEnd(reconcileFocusTimer(focusTimer, now), recoveryEnd, now);
      if (!measured) return;
      const elapsed = recoveryEnd == null ? pendingFocusElapsedSeconds(measured) : measured.elapsedSeconds;
      const through = timerOrder.through;
      if (elapsed === undefined || through !== issuedFocusTimerDispatch.current) return;
      const fullRound = finishedPomodoro(focusTimer);
      const rounds = (focusTimer.pomodoroCount ?? 0) + (fullRound ? 1 : 0);
      const breaksEnabled = recoveryEnd == null && (fullRound || !pairedFocus()) && preferences.breaksEnabled !== false;
      const shortBreak = clampBreakMinutes(preferences.pomodoroBreakMin ?? 10);
      const breakDurationMin = fullRound ? pomodoroBreakMinutes(shortBreak, rounds) : shortBreak;
      const breakSec = breakDurationMin * 60;
      const focusSec = fullRound ? clampFocusMinutes(preferences.pomodoroFocusMin || 50) * 60 : focusTimer.totalSeconds;
      const next: FocusTimerState = {
        ...focusTimer,
        completionModalOpen: false,
        pausedFocus: undefined,
        manualDurationOverride: fullRound,
        pomodoroCount: rounds,
        cycleCount: focusTimer.cycleCount + 1,
        startedAtMs: undefined, mobileRunId: undefined,
        running: false,
        phase: breaksEnabled ? 'break' : 'focus',
        breakDurationMin,
        totalSeconds: breaksEnabled ? breakSec : focusSec,
        secondsLeft: breaksEnabled ? breakSec : focusTimer.mode === 'Stopwatch' ? 0 : focusSec,
        elapsedSeconds: 0,
      };
      const endedAt = recoveryEnd ?? (fullRound ? focusTimer.activeSpans?.at(-1)?.end ?? now : now);
      const startBreak = breaksEnabled && !handoff && focusTimer.mode === 'Pomodoro' &&
        (rating > 0 || preferences.autoStartBreaks === true);
      const zone = preferences.calendarZone || getDeviceTimeZone();
      // The portable interval format is limited to 24 hours. Keep one local
      // record with the measured segments when a run crosses that boundary.
      const multiDay = measured.activeSpans?.length && measured.activeSpans.at(-1)!.end - measured.activeSpans[0].start > 86400000;
      const entry: FocusHistoryItem = {
        id: focusTimer.mobileRunId || focusTimer.runId || `fh-${endedAt}`,
        ...(handoff && focusTimer.totalSeconds>elapsed ? {handoff:{to:'android' as const,remainingMs:(focusTimer.totalSeconds-elapsed)*1000}}:{}),
        startedAtMs: focusTimer.startedAtMs ?? endedAt - elapsed * 1000,
        endedAtMs: endedAt,
        source: focusTimer.mobileRunId ? 'phone' : 'pc',
        subjectId: focusTimer.subjectId,
        taskTitle: focusTimer.taskTitle,
        calendarSessionId: focusTimer.calendarSessionId ?? null,
        mode: focusTimer.mode,
        taskId: tasks.find(task => task.id === focusTimer.taskId && task.subjectId === focusTimer.subjectId)?.id,
        ...(multiDay ? { measuredFocusSpans: measured.activeSpans, focusZone: zone }
          : { interval: buildFocusInterval(measured, elapsed, { zone, now: endedAt }) }),
        durationMinutes: elapsed / 60,
        completedAt: localClock(zone)(endedAt).slice(0,10),
        qualityRating: rating,
      };

      if (handoff) {
        const once = recordFocusCompletionOnce(focusHistory, focusTimer, entry);
        if (!entry.handoff || !once.recorded) return;
        saveHandoff({
          ...next, runId: undefined, phaseStartedAtMs: undefined, phaseBaseSecondsLeft: undefined,
          phaseBaseElapsedSeconds: undefined, lastReconciledAtMs: endedAt, activeSpans: undefined,
          completedRunIds: once.completedRunIds,
        }, once.history);
        return;
      }

      // Only the currently displayed pending run may be consumed, and never twice.
      pipFocusTimerEpoch.current++;
      const sequence = ++issuedFocusTimerDispatch.current;
      let logged = false;
      flushSync(() => setFocusLedger(current => {
        const order = settleFocusTimerDispatch(current.timerOrder, sequence);
        if (current.timer !== focusTimer || current.timerOrder.through !== through) {
          return { ...current, timerOrder: order };
        }
        const once = recordFocusCompletionOnce(current.focusHistory, current.timer, entry);
        logged = once.recorded;
        const nextWithLedger: FocusTimerState = {
          ...next,
          runId: undefined,
          phaseStartedAtMs: undefined,
          phaseBaseSecondsLeft: undefined,
          phaseBaseElapsedSeconds: undefined,
          lastReconciledAtMs: endedAt,
          activeSpans: undefined, completedRunIds: once.completedRunIds,
          creditedFocusRuns:[...new Set([...(focusTimer.creditedFocusRuns??[]),entry.id])],
        };
        // Start the break under a fresh ID only after consuming this study run.
        // Automatic breaks use the work deadline even if the app woke up late.
        const timer = startBreak && logged
          ? reconcileFocusTimer(stampRunningWallClock({ ...nextWithLedger, running: true },
              rating === 0 ? endedAt : now), now, focusSec)
          : nextWithLedger;
        return {
          ...current,
          timer,
          focusHistory: once.history,
          xpPoints: once.recorded ? current.xpPoints + 60 : current.xpPoints,
          timerOrder: order,
        };
      }));
      if (logged) void saveLatestOrdinaryWorkspace().then(
        () => pushToast('Focus session logged'), () => pushToast('Focus save failed. Retry saving before closing.'));
    },
    [focusTimer, focusHistory, saveHandoff, timerOrder, preferences, pushToast, tasks, saveLatestOrdinaryWorkspace]
  );

  // In shared mode Complete is a single command. Reuse the guarded local
  // completion path so duration, history and XP are committed together.
  useEffect(()=>{
    if (!focusTimer.completionModalOpen || (!(desktop && pairedFocus()) && !autoLogPomodoro(focusTimer, preferences))) return;
    const scheduled=window.setTimeout(()=>submitFocusCompletion(0),0);
    return ()=>window.clearTimeout(scheduled);
  },[desktop,focusTimer,preferences,submitFocusCompletion]);

  const [focusOverlayOpen, setFocusOverlayOpen] = useState(false);
  const openFocusOverlay = useCallback(async (expanded?: boolean) => {
    setOverlayIntent({key: overlayKey, choice: 'show', expanded});
  }, [overlayKey]);
  const hideFocusOverlay = useCallback(async () => setMiniTimerVisible(false), [setMiniTimerVisible]);

  const dismissFocusCompletion = useCallback(() => {
    setFocusTimer((prev) => ({ ...prev, completionModalOpen: false }));
  }, []);

  // Dashboard widget handlers
  const toggleDashboardWidget = useCallback((id: DashboardWidgetConfig['id']) => {
    setDashboardWidgets((prev) =>
      prev.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w))
    );
  }, []);

  const moveDashboardWidget = useCallback((id: DashboardWidgetConfig['id'], dir: 'up' | 'down') => {
    setDashboardWidgets((prev) => {
      const idx = prev.findIndex((w) => w.id === id);
      if (idx === -1) return prev;
      const target = dir === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  }, []);

  const resetDashboardWidgets = useCallback(() => {
    setDashboardWidgets(INITIAL_DASHBOARD_WIDGETS);
    pushToast('Dashboard layout restored to default');
  }, [pushToast]);

  // Subject mutations
  const addSubject = useCallback(
    (s: Omit<Subject, 'id' | 'chapters'>) => {
      const newSub: Subject = {
        ...s,
        id: `sub-${Date.now()}`,
        chapters: [],
      };
      setSubjects((prev) => [...prev, normalizeSyllabus(newSub)]);
      pushToast(`Added ${s.code} — ${s.name}`);
    },
    [pushToast]
  );

  const toggleTopicCompletion = useCallback((subjectId: string, chapterId: string, topicId: string) => {
    setSubjects((prev) =>
      prev.map((sub) => {
        if (sub.id !== subjectId) return sub;
        return {
          ...sub,
          chapters: sub.chapters.map((ch) => {
            if (ch.id !== chapterId) return ch;
            return {
              ...ch,
              topics: ch.topics.map((tp) =>
                tp.id === topicId
                  ? {
                      ...tp,
                      completed: !tp.completed,
                      revisionStatus: !tp.completed ? 'mastered' : 'in_review',
                    }
                  : tp
              ),
            };
          }),
        };
      })
    );
  }, []);

  const updateTopicConfidence = useCallback(
    (subjectId: string, chapterId: string, topicId: string, confidence: number) => {
      setSubjects((prev) =>
        prev.map((sub) => {
          if (sub.id !== subjectId) return sub;
          return {
            ...sub,
            chapters: sub.chapters.map((ch) => {
              if (ch.id !== chapterId) return ch;
              return {
                ...ch,
                topics: ch.topics.map((tp) => (tp.id === topicId ? { ...tp, confidence, confidenceSet:true } : tp)),
              };
            }),
          };
        })
      );
    },
    []
  );

  const toggleArchiveSubject = useCallback(
    (subjectId: string) => {
      // Pip calendar approvals must not overtake a queued ownership change.
      markCalendarWrite();
      setSubjects((prev) =>
        prev.map((sub) => {
          if (sub.id !== subjectId) return sub;
          const nextArchived = !sub.archived;
          pushToast(nextArchived ? `Archived ${sub.code}` : `Restored ${sub.code}`);
          return { ...sub, archived: nextArchived };
        })
      );
    },
    [pushToast,markCalendarWrite]
  );

  const toggleArchiveChapter = useCallback(
    (subjectId: string, chapterId: string) => {
      setSubjects((prev) =>
        prev.map((sub) => {
          if (sub.id !== subjectId) return sub;
          return {
            ...sub,
            chapters: sub.chapters.map((ch) => {
              if (ch.id !== chapterId) return ch;
              const nextArchived = !ch.archived;
              pushToast(nextArchived ? `Archived chapter "${ch.title}"` : `Restored chapter "${ch.title}"`);
              return { ...ch, archived: nextArchived };
            }),
          };
        })
      );
    },
    [pushToast]
  );

  const addUnit = useCallback((subjectId: string, title: string) => {
    const cleanTitle = stripSyllabusNumberPrefix(title);
    if (!cleanTitle) return;
    const unit = { id: `unit-${crypto.randomUUID()}`, title: cleanTitle };
    setSubjects(previous => previous.map(subject => {
      if (subject.id !== subjectId) return subject;
      const next = normalizeSyllabus(subject);
      return { ...next, units: [...(next.units ?? []), unit] };
    }));
  }, []);
  const updateUnit = useCallback((subjectId: string, unitId: string, patch: { title?: string; archived?: boolean }) => {
    const cleanTitle = patch.title !== undefined ? stripSyllabusNumberPrefix(patch.title) : undefined;
    if (patch.title !== undefined && !cleanTitle) return;
    setSubjects(previous => previous.map(subject => subject.id !== subjectId ? subject : {
      ...subject, units: (normalizeSyllabus(subject).units ?? []).map(unit => unit.id !== unitId ? unit : { ...unit, ...patch, ...(cleanTitle !== undefined ? { title: cleanTitle } : {}) }),
    }));
  }, []);
  const reorderUnit = useCallback((subjectId: string, unitId: string, delta: -1 | 1) => {
    setSubjects(previous => previous.map(subject => subject.id !== subjectId ? subject : { ...subject, units: moveSyllabusItem(normalizeSyllabus(subject).units ?? [], unitId, delta) }));
  }, []);
  const reorderChapter = useCallback((subjectId: string, chapterId: string, delta: -1 | 1) => {
    setSubjects(previous => previous.map(subject => subject.id === subjectId ? moveChapter(subject, chapterId, delta) : subject));
  }, []);
  const addChapter = useCallback(
    (subjectId: string, title: string, topicTitles: string[] = [], unitId?: string) => {
      const cleanTitle = stripSyllabusNumberPrefix(title);
      if (!cleanTitle) return;
      const cleanTopics = topicTitles
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => ({
          id: `tp-${crypto.randomUUID()}`,
          title: t,
          completed: false,
          difficulty: 'medium' as const,
          confidence: 3, confidenceSet:false,
          revisionStatus: 'not_started' as const,
        }));
      const newChapter = {
        id: `ch-${crypto.randomUUID()}`,
        title: cleanTitle,
        topics: cleanTopics,
      };
      setSubjects((prev) =>
        prev.map((sub) =>
          sub.id === subjectId ? (() => {
            const next = normalizeSyllabus(sub);
            const selected = next.units?.find(unit => unit.id === unitId && !unit.archived) ?? next.units?.find(unit => !unit.archived);
            return selected ? { ...next, chapters: [...next.chapters, { ...newChapter, unitId: selected.id }] } : mergeImportedChapters(next, [newChapter]);
          })() : sub
        )
      );
      pushToast(`Added chapter "${cleanTitle}"`);
    },
    [pushToast]
  );

  const addTopic = useCallback(
    (subjectId: string, chapterId: string, title: string, difficulty: TopicItem['difficulty'] = 'medium') => {
      const cleanTitle = title.trim();
      if (!cleanTitle) return;
      const newTopic: TopicItem = {
        id: `tp-${crypto.randomUUID()}`,
        title: cleanTitle,
        completed: false,
        difficulty,
        confidence: 3, confidenceSet:false,
        revisionStatus: 'not_started',
      };
      setSubjects((prev) =>
        prev.map((sub) => {
          if (sub.id !== subjectId) return sub;
          return {
            ...sub,
            chapters: sub.chapters.map((ch) =>
              ch.id === chapterId ? { ...ch, topics: [...ch.topics, newTopic] } : ch
            ),
          };
        })
      );
      pushToast(`Added topic "${cleanTitle}"`);
    },
    [pushToast]
  );

  const deleteTopic = useCallback(
    (subjectId: string, chapterId: string, topicId: string) => {
      setSubjects((prev) =>
        prev.map((sub) => {
          if (sub.id !== subjectId) return sub;
          return {
            ...sub,
            chapters: sub.chapters.map((ch) =>
              ch.id === chapterId
                ? { ...ch, topics: ch.topics.filter((tp) => tp.id !== topicId) }
                : ch
            ),
          };
        })
      );
      pushToast('Topic removed');
    },
    [pushToast]
  );

  type CompletedTaskAttempt = {
    binding: ApprovedCompletedTaskReview;
    workspace: WorkspacePersistence;
    resolve: (applied:boolean) => void;
    startTimer?: number;
    invalidated?: boolean;
    admitted?: boolean;
  };
  const completedTaskAttempt = useRef<CompletedTaskAttempt | null>(null);
  const invalidateCompletedSubject = useCallback((subjectId:string) => {
    const attempt = completedTaskAttempt.current;
    if (attempt && !attempt.admitted && attempt.binding.subjectId === subjectId) attempt.invalidated = true;
  },[]);
  const invalidateCompletedTask = useCallback((taskId:string) => {
    const attempt = completedTaskAttempt.current;
    if (attempt && !attempt.admitted && attempt.binding.rows.some(task=>task.id===taskId)) attempt.invalidated = true;
  },[]);
  const updateSubject = useCallback(
    (subjectId: string, patch: Partial<Omit<Subject, 'id' | 'chapters'>>) => {
      if (patch.name !== undefined || patch.archived !== undefined) {
        invalidateCompletedSubject(subjectId);
        markCalendarWrite();
      }
      setSubjects((prev) =>
        prev.map((sub) => (sub.id === subjectId ? { ...sub, ...patch } : sub))
      );
      pushToast('Subject updated');
    },
    [pushToast,invalidateCompletedSubject,markCalendarWrite]
  );

  type LinkedEditAttempt = {
    anchor: LinkedMilestoneTaskAnchor;
    draft: { title:string; date:string };
    workspace: WorkspacePersistence | undefined;
    resolve: (result: LinkedMilestoneApply) => void;
    invalidated?: boolean;
  };
  const linkedMilestoneAttempt = useRef<LinkedEditAttempt | null>(null);
  // Ordinary edits keep their existing behavior; only a currently submitted
  // linked edit sharing this exact Task or relationship loses permission.
  const invalidateTaskReviewAttempts = useCallback((taskId:string) => {
    invalidateCompletedTask(taskId);
    const attempt=linkedMilestoneAttempt.current;
    if (attempt?.anchor.task.id===taskId) attempt.invalidated=true;
  },[invalidateCompletedTask]);
  const invalidateLinkedGoalAttempt = useCallback((goalId:string, milestones?:GoalItem['milestones']) => {
    const attempt=linkedMilestoneAttempt.current;
    if (!attempt || attempt.anchor.goalId!==goalId) return;
    const matches=milestones?.filter(milestone=>milestone.id===attempt.anchor.milestone.id);
    if (matches?.length!==1 || matches[0]!==attempt.anchor.milestone) attempt.invalidated=true;
  },[]);

  const deleteSubject = useCallback(
    (subjectId: string) => {
      invalidateCompletedSubject(subjectId);
      const linkedAttempt=linkedMilestoneAttempt.current;
      if (linkedAttempt?.anchor.task.subjectId===subjectId) linkedAttempt.invalidated=true;
      setSubjects((prev) => prev.filter((sub) => sub.id !== subjectId));
      setTasks(prev => unassignSubject(prev, subjectId));
      setSessions(prev => unassignSubject(prev, subjectId));
      writeGoalIdentity(prev => unassignSubject(prev, subjectId));
      setNotes(prev => unassignSubject(prev, subjectId));
      setFolders(prev => unassignSubject(prev, subjectId));
      setDecks(prev => unassignSubject(prev, subjectId));
      setQuizzes(prev => unassignSubject(prev, subjectId));
      setExams(prev=>prev.map(exam=>{
        const ids=exam.subjectIds??[exam.subjectId];
        if(!ids.includes(subjectId))return exam;
        const subjectIds=ids.filter(id=>id!==subjectId);
        return {...exam,subjectIds,subjectId:subjectIds[0]??''};
      }));
      setFocusHistory(prev => unassignSubject(prev, subjectId));
      setFocusTimer(prev => prev.subjectId === subjectId ? { ...prev, subjectId: '' } : prev);
      setArchive(prev => removeLegacySubject(prev, subjectId));
      setSelectedSubjectId((curr) => (curr === subjectId ? null : curr));
      pushToast('Subject deleted; linked records kept as unassigned');
    },
    [pushToast,invalidateCompletedSubject,writeGoalIdentity]
  );

  const updateChapter = useCallback(
    (subjectId: string, chapterId: string, title: string, unitId?: string) => {
      const cleanTitle = stripSyllabusNumberPrefix(title);
      if (!cleanTitle) return;
      setSubjects((prev) =>
        prev.map((sub) => {
          if (sub.id !== subjectId) return sub;
          return {
            ...sub,
            chapters: sub.chapters.map((ch) =>
              ch.id === chapterId ? { ...ch, title: cleanTitle, ...(unitId && sub.units?.some(unit => unit.id === unitId && !unit.archived) ? { unitId } : {}) } : ch
            ),
          };
        })
      );
      pushToast('Chapter updated');
    },
    [pushToast]
  );

  const deleteChapter = useCallback(
    (subjectId: string, chapterId: string) => {
      setSubjects((prev) =>
        prev.map((sub) => {
          if (sub.id !== subjectId) return sub;
          return {
            ...sub,
            chapters: sub.chapters.filter((ch) => ch.id !== chapterId),
          };
        })
      );
      setNotes(previous => previous.map(note => removeChapterLink(note, subjectId, chapterId)));
      setDecks(previous => previous.map(deck => removeChapterLink(deck, subjectId, chapterId)));
      setQuizzes(previous => previous.map(quiz => removeChapterLink(quiz, subjectId, chapterId)));
      pushToast('Chapter deleted; linked resources kept');
    },
    [pushToast]
  );

  // Task mutations
  const addTask = useCallback(
    (t: Omit<TaskItem, 'id'>, quiet = false) => {
      const id = `tsk-${crypto.randomUUID()}`;
      setTasks((prev) => [{ ...t, id }, ...prev]);
      if (!quiet) pushToast(`Task created: ${t.title}`);
      return id;
    },
    [pushToast]
  );

  const updateTask = useCallback((id: string, patch: Partial<TaskItem>) => {
    invalidateTaskReviewAttempts(id);
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    if (patch.status !== undefined) {
      const nextDone = patch.status === 'done';
      setGoals((prev) => syncGoalsForTaskStatusChange(prev, id, nextDone));
    }
  }, [invalidateTaskReviewAttempts]);

  const [linkedMilestoneStage,setLinkedMilestoneStage] = useState<{
    attempt: LinkedEditAttempt; next?:TaskItem;
  } | null>(null);
  const ownsLinkedWorkspace = useCallback((attempt:Pick<LinkedEditAttempt,'anchor'|'workspace'>) =>
    mountedWorkspaceRef.current && liveFixtureWorkspace.current===attempt.workspace &&
    !workspaceReplacementRef.current && !taskWorkspaceReplacingRef.current &&
    taskWorkspaceEpochRef.current===attempt.anchor.workspaceEpoch,[]);
  useLayoutEffect(() => () => {
    linkedMilestoneAttempt.current?.resolve('stale');
    linkedMilestoneAttempt.current=null;
  },[]);
  useLayoutEffect(() => {
    if (!linkedMilestoneStage) return;
    const {attempt,next}=linkedMilestoneStage;
    if (linkedMilestoneAttempt.current!==attempt) return;
    const finish = (result:LinkedMilestoneApply) => {
      linkedMilestoneAttempt.current=null;
      setLinkedMilestoneStage(null);
      attempt.resolve(result);
    };
    if (!ownsLinkedWorkspace(attempt)) return finish('stale');
    const snapshot=latestSnapshotRef.current;
    if (next) {
      // This only verifies the local transition, never the autosave.
      return finish(hasExactLinkedMilestone(snapshot,attempt.anchor) &&
        snapshot.tasks.includes(next) ? 'applied' : 'stale');
    }
    // This admission itself was queued at transition priority. Read both
    // independent React slices after older batched Task/Goal work commits.
    if (attempt.invalidated) return finish('stale');
    const edit=planLinkedMilestoneEdit(snapshot,attempt.anchor,taskWorkspaceEpochRef.current,attempt.draft);
    if (edit.kind!=='change') return finish(edit.kind);
    const changed={...attempt.anchor.task,...edit.patch};
    invalidateCompletedTask(attempt.anchor.task.id);
    setTasks(current => !attempt.invalidated && ownsLinkedWorkspace(attempt) && hasExactLinkedMilestone(latestSnapshotRef.current,attempt.anchor)
      ? applyLinkedMilestoneTaskPatch(current,attempt.anchor,changed) : current);
    setLinkedMilestoneStage({attempt,next:changed});
  },[linkedMilestoneStage,ownsLinkedWorkspace,invalidateCompletedTask]);

  const updateLinkedMilestoneTask = async (
    anchor:LinkedMilestoneTaskAnchor, draft:{ title:string; date:string },
  ):Promise<LinkedMilestoneApply> => {
    if (!ownsLinkedWorkspace({anchor,workspace}) || linkedMilestoneAttempt.current) return 'stale';
    const review=planLinkedMilestoneEdit(latestSnapshotRef.current,anchor,taskWorkspaceEpochRef.current,draft);
    if (review.kind!=='change') return review.kind;
    return new Promise(resolve=>{
      const attempt:LinkedEditAttempt={anchor,draft:{...draft},workspace,resolve};
      linkedMilestoneAttempt.current=attempt;
      startTransition(()=>{setLinkedMilestoneStage({attempt});});
    });
  };

  const removeSelectedTasks = useCallback((ids: string[]) => {
    for (const id of ids) invalidateTaskReviewAttempts(id);
    const removed = new Set(ids);
    setTasks(prev => prev.filter(task => !removed.has(task.id)));
    setGoals(prev => removeTaskLinks(prev, ids));
    setSessions(prev => detachPlannerTasks(prev, removed));
  }, [invalidateTaskReviewAttempts]);

  const deleteTasks = useCallback((ids: string[]) => {
    removeSelectedTasks(ids);
    pushToast(`Deleted ${ids.length} task${ids.length === 1 ? '' : 's'}`);
  }, [removeSelectedTasks,pushToast]);

  const [completedTaskStage,setCompletedTaskStage] = useState<{
    attempt:CompletedTaskAttempt; applied?:true;
  } | null>(null);
  const ownsCompletedTaskReview = useCallback((attempt:Pick<CompletedTaskAttempt,'binding'|'workspace'>) =>
    mountedWorkspaceRef.current && liveFixtureWorkspace.current === attempt.workspace &&
    taskWorkspaceEpochRef.current === attempt.binding.workspaceEpoch && !taskWorkspaceReplacingRef.current &&
    !workspaceReplacementRef.current && !reviewedAttempt.current && attempt.binding.stillAuthorized(),[]);
  useLayoutEffect(() => () => {
    const attempt = completedTaskAttempt.current;
    if (attempt) {
      window.clearTimeout(attempt.startTimer);
      attempt.resolve(false);
      completedTaskAttempt.current = null;
    }
  },[]);
  useLayoutEffect(() => {
    if (!completedTaskStage || completedTaskAttempt.current !== completedTaskStage.attempt) return;
    const {attempt,applied} = completedTaskStage;
    const finish = (ok:boolean) => {
      setCompletedTaskStage(null);
      attempt.resolve(ok);
    };
    if (applied) return finish(true);
    // Wait at transition priority before admission. Earlier queued Task/Subject
    // updates must be present before the irreversible multi-cell cleanup starts.
    if (attempt.invalidated || !ownsCompletedTaskReview(attempt) ||
        !completedTaskReviewMatches(latestSnapshotRef.current,attempt.binding)) return finish(false);
    attempt.admitted = true;
    removeSelectedTasks(attempt.binding.rows.map(row=>row.id));
    setCompletedTaskStage({attempt,applied:true});
  },[completedTaskStage,ownsCompletedTaskReview,removeSelectedTasks]);

  const commitCompletedTaskReview: AppContextValue['commitCompletedTaskReview'] = async (binding) => {
    if (!workspace || completedTaskAttempt.current || !ownsCompletedTaskReview({binding,workspace}) ||
        !completedTaskReviewMatches(latestSnapshotRef.current,binding)) return 'stale';
    let attempt:CompletedTaskAttempt | undefined;
    try {
      const removed = new Set(binding.rows.map(row=>row.id));
      const hasCleanup = (data: WorkspaceSnapshot | undefined) => Boolean(data &&
        !data.tasks.some(row=>removed.has(row.id)) &&
        !hasGoalMilestoneForAnyTask(removed, data.goals) &&
        !data.sessions.some(row=>row.linkedTaskId && removed.has(row.linkedTaskId)));
      const applied = await new Promise<boolean>(resolve => {
        const request:CompletedTaskAttempt = {binding,workspace,resolve};
        attempt = request;
        completedTaskAttempt.current = request;
        // Don't let a nested confirmation click get ahead of another intent
        // dispatched during the same browser event (including its microtasks).
        request.startTimer = window.setTimeout(() => {
          if (completedTaskAttempt.current !== request) return resolve(false);
          startTransition(()=>setCompletedTaskStage({attempt:request}));
        },0);
      });
      if (!applied) return 'stale';
      if (!attempt || !ownsCompletedTaskReview(attempt) || !hasCleanup(latestSnapshotRef.current)) return 'unverified';
      await saveLatestOrdinaryWorkspace();
      const verified = () => Boolean(attempt && ownsCompletedTaskReview(attempt) && !workspace.writer.hasPending?.() &&
        hasCleanup(savedSnapshot.current) && hasCleanup(latestSnapshotRef.current));
      if (!verified()) return 'unverified';
      // A resolved ordinary save is not necessarily a write. Independent readback
      // proves absence of exactly the selected IDs and cleanup of their links.
      if (exactWriter) {
        const persisted = await exactWriter.inspect();
        return verified() && persisted?.revision === exactWriter.getRevision() && hasCleanup(persisted?.data)
          ? 'saved' : 'unverified';
      }
      const persisted = browserUserId ? await workspace.writer.inspectSavedRecurringWorkspace?.() : undefined;
      return verified() && hasCleanup(persisted) ? 'saved' : 'unverified';
    } catch {
      return 'unverified';
    } finally {
      if (completedTaskAttempt.current === attempt) completedTaskAttempt.current = null;
    }
  };

  const toggleTaskStatus = useCallback((id: string) => {
    invalidateTaskReviewAttempts(id);
    const existing = tasksRef.current.find((t) => t.id === id);
    const nextDone = existing ? existing.status !== 'done' : true;
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, status: nextDone ? 'done' : 'todo' } : t))
    );
    setGoals((prev) => syncGoalsForTaskStatusChange(prev, id, nextDone));
  }, [invalidateTaskReviewAttempts]);

  const toggleSubtask = useCallback((taskId: string, subtaskId: string) => {
    invalidateTaskReviewAttempts(taskId);
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id !== taskId) return t;
        return {
          ...t,
          subtasks: t.subtasks.map((st) => (st.id === subtaskId ? { ...st, done: !st.done } : st)),
        };
      })
    );
  }, [invalidateTaskReviewAttempts]);

  // Study Session mutations
  const addSession = useCallback(
    (session: Omit<StudySession, 'id'>, weekdays: number[] = [], quiet = false, endDate = '') => {
      if (!validSeriesEnd(session.date, weekdays, endDate)) { pushToast(endHint); return; }
      const createdId = `ses-${crypto.randomUUID()}`;
      const previewEntry: StudySession = { ...session, id: createdId };
      const appliesToDate = weekdays.length === 0 || weekdays.includes(session.dayIndex);
      const nextSessions = appliesToDate ? [...sessions, previewEntry] : sessions;
      const dailyLoadHours = plannedBlocksForDay(nextSessions, session.date).reduce(
        (sum, block) => sum + (block.to - block.from),
        0,
      );

      if (weekdays.length) {
        const clock = (hours: number) => {
          const minutes = Math.round(hours * 60) % 1440;
          return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        };
        setArchive(previous => {
          const archive = previous ?? { recurring_events: [], recurrence_exceptions: [], recurrence_overrides: [], tasks: [] };
          const id = freshSeriesId(archive);
          return {
            ...archive,
            recurring_events: [...archive.recurring_events, {
              id, title: session.title, weekdays: weekdays.join(','), valid_from: session.date, ...(endDate && {valid_until:endDate}),
              start_time: clock(session.startHour), end_time: clock(session.startHour + session.durationHours),
              subject_id: null, studyflowSubjectId: session.subjectId, blockType: session.blockType, countsTowardStudy: session.countsTowardStudy,
              alarms: session.alarms, location: session.location, notes: session.notes,
            }],
          };
        });
      } else {
        setSessions(previous => [...previous, previewEntry]);
        if (desktop) {
          setNativeCalendarSync(previous =>
            enqueueOrdinaryBlockMutation(previous, { publisher,
              session: previewEntry,
              subjects,
            }),
          );
        }
      }

      const durationText = formatSessionDurationCompact(session.durationHours);
      const loadText = formatSessionDurationCompact(dailyLoadHours);
      if (!quiet) pushToast(
        `Scheduled "${session.title}" · ${durationText} · ${loadText} daily load`,
        'session-activity',
      );
      return weekdays.length ? undefined : createdId;
    },
    [desktop, publisher, pushToast, sessions, subjects],
  );

  const plannerPlacementAvailable = useCallback(() =>
    mountedWorkspaceRef.current && !workspaceReplacementRef.current && !taskWorkspaceReplacingRef.current, []);

  type MicroReviewAttempt = {
    selected: readonly ReviewedMicroReview[];
    epoch: number;
    workspace: WorkspacePersistence | undefined;
    resolve: (ok: boolean) => void;
  };
  const microReviewAttempt = useRef<MicroReviewAttempt | null>(null);
  const [microReviewStage, setMicroReviewStage] = useState<{
    attempt: MicroReviewAttempt;
    additions?: StudySession[];
  } | null>(null);
  const ownsMicroReview = useCallback((attempt: MicroReviewAttempt) =>
    plannerPlacementAvailable() && liveFixtureWorkspace.current === attempt.workspace &&
    taskWorkspaceEpochRef.current === attempt.epoch, [plannerPlacementAvailable]);
  useLayoutEffect(() => () => {
    microReviewAttempt.current?.resolve(false);
    microReviewAttempt.current = null;
  },[]);
  useLayoutEffect(() => {
    if (!microReviewStage || microReviewAttempt.current !== microReviewStage.attempt) return;
    const {attempt,additions} = microReviewStage;
    const finish = (ok: boolean) => {
      microReviewAttempt.current = null;
      setMicroReviewStage(null);
      attempt.resolve(ok);
    };
    if (!ownsMicroReview(attempt)) return finish(false);
    // This is only the local Planner receipt, not a persisted-write guarantee.
    const current = latestSnapshotRef.current;
    if (additions) return finish(additions.every(row => current.sessions.includes(row)));

    // Admission shares the transition lane so older calendar/deck/subject
    // updates (including a separately stored recurrence) become visible first.
    const now = new Date();
    const hidden = new Set([...current.sessions.map(row => row.id), ...(current.removedOccurrences ?? [])]);
    const projected = current.legacyArchive
      ? [...current.sessions, ...legacyOccurrences(current.legacyArchive, calendarProjectionDates(localDay(now)))
          .filter(row => !hidden.has(row.id))]
      : current.sessions;
    const placements = validateMicroReviewBatch(attempt.selected, current.decks, current.subjects, projected, now);
    if (!placements) return finish(false);
    const rows = placements.map(row => ({ ...row, id: `ses-${crypto.randomUUID()}` }));
    setSessions(previous => previous === current.sessions && microReviewAttempt.current === attempt &&
      ownsMicroReview(attempt) && latestSnapshotRef.current === current ? [...previous, ...rows] : previous);
    setMicroReviewStage({ attempt, additions: rows });
  }, [microReviewStage,ownsMicroReview]);

  const approveFlashcardMicroReviews: AppContextValue['approveFlashcardMicroReviews'] = async (selected, epoch) => {
    if (microReviewAttempt.current || !plannerPlacementAvailable() || taskWorkspaceEpochRef.current !== epoch) return false;
    return new Promise(resolve => {
      const attempt = { selected:selected.map(row => ({...row})), epoch, workspace, resolve };
      microReviewAttempt.current = attempt;
      startTransition(() => setMicroReviewStage({ attempt }));
    });
  };

  const beginPlannerTaskPlacement = useCallback((task: TaskItem) => {
    if (!plannerPlacementAvailable()) return;
    const current = latestSnapshotRef.current;
    const epoch = taskWorkspaceEpochRef.current;
    const placement = captureTaskPlacement(task, epoch);
    if (!resolveTaskPlacement(current.tasks, placement, epoch) ||
        scheduledPlannerTaskIds(current.sessions, new Date()).has(placement.taskId)) return;
    return placement;
  }, [plannerPlacementAvailable]);

  const addPlannerTaskSession = useCallback<AppContextValue['addPlannerTaskSession']>((placement, fields) => {
    const current = latestSnapshotRef.current;
    const task = plannerPlacementAvailable()
      ? resolveTaskPlacement(current.tasks, placement, taskWorkspaceEpochRef.current) : undefined;
    if (!task || scheduledPlannerTaskIds(current.sessions, new Date()).has(task.id)) {
      pushToast('This task changed or is already scheduled. Choose it again in Unscheduled Tasks.');
      return;
    }
    if (!Number.isFinite(plannerBlockStart(fields.date, fields.startHour)) ||
        !Number.isFinite(fields.durationHours) || fields.durationHours <= 0 || fields.durationHours > 24) {
      pushToast('Choose a valid date and time for this task.');
      return;
    }
    let id: string | undefined;
    // Publish the new exact link before a second click/drop can admit the same task.
    flushSync(() => {
      const dayIndex = (new Date(fields.date + 'T12:00:00').getDay() + 6) % 7;
      id = addSession({
        title: fields.title?.trim() || task.title,
        subjectId: task.subjectId,
        linkedTaskId: task.id,
        date: fields.date, dayIndex, startHour: fields.startHour, durationHours: fields.durationHours,
        status: 'upcoming', blockType: 'study', countsTowardStudy: true,
        ...(fields.alarms ? { alarms: fields.alarms } : {}),
        location: fields.location || 'Study Workspace', notes: fields.notes ?? task.description,
      });
    });
    return id;
  }, [addSession, plannerPlacementAvailable, pushToast]);

  const openPlannerLinkedTask = useCallback((sessionId: string, expectedTaskId: string) => {
    const current = latestSnapshotRef.current;
    const blocks = current.sessions.filter(session => session.id === sessionId && !session.recurring);
    const taskId = blocks.length === 1 ? blocks[0].linkedTaskId : undefined;
    const matches = taskId ? current.tasks.filter(task => task.id === taskId) : [];
    if (!plannerPlacementAvailable() || taskId !== expectedTaskId || matches.length !== 1) {
      pushToast('The linked task is no longer available.');
      return;
    }
    setTaskDueView({ scope: 'all', taskId: matches[0].id, subjectId: matches[0].subjectId || undefined });
    setRoute('tasks');
  }, [plannerPlacementAvailable, pushToast, setRoute]);

  const updateSession = useCallback((id: string, input: Partial<StudySession>) => {
    // Links are immutable through ordinary calendar edits; task removal detaches them separately.
    const { linkedTaskId: _ignored, ...patch } = input;
    const liveSaved = latestSnapshotRef.current.sessions.find(item => item.id === id);
    const projected = liveSaved ?? sessions.find(item => item.id === id);
    setSessions(prev => {
      if (prev.some(item => item.id === id)) return prev.map(item => item.id === id ? { ...item, ...patch } : item);
      // A missing linked block was deleted, not a legacy occurrence awaiting an override.
      return projected && !projected.linkedTaskId ? [...prev, { ...projected, ...patch }] : prev;
    });
    if (desktop && projected && (liveSaved || !projected.linkedTaskId)) {
      const nextBlock: StudySession = { ...projected, ...patch };
      setNativeCalendarSync(previous => {
        if (previous && !isOrdinaryPlannerBlock(nextBlock)) {
          return dropUnsentNativeBlock(previous, `session:${nextBlock.id}`);
        }
        return enqueueOrdinaryBlockMutation(previous, { publisher,
          session: nextBlock,
          subjects,
        });
      });
    }

    if (
      projected &&
      patch.durationHours !== undefined &&
      Math.abs(patch.durationHours - projected.durationHours) > 0.001
    ) {
      const updated: StudySession = { ...projected, ...patch };
      const nextSessions = sessions.some(item => item.id === id)
        ? sessions.map(item => (item.id === id ? updated : item))
        : [...sessions, updated];
      const dailyLoadHours = plannedBlocksForDay(nextSessions, updated.date).reduce(
        (sum, block) => sum + (block.to - block.from),
        0,
      );
      const durationText = formatSessionDurationCompact(updated.durationHours);
      const loadText = formatSessionDurationCompact(dailyLoadHours);
      pushToast(
        `Resized "${updated.title}" to ${durationText} · ${loadText} daily load`,
        'session-activity',
      );
    }
  }, [desktop, publisher, sessions, subjects, pushToast]);

  const applySeries = (next: ReturnType<typeof changeSeries>) => {
    if (!next) return false;
    setArchive(next.archive);
    setSessions(next.saved);
    setRemovedOccurrences(next.hidden);
    return true;
  };

  const updateRecurringSeries = archive && ((id: number, title: string, startHour: number, durationHours: number, fields?: Pick<StudySession, 'blockType' | 'countsTowardStudy' | 'alarms'>, subjectId?: string, weekdays?: number[], from?: string, details?: Pick<StudySession, "notes" | "location">, endDate?: string) => {
    const clock = (hours: number) => {
      const minutes = Math.round(hours * 60) % 1440;
      return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    };
    const row = archive.recurring_events.find(item => item.id === id);
    if (!row) return;
    const patch = {
      title, ...fields, ...details, ...(endDate !== undefined && {valid_until:endDate || undefined}), ...(weekdays && { weekdays: weekdays.join(',') }),
      subject_id: subjectId === undefined ? row.subject_id : Number(subjectId.replace('legacy-subject-', '')) || null,
      studyflowSubjectId: subjectId ?? row.studyflowSubjectId,
      start_time: clock(startHour), end_time: clock(startHour + durationHours),
    };
    if (from) {
      applySeries(changeSeries(archive, savedSessions, removedOccurrences, from, true, patch));
    } else {
      setArchive(previous => previous && ({ ...previous,
        recurring_events: previous.recurring_events.map(item => item.id === id ? { ...item, ...patch } : item),
      }));
    }
  });

  const deleteSession = useCallback(
    (id: string) => {
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (desktop) setNativeCalendarSync(previous =>
        previous ? dropUnsentNativeBlock(previous, `session:${id}`) : previous,
      );
      if (id.startsWith('legacy-series-')) setRemovedOccurrences(previous => [...new Set([...previous, id])]);
      pushToast('Study session removed');
    },
    [desktop, pushToast]
  );

  const removePlannerBlock: AppContextValue['removePlannerBlock'] = (target, scope, epoch, snapshot) => {
    const current = latestSnapshotRef.current;
    const matches = agendaSessionsOnDate(current, target.date).filter(row => row.id === target.id);
    if (!plannerPlacementAvailable() || issuedCalendarWrites.current !== latestSettledCalendarWrites.current ||
        epoch !== taskWorkspaceEpochRef.current || matches.length !== 1 ||
        JSON.stringify(matches[0]) !== JSON.stringify(target) ||
        snapshot !== seriesSnapshot(current.legacyArchive, current.sessions, current.removedOccurrences ?? [], target.id)) return false;
    if (scope === 'one') {
      deleteSession(target.id);
      return true;
    }
    if (!current.legacyArchive || !applySeries(changeSeries(current.legacyArchive, current.sessions,
        current.removedOccurrences ?? [], target.id, scope === 'future'))) return false;
    pushToast(scope === 'future' ? 'This and future occurrences removed' : 'Recurring series removed');
    return true;
  };

  // Goal mutations
  const addGoal = useCallback(
    (g: Omit<GoalItem, 'id'>) => {
      const row = makeGoalRow(g);
      writeGoalIdentity(prev => [row, ...prev]);
      pushToast(`Goal added: ${g.title}`);
    },
    [pushToast, writeGoalIdentity]
  );

  const createPipGoal: AppContextValue['createPipGoal'] = (g, expectedEpoch) => {
    if (!mountedWorkspaceRef.current || liveFixtureWorkspace.current !== workspace ||
        workspaceReplacementRef.current || taskWorkspaceReplacingRef.current ||
        taskWorkspaceEpochRef.current !== expectedEpoch ||
        issuedGoalIdentityWrites.current !== settledGoalIdentityWrites ||
        hasGoalNameCollision(latestSnapshotRef.current.goals, g.title, g.subjectId)) return;
    const row = makeGoalRow(g);
    writeGoalIdentity(previous => hasGoalNameCollision(previous, g.title, g.subjectId) ? previous : [row, ...previous]);
    return row.id;
  };

  const updateGoal = useCallback((id: string, patch: Partial<GoalItem>, rebaseIntent?: GoalTargetRebaseIntent) => {
    if (patch.milestones !== undefined) invalidateLinkedGoalAttempt(id,patch.milestones);
    const referenceDay = rebaseIntent ? localDay() : undefined;
    const writer = Object.hasOwn(patch, 'title') || Object.hasOwn(patch, 'subjectId') ? writeGoalIdentity : setGoals;
    const update = () => writer(previous => previous.map(goal => {
      if (goal.id !== id) return goal;
      const next = { ...goal, ...patch };
      if (rebaseIntent && rebaseIntent.workspaceEpoch === taskWorkspaceEpochRef.current &&
          !workspaceReplacementRef.current && !taskWorkspaceReplacingRef.current) {
        const live = reviewGoalTargetRebase(goal, patch, referenceDay);
        // If the approved preview stopped matching, save only the ordinary
        // edit and keep the live recorded progress. Do not compute a new consent.
        if (live && live.key === rebaseIntent.review.key) next.current = live.current;
      }
      if (next.target > 0 && next.current >= next.target) {
        next.completedAt = goal.completedAt ?? new Date().toISOString();
      } else {
        delete next.completedAt;
      }
      return next;
    }));
    // Opt-in validation must not overtake an earlier queued Task/milestone
    // update in this same Goals state lane.
    if (rebaseIntent) startTransition(update);
    else update();
  }, [invalidateLinkedGoalAttempt, writeGoalIdentity]);

  const deleteGoal = useCallback((id: string) => {
    invalidateLinkedGoalAttempt(id);
    setGoals(previous => previous.filter(goal => goal.id !== id));
    pushToast('Goal removed');
  }, [pushToast]);

  // Notes mutations
  const updateNote = useCallback((id: string, patch: Partial<NoteItem>) => {
    setNotes((prev) => prev.map((n) => {
      if (n.id !== id) return n;
      const next = {...n, ...patch};
      return {...next, syllabusLinks: sanitizeSyllabusLinks(subjects.find(subject => subject.id === next.subjectId), next.syllabusLinks)};
    }));
  }, [subjects]);

  const createNote = useCallback(
    (
      subjectId: string,
      folderId: string,
      draft?: Partial<Pick<NoteItem, 'title' | 'content' | 'attachments' | 'pdf' | 'originalFont' | 'fontMode' | 'tags' | 'syllabusLinks'>>
    ) => {
      const id = `note-${crypto.randomUUID()}`;
      const folder = folders.find(item => item.id === folderId);
      subjectId = folder?.subjectId || subjectId;
      const links = folder?.unitId
        ? { ...draft?.syllabusLinks, unitIds: [...(draft?.syllabusLinks?.unitIds ?? []), folder.unitId] }
        : draft?.syllabusLinks;
      const newNote: NoteItem = {
        id,
        folderId: folderId === 'fld-all' ? 'notes' : folderId,
        subjectId,
        syllabusLinks: sanitizeSyllabusLinks(subjects.find(subject => subject.id === subjectId), links),
        title: draft?.title ?? 'Untitled Study Note',
        updatedAt: 'Just now',
        pinned: false,
        tags: draft?.tags ?? ['Draft'],
        content: draft?.content ?? '',
        linkedResources: [],
        attachments: draft?.attachments ?? [],
        pdf: draft?.pdf,
        originalFont: draft?.originalFont,
        fontMode: draft?.fontMode,
        pdfHighlights: [],
      };
      setNotes((prev) => [newNote, ...prev]);
      setSelectedNoteId(id);
      playSessionStartChime();
      pushToast('New note created');
      return id;
    },
    [pushToast, folders, subjects]
  );

  // Flashcards mutations
  const addDeck = useCallback(
    (deck: Omit<FlashcardDeck, 'id' | 'lastReviewed' | 'retentionRate'>) => {
      const id = `deck-${crypto.randomUUID()}`;
      setDecks((prev) => [
        {
          ...deck,
          syllabusLinks: sanitizeSyllabusLinks(subjects.find(subject=>subject.id===deck.subjectId),deck.syllabusLinks),
          id,
          lastReviewed: 'Just created',
          retentionRate: 0,
        },
        ...prev,
      ]);
      pushToast(`Deck created: ${deck.title}`);
      return id;
    },
    [pushToast, subjects]
  );

  const deleteDeck = useCallback(
    (id: string) => {
      setDecks((prev) => prev.filter((d) => d.id !== id));
      setFlashcards((prev) => prev.filter((c) => c.deckId !== id));
      playSessionStartChime();
      pushToast('Flashcard deck deleted');
    },
    [pushToast]
  );

  const addFlashcard = useCallback(
    (card: Omit<FlashcardItem, 'id' | 'intervalDays' | 'easeFactor' | 'dueToday' | 'mastery'>) => {
      setFlashcards((prev) => [
        {
          ...card,
          id: crypto.randomUUID(),
          intervalDays: 1,
          easeFactor: 2.5,
          dueToday: true,
          mastery: 'new',
        },
        ...prev,
      ]);
      pushToast('Flashcard added to deck');
    },
    [pushToast]
  );

  const importFlashcardsBulk = useCallback(
    (deckId: string, cards: Array<{ front: string; back: string; hint?: string }>) => {
      if (!cards.length) return 0;
      const newItems: FlashcardItem[] = cards.map((card) => ({
        id: crypto.randomUUID(),
        deckId,
        front: card.front,
        back: card.back,
        ...(card.hint !== undefined ? { hint: card.hint } : {}),
        intervalDays: 1,
        easeFactor: 2.5,
        dueToday: true,
        mastery: 'new',
      }));
      setFlashcards((prev) => [...newItems, ...prev]);
      pushToast(`Imported ${newItems.length} flashcard${newItems.length === 1 ? '' : 's'}`);
      return newItems.length;
    },
    [pushToast]
  );

  // Only undo an unmodified review snapshot from this exact workspace.
  const undoRecord = useRef<{before:FlashcardReviewData;after:typeof flashcardReview;epoch:number} | null>(null);
  const undoReview = useCallback((epoch:number|undefined) => {
    const record = undoRecord.current;
    if (!record || record.epoch !== epoch || epoch !== taskWorkspaceEpochRef.current ||
        !mountedWorkspaceRef.current || liveFixtureWorkspace.current !== workspace || workspaceReplacementRef.current ||
        taskWorkspaceReplacingRef.current || record.after !== latestFlashcardReview.current ||
        record.after.settled !== issuedFlashcardUpdates.current) return false;
    undoRecord.current = null;
    flushSync(()=>dispatchFlashcardUpdate(current=>current===record.after ? record.before : current));
    return latestFlashcardReview.current.cards===record.before.cards;
  },[workspace,dispatchFlashcardUpdate]);

  const reviewFlashcard = useCallback((card: FlashcardItem, rating: ReviewRating, epoch: number | undefined) => {
    const ownsReview = () => epoch !== undefined && mountedWorkspaceRef.current &&
      liveFixtureWorkspace.current === workspace && !workspaceReplacementRef.current &&
      !taskWorkspaceReplacingRef.current && taskWorkspaceEpochRef.current === epoch &&
      latestSnapshotRef.current.decks.filter(deck => deck.id === card.deckId).length === 1;
    const baseline = latestFlashcardReview.current;
    // An earlier queued delete/import/replacement must settle before a
    // synchronous rating can be accepted or exposed to the workspace writer.
    if (!ownsReview() || baseline.settled !== issuedFlashcardUpdates.current) return false;
    const next = applyExactFlashcardReview(baseline, card, rating, new Date(),
      !demo && Boolean(workspace && (desktop || browserUserId)));
    if (!next) return false;
    flushSync(() => dispatchFlashcardUpdate(current => ownsReview() && current === baseline ? next : current));
    if (latestFlashcardReview.current.cards !== next.cards || epoch===undefined) return false;
    undoRecord.current={before:baseline,after:latestFlashcardReview.current,epoch};
    return true;
  }, [workspace, desktop, browserUserId, demo, dispatchFlashcardUpdate]);

  // Exams mutations
  const addExam = useCallback(
    (exam: Omit<ExamItem, 'id' | 'mockHistory'>) => {
      setExams((prev) => [...prev, { ...exam, id: `ex-${Date.now()}`, mockHistory: [] }]);
      pushToast(`Exam added: ${exam.title}`);
    },
    [pushToast]
  );

  const updateExam = useCallback((id: string, patch: Partial<Omit<ExamItem, 'id' | 'mockHistory'>>) => {
    setExams(previous => previous.map(exam => exam.id === id ? { ...exam, ...patch } : exam));
    pushToast('Exam updated');
  }, [pushToast]);

  const deleteExam = useCallback((id: string) => {
    setExams(previous => previous.filter(exam => exam.id !== id));
    pushToast('Exam deleted');
  }, [pushToast]);

  const deleteQuiz = useCallback((id: string) => {
    setQuizzes((previous) => previous.filter((quiz) => quiz.id !== id));
    playSessionStartChime();
    pushToast('Practice test deleted');
  }, [pushToast]);

  const updateQuizQuestionExplanation = useCallback(
    (quizId: string, questionId: string, explanation: string) => {
      setQuizzes((previous) =>
        previous.map((quiz) => {
          if (quiz.id !== quizId) return quiz;
          return {
            ...quiz,
            questions: quiz.questions.map((q) =>
              q.id === questionId ? { ...q, explanation } : q
            ),
          };
        })
      );
      pushToast('Explanation updated');
    },
    [pushToast]
  );

  const openStudyLab = useCallback((launch?: Partial<StudyLabLaunchState>) => {
    setStudyLabLaunch({
      tab: launch?.tab ?? 'playground',
      ...launch,
    });
    setRoute('lab');
  }, []);

  const clearStudyLabLaunch = useCallback(() => {
    setStudyLabLaunch(null);
  }, []);

  const saveTestDraft = useCallback((id:string,draft:PracticeQuiz['draft'])=>{
    setQuizzes(previous=>previous.map(q=>q.id===id ? {...q,draft} : q));
  },[]);
  const recordQuizScore = useCallback((quizId: string, attempt: PracticeAttempt) => {
    setQuizzes(previous => previous.map(quiz => {
      if (quiz.id !== quizId || quiz.attempts?.some(a=>a.id===attempt.id)) return quiz;
      return { ...quiz, draft:undefined, lastScore: attempt.score, attempts: [...(quiz.attempts ?? []), attempt] };
    }));
    setXpPoints(points => points + 80);
  }, []);

  const snoozeReminder = useCallback((id:string, until:number) => {
    setNotifications(prev => prev.map(n => n.id === id ? {...n,read:true,snoozedUntil:until} : n));
  }, []);
  const deliverReminder = useCallback((item:NotificationItem) => {
    setNotifications(prev => {
      let count = 0;
      return [item,...prev.filter(n => n.id !== item.id && (!n.id.startsWith('pc:') ||
        (n.snoozedUntil && n.snoozedUntil>(item.createdAt??0)) || ++count < 150))];
    });
  }, []);
  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const updatePreferences = useCallback((patch: Partial<UserPreferences>) => {
    // Commit preferences and the idle dial in the same render. Active and
    // paused runs keep their original target until the next round.
    if (patch.pomodoroFocusMin != null) {
      const minutes = patch.pomodoroFocusMin;
      setFocusTimer(current => syncIdlePomodoro(current, minutes));
    }
    const attempt = activePipMemory.current;
    const field = attempt?.binding.field;
    const protectSibling = field && Object.hasOwn(patch, 'pipMemory');
    const changesTarget = protectSibling && (patch.pipMemory?.[field] !== latestSnapshotRef.current.preferences.pipMemory?.[field] ||
      !Object.keys(patch.pipMemory ?? {}).length);
    if (attempt && (changesTarget || (patch.pipMemoryEnabled === false && attempt.binding.action === 'remember'))) {
      attempt.invalidated = true;
    }
    setPreferences(previous => ({
      ...previous, ...patch,
      ...(field && protectSibling && !changesTarget
        ? { pipMemory: patchMemoryField(patch.pipMemory, field, previous.pipMemory?.[field]) }
        : {}),
    }));
  }, [setFocusTimer]);

  // Whole-snapshot actions share the A04 lane. Derive replacement only AFTER any exact note
  // ACK and ordinary flush, and do not let an old render's autosave overwrite the replacement.
  // Hold the replacement fence until reload, so the old renderer cannot autosave over the import.
  const saveStudyRecord = (row:FocusHistoryItem, original:FocusHistoryItem|undefined, complete:boolean) =>
    queueExclusiveWorkspaceWrite(async () => {
      if (!exactWriter || workspaceReplacementRef.current || reviewedAttempt.current || taskWorkspaceReplacingRef.current)
        throw Error('Workspace is busy. Try again after saving.');
      await saveLatestOrdinaryWorkspace();
      await workspace!.writer.flush();
      const base = latestSnapshotRef.current;
      const current = base.focusHistory.find(item=>item.id===row.id);
      const task = base.tasks.find(item=>item.id===row.taskId && item.subjectId===row.subjectId);
      if (base !== savedSnapshot.current || current !== original || (row.taskId && !task) ||
          (!(current?.subjectId==='' && row.subjectId==='') && !base.subjects.some(s=>s.id===row.subjectId)) || latestPlannerFocusTimer.current.running)
        throw Error('Study data changed or focus is running. Pause and reopen History.');
      const next = {...base,
        focusHistory: current ? base.focusHistory.map(item=>item===current?row:item) : [row,...base.focusHistory],
        tasks: complete && task ? base.tasks.map(item=>item===task?{...task,status:'done' as const}:item) : base.tasks,
        goals: complete && task ? syncGoalsForTaskStatusChange(base.goals,task.id,true) : base.goals};
      workspaceReplacementRef.current = true;
      localReplacementWriting.current = true;
      try {
        await exactWriter.saveExact(next);
        flushSync(()=>{
          setFocusHistory(next.focusHistory);
          if (complete && task) {
            setTasks(prev=>prev.map(item=>item.id===task.id?{...item,status:'done'}:item));
            setGoals(prev=>syncGoalsForTaskStatusChange(prev,task.id,true));
          }
        });
      } finally {
        localReplacementWriting.current = false;
        workspaceReplacementRef.current = false;
        void saveLatestOrdinaryWorkspace().catch(()=>{});
      }
    });

  // Offline desktop only. The caller previews exactly this revision, obtains
  // approval from the turn controller and returns its single-use token.
  const practiceWriter = workspace?.offlineAchievements && !workspace.desktopSession &&
    exactWriter?.save.trackDeferredWrites && exactWriter.save.flushOrdinary ? exactWriter : undefined;
  const readPipPractice = practiceWriter && (() => {
    const current = latestSnapshotRef.current;
    const ledger = readRecovery(current.pipRecovery);
    const live = new Set(current.subjects.filter(s => !s.archived).map(s => s.id));
    return { revision: practiceWriter.getRevision(), ledger, rollback: readRecovery(current.previousWorkspace?.pipRecovery),
      progress: projectPractice(ledger).filter(row => live.has(row.subject)) };
  });
  // Both reviewed flows share one offline lane and the same sign-out barrier.
  const reviewedWrite = <T,>(practiceWriter: ExactDesktopWorkspaceWriter, approval: PracticeApproval,
    write: (current: () => boolean, owns: () => boolean) => Promise<T>) => {
    const epoch = taskWorkspaceEpochRef.current;
    const owns = () => mountedWorkspaceRef.current && liveFixtureWorkspace.current === workspace &&
      exactWriterRef.current === practiceWriter && taskWorkspaceEpochRef.current === epoch &&
      !taskWorkspaceReplacingRef.current;
    return queueExclusiveWorkspaceWrite(async () => {
      if (!owns() || workspaceReplacementRef.current || reviewedAttempt.current || practiceWriter.isFenced?.())
        throw Error('Study workspace unavailable.');
      let finish!: () => void;
      let fail!: (error: unknown) => void;
      const closing = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
      void closing.catch(() => {});
      practiceWriter.save.trackDeferredWrites!(closing);
      workspaceReplacementRef.current = true;
      try {
        await practiceWriter.save.flushOrdinary!();
        const base = latestSnapshotRef.current;
        const current = () => owns() && base === latestSnapshotRef.current && base === savedSnapshot.current;
        const receipt = await write(current, owns);
        approval.turn.check();
        return receipt;
      } finally {
        if (!owns() || practiceWriter.isFenced?.()) {
          const message = 'Study save needs verification. Reload the workspace before editing.';
          if (owns()) setSaveError(message);
          fail(Error(message));
        } else {
          workspaceReplacementRef.current = false;
          try {
            await saveLatestOrdinaryWorkspace();
            finish();
          } catch (error) {
            fail(error);
            throw error;
          }
        }
      }
    });
  };
  const commitPipPractice = practiceWriter && ((input: PracticeOperation, approval: PracticeApproval) => {
    const operation = structuredClone(input);
    return reviewedWrite(practiceWriter, approval, async (current, owns) => {
      const result = await commitRecovery(practiceWriter, operation, approval, current);
      if (result.kind === 'committed') {
        if (!owns()) {
          practiceWriter.fence?.('Reload the saved practice result.');
          throw Error('Workspace changed during practice save.');
        }
        flushSync(() => {
          setPipRecovery(result.snapshot.pipRecovery);
          if (operation.change.kind === 'erase') setPreviousWorkspace(result.snapshot.previousWorkspace);
        });
        const after = latestSnapshotRef.current;
        if (after.pipRecovery !== result.snapshot.pipRecovery ||
            (operation.change.kind === 'erase' && after.previousWorkspace !== result.snapshot.previousWorkspace)) {
          practiceWriter.fence?.('Reload the saved practice result.');
          throw Error('Unable to publish saved practice.');
        }
        savedSnapshot.current = canonicalJsonSha256(after) !== canonicalJsonSha256(result.snapshot)
          ? result.snapshot : after;
      }
      return result.receipt.revision;
    });
  });
  const pipFeedback = practiceWriter && ((subject: string, turn: PracticeApproval['turn']) => {
    turn.check();
    if (!turn.allowed.study || exactWriterRef.current !== practiceWriter ||
        turn.scope.workspaceRevision !== String(practiceWriter.getRevision())) throw Error('Refresh study context.');
    return feedback(latestSnapshotRef.current, turn.scope.profile, subject);
  });
  const previewPipAction = practiceWriter && ((input: StudyAction, turn: PracticeApproval['turn'], expiresAt: number) => {
    turn.check();
    if (practiceWriter !== exactWriterRef.current || practiceWriter.isFenced?.() ||
        input.expectedRevision !== practiceWriter.getRevision() || input.profile !== turn.scope.profile ||
        turn.scope.workspaceRevision !== String(input.expectedRevision) || !turn.allowed.study ||
        (input.change.kind === 'note' && !turn.allowed.notes)) throw Error('Refresh study context.');
    const proposal = previewAction(latestSnapshotRef.current, input, expiresAt);
    turn.parseDecision({ kind: 'review', proposal });
    return proposal;
  });
  const commitPipAction = practiceWriter && ((input: StudyAction, approval: PracticeApproval) => {
    const operation = structuredClone(input);
    return reviewedWrite(practiceWriter, approval, async current => {
      const result = await commitAction(practiceWriter, operation, approval, current);
      if (result.kind === 'duplicate') return result.receipt;
      const saved = result.snapshot;
      try {
        if (!current()) throw Error('Workspace changed during study save.');
        flushSync(() => {
          switch (operation.change.kind) {
            case 'note': setNotes(saved.notes); break;
            case 'card': setFlashcards(saved.flashcards); break;
            case 'practice': setQuizzes(saved.quizzes); break;
            case 'schedule': setTasks(saved.tasks); break;
          }
          setPipWriteReceipts(saved.pipWriteReceipts!);
        });
        const after = latestSnapshotRef.current;
        const collection = { note: 'notes', card: 'flashcards', practice: 'quizzes', schedule: 'tasks' } as const;
        const key = collection[operation.change.kind];
        if (after[key] !== saved[key] || after.pipWriteReceipts !== saved.pipWriteReceipts)
          throw Error('Verify saved study action.');
        // Reopening may normalize unrelated fields such as the Focus clock.
        // Leave those changes dirty for the ordinary save, as in practice recovery.
        savedSnapshot.current = canonicalJsonSha256(after) === canonicalJsonSha256(saved) ? after : saved;
      } catch (error) {
        practiceWriter.fence?.('Reload the saved study action.');
        throw error;
      }
      return result.receipt;
    });
  });

  // A single controller approval spans the exact selected rows. Keep this on
  // the same exclusive lane as study actions, practice, restore and sign-out.
  const batchSettled = () => !goalLinkWritesPendingNow() &&
    issuedCalendarWrites.current === latestSettledCalendarWrites.current &&
    issuedFlashcardUpdates.current === latestFlashcardReview.current.settled &&
    latestFocusTimerOrder.current.through === issuedFocusTimerDispatch.current &&
    !inFlightA04CommitRef.current;
  const batchWriter = practiceWriter?.fence && practiceWriter.isFenced ? practiceWriter : undefined;
  // Bind the immutable disk snapshot before mount effects can flush an idle
  // Focus timestamp. Never carry it across a writer or workspace replacement.
  const batchOpening = useRef(batchWriter && initial ? {
    writer: batchWriter, workspace, data: initial, revision: batchWriter.getRevision(),
  } : undefined);
  if (batchOpening.current && (batchOpening.current.writer !== batchWriter ||
      batchOpening.current.workspace !== workspace || batchOpening.current.data !== initial ||
      taskWorkspaceEpochRef.current !== 0)) batchOpening.current = undefined;
  const previewPipBatch = batchWriter && ((batch: Batch, host: BatchHost) => {
    host.turn.check();
    if (batchWriter !== exactWriterRef.current || batchWriter.isFenced?.() || !batchSettled() ||
        workspaceReplacementRef.current || taskWorkspaceReplacingRef.current || reviewedAttempt.current ||
        batchWriter.hasPending() || batchWriter.isBusy() || batchWriter.getRevision() !== batch.expectedRevision ||
        savedSnapshot.current !== latestSnapshotRef.current) throw Error('Wait for workspace changes and review again.');
    return previewBatch(latestSnapshotRef.current, batch, host);
  });
  const inspectPipBatch = batchWriter && ((lookup: Lookup, host: BatchHost) => {
    const base = latestSnapshotRef.current;
    const epoch = taskWorkspaceEpochRef.current;
    const current = () => mountedWorkspaceRef.current && batchWriter === exactWriterRef.current &&
      liveFixtureWorkspace.current === workspace && taskWorkspaceEpochRef.current === epoch &&
      !workspaceReplacementRef.current && !taskWorkspaceReplacingRef.current && !reviewedAttempt.current &&
      batchSettled() && base === latestSnapshotRef.current && base === savedSnapshot.current;
    return inspectBatch(batchWriter, lookup, host, current, epoch === 0 ? batchOpening.current : undefined);
  });
  const commitPipBatch = batchWriter && ((input: Batch, host: BatchHost, token: PracticeApproval['token']) => {
    const batch = structuredClone(input);
    const turn = host.turn;
    return reviewedWrite(batchWriter, {turn,token}, async current => {
      const valid = () => current() && batchSettled() && turn === host.turn;
      const result = await commitBatch(batchWriter, batch, host, token, valid);
      if (result.kind === 'duplicate') return result.receipt;
      if (result.kind !== 'committed') throw Error(result.message);
      try {
        if (!valid()) throw Error('Workspace changed during save.');
        const saved = result.snapshot;
        const routes = new Set(result.receipt.batch!.items.map(item => item.route));
        flushSync(() => {
          if (routes.has('tasks')) setTasks(saved.tasks);
          if (routes.has('planner')) setSessions(saved.sessions);
          if (routes.has('notes')) setNotes(saved.notes);
          if (routes.has('flashcards')) setFlashcards(saved.flashcards);
          if (routes.has('settings')) setPreferences(saved.preferences);
          setPipWriteReceipts(saved.pipWriteReceipts!);
        });
        const after = latestSnapshotRef.current;
        if (after.pipWriteReceipts !== saved.pipWriteReceipts ||
            (routes.has('tasks') && after.tasks !== saved.tasks) ||
            (routes.has('planner') && after.sessions !== saved.sessions) ||
            (routes.has('notes') && after.notes !== saved.notes) ||
            (routes.has('flashcards') && after.flashcards !== saved.flashcards) ||
            (routes.has('settings') && after.preferences !== saved.preferences))
          throw Error('Reload to verify saved changes.');
        savedSnapshot.current = canonicalJsonSha256(after) === canonicalJsonSha256(saved) ? after : saved;
        return result.receipt;
      } catch (error) {
        batchWriter.fence?.('Reload before editing the saved workspace.');
        throw error;
      }
    });
  });

  const commitImportedWorkspace = (next: WorkspaceSnapshot, revision: number) =>
    queueExclusiveWorkspaceWrite(async () => {
      readRecovery(next.pipRecovery);
      readRecovery(next.previousWorkspace?.pipRecovery);
      if (!exactWriter || workspaceReplacementRef.current || taskWorkspaceReplacingRef.current || reviewedAttempt.current || exactWriter.isFenced?.())
        throw new Error('Workspace is busy or locked after a failed verification. Reload StudyFlow before retrying.');
      await saveLatestOrdinaryWorkspace();
      if (exactWriter.getRevision() !== revision || exactWriter.hasPending?.() || latestSnapshotRef.current !== savedSnapshot.current)
        throw new Error('Workspace changed during import. Review the current data before retrying.');
      workspaceReplacementRef.current = true;
      taskWorkspaceReplacingRef.current = true;
      taskWorkspaceEpochRef.current += 1;
      try {
        return await exactWriter.saveExact(withLanWrite(next,{restore:true}));
      } catch (error) {
        if (!exactWriter.isFenced?.()) {
          taskWorkspaceReplacingRef.current = false;
          workspaceReplacementRef.current = false;
        }
        throw error;
      }
    });

  const replaceWholeWorkspace = (transform: (current: WorkspaceSnapshot) => WorkspaceSnapshot | null, commit?:(next:WorkspaceSnapshot)=>Promise<void>) =>
    queueExclusiveWorkspaceWrite(async () => {
      if (!workspace) return;
      if (workspaceReplacementRef.current) throw new Error('A workspace replacement is already in progress.');
      await saveLatestOrdinaryWorkspace();
      const replacement = transform(latestSnapshotRef.current);
      if (!replacement) return;
      taskWorkspaceEpochRef.current += 1;
      taskWorkspaceReplacingRef.current = true;
      workspaceReplacementRef.current = true;
      try {
        if(commit) await commit(replacement);
        else if (exactWriter) await exactWriter.saveExact(withLanWrite(replacement,{restore:true}));
        else await workspace.writer.save(replacement);
      } catch (error) {
        taskWorkspaceReplacingRef.current = false;
        workspaceReplacementRef.current = false;
        throw error;
      }
      window.location.reload();
    });

  const importLegacyBackup = workspace && !restoreBrowserWorkspace && !reviewedFixture ? (async () => {
    try {
      const legacy = await chooseLegacyBackup();
      if (!legacy) return;
      if (JSON.stringify(legacy) === JSON.stringify(latestSnapshotRef.current.legacyArchive)) {
        pushToast('This backup is already imported.');
        return;
      }
      const summary = `${legacy.subjects.length} subjects, ${legacy.tasks.length} tasks, and ${legacy.recurring_events.length} recurring events`;
      if (!window.confirm(`Import ${summary}? Your previous workspace will be included in the exported workspace archive.`)) return;
      await replaceWholeWorkspace((current) => {
        if (JSON.stringify(legacy) === JSON.stringify(current.legacyArchive)) {
          pushToast('This backup is already imported.');
          return null;
        }
        const { previousWorkspace: _previous, ...rollback } = current;
        return { ...mapLegacyWorkspace(legacy, current), previousWorkspace: rollback, removedOccurrences: [], focusClock: undefined };
      });
    } catch (error) {
      window.alert(`Could not import backup. ${String(error)}`);
    }
  }) : undefined;

  const restoreSiteBackup = isSitesBuild && workspace ? (next:WorkspaceSnapshot)=>replaceWholeWorkspace(()=>{
    if(hasOverlaySession(focusTimer)||focusTimer.elapsedSeconds||focusTimer.pausedFocus||focusTimer.completionModalOpen)
      throw Error('Finish your focus session before restoring a backup.');
    return next;
  },siteRecovery.replaceWithSafety) : undefined;

  const wipeData = workspace && !restoreBrowserWorkspace && !reviewedFixture ? (async (sections: WipeSection[]) => {
    if (!sections.length) return;
    const selected = [...sections];
    const clearsStudy = selected.includes('study');
    if (clearsStudy) studyResetRequests.current += 1;
    let ownsFocusFence = false;
    try {
      await replaceWholeWorkspace((current) => {
        if (!clearsStudy) return selected.reduce(wipeWorkspace, current);
        // This runs inside the existing exclusive replacement lane, after the
        // awaited ordinary flush, not when the Settings dialog opens or closes.
        // Flush React before observing the live timer and acquiring the write fence.
        flushSync(() => {});
        const latest = latestSnapshotRef.current;
        assertWorkspaceResetKeepsFocus(latest, selected);
        const replacement = selected.reduce(wipeWorkspace, latest);
        studyResetWriting.current = true;
        ownsFocusFence = true;
        return replacement;
      });
    } catch (error) {
      if (ownsFocusFence && !workspaceReplacementRef.current) studyResetWriting.current = false;
      if (error instanceof StudyResetFocusError) window.alert(error.message);
      else window.alert('Could not reset workspace data. '+String(error));
    } finally {
      if (clearsStudy) studyResetRequests.current -= 1;
    }
  }) : undefined;

  const withGoogleWorkspaceSnapshot: AppContextValue['withGoogleWorkspaceSnapshot'] = async (work) => {
    const mergeLedger = (
      previous: UserPreferences,
      accountSub: string,
      ledger: NonNullable<UserPreferences['googleCalendarSync']>,
    ): UserPreferences => ({
      ...previous,
      googleCalendarSyncByAccount: {
        ...previous.googleCalendarSyncByAccount,
        [accountSub]: { ...ledger, accountSub },
      },
    });
    if (demo) {
      return work(latestSnapshotRef.current, async (accountSub, ledger) => {
        setPreferences(previous => mergeLedger(previous, accountSub, ledger));
      });
    }
    const withCurrent = reviewedFixture ? undefined : workspace?.writer.withCurrentBrowserWorkspace;
    if (!withCurrent) throw new Error('A durable browser workspace is required for Google writes.');
    return queueExclusiveWorkspaceWrite(async () => {
      await saveLatestOrdinaryWorkspace();
      const snapshot = latestSnapshotRef.current;
      if (savedSnapshot.current !== snapshot) {
        throw new Error('The workspace changed while saving. Try again after your changes are saved.');
      }
      workspaceReplacementRef.current = true;
      try {
        return await withCurrent(async persist => {
          if (!mountedWorkspaceRef.current || latestSnapshotRef.current !== snapshot) {
            throw new Error('The workspace changed before this action could start. Try again.');
          }
          return work(snapshot, async (accountSub, ledger) => {
            if (!mountedWorkspaceRef.current) throw new Error('The workspace closed before the sync record was saved.');
            const before = latestSnapshotRef.current;
            const next = { ...before, preferences: mergeLedger(before.preferences, accountSub, ledger) };
            await persist(next);
            if (mountedWorkspaceRef.current) {
              const unchanged = latestSnapshotRef.current === before;
              flushSync(() => setPreferences(previous => mergeLedger(previous, accountSub, ledger)));
              savedSnapshot.current = unchanged ? latestSnapshotRef.current : next;
            }
          });
        });
      } finally {
        workspaceReplacementRef.current = false;
        if (mountedWorkspaceRef.current) void saveLatestOrdinaryWorkspace().catch(() => {});
      }
    });
  };

  const readNativeCalendarSync = useCallback(
    () => latestSnapshotRef.current.nativeCalendarSync,
    [],
  );

  const prepareNativeCalendarDispatch: AppContextValue['prepareNativeCalendarDispatch'] = useCallback(
    async (request) => {
      if (!exactWriter || !workspace) return false;
      const epoch = taskWorkspaceEpochRef.current;
      const isCurrent = () =>
        mountedWorkspaceRef.current && liveFixtureWorkspace.current === workspace &&
        exactWriterRef.current === exactWriter && taskWorkspaceEpochRef.current === epoch &&
        !workspaceReplacementRef.current && !taskWorkspaceReplacingRef.current && !reviewedAttempt.current;
      const isCandidate = (data: WorkspaceSnapshot) => {
        const state = data.nativeCalendarSync;
        const account = state?.accounts[request.accountSub];
        if (state?.workspaceId !== request.workspaceId || state.activeAccountSub !== request.accountSub ||
            !account || !account.publishOptIn || account.connectionStatus !== 'connected' ||
            account.calendarDeletedPaused || account.calendarId !== request.calendarId) return false;
        if (!request.sourceId) return request.calendarId === null &&
          Object.values(account.pendingOps).some(op => isCurrentPlannerOperation(op));
        const op = account.pendingOps[request.sourceId];
        return !!op && op.opRevision === request.opRevision && isCurrentPlannerOperation(op);

        function isCurrentPlannerOperation(op: NonNullable<typeof account>['pendingOps'][string]) {
          const session = data.sessions.find(row => row.id === op.sessionId);
          const projected = session && projectOrdinaryPlannerBlock({
            accountSub: request.accountSub, session, subjects: data.subjects, timeZone: account!.timeZone,
          });
          // Renaming a subject can change the optional description, but does
          // not invalidate an unchanged block or stall unrelated queued work.
          return !!projected && projected.eventId === op.eventId &&
            projected.summary === op.payload.summary &&
            canonicalJsonSha256(projected.start) === canonicalJsonSha256(op.payload.start) &&
            canonicalJsonSha256(projected.end) === canonicalJsonSha256(op.payload.end);
        }
      };
      if (!isCurrent()) return false;
      await saveLatestOrdinaryWorkspace();
      if (!isCurrent()) return false;
      const actual = await exactWriter.inspect();
      if (!actual || !isCurrent() || exactWriter.hasPending?.()) return false;
      const live = latestSnapshotRef.current;
      return isCandidate(actual.data) && isCandidate(live) &&
        canonicalJsonSha256(actual.data.nativeCalendarSync) === canonicalJsonSha256(live.nativeCalendarSync);
    },
    [exactWriter, workspace, saveLatestOrdinaryWorkspace],
  );

  const commitNativeCalendarSync: AppContextValue['commitNativeCalendarSync'] = useCallback(
    async (updater) => {
      if (!mountedWorkspaceRef.current) return;
      flushSync(() => {
        setNativeCalendarSync(updater);
      });
      await saveLatestOrdinaryWorkspace();
    },
    [saveLatestOrdinaryWorkspace],
  );

  // Only the signed-in browser persistence has this sidecar. Demo, native,
  // private-site and injected/general workspace ports don't advertise it.
  const localRecoveryPort = !demo && browserUserId && !reviewedFixture ? workspace?.writer.localRecovery : undefined;
  const readLocalRecovery = useCallback(async () => {
    if (!localRecoveryPort) throw new Error('Local recovery is unavailable in this workspace.');
    return localRecoveryPort.inspect();
  }, [localRecoveryPort]);

  const checkLocalRecovery = () => {
    if (!localRecoveryPort || !mountedWorkspaceRef.current || liveFixtureWorkspace.current !== workspace) {
      throw new Error('Local recovery is unavailable in this workspace.');
    }
    if (issuedCalendarWrites.current !== latestSettledCalendarWrites.current ||
        latestFocusTimerOrder.current.through !== issuedFocusTimerDispatch.current) throw new Error(LOCAL_RECOVERY_STALE);
    if (localRecoveryHasEngagedFocus(latestSnapshotRef.current)) throw new Error(LOCAL_RECOVERY_FOCUS);
    localRecoveryRecurringSeries(latestSnapshotRef.current);
  };

  const flushLocalRecovery = async () => {
    checkLocalRecovery();
    if (workspaceReplacementRef.current || reviewedAttempt.current) {
      throw new Error('Finish the other workspace operation before using local recovery.');
    }
    await saveLatestOrdinaryWorkspace();
    await workspace!.writer.flush();
    checkLocalRecovery();
    if (savedSnapshot.current !== latestSnapshotRef.current || pendingSave.current) {
      throw new Error('Workspace changes are still being saved. Try opening the checkpoint again.');
    }
  };

  const prepareLocalRecoveryRestore = () => queueExclusiveWorkspaceWrite(async (): Promise<LocalRecoveryPreview> => {
    await flushLocalRecovery();
    const rendererRevision = localWorkspaceRevisionRef.current;
    const view = await readLocalRecovery();
    checkLocalRecovery();
    if (rendererRevision !== localWorkspaceRevisionRef.current) throw new Error(LOCAL_RECOVERY_STALE);
    if (!view.checkpoint) throw new Error('There is no local checkpoint to restore.');
    if (isPortableUndoCheckpoint(view.checkpoint.id)) previewPortableStudyBackup(latestSnapshotRef.current);
    return { ...view, rendererRevision };
  });

  type FileReview = { json: string; revision: number; rendererRevision: number; workspace: WorkspacePersistence };
  const portableReviewRef = useRef(new WeakMap<PortableRestorePreview, FileReview>());
  // Restoring replaces the workspace and remounts the assistant and its children.
  // Carry only a one-shot result across that boundary, never the prior preview.
  const [restored, setRestored] = useState<{ epoch: number, source: 'file' | 'checkpoint' }>();
  useEffect(() => {
    if (route !== 'settings') setRestored(undefined);
  }, [route, restored]);

  const runLocalRecovery = (preview?: LocalRecoveryPreview, file?: FileReview) => queueExclusiveWorkspaceWrite(async () => {
    // Cancel and stale confirmation must not create a checkpoint, change the current
    // workspace, or authorize a new preview against a different baseline.
    const replacing = Boolean(preview || file);
    const portableReplacement = Boolean(file || (preview?.checkpoint && isPortableUndoCheckpoint(preview.checkpoint.id)));
    const expectedRevision = preview?.rendererRevision ?? file?.rendererRevision;
    if ((replacing && expectedRevision !== localWorkspaceRevisionRef.current) ||
        (file && file.workspace !== workspace) ||
        (portableReplacement && (savedSnapshot.current !== latestSnapshotRef.current || pendingSave.current))) {
      throw new Error(LOCAL_RECOVERY_STALE);
    }
    await flushLocalRecovery();
    if (replacing) {
      // Publish queued renderer edits, then fence the checked idle clock through transaction ACK.
      flushSync(() => {});
      checkLocalRecovery();
    }
    if ((preview && !preview.checkpoint) || (replacing && expectedRevision !== localWorkspaceRevisionRef.current)) {
      throw new Error(LOCAL_RECOVERY_STALE);
    }
    const baseline = latestSnapshotRef.current;
    const verify = () => {
      checkLocalRecovery();
      if (latestSnapshotRef.current !== baseline) throw new Error(LOCAL_RECOVERY_STALE);
    };
    let reloadRequired = false;
    let adoptedRestore = false;
    workspaceReplacementRef.current = true;
    if (replacing) localReplacementWriting.current = true;
    if (replacing) {
      taskWorkspaceReplacingRef.current = true;
      taskWorkspaceEpochRef.current += 1;
    }
    try {
      const result = await localRecoveryPort!.write(file ? {
        kind: 'restore-file', expectedRevision: file.revision, json: file.json, snapshot: baseline, verify,
      } : preview?.checkpoint ? {
        kind: 'swap', expectedRevision: preview.revision, checkpointId: preview.checkpoint.id, verify,
      } : { kind: 'capture', snapshot: baseline, verify });
      if (!replacing) return result.view;

      const replacement = result.replacement;
      // The transaction already committed. If this tab changed in the final event
      // gap, don't silently overwrite local edits or autosave stale pre-restore data.
      if (!replacement || latestSnapshotRef.current !== baseline || !mountedWorkspaceRef.current ||
          liveFixtureWorkspace.current !== workspace) {
        reloadRequired = true;
        if (mountedWorkspaceRef.current) setSaveError(LOCAL_RECOVERY_RELOAD);
        throw new Error(LOCAL_RECOVERY_RELOAD);
      }
      flushSync(() => {
        setSubjects(replacement.subjects);
        setTasks(replacement.tasks);
        setSessions(replacement.sessions);
        setArchive(replacement.legacyArchive);
        if (replacement.focusClock && JSON.stringify(replacement.focusClock.timer) !== JSON.stringify(baseline.focusClock?.timer)) {
          // Adopt only the checked, detached idle selection from this verified
          // transaction while ordinary Focus controls remain fenced.
          setUnfencedFocusTimer(replacement.focusClock.timer);
        }
        setRemovedOccurrences(replacement.removedOccurrences ?? []);
        setGoals(replacement.goals);
        setFolders(replacement.folders);
        setNotes(replacement.notes);
        setSelectedNoteId(current => replacement.notes.some(note => note.id === current)
          ? current : replacement.notes[0]?.id ?? '');
        setDecks(replacement.decks);
        setFlashcards(replacement.flashcards);
        setCardReviews(replacement.cardReviews ?? {});
        setExams(replacement.exams);
        setQuizzes(replacement.quizzes);
        setFocusHistory(replacement.focusHistory);
        setChallenges(replacement.challenges);
        setXpPoints(replacement.xpPoints);
        setRewardLedger(replacement.rewardLedger ?? {});
        setAchievements(replacement.achievements);
        setCommittedAwards(replacement.achievements);
        setSampleWorkspace(replacement.sampleWorkspace);
        setNotifications(replacement.notifications);
      });
      savedSnapshot.current = latestSnapshotRef.current;
      adoptedRestore = true;
      setSaveError('');
      return result.view;
    } finally {
      workspaceReplacementRef.current = reloadRequired;
      if (replacing) localReplacementWriting.current = reloadRequired;
      if (replacing) taskWorkspaceReplacingRef.current = reloadRequired;
      // The assistant is keyed by the epoch, which is unavailable during replacement.
      if (adoptedRestore) setRestored({ epoch: taskWorkspaceEpochRef.current, source: file ? 'file' : 'checkpoint' });
      if (!reloadRequired && !adoptedRestore && mountedWorkspaceRef.current && latestSnapshotRef.current !== baseline) {
        void saveLatestOrdinaryWorkspace().catch(() => {});
      }
    }
  });

  const runFencedLocalReplacement = (preview?: LocalRecoveryPreview, file?: FileReview) => {
    // Focus actions before the write admission must publish synchronously
    // while this confirmation is queued, not disappear into the later fence.
    localReplacementRequests.current += 1;
    return runLocalRecovery(preview, file).finally(() => { localReplacementRequests.current -= 1; });
  };

  const localRecovery: LocalRecoveryControls | undefined = localRecoveryPort ? {
    restored: restored && route === 'settings' && restored.epoch === taskWorkspaceEpochRef.current ? {
      source: restored.source,
      acknowledge: () => setRestored(current => current === restored ? undefined : current),
    } : undefined,
    status: readLocalRecovery,
    capture: () => runLocalRecovery(),
    prepareRestore: prepareLocalRecoveryRestore,
    restore: preview => runFencedLocalReplacement(preview),
  } : undefined;

  const portableBackup: PortableBackupControls | undefined = localRecoveryPort && workspace ? {
    download: () => {
      if (!mountedWorkspaceRef.current || liveFixtureWorkspace.current !== workspace) throw new Error(LOCAL_RECOVERY_STALE);
      const data = createPortableStudyBackup(latestSnapshotRef.current, Date.now());
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `studyflow-study-backup-${localDay()}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    prepare: async file => {
      const parsed = await readPortableStudyBackup(file);
      return queueExclusiveWorkspaceWrite(async () => {
        checkLocalRecovery();
        if (workspaceReplacementRef.current || reviewedAttempt.current ||
            savedSnapshot.current !== latestSnapshotRef.current || pendingSave.current) throw new Error(LOCAL_RECOVERY_STALE);
        const rendererRevision = localWorkspaceRevisionRef.current;
        const view = await readLocalRecovery();
        checkLocalRecovery();
        if (rendererRevision !== localWorkspaceRevisionRef.current) throw new Error(LOCAL_RECOVERY_STALE);
        const preview: PortableRestorePreview = Object.freeze({
          createdAt: parsed.createdAt,
          incoming: Object.freeze(parsed.incoming),
          items: parsed.items,
          current: Object.freeze(previewPortableStudyBackup(latestSnapshotRef.current)),
        });
        portableReviewRef.current.set(preview, { json: parsed.json, revision: view.revision, rendererRevision, workspace });
        return preview;
      });
    },
    cancel: preview => { portableReviewRef.current.delete(preview); },
    confirm: preview => {
      const proof = portableReviewRef.current.get(preview);
      portableReviewRef.current.delete(preview);
      if (!proof) return Promise.reject(new Error(LOCAL_RECOVERY_STALE));
      return runFencedLocalReplacement(undefined, proof);
    },
  } : undefined;

  const getBackupWorkspaceState = () => {
    if (workspace && !restoreBrowserWorkspace) {
      throw new DriveBackupError('transport_error', 'This workspace is unavailable for Google Drive backup.');
    }
    return { snapshot: latestSnapshotRef.current, revision: localWorkspaceRevisionRef.current };
  };

  const restoreWorkspaceFromBackup = async (
    payload: SanitizedBackupWorkspace,
    guard: DriveRestoreGuard,
    verifyConnection?: () => Promise<void>,
  ): Promise<void> => {
    const verify = () => {
      if (!mountedWorkspaceRef.current) {
        throw new DriveBackupError('restore_failed', 'The workspace closed before restore completed.');
      }
      const current = latestSnapshotRef.current;
      if (focusTimerRunningRef.current) {
        throw new DriveBackupError(
          'active_focus_blocked',
          'Pause or finish your active focus timer before restoring a backup. No local data was changed.',
          false,
        );
      }
      if (localWorkspaceRevisionRef.current !== guard.expectedRevision) {
        throw new DriveBackupError(
          'stale_preview',
          'Local workspace changed after this restore preview opened. Refresh the preview before restoring.',
          false,
        );
      }
      if (computeWorkspaceBackupFingerprint(current) !== guard.expectedWorkspaceHash) {
        throw new DriveBackupError(
          'stale_preview',
          'Local workspace content changed after this restore preview opened. Refresh the preview before restoring.',
          false,
        );
      }
    };

    const build = () => {
      verify();
      const current = latestSnapshotRef.current;
      const replacement = buildRestoredWorkspaceSnapshot(payload, current);
      return {
        ...replacement,
        achievements: current.achievements,
        sampleWorkspace: current.sampleWorkspace,
        subjects: replacement.subjects.map(normalizeSyllabus),
        companionOutreachLedger: current.companionOutreachLedger,
        companionFollowUps: current.companionFollowUps,
        focusClock: current.focusClock,
      };
    };

    const apply = (replacement: WorkspaceSnapshot) => flushSync(() => {
      if (!demo) setPreviousWorkspace(replacement.previousWorkspace);
      setTheme(replacement.theme);
      setAccentColor(replacement.accentColor);
      setDensity(replacement.density);
      setDashboardWidgets(replacement.dashboardWidgets);
      setSubjects(replacement.subjects);
      setTasks(replacement.tasks);
      setSessions(replacement.sessions);
      setRemovedOccurrences(replacement.removedOccurrences ?? []);
      setArchive(replacement.legacyArchive);
      setGoals(replacement.goals);
      setFolders(replacement.folders);
      setNotes(replacement.notes);
      setSelectedNoteId(replacement.notes[0]?.id ?? '');
      setDecks(replacement.decks);
      setFlashcards(replacement.flashcards);
      setCardReviews(replacement.cardReviews ?? {});
      setExams(replacement.exams);
      setQuizzes(replacement.quizzes);
      setFocusHistory(replacement.focusHistory);
      setChallenges(replacement.challenges);
      setXpPoints(replacement.xpPoints);
      setRewardLedger(replacement.rewardLedger ?? {});
      setAchievements(replacement.achievements);
      setCommittedAwards(replacement.achievements);
      setSampleWorkspace(replacement.sampleWorkspace);
      setNotifications(replacement.notifications);
      setPreferences(replacement.preferences);
      setPipRecovery(undefined);
      setPipWriteReceipts({});
    });
    if (demo) {
      apply(build());
      return;
    }
    if (!restoreBrowserWorkspace || !verifyConnection) {
      throw new DriveBackupError('restore_failed', 'A durable browser workspace is required to restore a backup.');
    }
    await queueExclusiveWorkspaceWrite(async () => {
      await saveLatestOrdinaryWorkspace();
      verify();
      taskWorkspaceEpochRef.current += 1;
      taskWorkspaceReplacingRef.current = true;
      workspaceReplacementRef.current = true;
      try {
        let replacement: WorkspaceSnapshot | undefined;
        await restoreBrowserWorkspace(() => {
          replacement = build();
          return replacement;
        }, verify, verifyConnection);
        if (replacement && mountedWorkspaceRef.current) {
          apply(replacement);
          savedSnapshot.current = latestSnapshotRef.current;
          setSaveError('');
        }
      } finally {
        taskWorkspaceReplacingRef.current = false;
        workspaceReplacementRef.current = false;
      }
    });
  };

  const exportWorkspace = () => {
    const { nativeCalendarSync: _excludedNativeCalendarSync, ...exportable } = snapshot;
    const data = new Blob([JSON.stringify(exportable, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = `studyflow-workspace-${localDay()}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    pushToast('Exported StudyFlow workspace archive (.json)');
  };

  const loadDemoData = () => {
    if (!desktop && !demo) return;
    if (desktop) {
      const occupied = Boolean(snapshot.previousWorkspace || snapshot.legacyArchive || focusTimer.running || focusTimer.elapsedSeconds || focusTimer.pausedFocus ||
        [subjects, tasks, savedSessions, goals, notes, storedFlashcards, exams, quizzes, focusHistory, challenges, notifications].some(items => items.length > 0) ||
        decks.some(deck => deck.id !== 'review') || folders.some(folder => folder.id !== 'notes') ||
        Object.keys(rewardLedger).length || Object.keys(cardReviews).length || xpPoints);
      if (occupied) {
        window.alert('Demo data cannot replace an existing workspace. Use Explore Demo in the web preview instead.');
        return;
      }
      if (!window.confirm('Load sample data into this empty workspace? Sample records will be saved locally.')) return;
    }
    const pendingLinked=linkedMilestoneAttempt.current;
    if (pendingLinked) pendingLinked.invalidated=true;
    setSampleWorkspace(true);
    setSubjects(INITIAL_SUBJECTS.map(normalizeSyllabus));
    setTasks(INITIAL_TASKS);
    setSessions(INITIAL_SESSIONS);
    setRemovedOccurrences([]);
    setArchive(undefined);
    setGoals(INITIAL_GOALS);
    setFolders(INITIAL_FOLDERS);
    setNotes(INITIAL_NOTES);
    setSelectedNoteId(INITIAL_NOTES[0]?.id ?? '');
    setDecks(INITIAL_DECKS);
    setFlashcards(INITIAL_FLASHCARDS);
    setExams(INITIAL_EXAMS);
    setQuizzes(INITIAL_QUIZZES);
    setFocusHistory(INITIAL_FOCUS_HISTORY);
    setChallenges(INITIAL_CHALLENGES);
    setNotifications(INITIAL_NOTIFICATIONS);
    setXpPoints(INITIAL_XP_POINTS);
    setRewardLedger(INITIAL_REWARD_LEDGER);
    setCardReviews(INITIAL_CARD_REVIEWS);
    pushToast('Loaded sample study workspace data');
  };

  // Keep the verified Focus store authoritative. Project into consumers,
  // never copy its rows into the legacy snapshot writer.
  const inbox = workspace?.desktopSession?.inbox;
  const [approvedHistory, setApprovedHistory] = useState<{ids:Set<string>;rows:FocusHistoryItem[]}>();
  useEffect(() => {
    if (!inbox) return;
    let serial=0;
    const refresh = () => {
      const ticket=++serial;
      void inbox.read().then(({study,effects}) => {
        if (ticket!==serial) return;
        const ids = new Set(effects.map(effect => effect.receipt.entityId));
        const rows = study.history.filter(row => ids.has(row.id))
          .map(row => projectHistory(row, 'Reviewed Focus')).filter((row):row is FocusHistoryItem => !!row);
        setApprovedHistory({ids,rows});
      }).catch(() => { if (ticket===serial) pushToast('Could not refresh Focus history. Reopen this workspace.'); });
    };
    const unsubscribe = inbox.subscribe(refresh);
    refresh();
    return () => {serial++; unsubscribe();};
  }, [inbox,pushToast]);
  const visibleHistory = useMemo(() => {
    if (!inbox || !approvedHistory) return focusHistory;
    return [...approvedHistory.rows,...focusHistory.filter(row=>!approvedHistory.ids.has(row.id))];
  },[inbox,approvedHistory,focusHistory]);

  const achievementReview = useMemo(() => ({acceptedPhone: approvedHistory?.ids}), [approvedHistory]);
  const cabinet = useCabinet(
    {demo: demo || !!sampleWorkspace, desktop, browserUserId, session: workspace?.desktopSession?.session},
    workspaceCaps.offlineAchievements && !reviewedFixture && (!inbox || !!approvedHistory) && !workspaceReplacementRef.current,
    preferences.calendarZone ?? getDeviceTimeZone(), achievementReview,
    {tasks, goals, sessions: savedSessions, history: visibleHistory, timer: focusTimer},
    achievements, committedAwards, setAchievements, !!saveError,
  );

  return (
    <AppContext.Provider
      value={{
        cabinet,
        pipWriteReceipts,
        recordPipWriteReceipt,
        durableWorkspace: Boolean(workspace),
        exactDurablePipNoteReady,
        saveReviewedNoteFixture: reviewedFixture ? saveReviewedNoteFixture : undefined,
        commitDurablePipNote,
        inspectDurableReceipt,
        saveWorkspace,
        readPipPractice, commitPipPractice, previewPipAction, commitPipAction, pipFeedback,
        previewPipBatch, commitPipBatch, inspectPipBatch,
        commitImportedWorkspace,
        saveStudyRecord: exactWriter && workspaceCaps.historyRecordEditing ? saveStudyRecord : undefined,
        companionWorkspace:snapshot,
        applySharedFocus:command=>{
          if (!mountedWorkspaceRef.current || workspaceReplacementRef.current || studyResetWriting.current ||
              localReplacementWriting.current || phoneSwitchWrite.current || inFlightA04CommitRef.current ||
              latestFocusTimerOrder.current.through!==issuedFocusTimerDispatch.current)
            throw Error('Focus change pending. Reconnect.');
          pipFocusTimerEpoch.current++;
          const now=Date.now();
          flushSync(()=>setUnfencedFocusTimer(timer=>onDesktop(timer,command,now)));
        },
        companionRevision:()=>exactWriter?.getRevision(),
        commitCompanionRecords:(next,update,valid)=>queueExclusiveWorkspaceWrite(async()=>{
          if (!exactWriter || exactWriterRef.current !== exactWriter || latestSnapshotRef.current !== snapshot ||
            savedSnapshot.current !== snapshot || workspaceReplacementRef.current || taskWorkspaceReplacingRef.current ||
            reviewedAttempt.current || !mountedWorkspaceRef.current || inFlightA04CommitRef.current)
            throw Error('Workspace busy. Refresh the sync review.');
          valid();
          let release!:()=>void;
          const gate = {promise:new Promise<void>(resolve=>{release=resolve})};
          inFlightA04CommitRef.current = gate;
          try {
            await exactWriter.saveExact(withLanWrite(next,update),()=>{
              if (!mountedWorkspaceRef.current || exactWriterRef.current !== exactWriter) return;
              flushSync(()=>{
                setSubjects(publishRows(snapshot.subjects,next.subjects));
                setTasks(publishRows(snapshot.tasks,next.tasks));
                setSessions(publishRows(snapshot.sessions,next.sessions));
                setNotes(publishRows(snapshot.notes,next.notes));
                setGoals(publishRows(snapshot.goals,next.goals));
                setDecks(publishRows(snapshot.decks,next.decks));
                setFlashcards(publishRows(snapshot.flashcards,next.flashcards));
                setExams(publishRows(snapshot.exams,next.exams));
                setQuizzes(publishRows(snapshot.quizzes,next.quizzes));
                setFocusHistory(publishRows(snapshot.focusHistory,next.focusHistory));
                const credit=next.xpPoints-snapshot.xpPoints;
                if(credit>0) setFocusLedger(previous=>({
                  ...previous,xpPoints:previous.xpPoints+credit,
                  timer:{...previous.timer,creditedFocusRuns:[...new Set([
                    ...(previous.timer.creditedFocusRuns??[]),...(next.focusClock?.timer.creditedFocusRuns??[])
                  ])],completedRunIds:[...new Set([
                    ...previous.timer.completedRunIds??[],...next.focusClock?.timer.completedRunIds??[]
                  ])].slice(-64)}
                }));
                if (latestSnapshotRef.current.cardReviews===snapshot.cardReviews) setCardReviews(next.cardReviews??{});
                setRemovedOccurrences(prev=>prev===snapshot.removedOccurrences?next.removedOccurrences??[]:prev);
              });
            });
          } finally {
            if (inFlightA04CommitRef.current===gate) inFlightA04CommitRef.current=null;
            release();
          }
        }),
        confirmCompanionSnapshot,
        getTaskWorkspaceEpoch: () => taskWorkspaceReplacingRef.current ? undefined : taskWorkspaceEpochRef.current,
        recoveryPending: () => goalLinkWritesPendingNow() || latestFocusTimerOrder.current.through !== issuedFocusTimerDispatch.current,
        hasPendingCalendarWrites: () => !mountedWorkspaceRef.current || liveFixtureWorkspace.current !== workspace ||
          workspaceReplacementRef.current || taskWorkspaceReplacingRef.current || Boolean(reviewedAttempt.current) ||
          issuedCalendarWrites.current !== settledCalendarWrites,
        applyReviewedCalendarMove,
        verifySavedCalendarMove,
        applyReviewedGoalTaskLink,
        verifySavedGoalTaskLink,
        verifySavedCalendarRemoval,
        verifySavedTaskDate,
        commitRecurringSubject,
        commitExplicitPipMemory,
        withGoogleWorkspaceSnapshot,
        nativeCalendarSync,
        readNativeCalendarSync,
        prepareNativeCalendarDispatch,
        commitNativeCalendarSync,
        savedSessions,
        legacyArchive: archive,
        removedOccurrences,
        recurringSeries: archive?.recurring_events ?? [],
        setCalendarProjectionAnchor,
        readAgendaDateSessions,
        readPlanCalendarOccupancy,
        updateRecurringSeries,
        setSeriesEnd: (target, endDate) => {
          const rows = latestSnapshotRef.current.legacyArchive?.recurring_events.filter(row=>row.id===target.id);
          if (!plannerPlacementAvailable() || issuedCalendarWrites.current !== latestSettledCalendarWrites.current ||
              rows?.length !== 1 || rows[0] !== target ||
              !validSeriesEnd(String(target.valid_from || ''), String(target.weekdays).split(',').map(Number), endDate)) return false;
          setArchive(previous => previous && ({ ...previous, recurring_events: previous.recurring_events.map(row=>
            row === target ? { ...row,valid_until:endDate || undefined } : row) }));
          return true;
        },
        removePlannerBlock,
        importLegacyBackup,
        localRecovery,
        portableBackup,
        getBackupWorkspaceState,
        restoreWorkspaceFromBackup,
        restoreSiteBackup,
        wipeData,
        legacyCalendar: desktop,
        demo,
        cardReviews,
        exportWorkspace,
        loadDemoData,
        route,
        desktopSession: workspace?.desktopSession,
        leaveDesktop: workspace?.desktopSession?.leave,
        setRoute,
        taskDueView,
        setTaskDueView,
        studyResourceToOpen,
        setStudyResourceToOpen,
        chapterToOpen,
        setChapterToOpen,
        selectedSubjectId,
        setSelectedSubjectId,
        selectedNoteId,
        setSelectedNoteId,
        notesSyllabusScope, setNotesSyllabusScope,
        sidebarCollapsed,
        setSidebarCollapsed,
        mobileNavOpen,
        setMobileNavOpen,
        commandPaletteOpen,
        setCommandPaletteOpen,
        activeModal,
        setActiveModal, topicDraft,setTopicDraft,cardDraftDeck,setCardDraftDeck,examDraftSubject, setExamDraftSubject,
        theme,
        setTheme,
        accentColor,
        setAccentColor,
        density,
        setDensity,
        dashboardWidgets,
        toggleDashboardWidget,
        moveDashboardWidget,
        resetDashboardWidgets,
        subjects,
        appendChapters: (id, chapters) => setSubjects(prev => prev.map(subject => subject.id === id ? mergeImportedChapters(subject, chapters) : subject)),
        addSubject,
        editSyllabus:(id,change)=>setSubjects(previous=>previous.map(s=>s.id===id ? change(normalizeSyllabus(s)) : s)),
        updateSubject,
        deleteSubject,
        toggleArchiveSubject,
        toggleArchiveChapter,
        addUnit,
        updateUnit,
        reorderUnit,
        reorderChapter,
        addChapter,
        updateChapter,
        deleteChapter,
        addTopic,
        deleteTopic,
        toggleTopicCompletion,
        updateTopicConfidence,
        tasks,
        addTask,
        updateTask,
        updateLinkedMilestoneTask,
        deleteTasks,
        commitCompletedTaskReview,
        toggleTaskStatus,
        toggleSubtask,
        sessions,
        addSession,
        beginPlannerTaskPlacement,
        addPlannerTaskSession,
        approveFlashcardMicroReviews,
        openPlannerLinkedTask,
        calendarEventToOpen,
        clearCalendarEventToOpen,
        openCalendarEvent: (id, date) => { setCalendarEventToOpen({ id, date }); setRoute('planner'); },
        updateSession,
        deleteSession,
        goals,
        addGoal,
        createPipGoal,
        updateGoal,
        deleteGoal,
        folders,
        createFolder: (name, subjectId, unitId) => {
          const id = crypto.randomUUID();
          setFolders(prev => [...prev, { id, name, subjectId, unitId }]);
          return id;
        },
        renameFolder: (id, name) => setFolders(prev => prev.map(folder => folder.id === id ? {...folder, name} : folder)),
        notes,
        deleteNote: id => {
          setNotes(prev => prev.filter(note => note.id !== id));
          playSessionStartChime();
        },
        updateNote,
        createNote,
        decks,
        addDeck,
        updateDeckLinks: (id, subjectId, links) => setDecks(prev=>prev.map(deck=>deck.id===id?{...deck,subjectId,syllabusLinks:sanitizeSyllabusLinks(subjects.find(s=>s.id===subjectId),links)}:deck)),
        deleteDeck,
        flashcards,
        addFlashcard,
        importFlashcardsBulk,
        deleteFlashcard: id => {
          setFlashcards(prev => prev.filter(card => card.id !== id));
          playSessionStartChime();
          pushToast('Flashcard deleted');
        },
        reviewFlashcard, undoReview,
        exams,
        addExam, updateExam, deleteExam,
        quizzes,
        addQuiz: quiz=>setQuizzes(prev=>[{...quiz,syllabusLinks:sanitizeSyllabusLinks(subjects.find(s=>s.id===quiz.subjectId),quiz.syllabusLinks)},...prev]),
        updateQuizLinks: (id, subjectId, links) => setQuizzes(prev=>prev.map(quiz=>quiz.id===id?{...quiz,subjectId,syllabusLinks:sanitizeSyllabusLinks(subjects.find(s=>s.id===subjectId),links)}:quiz)),
        deleteQuiz,
        updateQuizQuestionExplanation,
        recordQuizScore, saveTestDraft,
        studyLabLaunch,
        openStudyLab,
        clearStudyLabLaunch,
        focusTimer,
        focusClock,
        applyPhoneFocusAction,
        canCommitPhoneFocusSwitch,
        phoneFocusSwitchAuthority:canCommitPhoneFocusSwitch ? currentPhoneSwitchAuthority() : undefined,
        companionSwitchReceipts,
        commitPhoneFocusSwitch,
        setFocusMode,
        customDurationMinutes,
        setFocusDuration,
        useCurrentSessionRemainder,
        startPlannerFocus,
        getPipFocusTimerEpoch: () => pipFocusTimerEpoch.current,
        isCompanionFocusTimerSettled: () => timerOrder.through === issuedFocusTimerDispatch.current,
        startPipFocusTimer,
        startCurrentSessionFocus,
        toggleFocusRunning,
        takeFocusBreak,
        endFocusBreak,
        resetFocusTimer,
        setFocusContext,
        setMiniTimerVisible,
        focusOverlayOpen,
        setFocusOverlayOpen,
        overlayRequest,
        focusOverlayDismissed: overlayRequest.choice === 'hide',
        openFocusOverlay,
        hideFocusOverlay,
        triggerCompleteFocusSession,
        submitFocusCompletion,
        takePhoneHandoff:(id)=>{
          const claim=acceptHandoff(focusHistory,focusTimer,preferences,id);
          if(!claim || phoneSwitchWrite.current || workspaceReplacementRef.current || studyResetWriting.current ||
            localReplacementWriting.current || latestPlannerFocusTimer.current!==focusTimer ||
            latestFocusTimerOrder.current.through!==issuedFocusTimerDispatch.current ||
            latestSnapshotRef.current!==snapshot || inFlightA04CommitRef.current){
            pushToast('Finish the current session or break, or check for a previous transfer.');return;
          }
          saveHandoff(claim.timer, focusHistory.map(row => row.id === id ? { ...row, handoff: undefined } : row), claim.lanClaims);
        },
        dismissFocusCompletion,
        pendingSessionPrompt,
        switchToPendingSession,
        dismissPendingSessionPrompt,
        focusHistory: visibleHistory,
        xpPoints: xpPoints + ledgerPoints,
        notifications,
        addPipNotification,
        markAllNotificationsRead, snoozeReminder, deliverReminder,
        markNotificationRead,
        companionOutreachLedger,
        updateCompanionOutreachLedger,
        companionFollowUps,
        addCompanionFollowUp,
        updateCompanionFollowUp,
        cancelCompanionFollowUp,
        preferences,
        updatePreferences,
        toasts,
        pushToast,
      }}
    >
      {saveError && (
        <div role="alert" className="fixed inset-x-4 top-2 z-50 rounded-lg border border-red-600 bg-[var(--bg-surface)] p-3 text-sm">
          StudyFlow could not save workspace changes. {saveError}{' '}
          <button type="button" className="underline" onClick={autosave}>Retry save</button>
        </div>
      )}
      {children}
      {needsFocusReview(focusTimer, Date.now()) && <FocusRecovery
        key={recoveryKey(focusTimer)}
        timer={focusTimer}
        subject={subjects.find(subject => subject.id === focusTimer.subjectId)?.name}
        task={tasks.find(task => task.id === focusTimer.taskId)?.title || focusTimer.taskTitle}
        onContinue={() => {
          flushSync(() => setFocusTimer(current => recoveryKey(current) === recoveryKey(focusTimer)
            ? { ...current, reviewedFocusRun: recoveryKey(current) } : current));
          void saveLatestOrdinaryWorkspace().catch(() => pushToast('Could not save. Retry before closing.'));
        }}
        onEnd={end => submitFocusCompletion(0, false, end)}
      />}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
