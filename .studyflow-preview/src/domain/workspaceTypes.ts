import type { Ledger as AchievementLedger } from '../achievements/types';
import type { CheckInSettings } from '../assistant/checkIns';
import type { StudyPreferences } from '../assistant/studyPreferences';
import type { CompanionControlScope } from '../companion/client';
import type { NativeCalendarWorkspaceState } from '../integrations/googleCalendar/nativeTypes';
import type { CalendarSyncLedger } from '../integrations/googleCalendar/types';
import type { Interval } from '../study/intervals';
import type {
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
  PipPrivacySettings,
  PracticeQuiz,
  StudySession,
  Subject,
  TaskItem,
  ThemeId,
} from '../types/studyflow';
export type * from '../types/studyflow';
import type { MilestoneOrder } from '../utils/milestoneSort';
import type { RewardLedger } from '../utils/rewards';
import type { SyllabusLinks } from '../utils/syllabusHierarchy';

export interface GoogleProfile {
  id: string;
  name: string;
  email: string;
  photoURL?: string;
}

export type GoalViewMode = 'cards' | 'list';
export type GoalStatusFilter = 'all' | 'in_progress' | 'completed' | 'not_started' | 'overdue';
export type GoalStatus = 'completed' | 'overdue' | 'in_progress' | 'not_started';
export type GoalSortBy =
  | 'due-asc'
  | 'due-desc'
  | 'title-asc'
  | 'title-desc'
  | 'created-desc'
  | 'created-asc'
  | 'progress-desc'
  | 'progress-asc'
  | 'remaining-asc'
  | 'remaining-desc';

export interface GoalViewPreferences {
  viewMode: GoalViewMode;
  categoryFilter: string;
  subjectFilter: string;
  statusFilter: GoalStatusFilter;
  searchQuery: string;
  sortBy: GoalSortBy;
  milestoneOrders: Record<string, MilestoneOrder>;
}

export interface ToastMessage {
  id: string;
  text: string;
  replaceKey?: string;
}

export interface PausedFocusSnapshot {
  mode: FocusTimerState['mode'];
  secondsLeft: number;
  totalSeconds: number;
  elapsedSeconds: number;
}

export interface FocusTimerState {
  /** Continue studying acknowledges exactly this run, including across restarts. */
  reviewedFocusRun?: string;
  creditedFocusRuns?:string[];
  liveVersion?: number;
  discardedRun?: string;
  taskId?: string;
  activeSpans?: Interval[];
  startedAtMs?: number;
  /** Unique run identifier for idempotent completion logging. */
  runId?: string;
  /** Authoritative wall-clock timestamp when the current running phase began/resumed. */
  phaseStartedAtMs?: number;
  /** Remaining seconds at phaseStartedAtMs (for countdown/pomodoro/custom/break). */
  phaseBaseSecondsLeft?: number;
  /** Elapsed seconds at phaseStartedAtMs. */
  phaseBaseElapsedSeconds?: number;
  /** Last timestamp when wall-clock reconciliation ran. */
  lastReconciledAtMs?: number;
  /** Run IDs already recorded in focusHistory so a session can never be logged twice. */
  completedRunIds?: string[];
  mobileRunId?: string;
  calendarSessionId?: string | null;
  mode: 'Pomodoro' | 'Countdown' | 'Stopwatch' | 'Custom';
  phase: 'focus' | 'break';
  secondsLeft: number;
  totalSeconds: number;
  elapsedSeconds: number;
  running: boolean;
  subjectId: string;
  taskTitle: string;
  cycleCount: number;
  /** Full Pomodoros only. Partial sessions and other timer modes don't advance the round. */
  pomodoroCount?: number;
  miniVisible: boolean;
  completionModalOpen: boolean;
  lastCompletedMinutes: number;
  pausedFocus?: PausedFocusSnapshot;
  breakDurationMin?: number;
  manualDurationOverride?: boolean;
}

export type OfflineReceipt = 'imported' | 'adopted' | 'pc-wins';
export type OfflineReceipts = Record<string, OfflineReceipt>;

