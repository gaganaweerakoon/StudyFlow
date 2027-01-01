import type { CompanionFollowUp, CompanionOutreachLedger, FocusTimerState, LegacyArchive, UserPreferences } from '../domain/workspaceTypes';
import type {
  ExamItem,
  FlashcardDeck,
  FlashcardItem,
  FocusHistoryItem,
  GoalItem,
  NavRoute,
  NoteFolder,
  NoteItem,
  NotificationItem,
  PracticeQuiz,
  StudySession,
  Subject,
  TaskItem,
  TopicItem,
} from '../types/studyflow';
import type { PlanCalendarOccupancy } from '../utils/agendaDate';
import type { GoalTargetRebaseIntent } from '../utils/goalProgress';
import type { IncomingChapter } from '../utils/syllabusHierarchy';
import type { ReviewedMicroReview } from '../utils/srsIntelligence';
import type { PipFocusBinding, PipFocusStart } from './pipFocusStart';
import type { ExplicitMemoryCommit, ExplicitMemoryOutcome } from './studyPreferences';

export type CompletedTaskResult = 'saved' | 'stale' | 'unverified';
export type SeriesSubjectCommit = 'saved' | 'unavailable' | 'unverified';

export interface WorkspaceReviewItem {
  id: string;
  label: string;
  meta?: string;
}

/**
 * Structural subset of AppContext used by Pip workspace edits and reviewed proposals.
 * Defined independently of AppContext.tsx to prevent circular imports between
 * feature proposals and the root application context.
 */
