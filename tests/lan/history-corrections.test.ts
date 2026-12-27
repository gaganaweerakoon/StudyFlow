import assert from 'node:assert/strict';
import test from 'node:test';
import { fromPhone, toPhone } from '../../src/companion/desktopRecords';
import { decodeRecords, encodeRecords } from '../../src/companion/records';
import { canonical, differences, index, serialize } from '../../src/companion/reconciliation';
import type { WorkspaceSnapshot } from '../../src/domain/workspaceTypes';
import { editedLog } from '../../src/mobile/standalone/logEdit';
import { decodePhone } from '../../src/mobile/standalone/projection';
import { put, type Data } from '../../src/mobile/standalone/model';
import { focusCredits } from '../../src/utils/focusCredits';
import { focusCredits as desktopCredits, projectHistory } from '../../.studyflow-preview/src/utils/focusCredits';
import { studyRecord, recordStart } from '../../.studyflow-preview/src/utils/studyRecords';
import { dailyHistory, uniqueHistory } from '../../.studyflow-preview/src/study/history';

type Log = Data['logs'][number];
const original = projectHistory({ id: 'record', versions: [{
  start: '2026-12-26T23:59:50.000Z', end: '2026-12-27T00:00:20.123Z',
  breaks: [{ start: '2026-12-27T00:00:00.000Z', end: '2026-12-27T00:00:10.000Z' }],
  source: 'pc', zone: 'UTC', subjectId: 'chem',
}] }, 'Study')!;
const pc = {
  tasks: [], subjects: [], sessions: [], notes: [], goals: [], decks: [], flashcards: [],
  exams: [], quizzes: [], folders: [], focusHistory: [{ ...original, taskId: 'archived-task' }],
} as unknown as WorkspaceSnapshot;

async function syncPhoneEdit(edit: (log: Log) => Log) {
  const raw = await encodeRecords(toPhone(pc));
  const before = index(raw);
  const phone = decodeRecords(raw);
  phone.logs = put(phone.logs, edit(phone.logs[0]));
  const edited = await encodeRecords(phone);
  const diff = differences(before, index(edited), before, { pc: [], phone: [] },
    { pcRev: 1, phoneRev: 2 }, 'synthetic');
  assert.deepEqual(diff.auto, { 'logs/record': 'phone' });
  const approved = diff.apply(diff.auto);
  const next = await fromPhone(pc, decodeRecords(serialize(edited, approved.pc)));
  const saved = await encodeRecords(toPhone(next));
  assert.equal(canonical(index(saved)), canonical(approved.pc));
  assert.equal(canonical(index(saved)), canonical(index(edited)));
  assert.equal(next.focusHistory.length, 1);
  assert.equal(next.focusHistory[0].taskId, 'archived-task');
  return JSON.parse(JSON.stringify(next.focusHistory[0])) as typeof original;
}

test('already-synced Android duration wins over stale measured spans after reopening', async () => {
  const row = await syncPhoneEdit(log => ({ ...log, title: 'Chemistry MCQ', ms: 330 * 60000 }));
  assert.equal(row.taskTitle, 'Chemistry MCQ');
  assert.deepEqual(row.interval, original.interval);
  for (const credits of [desktopCredits, focusCredits]) {
    assert.deepEqual(credits(row, 'UTC'), [{ day: '2026-12-27', seconds: 330 * 60 }]);
  }
  assert.equal(uniqueHistory([row, row])[0].durationMinutes, 330);
  assert.equal(dailyHistory([row], 'UTC').get('2026-12-27')?.get(row.id)?.durationMinutes, 330);
});

test('new phone edits clear obsolete placement without losing other synced fields', async () => {
  for (const patch of [{ ms: 45 * 60000 }, { date: '2026-12-20' }]) {
    const row = await syncPhoneEdit(log => editedLog(log, { ...log, ...patch, rating: 4 }));
    assert.equal(row.interval, undefined);
    assert.equal(row.startedAtMs, undefined);
    assert.equal(row.endedAtMs, undefined);
    assert.equal(row.qualityRating, 4);
    assert.deepEqual(desktopCredits(row), [{ day: patch.date ?? original.completedAt, seconds: (patch.ms ?? 20123) / 1000 }]);
  }
});

test('title or rating alone preserves pause placement and sub-minute precision', async () => {
  const row = await syncPhoneEdit(log => editedLog(log, { ...log, title: 'Review', rating: 5 }));
  assert.deepEqual(row.interval, original.interval);
  assert.deepEqual(desktopCredits(row).map(part => [part.day, part.seconds]),
    [['2026-12-26', 10], ['2026-12-27', 10.123]]);
});

test('a PC correction to an older Android edit returns one corrected session to the phone', async () => {
  const stale = await syncPhoneEdit(log => ({ ...log, ms: 120 * 60000 }));
  assert.equal(recordStart(stale), undefined);
  const corrected = studyRecord(stale.id, {
    title: 'Review', rating: 4, seconds: 90 * 60, date: '2026-12-25',
    time: '', zone: 'UTC', subjectId: stale.subjectId,
  }, stale, Date.parse('2026-12-28T00:00:00Z'));
  const raw = await encodeRecords(toPhone({ ...pc, focusHistory: [stale] }));
  const before = index(raw);
  const saved = await encodeRecords(toPhone({ ...pc, focusHistory: [corrected] }));
  const diff = differences(index(saved), before, before, { pc: [], phone: [] },
    { pcRev: 3, phoneRev: 2 }, 'synthetic');
  assert.deepEqual(diff.auto, { 'logs/record': 'pc' });
  const approved = diff.apply(diff.auto);
  const phone = decodePhone(serialize(raw, approved.phone));
  assert.equal(phone.logs.length, 1);
  const [log] = phone.logs;
  assert.equal(log.ms, 90 * 60000);
  assert.equal(log.date, '2026-12-25');
  assert.equal(log.title, 'Review');
  assert.equal(log.rating, 4);
  assert.equal(log.sync?.interval, undefined);
  assert.equal(canonical(index(await encodeRecords(phone))), canonical(index(saved)));
});

test('Windows title-only edits preserve precise pauses, links and day-only records', () => {
  const now = Date.parse('2026-12-28T00:00:00Z');
  const fields = {title:'Updated', date:'2026-12-26', time:'23:59:50', seconds:20, subjectId:'chem', zone:'UTC'};
  const linked = {...original, calendarSessionId:'plan'};
  assert.deepEqual(JSON.parse(JSON.stringify(studyRecord(linked.id, fields, linked, now))),
    {...linked, taskTitle:'Updated', source:'pc'});
  const legacy = {...linked, startedAtMs:undefined, endedAtMs:undefined, interval:undefined};
  const edited = studyRecord(legacy.id, {...fields,date:legacy.completedAt,time:''}, legacy, now);
  assert.equal(edited.startedAtMs, undefined);
  assert.equal(edited.interval, undefined);
  assert.equal(edited.durationMinutes, legacy.durationMinutes);
  assert.throws(()=>studyRecord('new', {...fields, seconds:0}, undefined, now), /duration/);
  assert.throws(()=>studyRecord('new', {...fields, seconds:86401}, undefined, now), /duration/);
  assert.throws(()=>studyRecord('new', {...fields, date:'2026-12-28'}, undefined, now), /past/);
});