export interface OfflineFocusRecord {
  id: string;
  subjectId: string;
  subjectName: string;
  title: string;
  calendarSessionId?: string;
  startedAt: number;
  endedAt: number;
  elapsedSeconds: number;
  totalSeconds: number;
  remainingSeconds: number;
  state: 'running' | 'paused' | 'completed';
}

export type PhoneFocusAction = {
  action: 'start' | 'pause' | 'resume' | 'reset' | 'complete' | 'take_break' | 'end_break' | 'offline_sync';
  sessionId?: string;
  scope?: CompanionControlScope;
  record?: OfflineFocusRecord;
};

export interface CompanionSwitchReceipt {
  id: string;
  requestHash: string;
  targetId: string;
  targetStartAtMs: number;
  newRunStartedAtMs: number;
  loggedHistoryId: string | null;
}

export type LegacyArchiveRow = Record<string, unknown>;
export type LegacyArchive = Record<string, LegacyArchiveRow[]>;

export interface CompanionFollowUp {
  id: string;
  topic: string;
  dueAt: number;
  dueDate: string;
  dueTime: string;
  status: 'scheduled' | 'delivered' | 'cancelled' | 'skipped';
  createdAt: number;
  sourceMessageId?: string;
}

export interface CompanionOutreachLedger {
  lastUnsolicitedDate?: string;
  lastUnsolicitedBatchId?: string;
  lastUnsolicitedAt?: number;
  lastUnsolicitedAnswered?: boolean;
  deliveredKeys: string[];
  deliveredBatchIds: string[];
}

export interface UserPreferences {
  phoneBadge?:string;
  phoneMedals?:string[];
  localDesktop?: boolean;
  pipProfile?: import('../assistant/portrait/profile').PipProfile;
  uiFont?: import('../utils/appearance').FontChoice;
  numberFont?: 'jetbrains' | 'roboto' | 'source';
  textZoom?: number;
  uiCorners?: 'straight' | 'standard' | 'round';
  smartAccent?: boolean;
  calendarZone?: string;
  offlineFocusReceipts?: OfflineReceipts;
  onboarding?: 'open' | 'later' | 'complete';
  focusScene?: string;
  focusTrack?: string;
  musicVolume?: number;
  musicMuted?: boolean;
  googleAccount?: GoogleProfile;
  name: string;
  email: string;
  major: string;
  dailyGoalHours?: number;
  weeklyGoalHours?: number;
  pomodoroFocusMin: number;
  pomodoroBreakMin: number;
  breaksEnabled?: boolean;
  autoStartBreaks: boolean;
  focusAlwaysOnTop?: boolean;
  ambientSound: 'None' | 'Soft Rain' | 'Library Hum' | 'Brown Noise';
  desktopNotifications: boolean;
  inAppBanners?: boolean;
  taskAlerts?: boolean;
  priorityAlerts?: boolean;
  missedAlerts?: boolean;
  cardAlerts?: boolean;
  goalAlerts?: boolean;
  revisionAlerts?: boolean;
  eveningAlerts?: boolean;
  awardAlerts?: boolean;
  backupAlerts?: boolean;
  updateAlerts?: boolean;
  sessionLeadMinutes?: number;
  sessionStartAlerts?: boolean;
  sleepLeadMinutes?: number;
  bedtimeAlerts?: boolean;
  startupBriefing?: boolean;
  focusAlerts?: boolean;
  stretchAlerts?: boolean;
  examTomorrow?: boolean;
  quietHours?: { enabled: boolean; start: string; end: string };
  soundAlerts?: boolean;
  examReminders: boolean;
  weeklyDigest: boolean;
  reducedMotion: boolean;
  highContrastText: boolean;
  showFocusStreak: boolean;
  localBackupAuto: boolean;
  launchOnStartup?: boolean;
  reopenLastView?: boolean;
  appLanguage?: string;
  pipPrivacy?: PipPrivacySettings;
  pipCheckIns?: CheckInSettings;
  localPip?: {
    before?: boolean;
    after?: boolean;
    recap?: boolean;
    muted?: boolean;
    seen?: string[];
    snooze?: { key: string; until: number };
    quietStart?: string;
    quietEnd?: string;
    snoozeUntil?: number;
  };
  pipMemoryEnabled?: boolean;
  pipMemory?: StudyPreferences;
  pipScopedMemory?: import('../assistant/intelligence/memory/scoped').ScopedMemory;
  goalsPrefs?: GoalViewPreferences;
  autoCheckUpdates?: boolean;
  lastSeenReleaseVersion?: string;
  googleCalendarSync?: CalendarSyncLedger;
  googleCalendarSyncByAccount?: Record<string, CalendarSyncLedger>;
}

