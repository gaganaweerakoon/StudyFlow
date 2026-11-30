import assert from 'node:assert/strict';
import test from 'node:test';
import type { Subject, TaskItem } from '../types/studyflow';
import { executeReadCommand, parseCommand, resolveCommandScope } from './commands';
import { isScopeTurnCommitValid } from './conversationScope';
import { responsePreferences } from './responsePreferences';
import { localDay, requestClock, workspaceContext } from './workspaceContext';
import {
  buildBoundTaskPayload,
  extractSingleCandidateTaskLink,
  revalidateBoundTaskSnapshotForReplay,
  validateBoundTaskRecord,
  validateBoundTaskTurn,
  type BoundTaskMessageLike,
  type BoundTaskSnapshot,
} from './boundTask';

const physicsSubject: Subject = {
  id: 'sub-physics',
  code: 'PHY',
  name: 'භෞතික විද්‍යාව',
  instructor: '',
  color: '#0284c7',
  icon: 'flask',
  totalHours: 0,
  weeklyTargetHours: 6,
  lastStudied: '',
  nextExamDate: '',
  nextExamTitle: '',
  currentGrade: '',
  targetGrade: 'A',
  units: [{ id: 'unit-phys-1', title: 'යාන්ත්‍ර විද්‍යාව' }],
  chapters: [
    { id: 'ch-phys-1', unitId: 'unit-phys-1', title: '1.1 මිනුම් CHAPTER_SENTINEL_12', topics: [] },
    { id: 'ch-phys-2', unitId: 'unit-phys-1', title: '1.2 නිව්ටන්ගේ නියම', topics: [] },
  ],
};

const cmathsSubject: Subject = {
  id: 'sub-cmaths',
  code: 'CMATHS',
  name: 'සංයුක්ත ගණිතය',
  instructor: '',
  color: '#7c3aed',
  icon: 'sigma',
  totalHours: 0,
  weeklyTargetHours: 6,
  lastStudied: '',
  nextExamDate: '',
  nextExamTitle: '',
  currentGrade: '',
  targetGrade: 'A',
  units: [],
  chapters: [],
};

const newtonTask: TaskItem = {
  id: 'task-phys-newton',
  title: 'Newton’s laws problem set',
  subjectId: physicsSubject.id,
  dueDate: '2026-11-30',
  dueLabel: 'Today',
  priority: 'high',
  status: 'todo',
  estimatedMinutes: 45,
  description: 'Solve F = ma and free-body diagram questions.',
  subtasks: [{ id: 'st-1', title: 'Review frictionless incline cases', done: false }],
};

const physicsDecoyTask: TaskItem = {
  id: 'task-phys-optics-decoy',
  title: 'Geometric optics SAME_SUBJECT_DECOY_77',
  subjectId: physicsSubject.id,
  dueDate: '2026-12-01',
  dueLabel: 'Tomorrow',
  priority: 'medium',
  status: 'todo',
  estimatedMinutes: 30,
  description: 'Ray diagrams for thin lenses.',
  subtasks: [],
};

const physicsOverdueTask: TaskItem = {
  id: 'task-phys-overdue',
  title: 'Kinematics overdue drill',
  subjectId: physicsSubject.id,
  dueDate: '2026-11-29',
  dueLabel: 'Yesterday',
  priority: 'low',
  status: 'todo',
  estimatedMinutes: 20,
  description: '',
  subtasks: [],
};

const cmathsDecoy1: TaskItem = {
  id: 'task-cmaths-decoy-1',
  title: 'Integration drill CMATHS_DECOY_A',
  subjectId: cmathsSubject.id,
  dueDate: '2026-11-30',
  dueLabel: 'Today',
  priority: 'high',
  status: 'todo',
  estimatedMinutes: 40,
  description: '',
  subtasks: [],
};

const cmathsDecoy2: TaskItem = {
  id: 'task-cmaths-decoy-2',
  title: 'Vectors revision CMATHS_DECOY_B',
  subjectId: cmathsSubject.id,
  dueDate: '2026-11-30',
  dueLabel: 'Today',
  priority: 'medium',
  status: 'todo',
  estimatedMinutes: 35,
  description: '',
  subtasks: [],
};

