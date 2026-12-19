import { test } from 'node:test';
import assert from 'node:assert/strict';
import { project } from './project';
import { valid } from '../tools.mjs';
import { snapshot, saveDraft } from '../../src/chatgpt/bridge';
import type { useApp } from '../../src/context/AppContext';

const topic = { title: 'private topic', completed: true };
const subjects = [
  {
    id: 'phys',
    name: 'Physics',
    chapters: [
      { id: 'c', unitId: 'u', topics: [topic] },
      { id: 'hidden', unitId: 'archived', topics: [topic] },
    ],
    units: [{ id: 'u' }, { id: 'archived', archived: true }],
  },
  { id: 'other', name: 'Private', archived: true, chapters: [] },
];
const fixture = {
  preferences: { calendarZone: 'Asia/Colombo' },
  subjects,
  notes: [{ content: 'private note' }],
  tasks: [
    { subjectId: 'phys', title: 'Work', description: 'private task description', status: 'todo' },
    { subjectId: 'phys', title: 'private closed', status: 'done' },
  ],
  readAgendaDateSessions: (date: string) => [
    { subjectId: 'phys', date, title: 'Test', notes: 'private agenda', startHour: 9 },
  ],
  focusHistory: [1, 2].map(() => ({
    id: 'entry',
    subjectId: 'phys',
    taskTitle: 'private focus',
    durationMinutes: 30,
    completedAt: '2026-01-01',
    startedAtMs: Date.parse('2026-01-01T18:15:00Z'),
    endedAtMs: Date.parse('2026-01-01T18:45:00Z'),
  })),
} as unknown as ReturnType<typeof useApp>;
function read(name: string, args: Record<string, string> = {}) {
  const data = snapshot(fixture, name, args.date);
  const result = project(name, args, data as unknown as Parameters<typeof project>[2]);
  assert.doesNotMatch(JSON.stringify(result), /private/i);
  if (!('rows' in result)) throw Error();
  return result.rows;
}
test('limited read results omit private text, inactive topics, closed tasks and attachments', () => {
  assert.deepEqual(read('study_overview'), [
    { subject: 'Physics', nextExam: undefined, topics: 1, completed: 1 },
  ]);
  assert.equal(read('study_tasks').length, 1);
  assert.equal(read('study_agenda', { date: '2026-02-04' }).length, 1);
});
test('focus credits respect local midnight and ignore duplicate history', () => {
  for (const day of ['2026-01-01', '2026-01-02']) {
    assert.deepEqual(read('study_focus', { from: day, to: day }), [{ subject: 'Physics', minutes: 15 }]);
  }
});
test('no arbitrary operation, ambiguous subject, rollover date or hidden arguments', () => {
  assert.equal(valid('delete_note', {}), false);
  assert.equal(valid('study_overview', { include: 'secrets' }), false);
  assert.equal(valid('study_agenda', { date: '2026-02-30' }), false);
  assert.equal(valid('create_note', { title: 'a', content: ' ', subject: 'Physics' }), false);
  assert.throws(() => read('study_tasks', { subject: 'Private' }));
  assert.throws(() =>
    project('create_note', { title: 'a', content: 'body', subject: 'Physics' }, {
      subjects: [subjects[0], subjects[0]],
      timezone: 'UTC',
    } as unknown as Parameters<typeof project>[2]),
  );
});
test('revocation prevents saving', async () => {
  const res = await saveDraft(
    fixture,
    { subjectId: 'phys', subjectName: 'Physics', title: 'Test', content: 'a' },
    () => false,
  );
  assert.ok(res.error);
});