export interface PipWriteReceipt {
  batch?: {
    version: 1;
    payload: string;
    revision: number;
    scope?: string;
    items: {
      row: string;
      route: 'planner' | 'tasks' | 'flashcards' | 'notes' | 'settings';
      itemId: string;
      afterHash: string;
      zone?: string;
      topic?: string;
    }[];
  };
  summary: string;
  link?: { route: NavRoute; label: string; itemId?: string };
  noteHash?: string;
}

export interface DurablePipNoteCommitInput {
  isAuthorized: () => boolean;
  operationId: string;
  noteId: string;
  noteHash: string;
  subjectId: string;
  subjectName?: string;
  unitId?: string;
  chapterId?: string;
  syllabusLinks?: SyllabusLinks;
  title: string;
  content: string;
  tags?: string[];
  summary: string;
}

export type DurablePipNoteCommitResult =
  | { ok: true; noteId: string; receipt: PipWriteReceipt; revision: number }
  | {
      ok: false;
      reason:
        | 'not_supported'
        | 'authorization_lost'
        | 'ordinary_save_pending'
        | 'destination_invalid'
        | 'already_recorded'
        | 'conflict'
        | 'write_failed';
      error?: string;
    };

export type DurableReceiptInspectionResult =
  | { status: 'not_supported' }
  | { status: 'authorization_lost' }
  | { status: 'inspection_failed'; error: string }
  | { status: 'absent'; diskRevision: number; localRevision: number; stale: boolean }
  | {
      status: 'present_live_synced';
      noteId: string;
      receipt: PipWriteReceipt;
      diskRevision: number;
    }
  | {
      status: 'present_live_reconciled';
      noteId: string;
      receipt: PipWriteReceipt;
      diskRevision: number;
    }
  | {
      status: 'present_live_needs_reload';
      noteId: string;
      receipt: PipWriteReceipt;
      diskRevision: number;
      localRevision: number;
      reason: 'ordinary_pending' | 'foreign_snapshot' | 'revision_mismatch';
    }
  | { status: 'present_deleted'; noteId: string; receipt: PipWriteReceipt }
  | { status: 'present_replaced'; noteId: string; receipt: PipWriteReceipt };

export interface WorkspaceSnapshot {
  pipRecovery?: import('../assistant/intelligence/recovery').Recovery;
  companionSwitchReceipts?: CompanionSwitchReceipt[];
  pipWriteReceipts?: Record<string, PipWriteReceipt>;
  legacyArchive?: LegacyArchive;
  rewardLedger?: RewardLedger;
  achievements?: AchievementLedger;
  sampleWorkspace?: boolean;
  cardReviews?: Record<string, number>;
  focusClock?: { at: number; timer: FocusTimerState; dismissedOverlayRunId?: string };
  removedOccurrences?: string[];
  previousWorkspace?: Omit<WorkspaceSnapshot, 'previousWorkspace'>;
  theme: ThemeId;
  accentColor: string;
  density: DensityMode;
  dashboardWidgets: DashboardWidgetConfig[];
  subjects: Subject[];
  tasks: TaskItem[];
  sessions: StudySession[];
  goals: GoalItem[];
  folders: NoteFolder[];
  notes: NoteItem[];
  decks: FlashcardDeck[];
  flashcards: FlashcardItem[];
  exams: ExamItem[];
  quizzes: PracticeQuiz[];
  focusHistory: FocusHistoryItem[];
  challenges: ChallengeItem[];
  xpPoints: number;
  notifications: NotificationItem[];
  companionOutreachLedger?: CompanionOutreachLedger;
  companionFollowUps?: CompanionFollowUp[];
  nativeCalendarSync?: NativeCalendarWorkspaceState;
  preferences: UserPreferences;
}
