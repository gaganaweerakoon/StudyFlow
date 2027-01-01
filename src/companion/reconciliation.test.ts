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


import { decodePhone } from '../mobile/standalone/projection';
import { isStudyBlock } from '../mobile/standalone/model';

test('January pairing projects weekly classes without freezing them into the PC snapshot', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 1, 12) });
  const state = {
    tasks: [], subjects: [], goals: [], notes: [], folders: [], exams: [], quizzes: [],
    flashcards: [], decks: [], focusHistory: [],
    sessions: [{ id: 'rapid', title: 'Physics Rapid Revision', date: '2027-01-01',
      startHour: 19, durationHours: 3, status: 'upcoming', subjectId: '' }],
    legacyArchive: {
      recurring_events: [
        { id: 1, weekdays: '4', title: 'Physics Main', start_time: '07:00', end_time: '13:00',
          valid_from: '2027-01-01', valid_until: '2027-02-28', blockType: 'class' },
        { id: 2, weekdays: '5', title: 'Chemistry Rapid', start_time: '19:00', end_time: '22:30',
          valid_from: '2027-01-01', valid_until: '2027-01-31' },
      ],
      recurrence_exceptions: [{ series_id: 1, date: '2027-01-15' }],
      recurrence_overrides: [{ series_id: 2, occurrence_date: '2027-01-09',
        scheduled_date: '2027-01-10', start_time: '15:00', end_time: '18:30' }],
    },
    removedOccurrences: ['legacy-series-1-2027-01-22'],
  } as unknown as WorkspaceSnapshot;
  const raw = await encodeRecords(toPhone(state));
  const phone = decodePhone(raw);
  const minutes = (date: string) => phone.tasks.filter(row => row.date === date && isStudyBlock(row))
    .reduce((sum, row) => sum + row.minutes, 0);
  assert.equal(minutes('2027-01-01'), 540);
  assert.equal(minutes('2027-01-02'), 210);
  assert.equal(minutes('2027-01-09'), 0);
  assert.equal(minutes('2027-01-10'), 210);
  assert.equal(minutes('2027-01-15'), 0);
  assert.equal(minutes('2027-01-22'), 0);
  assert.equal(minutes('2027-02-26'), 360);
  const roundTrip = await fromPhone(state, phone);
  assert.deepEqual(roundTrip.sessions, state.sessions);
  assert.deepEqual(index(await encodeRecords(toPhone(roundTrip))), index(raw));

  const pc = index(raw);
  const old = index(await encodeRecords(toPhone({ ...state, legacyArchive: undefined })));
  const upgrade = compare(pc, old, old);
  assert.deepEqual(upgrade.apply(upgrade.safeSubset(upgrade.auto)).phone, pc);
  const id = 'event:legacy-series-1-2027-01-08';
  const key = 'tasks/' + id;
  const edited = await fromPhone(state, { ...phone,
    tasks: phone.tasks.map(row => row.id === id ? { ...row, done: true } : row) });
  assert.equal(edited.sessions.length, 2);
  assert.deepEqual(toPhone(edited).tasks.filter(row => row.id === id).map(row => row.done), [true]);
  const deleted = { ...pc };
  delete deleted[key];
  const review = differences(pc, deleted, pc, { pc: [], phone: [key] }, { pcRev: 1, phoneRev: 2 }, 'remove');
  assert.equal(review.auto[key], undefined);
  const result = review.apply({ [key]: 'phone' });
  const after = await fromPhone(state, decodeRecords(serialize(raw, result.pc)));
  assert.deepEqual(index(await encodeRecords(toPhone(after))), result.phone);
  assert.ok(!toPhone(after).tasks.some(row => row.id === id));
});