const baseSubjects = [physicsSubject, cmathsSubject];
const baseTasks = [newtonTask, physicsDecoyTask, physicsOverdueTask, cmathsDecoy1, cmathsDecoy2];

function runDue(prompt: string, today: string) {
  const part = parseCommand(prompt);
  assert.ok(part);
  const scope = resolveCommandScope(part, baseSubjects);
  assert.equal(scope.error, undefined);
  const res = executeReadCommand(
    part,
    scope,
    { tasks: baseTasks, subjects: baseSubjects, sessions: [], notes: [], decks: [], quizzes: [] },
    today,
  );
  assert.ok('text' in res);
  return res;
}

test('Asia/Colombo midnight boundary (2026-11-29T18:45:00Z) selects Nov 30 task and matches ordinary no-config behavior', () => {
  const instant = new Date('2026-11-29T18:45:00Z');
  const colomboClock = requestClock('Asia/Colombo', instant);
  assert.equal(colomboClock.date, '2026-11-30');
  assert.equal(colomboClock.time, '00:15');

  // Ordinary no-config behavior matches localDay(instant) in the current host timezone
  assert.equal(requestClock('', instant).date, localDay(instant));

  const due = runDue('/due @Physics today', colomboClock.date);
  const concreteLinks = (due.links ?? []).filter((link) => Boolean(link.itemId));
  assert.equal(concreteLinks.length, 1);
  assert.equal(concreteLinks[0].itemId, newtonTask.id);
  assert.equal(concreteLinks[0].subjectId, physicsSubject.id);
  assert.equal(concreteLinks[0].taskScope, 'due-today');
  assert.ok(!due.text.includes('SAME_SUBJECT_DECOY_77'));
  assert.ok(!due.text.includes('CMATHS_DECOY_A'));
  assert.ok(!due.text.includes('CMATHS_DECOY_B'));
  assert.ok(!due.text.includes('Kinematics overdue'));
});

test('before vs after fact identity: baseline workspaceContext dumps decoys & chapters, while boundTask payload isolates only verified selectedTask', () => {
  const colomboClock = requestClock('Asia/Colombo', new Date('2026-11-29T18:45:00Z'));

  // Baseline on Tasks page dumps same-subject decoy, other-subject Maths decoys, and unlinked chapters
  const baseline = workspaceContext(
    {
      subjects: baseSubjects,
      tasks: baseTasks,
      sessions: [],
      exams: [],
      goals: [],
      notes: [],
      selectedNoteId: '',
      decks: [],
      flashcards: [],
      quizzes: [],
      focusHistory: [],
      focusTimer: { running: false, mode: 'pomodoro', secondsLeft: 0, taskTitle: '' } as never,
      preferences: { pipMemoryEnabled: true, pipMemory: { general: 'PREF_SENTINEL_42' } } as never,
    },
    'tasks',
    'Teach me that',
    colomboClock,
    { subjectId: physicsSubject.id },
  );
  assert.ok(baseline.text.includes('SAME_SUBJECT_DECOY_77'));
  assert.ok(baseline.text.includes('CMATHS_DECOY_A'));
  assert.ok(baseline.text.includes('CMATHS_DECOY_B'));
  assert.ok(baseline.text.includes('CHAPTER_SENTINEL_12'));

  // A02 bound-task payload isolates ONLY Newton's laws task with verifiedChapter: null
  const due = runDue('/due @Physics today', colomboClock.date);
  const messages: BoundTaskMessageLike[] = [
    { id: 'u0', role: 'user', text: 'Earlier unrelated question EARLIER_HISTORY_SENTINEL_99X' },
    { id: 'a0', role: 'assistant', state: 'complete', text: 'Earlier reply' },
    { id: 'u1', role: 'user', text: '/due @Physics today' },
    { id: 'a1', role: 'assistant', state: 'complete', localCommand: true, text: due.text, commandLinks: due.links },
  ];

  const candidate = extractSingleCandidateTaskLink(messages);
  assert.ok(candidate && candidate.kind === 'candidate_task');
  assert.equal(candidate.taskId, newtonTask.id);
  assert.equal(candidate.expectedSubjectId, physicsSubject.id);
  assert.equal(candidate.originMessageId, 'a1');

  const outcome = validateBoundTaskTurn({
    rawText: 'Teach me that',
    candidate,
    priorReference: 'prior_item_tutor',
    workspace: { tasks: baseTasks, subjects: baseSubjects },
    includeWorkspace: true,
    excludedChannels: [],
    scopedSubjectId: physicsSubject.id,
  });
  assert.equal(outcome.kind, 'bound');

  const payload = buildBoundTaskPayload(outcome.validated);
  const parsed = JSON.parse(payload.context);
  assert.equal(parsed.selectedTask.title, newtonTask.title);
  assert.equal(parsed.selectedTask.subject, physicsSubject.name);
  assert.equal(parsed.selectedTask.dueDate, '2026-11-30');
  assert.equal(parsed.selectedTask.verifiedChapter, null);
  assert.equal(parsed.previousExplanation, undefined);
  assert.equal(parsed.preferences, undefined);

  // Zero decoys, zero chapters, zero preference dumps, zero earlier history sentinels
  const serialized = JSON.stringify(payload);
  for (const sentinel of [
    'SAME_SUBJECT_DECOY_77',
    'CMATHS_DECOY_A',
    'CMATHS_DECOY_B',
    'CHAPTER_SENTINEL_12',
    'PREF_SENTINEL_42',
    'EARLIER_HISTORY_SENTINEL_99X',
  ]) {
    assert.ok(!serialized.includes(sentinel), `Unexpected sentinel leaked: ${sentinel}`);
  }

  // Grounding & language semantics: Sinhala syllabus title with resource: false + explicit override first
  assert.match(payload.clientContextLine, /do not invent a chapter or unit number/i);
  assert.match(payload.clientContextLine, /do not cite \[S1\]/i);
  assert.match(payload.clientContextLine, /do not ask or offer to save/i);
  const langGuidance = responsePreferences({}, { resource: false, title: payload.languageTitle });
  assert.match(langGuidance, /^Follow any explicit response-language request/);
  assert.match(langGuidance, /භෞතික විද්‍යාව/);
});

