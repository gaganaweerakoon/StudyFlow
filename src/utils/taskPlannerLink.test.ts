import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { WorkspaceSnapshot } from '../context/AppContext';
import { snapshotWriter, type SnapshotStorageOps } from '../desktop/storage';
import { wipeWorkspace } from '../desktop/wipeWorkspace';
import type { StudySession, TaskItem } from '../types/studyflow';
import { captureTaskPlacement, detachPlannerTasks, plannerBlockStart, resolveTaskPlacement, scheduledPlannerTaskIds } from './taskPlannerLink';

const task: TaskItem = {
  id: 'physics-b', title: 'Shared title', subjectId: 'physics', dueDate: '2028-02-29', dueLabel: '',
  status: 'todo', priority: 'medium', estimatedMinutes: 30, description: 'Synthetic', subtasks: [],
};
const decoy = { ...task, id: 'maths-a', subjectId: 'maths' };
const active: StudySession = {
  id: 'physics-block', title: 'A differently named block', linkedTaskId: task.id, subjectId: 'physics',
  status: 'upcoming', blockType: 'study', date: '2028-02-29', dayIndex: 1, startHour: 9, durationHours: 2,
};
const now = new Date(2028, 1, 29, 10);
const ids = (entries: StudySession[]) => [...scheduledPlannerTaskIds(entries, now)];

test('only an explicitly linked active/future one-off study block suppresses its exact task', () => {
  assert.deepEqual(ids([active]), ['physics-b']);
  assert.deepEqual(ids([{ ...active, subjectId: 'maths', startHour: 21 }]), ['physics-b']);
  assert.deepEqual(ids([{ ...active, date: '2028-02-28', startHour: 23, durationHours: 12 }]), ['physics-b']);
  assert.deepEqual(ids([{ ...active, title: task.title, linkedTaskId: undefined }]), []);
  for (const example of [
    { ...active, status: 'missed' as const }, { ...active, status: 'completed' as const },
    { ...active, blockType: 'free' as const }, { ...active, blockType: 'sleep' as const },
    { ...active, countsTowardStudy: false }, { ...active, recurring: true },
    { ...active, durationHours: 1 }, { ...active, date: '2028-02-30' },
  ]) assert.deepEqual(ids([example]), []);
  assert.ok(Number.isNaN(plannerBlockStart('2028-02-30', 12)));
  assert.ok(Number.isNaN(plannerBlockStart('2028-02-29', 24)));
});

test('placement does not retarget after task deletion, duplicate ID, changed source or replacement', () => {
  const placement = captureTaskPlacement(task, 0);
  assert.equal(resolveTaskPlacement([decoy, task], placement, 0), task);
  assert.equal(resolveTaskPlacement([decoy], placement, 0), undefined);
  assert.equal(resolveTaskPlacement([task, { ...task, subjectId: 'maths' }], placement, 0), undefined);
  assert.equal(resolveTaskPlacement([task, decoy], placement, 1), undefined);
  assert.equal(resolveTaskPlacement([{ ...task, status: 'done' }], placement, 0), undefined);
  assert.equal(resolveTaskPlacement([{ ...task, title: 'Changed' }], placement, 0), undefined);
  assert.equal(resolveTaskPlacement([{ ...task, subjectId: 'maths' }], placement, 0), undefined);
});

const workspace = {
  sessions: [active, { ...active, id: 'decoy', linkedTaskId: decoy.id }],
  tasks: [task, decoy],
  goals: [{ id: 'goal-b', category: 'tasks', milestones: [{ id: 'milestone-b', label: 'Synthetic', taskId: task.id, done: false }] }],
} as WorkspaceSnapshot;

test('task deletion and task-only workspace wipe detach identities without deleting or modifying calendar blocks', () => {
  const out = detachPlannerTasks(workspace.sessions, new Set([task.id]));
  assert.equal(out[1], workspace.sessions[1]);
  const { linkedTaskId: _, ...first } = active;
  assert.deepEqual(out[0], first);
  const result = wipeWorkspace({ ...workspace, previousWorkspace: workspace }, 'tasks');
  assert.deepEqual(result.tasks, []);
  assert.deepEqual(result.sessions.map(s => s.id), workspace.sessions.map(s => s.id));
  assert.ok(result.sessions.every(s => !Object.hasOwn(s, 'linkedTaskId')));
  assert.ok(result.previousWorkspace?.sessions.every(s => !Object.hasOwn(s, 'linkedTaskId')));
  assert.ok(result.goals.every(goal => goal.milestones.every(milestone => !milestone.taskId)));
  assert.equal(workspace.sessions[0].linkedTaskId, task.id);
});

test('desktop snapshotWriter and fresh SQLite JSON read preserve exact linkage, then persist detach', async () => {
  // The TypeScript desktop adapter under the native workspace table/JSON contract,
  // not a Windows or Tauri IPC test.
  const root = mkdtempSync(join(tmpdir(), 'task-planner-storage-'));
  const file = join(root, 'test.sqlite');
  const db = new DatabaseSync(file);
  let reader: DatabaseSync | undefined;
  try {
    db.exec(`CREATE TABLE documents (name TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>0),
      data TEXT NOT NULL CHECK(json_valid(data))) STRICT`);
    reader = new DatabaseSync(file);
    const read = (doc: string) => {
      const raw = reader?.prepare('SELECT revision,data FROM documents WHERE name=?').get(doc);
      return raw ? { revision: Number(raw.revision), data: JSON.parse(String(raw.data)) as WorkspaceSnapshot } : null;
    };
    const ops: SnapshotStorageOps<WorkspaceSnapshot> = {
      async load(document) { return read(document); },
      async save(document, revision, data) {
        const next = revision + 1;
        const raw = JSON.stringify(data);
        const written = revision === 0
          ? db.prepare('INSERT INTO documents(name,revision,data) VALUES (?,?,?) ON CONFLICT(name) DO NOTHING').run(document, next, raw)
          : db.prepare('UPDATE documents SET revision=?,data=? WHERE name=? AND revision=?').run(next, raw, document, revision);
        assert.equal(written.changes, 1);
        return next;
      },
    };
    const writer = snapshotWriter('workspace', 0, ops);
    await writer.save(workspace);
    reader.close();
    reader = new DatabaseSync(file);
    const reopened = await writer.inspect();
    assert.equal(reopened?.revision, 1);
    assert.deepEqual(reopened?.data.sessions.map(s => s.linkedTaskId), ['physics-b','maths-a']);
    const wiped = wipeWorkspace(workspace, 'tasks');
    await writer.save(wiped);
    reader.close();
    reader = new DatabaseSync(file);
    const detached = await writer.inspect();
    assert.equal(detached?.revision, 2);
    assert.deepEqual(detached?.data.sessions, wiped.sessions);
  } finally {
    reader?.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
