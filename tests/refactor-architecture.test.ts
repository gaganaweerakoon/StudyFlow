import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createWorkspaceTransactionQueue,
  WorkspaceTransactionFencedError,
} from '../src/services/workspaceTransactions';
import {
  findGoalsLinkedToTask,
  findLinkedTaskForSession,
  findSessionsForTask,
  hasGoalMilestoneForAnyTask,
  isPlannedStudyBlock,
  syncTaskCompletionToGoalMilestones,
  unlinkDeletedTasksFromGoals,
  unlinkDeletedTasksFromSessions,
} from '../src/domain/plannerTaskGoalLinks';
import {
  desktopCompanionGateNotice,
  retainRecentAndRecoveryChats,
  stripFailedTurns,
} from '../src/assistant/pipHistoryStore';
import {
  dedupeActionLinks,
  formatAppliedReceiptSummary,
  matchesDurableNoteReceipt,
} from '../src/assistant/pipReceipts';
import { getChapterStats } from '../src/components/subjects/subjectHelpers';
import type { ChapterItem, GoalItem, StudySession, TaskItem } from '../src/domain/workspaceTypes';

test('workspaceTransactions serializes concurrent operations and enforces write fences', async () => {
  const queue = createWorkspaceTransactionQueue();
  const order: string[] = [];

  assert.equal(queue.isIdle(), true);
  assert.equal(queue.isFenced(), false);

  const p1 = queue.enqueue(async () => {
    order.push('start-1');
    await new Promise((r) => setTimeout(r, 15));
    order.push('end-1');
    return 1;
  });
  const p2 = queue.enqueue(async () => {
    order.push('start-2');
    order.push('end-2');
    return 2;
  });

  assert.equal(queue.isIdle(), false);
  assert.equal(queue.pendingCount(), 2);

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, 1);
  assert.equal(r2, 2);
  assert.deepEqual(order, ['start-1', 'end-1', 'start-2', 'end-2']);
  assert.equal(queue.isIdle(), true);

  queue.fence('Post-commit verification failed.');
  assert.equal(queue.isFenced(), true);
  assert.equal(queue.getFenceReason(), 'Post-commit verification failed.');

  await assert.rejects(
    () => queue.enqueue(async () => 'should-not-run'),
    (err: unknown) => err instanceof WorkspaceTransactionFencedError && err.message.includes('Post-commit verification failed'),
  );
});

test('plannerTaskGoalLinks resolves exact IDs, syncs milestones, and unlinks deleted tasks', () => {
  const tasks: TaskItem[] = [
    {
      id: 'task-1',
      title: 'Calculus drills',
      subjectId: 'subj-math',
      dueDate: '2026-04-20',
      dueLabel: 'Apr 20',
      description: 'Chain rule practice set',
      priority: 'high',
      status: 'todo',
      estimatedMinutes: 60,
      subtasks: [],
    },
    {
      id: 'task-2',
      title: 'Physics lab',
      subjectId: 'subj-phys',
      dueDate: '2026-04-21',
      dueLabel: 'Apr 21',
      description: 'Optics writeup',
      priority: 'medium',
      status: 'done',
      estimatedMinutes: 45,
      subtasks: [],
    },
  ];
  const sessions: StudySession[] = [
    {
      id: 'sess-1',
      title: 'Morning Calculus',
      subjectId: 'subj-math',
      dayIndex: 0,
      date: '2026-04-20',
      startHour: 9,
      durationHours: 1,
      status: 'upcoming',
      linkedTaskId: 'task-1',
    },
    {
      id: 'sess-sleep',
      title: 'Sleep',
      subjectId: '',
      dayIndex: 0,
      date: '2026-04-20',
      startHour: 23,
      durationHours: 7,
      status: 'upcoming',
      blockType: 'sleep',
    },
  ];
  const goals: GoalItem[] = [
    {
      id: 'goal-1',
      title: 'Ace Midterm',
      category: 'subject',
      subjectId: 'subj-math',
      target: 2,
      current: 0,
      unit: 'milestones',
      deadline: '2026-05-01',
      milestones: [
        { id: 'm1', label: 'Finish drills', date: '2026-04-25', done: false, taskId: 'task-1' },
        { id: 'm2', label: 'Finish lab', date: '2026-04-28', done: false, taskId: 'task-2' },
      ],
    },
  ];

  assert.equal(findLinkedTaskForSession(sessions[0], tasks)?.id, 'task-1');
  assert.equal(findSessionsForTask('task-1', sessions).length, 1);
  assert.equal(findGoalsLinkedToTask('task-1', goals).length, 1);
  assert.equal(hasGoalMilestoneForAnyTask(new Set(['task-2']), goals), true);
  assert.equal(isPlannedStudyBlock(sessions[0]), true);
  assert.equal(isPlannedStudyBlock(sessions[1]), false);

  const synced = syncTaskCompletionToGoalMilestones(goals, 'task-1', true);
  assert.equal(synced[0].milestones[0].done, true);
  assert.equal(synced[0].current, 1);

  const unlinkedSessions = unlinkDeletedTasksFromSessions(sessions, new Set(['task-1']));
  assert.equal(unlinkedSessions[0].linkedTaskId, undefined);

  const unlinkedGoals = unlinkDeletedTasksFromGoals(synced, new Set(['task-1']));
  assert.equal(unlinkedGoals[0].milestones[0].taskId, undefined);
  assert.equal(unlinkedGoals[0].milestones[0].done, true);
});