test('plain serializable snapshot survives JSON reload and binds chained language-only restatement with only immediately preceding verified answer', () => {
  const due = runDue('/due @Physics today', '2026-11-30');
  const turn2Snap: BoundTaskSnapshot = JSON.parse(
    JSON.stringify({
      taskId: newtonTask.id,
      expectedSubjectId: physicsSubject.id,
      expectedSubjectName: 'භෞතික විද්‍යාව',
      expectedSubjectCode: 'phy',
      originMessageId: 'a1',
      mode: 'prior_item_tutor',
    }),
  );

  const reloadedMessages: BoundTaskMessageLike[] = [
    { id: 'u0', role: 'user', text: 'EARLIER_HISTORY_SENTINEL_99X' },
    { id: 'a0', role: 'assistant', state: 'complete', text: 'Earlier reply' },
    { id: 'u1', role: 'user', text: '/due @Physics today' },
    { id: 'a1', role: 'assistant', state: 'complete', localCommand: true, text: due.text, commandLinks: due.links },
    { id: 'u2', role: 'user', text: 'Teach me that', turnContext: { boundTask: turn2Snap } },
    { id: 'a2', role: 'assistant', state: 'complete', text: 'නිව්ටන්ගේ දෙවන නියමය: F = ma.' },
  ];

  const candidate = extractSingleCandidateTaskLink(reloadedMessages);
  assert.ok(candidate && candidate.kind === 'bound_discussion');
  assert.equal(candidate.restateAnswerMessageId, 'a2');
  assert.equal(candidate.previousAnswerText, 'නිව්ටන්ගේ දෙවන නියමය: F = ma.');

  // Subject named "English" must NOT falsely block "Say it in English" language restatement
  const englishSubject: Subject = { ...cmathsSubject, id: 'sub-english', code: 'ENG', name: 'English' };
  const outcome = validateBoundTaskTurn({
    rawText: 'Say it in English',
    candidate,
    priorReference: 'language_restatement',
    workspace: { tasks: baseTasks, subjects: [...baseSubjects, englishSubject] },
    includeWorkspace: true,
    excludedChannels: [],
    scopedSubjectId: physicsSubject.id,
  });
  assert.equal(outcome.kind, 'bound');
  assert.equal(outcome.validated.snapshot.restateAnswerMessageId, 'a2');
  assert.equal(outcome.validated.snapshot.mode, 'language_restatement');

  const payload = buildBoundTaskPayload(outcome.validated);
  const parsed = JSON.parse(payload.context);
  assert.equal(parsed.selectedTask.title, newtonTask.title);
  assert.equal(parsed.selectedTask.verifiedChapter, null);
  assert.equal(parsed.previousExplanation, 'නිව්ටන්ගේ දෙවන නියමය: F = ma.');
  assert.ok(!payload.context.includes('EARLIER_HISTORY_SENTINEL_99X'));
  assert.ok(!payload.context.includes('/due'));
  assert.match(payload.clientContextLine, /language-only restatement/i);
});

