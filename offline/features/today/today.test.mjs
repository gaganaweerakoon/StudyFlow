import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readToday, recordingLink, todayIntent } from '../../../src/assistant/today/today.ts';
import { agendaSessionsOnDate } from '../../../src/utils/agendaDate.ts';

const date = '2032-03-01';
const local = time => new Date(date + 'T' + time + ':00+05:30');
const slot = (id, startHour, durationHours = 1, extra = {}) => ({
  id, date, title: id, startHour, durationHours, status: 'upcoming', subjectId: 's', ...extra,
});
const task = (id, extra = {}) => ({
  id, subjectId: 's', title: 'Moon phases', description: 'Unit: Orbits\nResource: https://example.test/video',
  status: 'todo', ...extra,
});
function workspace(sessions = [], tasks = [], focusHistory = []) {
  return {
    readAgendaDateSessions: day => agendaSessionsOnDate({ sessions }, day),
    subjects: [{ id: 's', name: 'Astronomy' }], tasks, focusHistory,
  };
}
const read = (app, time, zone) => readToday(app, zone, local(time));
const recording = slot('Recording', 8, 4, { linkedTaskId: 'lesson' });
const live = slot('Live class', 9, 1.5);

test('local intents handle punctuation and avoid matching unrelated messages', () => {
  assert.equal(todayIntent('What should I study now?'), 'now');
  assert.equal(todayIntent('  WHAT’S next? '), 'next');
  assert.equal(todayIntent("What's left today?"), 'left');
  assert.equal(todayIntent('What is left for today'), 'left');
  assert.equal(todayIntent('/today'), 'now');
  assert.equal(todayIntent('What’s next in this poem?'), null);
  assert.equal(todayIntent('Move the class to today.'), null);
});

test('one overnight sleep interval, free time and exact transitions even without rest entries', () => {
  const study = slot('Study', 4, 20);
  const app = workspace([study, slot('Sleep', 23, 6, { blockType: 'sleep' }),
    slot('Free', 21.5, 1.5, { blockType: 'free' })]);
  for (const time of ['00:00', '04:59', '23:00', '23:59']) {
    assert.equal(read(app, time).rest, 'Sleep · 23:00–05:00');
    assert.deepEqual(read(app, time).current, []);
  }
  assert.equal(read(app, '04:59').upcoming[0].range, '05:00–21:30');
  assert.equal(read(app, '05:00').current[0].id, 'Study');
  assert.equal(read(app, '21:29').current.length, 1);
  for (const time of ['21:30', '22:59']) {
    const result = read(workspace([study]), time);
    assert.equal(result.rest, 'Free time · 21:30–23:00');
    assert.deepEqual([...result.current, ...result.upcoming], []);
  }
});

test('configured timezone controls date across midnight, invalid zone falls back to Colombo', () => {
  const app = workspace([slot('Morning', 5)]);
  assert.equal(read(app, '05:00', 'UTC').date, '2032-02-29');
  assert.equal(read(app, '05:00', 'UTC').planned, 0);
  assert.equal(read(app, '05:00', 'invalid/zone').current[0].range, '05:00–06:00');
  assert.equal(read(app, '05:00').zone, 'Asia/Colombo');
});

test('live class takes precedence exactly from start until end in either input order', () => {
  for (const rows of [[recording, live], [live, recording]]) {
    const app = workspace(rows, [task('lesson')]);
    const before = read(app, '08:59');
    assert.equal(before.current[0].id, recording.id);
    assert.equal(before.upcoming[0].id, live.id);
    assert.equal(read(app, '09:00').current[0].id, live.id);
    assert.equal(read(app, '10:29').current[0].id, live.id);
    assert.equal(read(app, '10:30').current[0].id, recording.id);
    assert.equal(read(app, '12:00').current.length, 0);
  }
  const noted = slot('Seminar', 8, 3, { notes: 'Provisional LIVE CLASS' });
  const replay = slot('Live class recording', 9, 1);
  assert.equal(read(workspace([replay, noted]), '09:30').current[0].id, noted.id);
});

test('stable task ID alone selects the recording even when titles match', () => {
  const other = task('other', { description: 'https://example.test/decoy' });
  const row = read(workspace([recording], [other, task('lesson')]), '08:00').current[0];
  assert.equal(row.url, 'https://example.test/video');
  assert.equal(row.chapter, 'Orbits');
  assert.equal(row.subject, 'Astronomy');
  assert.equal(row.task, 'Moon phases');
  for (const tasks of [[other], [task('lesson'), task('lesson')], [task('lesson', { description: '' })],
    [task('lesson', { subjectId: 'wrong' })]]) {
    const session = { ...recording, notes: 'Resource: https://example.test/decoy' };
    assert.equal(read(workspace([session], tasks), '08:00').current[0].url, null);
  }
});