test('pipHistoryStore strips failed turns, retains recovery chats, and builds save-gate notices', () => {
  const cleaned = stripFailedTurns([
    { role: 'user', text: 'good prompt' },
    { role: 'assistant', state: 'done', text: 'good reply' },
    { role: 'user', text: 'failed prompt' },
    { role: 'assistant', state: 'error', text: 'network failed' },
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[1].state, 'done');

  const chats = [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }, { id: 'c4-recovery' }];
  const retained = retainRecentAndRecoveryChats(chats, 2, new Set(['c4-recovery']));
  assert.deepEqual(
    retained.map((c) => c.id),
    ['c1', 'c2', 'c4-recovery'],
  );

  assert.equal(desktopCompanionGateNotice('current'), '');
  assert.match(desktopCompanionGateNotice('saving'), /finishing a local save/i);
  assert.match(desktopCompanionGateNotice('stale'), /restart StudyFlow/i);
});

test('pipReceipts deduplicates action links, formats summaries, and verifies durable note receipts', () => {
  const deduped = dedupeActionLinks([
    { route: 'tasks', itemId: 't1', label: 'Task A' },
    { route: 'tasks', itemId: 't1', label: 'Task A' },
    { route: 'notes', itemId: 'n1', label: 'Note 1' },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(formatAppliedReceiptSummary(['Created task', 'Linked note', 'Updated plan']), 'Created task (+2 more)');
  assert.equal(formatAppliedReceiptSummary(['  ']), '');

  assert.equal(
    matchesDurableNoteReceipt(
      { summary: 'Saved note', link: { route: 'notes', label: 'Bio', itemId: 'n1' }, noteHash: 'abc123' },
      'n1',
      'abc123',
    ),
    true,
  );
  assert.equal(
    matchesDurableNoteReceipt(
      { summary: 'Saved note', link: { route: 'notes', label: 'Bio', itemId: 'n1' }, noteHash: 'wrong' },
      'n1',
      'abc123',
    ),
    false,
  );
});

test('subjectHelpers getChapterStats computes completion and confidence accurately', () => {
  const chapter: ChapterItem = {
    id: 'ch-1',
    title: 'Derivatives',
    topics: [
      { id: 't1', title: 'Limits', completed: true, confidence: 5, difficulty: 'easy', revisionStatus: 'mastered' },
      { id: 't2', title: 'Chain rule', completed: false, confidence: 3, difficulty: 'medium', revisionStatus: 'in_review' },
      { id: 't3', title: 'Implicit', completed: true, confidence: 4, difficulty: 'hard', revisionStatus: 'mastered' },
    ],
  };
  const stats = getChapterStats(chapter);
  assert.deepEqual(stats, {
    total: 3,
    completed: 2,
    remaining: 1,
    percent: 67,
    avgConfidence: 4,
  });
});