test('multi-link, mixed-route, zero-link, incomplete reply, and Clear/Skip boundaries fail closed', () => {
  // Multi-link (/due @Physics this week -> Newton + Optics)
  const multiDue = runDue('/due @Physics this week', '2026-11-30');
  assert.equal(
    extractSingleCandidateTaskLink([
      { id: 'a1', role: 'assistant', state: 'complete', localCommand: true, text: multiDue.text, commandLinks: multiDue.links },
    ]),
    null,
  );

  // Zero concrete links (only Open in Tasks navigation link)
  assert.equal(
    extractSingleCandidateTaskLink([
      {
        id: 'a1',
        role: 'assistant',
        state: 'complete',
        localCommand: true,
        text: 'Open tasks · Today · 0',
        commandLinks: [{ label: 'Open in Tasks', route: 'tasks', taskScope: 'due-today' }],
      },
    ]),
    null,
  );

  // Mixed-route links (/agenda with 1 planner session + 1 task)
  assert.equal(
    extractSingleCandidateTaskLink([
      {
        id: 'a1',
        role: 'assistant',
        state: 'complete',
        localCommand: true,
        text: 'Agenda',
        commandLinks: [
          { label: 'Physics block', route: 'planner', itemId: 'sess-1' },
          { label: newtonTask.title, route: 'tasks', itemId: newtonTask.id, subjectId: physicsSubject.id },
        ],
      },
    ]),
    null,
  );

  // Stopped/incomplete Turn 2 reply must NOT qualify as completed bound_discussion
  const due = runDue('/due @Physics today', '2026-11-30');
  const snap: BoundTaskSnapshot = {
    taskId: newtonTask.id,
    expectedSubjectId: physicsSubject.id,
    expectedSubjectName: 'භෞතික විද්‍යාව',
    expectedSubjectCode: 'phy',
    originMessageId: 'a1',
    mode: 'prior_item_tutor',
  };
  assert.equal(
    extractSingleCandidateTaskLink([
      { id: 'a1', role: 'assistant', state: 'complete', localCommand: true, text: due.text, commandLinks: due.links },
      { id: 'u2', role: 'user', text: 'Teach me that', turnContext: { boundTask: snap } },
      { id: 'a2', role: 'assistant', state: 'stopped', text: 'Partial answer' },
    ]),
    null,
  );

  // A01 Clear boundary blocks extraction across boundary
  assert.equal(
    extractSingleCandidateTaskLink(
      [{ id: 'a1', role: 'assistant', state: 'complete', localCommand: true, text: due.text, commandLinks: due.links }],
      { afterMessageId: 'a1', clearedAt: 1000 },
    ),
    null,
  );
});

