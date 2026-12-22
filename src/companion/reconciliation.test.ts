import test from 'node:test';
import assert from 'node:assert/strict';
import { canonical, differences, index, serialize, type Index } from './reconciliation';
import { encodeRecords, decodeRecords } from './records';
import { fromPhone, toPhone } from './desktopRecords';
import type { WorkspaceSnapshot } from '../domain/workspaceTypes';

const base = { 'tasks/x': { id: 'x', title: 'old', date: '2026-04-01', details: 'keep' } };
const compare = (a: Index, b: Index, prior: Index | undefined, pc: string[] = []) =>
  differences(a, b, prior, { pc, phone: [] }, { pcRev: 3, phoneRev: 4 }, 'plan');
test('independent fields merge, same-field decisions and deferred ancestors remain distinct', () => {
  const a = { 'tasks/x': { ...base['tasks/x'], title: 'සිංහල' } };
  const b = { 'tasks/x': { ...base['tasks/x'], date: '2026-04-02' }, 'tasks/y': { id: 'y', title: 'new' } };
  const diff = compare(a, b, base);
  assert.deepEqual(diff.auto, { 'tasks/x': 'merge', 'tasks/y': 'phone' });
  const partial = diff.apply({ 'tasks/x': 'merge' });
  assert.deepEqual(partial.pending, ['tasks/y']);
  assert.deepEqual(partial.pc['tasks/x'], { ...b['tasks/x'], title: 'සිංහල' });
  assert.equal(partial.ancestor['tasks/y'], undefined);
  assert.equal(compare(partial.pc, partial.phone, partial.ancestor).plan.rows.length, 1);
  const conflict = compare(a, { 'tasks/x': { ...base['tasks/x'], title: 'other' } }, base);
  assert.deepEqual(conflict.auto, {});
  const both = conflict.apply({ 'tasks/x': 'both' });
  assert.equal(Object.keys(both.phone).length, 2);
  assert.deepEqual(both.pc, both.phone);
  assert.equal(compare(both.pc, both.phone, both.ancestor).plan.rows.length, 0);
});
test('no inferred deletes from missing evidence, broken dependencies or lost history', () => {
  const row = compare({}, base, base);
  assert.equal(row.plan.rows[0].kind, 'conflict');
  assert.throws(() => row.apply({ 'tasks/x': 'pc' }));
  assert.equal(compare({}, base, base, ['tasks/x']).plan.rows[0].kind, 'delete');
  assert.equal(compare({}, base, undefined, ['tasks/x']).plan.rows[0].kind, 'add');
  const other = { 'tasks/x': { id: 'x', title: 'different' } };
  assert.deepEqual(compare({}, other, base, ['tasks/x']).auto, {});
  const deck = { 'decks/d': { id: 'd' }, 'cards/c': { id: 'c', deckId: 'd' } };
  assert.throws(() => compare(deck, {}, undefined).apply({ 'cards/c': 'pc' }), /linked record/);
  assert.throws(() => index('{"tasks":[]}'), /Incomplete/);
  assert.throws(() => index('{"tasks":[{"id":"1"},{"id":"1"}]}'), /Duplicate/);
  assert.equal(compare({ 'tasks/2': { id: '2', title: 'OLD' } }, base, {}).plan.rows[0].kind, 'conflict');
});
const empty = {
  tasks: [],
  sessions: [],
  subjects: [],
  goals: [],
  exams: [],
  decks: [],
  flashcards: [],
  quizzes: [],
  notes: [],
  folders: [],
  focusHistory: [],
} as unknown as WorkspaceSnapshot;
test('rich desktop rows survive a fresh workspace, reordered input and timezone boundaries', async () => {
  const original = {
    ...empty,
    removedOccurrences: ['r-1'],
    cardReviews: { '2026-01-01': 3 },
    tasks: [
      {
        id: 't',
        title: 'සිංහල',
        status: 'review',
        subjectId: '',
        dueDate: '',
        dueLabel: '',
        estimatedMinutes: 800,
        description: 'text',
        subtasks: [{ id: 'c', title: 'child', done: true }],
        priority: 'high',
      },
    ],
    sessions: [
      {
        id: 's',
        title: 'Block',
        subjectId: '',
        date: '2026-01-01',
        startHour: 0,
        durationHours: 12,
        status: 'missed',
        recurring: true,
        seriesId: 'r',
        linkedTaskId: 't',
      },
    ],
    focusHistory: [
      {
        id: 'f',
        taskTitle: 'Study',
        mode: 'Pomodoro',
        durationMinutes: 15,
        completedAt: '2026-01-01T23:59:00-08:00',
        qualityRating: 2,
      },
    ],
    preferences: { email: 'synthetic-secret' },
  } as unknown as WorkspaceSnapshot;
  const raw = await encodeRecords(toPhone(original));
  assert.ok(!raw.includes('synthetic-secret') && !raw.includes('1970-01-01'));
  const rows = index(raw);
  const reversed = serialize(raw, Object.fromEntries(Object.entries(rows).reverse()));
  const restored = await fromPhone(empty, decodeRecords(reversed));
  assert.equal(restored.sessions[0].linkedTaskId, 't');
  assert.equal(restored.sessions[0].durationHours, 12);
  assert.equal(restored.tasks[0].status, 'review');
  assert.equal(restored.tasks[0].subtasks[0].done, true);
  assert.equal(restored.tasks[0].dueDate, '');
  assert.equal(restored.focusHistory[0].completedAt, original.focusHistory[0].completedAt);
  assert.deepEqual(restored.cardReviews, original.cardReviews);
  assert.deepEqual(restored.removedOccurrences, original.removedOccurrences);
  assert.equal(canonical(index(await encodeRecords(toPhone(restored)))), canonical(rows));
});