export interface AssistantWorkspace {
  route: NavRoute;
  subjects: Subject[];
  tasks: TaskItem[];
  sessions: StudySession[];
  savedSessions: StudySession[];
  recurringSeries: LegacyArchive[string];
  legacyArchive?: LegacyArchive;
  exams: ExamItem[];
  goals: GoalItem[];
  folders: NoteFolder[];
  notes: NoteItem[];
  selectedNoteId: string;
  decks: FlashcardDeck[];
  flashcards: FlashcardItem[];
  quizzes: PracticeQuiz[];
  focusHistory: FocusHistoryItem[];
  focusTimer: FocusTimerState;
  notifications: NotificationItem[];
  preferences: UserPreferences;
  companionOutreachLedger: CompanionOutreachLedger;
  companionFollowUps: CompanionFollowUp[];
  updateCompanionOutreachLedger: (updater: (prev: CompanionOutreachLedger) => CompanionOutreachLedger) => void;
  addCompanionFollowUp: (item: CompanionFollowUp) => void;
  updateCompanionFollowUp: (id: string, patch: Partial<CompanionFollowUp>) => void;
  cancelCompanionFollowUp: (id: string) => void;
  durableWorkspace: boolean;
  getTaskWorkspaceEpoch: () => number | undefined;
  getPipFocusTimerEpoch: () => number;
  hasPendingCalendarWrites: () => boolean;
  readAgendaDateSessions: (date: string) => StudySession[];
  readPlanCalendarOccupancy: (date: string) => PlanCalendarOccupancy[];
  commitExplicitPipMemory: (input: ExplicitMemoryCommit) => Promise<ExplicitMemoryOutcome>;
  addSubject: (s: Omit<Subject, 'id' | 'chapters'>) => void;
  deleteSubject: (subjectId: string) => void;
  addChapter: (subjectId: string, title: string, topicTitles?: string[], unitId?: string) => void;
  appendChapters: (id: string, chapters: IncomingChapter[]) => void;
  addTopic: (subjectId: string, chapterId: string, title: string, difficulty?: TopicItem['difficulty']) => void;
  addTask: (t: Omit<TaskItem, 'id'>, quiet?: boolean) => string;
  updateTask: (id: string, patch: Partial<TaskItem>) => void;
  deleteTasks: (ids: string[]) => void;
  toggleTaskStatus: (id: string) => void;
  addSession: (s: Omit<StudySession, 'id' | 'linkedTaskId'>, weekdays?: number[], quiet?: boolean, endDate?: string) => string | undefined;
  updateSession: (id: string, patch: Partial<Omit<StudySession, 'linkedTaskId'>>) => void;
  deleteSession: (id: string) => void;
  updateRecurringSeries?: (
    id: number,
    title: string,
    startHour: number,
    durationHours: number,
    fields?: Pick<StudySession, 'blockType' | 'countsTowardStudy' | 'alarms'>,
    subjectId?: string,
    weekdays?: number[],
    from?: string,
    details?: Pick<StudySession, 'notes' | 'location'>,
    endDate?: string,
  ) => void;
  addGoal: (g: Omit<GoalItem, 'id'>) => void;
  createPipGoal: (g: Omit<GoalItem, 'id'>, expectedEpoch: number) => string | undefined;
  updateGoal: (id: string, patch: Partial<GoalItem>, rebaseIntent?: GoalTargetRebaseIntent) => void;
  deleteGoal: (id: string) => void;
  createFolder: (name: string, subjectId?: string, unitId?: string) => string;
  createNote: (
    subjectId: string,
    folderId: string,
    draft?: Partial<Pick<NoteItem, 'title' | 'content' | 'attachments' | 'pdf' | 'originalFont' | 'fontMode' | 'tags' | 'syllabusLinks'>>,
  ) => string;
  updateNote: (id: string, patch: Partial<NoteItem>) => void;
  deleteNote: (id: string) => void;
  addDeck: (deck: Omit<FlashcardDeck, 'id' | 'lastReviewed' | 'retentionRate'>) => string;
  deleteDeck: (id: string) => void;
  addFlashcard: (card: Omit<FlashcardItem, 'id' | 'intervalDays' | 'easeFactor' | 'dueToday' | 'mastery'>) => void;
  importFlashcardsBulk: (deckId: string, cards: Array<{ front: string; back: string; hint?: string }>) => number;
  addExam: (exam: Omit<ExamItem, 'id' | 'mockHistory'>) => void;
  updateExam: (id: string, patch: Partial<Omit<ExamItem, 'id' | 'mockHistory'>>) => void;
  deleteExam: (id: string) => void;
  addQuiz: (quiz: PracticeQuiz) => void;
  deleteQuiz: (id: string) => void;
  startPipFocusTimer: (start: PipFocusStart, binding: PipFocusBinding) => number | undefined;
  approveFlashcardMicroReviews: (selected: readonly ReviewedMicroReview[], epoch: number) => Promise<boolean>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyReviewedCalendarMove: (plan: any) => boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  verifySavedCalendarMove: (plan: any) => Promise<boolean>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyReviewedGoalTaskLink: (plan: any) => boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  verifySavedGoalTaskLink: (plan: any) => Promise<boolean>;
  verifySavedCalendarRemoval: (epoch: number, ids: string[]) => Promise<boolean>;
  verifySavedTaskDate: (expected: {
    epoch: number;
    taskId: string;
    subjectId: string;
    title: string;
    dueDate: string;
    creation?: boolean;
  }) => Promise<boolean>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  commitCompletedTaskReview: (binding: any) => Promise<CompletedTaskResult>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  commitRecurringSubject: (binding: any) => Promise<SeriesSubjectCommit>;
  setRoute: (r: NavRoute) => void;
  setSelectedSubjectId: (id: string | null) => void;
  setSelectedNoteId: (id: string) => void;
  setStudyResourceToOpen: (target: { route: 'flashcards' | 'practice'; id: string } | null) => void;
}

export type Workspace = AssistantWorkspace;

export interface WorkspaceEdit {
  action: string;
  title: string;
  success?: string;
  confirmation?: boolean;
  destructive?: boolean;
  reviewKind?: 'destructive' | 'approval';
  reviewItems?: WorkspaceReviewItem[];
  details?: string[];
  route?: NavRoute;
  routeLabel?: string;
  itemId?: () => string | undefined;
  linkSubjectId?: string;
  verifyApplied?: (app: Workspace) => boolean;
  verifyPersisted?: (app: Workspace) => Promise<boolean>;
  commitSeriesSubject?: (app: Workspace) => Promise<SeriesSubjectCommit>;
  commitCompletedTaskReview?: (app: Workspace) => Promise<CompletedTaskResult>;
  cancelCompletedTaskReview?: () => void;
  failureMessage?: string;
  blockedReason?: string;
  apply: (app: Workspace) => boolean;
  applySelected?: (app: Workspace, selectedIds: string[]) => boolean;
}

export interface BatchEditResult {
  appliedCount: number;
  failedCount: number;
  messages: string[];
  links: Array<{ route: NavRoute; label: string }>;
}