test('invalidation cases (delete, task move, subject archive, same-ID subject rename/code change, exclusions, workspace off, temporary chat) fail closed', () => {
  const due = runDue('/due @Physics today', '2026-11-30');
  const snap: BoundTaskSnapshot = {
    taskId: newtonTask.id,
    expectedSubjectId: physicsSubject.id,
    expectedSubjectName: 'භෞතික විද්‍යාව',
    expectedSubjectCode: 'phy',
    originMessageId: 'a1',
    mode: 'prior_item_tutor',
  };
  const baseMessages: BoundTaskMessageLike[] = [
    { id: 'a1', role: 'assistant', state: 'complete', localCommand: true, text: due.text, commandLinks: due.links },
    { id: 'u2', role: 'user', text: 'Teach me that', turnContext: { boundTask: snap } },
    { id: 'a2', role: 'assistant', state: 'complete', text: 'Sinhala explanation' },
  ];
  const candidate = extractSingleCandidateTaskLink(baseMessages);
  assert.ok(candidate && candidate.kind === 'bound_discussion');

  // 1. Deleted task -> unavailable
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Say it in English',
      candidate,
      priorReference: 'language_restatement',
      workspace: { tasks: [physicsDecoyTask, cmathsDecoy1], subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
    }).kind,
    'unavailable',
  );

  // 2. Task moved to Combined Maths -> unavailable
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Say it in English',
      candidate,
      priorReference: 'language_restatement',
      workspace: {
        tasks: [{ ...newtonTask, subjectId: cmathsSubject.id }, physicsDecoyTask],
        subjects: baseSubjects,
      },
      includeWorkspace: true,
      excludedChannels: [],
    }).kind,
    'unavailable',
  );

  // 3. Subject archived -> unavailable
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Say it in English',
      candidate,
      priorReference: 'language_restatement',
      workspace: {
        tasks: baseTasks,
        subjects: [{ ...physicsSubject, archived: true }, cmathsSubject],
      },
      includeWorkspace: true,
      excludedChannels: [],
    }).kind,
    'unavailable',
  );

  // 4. Same-ID subject name changed in place -> unavailable
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Say it in English',
      candidate,
      priorReference: 'language_restatement',
      workspace: {
        tasks: baseTasks,
        subjects: [{ ...physicsSubject, name: 'Chemistry' }, cmathsSubject],
      },
      includeWorkspace: true,
      excludedChannels: [],
    }).kind,
    'unavailable',
  );

  // 5. Same-ID subject code changed in place -> unavailable
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Say it in English',
      candidate,
      priorReference: 'language_restatement',
      workspace: {
        tasks: baseTasks,
        subjects: [{ ...physicsSubject, code: 'CHEM' }, cmathsSubject],
      },
      includeWorkspace: true,
      excludedChannels: [],
    }).kind,
    'unavailable',
  );

  // 6. #tasks excluded or #syllabus excluded -> unavailable
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Say it in English',
      candidate,
      priorReference: 'language_restatement',
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: ['tasks'],
    }).kind,
    'unavailable',
  );
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Say it in English',
      candidate,
      priorReference: 'language_restatement',
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: ['syllabus'],
    }).kind,
    'unavailable',
  );

  // 7. Workspace off / temporary chat -> none (never binds)
  assert.equal(
    validateBoundTaskRecord(newtonTask.id, { tasks: baseTasks, subjects: baseSubjects }, {
      includeWorkspace: false,
      excludedChannels: [],
    }),
    null,
  );
  assert.equal(
    validateBoundTaskRecord(newtonTask.id, { tasks: baseTasks, subjects: baseSubjects }, {
      includeWorkspace: true,
      isTemporaryChat: true,
      excludedChannels: [],
    }),
    null,
  );
});

test('mixed explicit questions and competing intents do not bind even if classifier over-triggers', () => {
  const due = runDue('/due @Physics today', '2026-11-30');
  const candidate = extractSingleCandidateTaskLink([
    { id: 'a1', role: 'assistant', state: 'complete', localCommand: true, text: due.text, commandLinks: due.links },
  ]);
  assert.ok(candidate);

  // Mentions another subject via English alias ("Combined Maths" / "com maths")
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Compare that with Combined Maths',
      candidate,
      priorReference: 'prior_item_tutor',
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
    }).kind,
    'none',
  );

  // Mentions another task's title
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Teach me that and Geometric optics SAME_SUBJECT_DECOY_77',
      candidate,
      priorReference: 'prior_item_tutor',
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
    }).kind,
    'none',
  );

  // Competing intent / attachments / inline mention / Skip once
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Teach me that',
      candidate,
      priorReference: 'prior_item_tutor',
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
      hasCompetingMeaning: true,
    }).kind,
    'none',
  );
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Teach me that',
      candidate,
      priorReference: 'prior_item_tutor',
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
      hasAttachments: true,
    }).kind,
    'none',
  );
  assert.equal(
    validateBoundTaskTurn({
      rawText: 'Teach me that',
      candidate,
      priorReference: 'prior_item_tutor',
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
      skipScopeForTurn: true,
    }).kind,
    'none',
  );
});