test('only unambiguous HTTPS resources survive parsing', () => {
  for (const link of ['http://example.test', 'javascript:alert(1)', 'file:///lesson', 'https://',
    'https:///example.test', 'https://user:pass@example.test', 'https://example.test\\other',
    'https://one.test\nResource: https://two.test', 'https://[bad']) {
    assert.equal(recordingLink('Resource: ' + link), null);
  }
  assert.equal(recordingLink('Topic\nhttps://example.test/watch?a=1&b=2'), 'https://example.test/watch?a=1&b=2');
  assert.equal(recordingLink('Recording URL: https://example.test/view (unverified)'), 'https://example.test/view');
});

test('done task, completed or missed session and non-study blocks cannot be recommended', () => {
  const sessions = [recording, slot('Finished', 9, 1, { status: 'completed' }),
    slot('Missed', 9, 1, { status: 'missed' }), slot('Break', 9, 1, { countsTowardStudy: false }),
    slot('Free', 9, 1, { blockType: 'free' }), slot('Nap', 9, 1, { blockType: 'sleep' })];
  const result = read(workspace(sessions, [task('lesson', { status: 'done' })]), '09:30');
  assert.equal(result.planned, 3);
  assert.equal(result.focus, 0);
  assert.equal(result.incomplete, 0);
  assert.deepEqual([...result.current, ...result.upcoming], []);
});

test('open day differs from a finished schedule with an incomplete recording', () => {
  const empty = read(workspace([slot('Tomorrow', 10, 1, { date: '2032-03-02' })]), '14:00');
  assert.equal(empty.planned, 0);
  assert.deepEqual(empty.upcoming, []);
  const sessions = [recording, { ...recording, id: 'Second slot', startHour: 12 }];
  const tasks = [task('lesson', { status: 'in_progress', description: '' })];
  const before = structuredClone({ sessions, tasks });
  const result = read(workspace(sessions, tasks), '17:00');
  assert.equal(result.planned, 2);
  assert.equal(result.incomplete, 1);
  assert.equal(result.unscheduled[0].task, 'Moon phases');
  assert.deepEqual([...result.current, ...result.upcoming], []);
  assert.deepEqual({ sessions, tasks }, before);
});

test('verified focus uses deduplicated history, zoned intervals and breaks, never planner duration', () => {
  const entry = { id: 'timer', completedAt: date, durationMinutes: 12 };
  const interval = { id: 'interval', subjectId: 's', completedAt: date, durationMinutes: 999,
    interval: { subjectId: 's', source: 'pc', zone: 'UTC', start: '2032-02-29T18:20Z', end: '2032-02-29T19:00Z',
      breaks: [{ start: '2032-02-29T18:40Z', end: '2032-02-29T18:45Z' }] } };
  const history = [entry, entry, interval, { ...entry, id: 'old', completedAt: '2032-02-29' },
    { ...entry, id: 'future', endedAtMs: local('14:00').getTime() }];
  const result = read(workspace([recording], [task('lesson')], history), '12:00');
  assert.equal(result.focus, 37);
  assert.equal(result.unscheduled[0].url, 'https://example.test/video');
  assert.equal(result.incomplete, 1);
});

test('installer rejects missing consent, unprepared trees and drift before any insertion', async t => {
  const { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const root = mkdtempSync(join(tmpdir(), 'pip-today-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  cpSync('offline/features/today', join(root, 'offline/features/today'), { recursive: true });
  const run = disposable => {
    const result = spawnSync(process.execPath, ['offline/features/today/apply.mjs'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, STUDYFLOW_DISPOSABLE: disposable },
    });
    assert.notEqual(result.status, 0);
    return result.stderr;
  };
  assert.match(run('0'), /STUDYFLOW_DISPOSABLE=1/);
  assert.match(run('1'), /prepare.mjs first/);
  mkdirSync(join(root, 'src/assistant'), { recursive: true });
  mkdirSync(join(root, 'src-tauri'));
  cpSync('src-tauri/tauri.conf.json', join(root, 'src-tauri/tauri.conf.json'));
  writeFileSync(join(root, 'src/OfflineImport.tsx'), '');
  const file = join(root, 'src/assistant/AssistantContext.tsx');
  const anchor = "import { resolveCompanionFocus } from './companionFocus';";
  for (const content of ['', anchor.repeat(2)]) {
    writeFileSync(file, content);
    assert.match(run('1'), /expected one anchor in src\/assistant\/AssistantContext.tsx/);
    assert.equal(readFileSync(file, 'utf8'), content);
    assert.equal(existsSync(join(root, 'src/assistant/today')), false);
  }
});
