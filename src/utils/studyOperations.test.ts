import test from 'node:test';
import assert from 'node:assert/strict';
import f from '../study/parity.json';
import { applyStudy, type Action, type StudyState } from '../study/operations';
import { dailyMinutes, type Past } from '../study/intervals';

const past: Past = { ...f.past, source: 'pc' };
const now = Date.parse('2027-01-02T00:00Z');
function fixture() {
  let state: StudyState = {
    ...f.owner,
    revision: 0,
    subjects: ['physics', 'maths'],
    tasks: [],
    blocks: [],
    history: [],
    receipts: [],
    goals: [
      {
        id: f.goal,
        title: 'Sets',
        category: 'tasks',
        target: 1,
        current: 0,
        unit: 'tasks',
        deadline: '2027-01-01',
        subjectId: 'maths',
        milestones: [{ id: f.milestone, label: 'Set', date: '', taskId: f.maths, done: false }],
      },
    ],
  };
  function send(action: Action, operationId = String(state.revision), baseRevision = state.revision) {
    const r = applyStudy(state, { ...f.owner, operationId, baseRevision, action }, now);
    if (r.status === 'prepared') state = JSON.parse(JSON.stringify(r.next));
    return r.status;
  }
  return { send, read: () => state };
}
test('A07 exact task, one linked milestone, offline restart and stale review', () => {
  const { send, read } = fixture();
  for (const [id, subjectId] of [
    [f.physics, 'physics'],
    [f.maths, 'maths'],
  ]) {
    assert.equal(
      send({
        kind: 'createTask',
        task: {
          id,
          subjectId,
          title: f.title,
          status: 'todo',
          dueDate: '',
          dueLabel: '',
          estimatedMinutes: 60,
          priority: 'medium',
          description: '',
          subtasks: [],
        },
      }),
      'prepared',
    );
  }
  const original = read().tasks[0];
  const block = {
    ...f.move,
    id: f.block,
    subjectId: 'maths',
    linkedTaskId: f.maths,
    title: f.title,
    startHour: 17,
  };
  assert.equal(send({ kind: 'schedule', block: { ...block, subjectId: 'physics' } }), 'invalid');
  assert.equal(send({ kind: 'schedule', block }), 'prepared');
  const move = { kind: 'move', id: f.block, taskId: f.maths, slot: f.move } as const;
  assert.equal(send(move, 'pip', 2), 'conflict');
  assert.equal(send(move, 'pip', 3), 'prepared');
  assert.equal(send(move, 'pip', 3), 'replay');
  assert.equal(read().blocks[0].startHour, 19);
  for (const done of [true, false]) {
    assert.equal(send({ kind: done ? 'complete' : 'reopen', id: f.maths }), 'prepared');
    assert.equal(read().goals[0].current, Number(done));
    assert.equal(read().goals[0].milestones[0].done, done);
    assert.deepEqual(read().tasks[0], original);
  }
});
test('A07 moved exception keeps its original key and survives future edits', () => {
  const { send, read } = fixture();
  for (const date of ['2026-12-24', '2026-12-31', '2027-01-07'])
    send({
      kind: 'schedule',
      block: {
        ...f.move,
        date,
        id: date,
        title: f.title,
        subjectId: 'maths',
        occurrence: { seriesId: 'S1', originalDate: date },
      },
    });
  send({ kind: 'move', id: '2026-12-24', slot: { ...f.move, date: '2026-12-25' } });
  send({ kind: 'removeOccurrence', id: '2027-01-07' });
  send({ kind: 'retime', id: '2026-12-31', scope: 'series', startHour: 8, zone: 'UTC' });
  assert.deepEqual(read().blocks[0].occurrence, f.occurrence);
  assert.equal(read().blocks[0].date, '2026-12-25');
  assert.equal(read().blocks[0].zone, f.move.zone);
  assert.equal(read().blocks[1].startHour, 8);
  assert.equal(read().blocks[2].removed, true);
});
test('A09 replay, correction, cancellation and undo retain original evidence', () => {
  const { read, send } = fixture();
  const record = { kind: 'record', id: 'H1', past } as const;
  assert.equal(send(record, 'p', 0), 'prepared');
  assert.equal(send(record, 'p', 0), 'replay');
  assert.equal(send({ ...record, id: 'H2' }, 'p', 0), 'conflict');
  const totals = () => dailyMinutes(read().history, past.zone);
  assert.deepEqual(totals(), f.minutes);
  assert.equal(
    Object.values(totals()).reduce((a, b) => a + b),
    f.total,
  );
  send({ ...record, kind: 'correct', past: { ...past, breaks: [] } });
  assert.equal(totals()['2027-01-01'], 20);
  send({ kind: 'cancel', id: 'H1' });
  assert.deepEqual(totals(), {});
  send({ kind: 'undo', id: 'H1' });
  assert.equal(totals()['2027-01-01'], 20);
  assert.deepEqual(read().history[0].versions[0], past);
  assert.equal(read().blocks.length, 0);
  assert.equal(
    send({ ...record, id: 'H2', past: { ...past, breaks: [...past.breaks, ...past.breaks] } }),
    'invalid',
  );
});