test('replay / Regenerate snapshot revalidation verifies live state, exclusions, workspace toggle, origin, and restated answer', () => {
  const due = runDue('/due @Physics today', '2026-11-30');
  const restateSnap: BoundTaskSnapshot = {
    taskId: newtonTask.id,
    expectedSubjectId: physicsSubject.id,
    expectedSubjectName: 'භෞතික විද්‍යාව',
    expectedSubjectCode: 'phy',
    originMessageId: 'a1',
    restateAnswerMessageId: 'a2',
    mode: 'language_restatement',
  };
  const baseBeforeTurn3: BoundTaskMessageLike[] = [
    { id: 'a1', role: 'assistant', state: 'complete', localCommand: true, text: due.text, commandLinks: due.links },
    { id: 'u2', role: 'user', text: 'Teach me that' },
    { id: 'a2', role: 'assistant', state: 'complete', text: 'Verified Sinhala explanation' },
  ];

  // Valid replay succeeds
  const valid = revalidateBoundTaskSnapshotForReplay({
    snapshot: restateSnap,
    baseMessages: baseBeforeTurn3,
    workspace: { tasks: baseTasks, subjects: baseSubjects },
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.ok(valid);
  assert.equal(valid.task.id, newtonTask.id);
  assert.equal(valid.previousAnswerText, 'Verified Sinhala explanation');

  // Newly disabled workspace -> fails closed (null)
  assert.equal(
    revalidateBoundTaskSnapshotForReplay({
      snapshot: restateSnap,
      baseMessages: baseBeforeTurn3,
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: false,
      excludedChannels: [],
    }),
    null,
  );

  // Newly excluded #tasks -> fails closed (null)
  assert.equal(
    revalidateBoundTaskSnapshotForReplay({
      snapshot: restateSnap,
      baseMessages: baseBeforeTurn3,
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: ['tasks'],
    }),
    null,
  );

  // Task deleted or moved -> fails closed (null)
  assert.equal(
    revalidateBoundTaskSnapshotForReplay({
      snapshot: restateSnap,
      baseMessages: baseBeforeTurn3,
      workspace: { tasks: [physicsDecoyTask], subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
    }),
    null,
  );
  assert.equal(
    revalidateBoundTaskSnapshotForReplay({
      snapshot: restateSnap,
      baseMessages: baseBeforeTurn3,
      workspace: { tasks: [{ ...newtonTask, subjectId: cmathsSubject.id }], subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
    }),
    null,
  );

  // Same-ID subject renamed -> fails closed (null)
  assert.equal(
    revalidateBoundTaskSnapshotForReplay({
      snapshot: restateSnap,
      baseMessages: baseBeforeTurn3,
      workspace: { tasks: baseTasks, subjects: [{ ...physicsSubject, name: 'Physics EN' }, cmathsSubject] },
      includeWorkspace: true,
      excludedChannels: [],
    }),
    null,
  );

  // Missing restated answer ID -> fails closed (null)
  assert.equal(
    revalidateBoundTaskSnapshotForReplay({
      snapshot: restateSnap,
      baseMessages: baseBeforeTurn3.slice(0, 2),
      workspace: { tasks: baseTasks, subjects: baseSubjects },
      includeWorkspace: true,
      excludedChannels: [],
    }),
    null,
  );
});

test('deferred classifier chat-switch and context/exclusion switch races are rejected by monotonic scopeEpoch guard', () => {
  const captured = {
    requestId: 7,
    chatId: 'chat-a',
    epoch: 3,
    baseLength: 2,
    tailId: 'a1',
    boundaryAfterId: null,
    boundaryClearedAt: null,
  };

  // Unchanged live state passes
  assert.equal(
    isScopeTurnCommitValid(captured, {
      aborted: false,
      isCurrentRequest: true,
      activeChatId: 'chat-a',
      epoch: 3,
      baseLength: 2,
      tailId: 'a1',
      boundaryAfterId: null,
      boundaryClearedAt: null,
    }),
    true,
  );

  // Chat switched away and back (or setIncludeContext / dismissChannel toggled) increments epoch -> rejected
  assert.equal(
    isScopeTurnCommitValid(captured, {
      aborted: false,
      isCurrentRequest: true,
      activeChatId: 'chat-a',
      epoch: 4,
      baseLength: 2,
      tailId: 'a1',
      boundaryAfterId: null,
      boundaryClearedAt: null,
    }),
    false,
  );
});
