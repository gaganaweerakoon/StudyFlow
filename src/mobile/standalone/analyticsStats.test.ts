import test from 'node:test';
import assert from 'node:assert/strict';
import { empty, freshTask } from './model';
import { analyticsStats } from './analyticsStats';

function log(date: string, minutes: number, subject = 'a') {
  return {
    id: date + subject,
    date,
    ms: minutes * 60000,
    title: 'Reading',
    subject,
    rating: 0,
    task: '',
  };
}
test('calendar windows include both endpoints, preserve zero days and compare adjacent windows', () => {
  const d = empty();
  d.logs = [
    log('2024-02-17', 100),
    log('2024-02-18', 1),
    log('2024-02-24', 2),
    log('2024-02-25', 4),
    log('2024-02-29', 2),
    log('2024-03-02', 4),
    log('2024-03-03', 100),
  ];
  const s = analyticsStats(d, '2024-03-02', 7, '');
  assert.equal(s.start, '2024-02-25');
  assert.equal(s.previous, 180000);
  assert.equal(s.total, 600000);
  assert.equal(s.sessions, 3);
  assert.equal(s.active, 3);
  assert.equal(s.peak.date, '2024-03-02');
  assert.deepEqual(
    s.bars.map((b) => b.ms / 60000),
    [4, 0, 0, 0, 2, 0, 4],
  );
});
test('subject scope applies to focus, previous period, study blocks and multi-subject results', () => {
  const d = empty(),
    date = '2026-01-01';
  d.logs = [log(date, 15), log(date, 25, 'b'), log('2025-12-31', 5, 'b'), log(date, 2, '')];
  d.tasks = ['Study', 'Break', 'Study'].map((title, i) => ({
    ...freshTask(title),
    id: 'event:' + i,
    date,
    time: '10:00',
    subject: i === 2 ? 'a' : 'b',
    minutes: 30,
  }));
  d.exams = [
    {
      id: '1',
      title: 'Exam',
      date,
      subject: 'a',
      time: '',
      grade: 'A',
      room: '',
      sync: { subjectIds: ['a', 'b'] },
    },
  ];
  const s = analyticsStats(d, date, 1, 'b');
  assert.equal(s.total, 25 * 60000);
  assert.equal(s.previous, 5 * 60000);
  assert.equal(s.planned, 30 * 60000);
  assert.equal(s.results[0].score, 'A');
  assert.equal(s.bars[0].entries.length, 1);
  const all = analyticsStats(d, date, 1, '');
  assert.deepEqual(
    all.subjects.map((x) => x.id),
    ['b', 'a', ''],
  );
  assert.equal(
    all.subjects.reduce((sum, x) => sum + x.ms, 0),
    all.total,
  );
  assert.equal(all.results.length, 1);
  assert.equal(analyticsStats(d, date, 1, 'c').results.length, 0);
});
test('short sessions and empty periods keep exact durations', () => {
  const d = empty();
  d.logs = [{ ...log('2026-03-08', 1), ms: 17000 }];
  const s = analyticsStats(d, '2026-03-12', 30, '');
  assert.equal(s.total, 17000);
  assert.equal(s.bars.length, 30);
  assert.equal(s.active, 1);
  assert.equal(analyticsStats(d, '2026-03-09', 1, '').total, 0);
});

test('all time reaches beyond 30 days and uses calendar days for the average', () => {
  const d = empty();
  d.logs = [
    log('2024-01-01', 5),
    log('2024-03-01', 15),
    log('2024-01-01', 30, 'b'),
    log('2024-03-02', 100),
  ];
  d.exams = [
    { id: '1', title: 'Final', subject: 'a', grade: 'A', date: '2023-12-01', time: '', room: '' },
  ];
  const s = analyticsStats(d, '2024-03-01', 'all', 'a');
  assert.equal(s.total, 20 * 60000);
  assert.equal(s.days, 61);
  assert.equal(s.active, 2);
  assert.equal(s.bars.length, 2);
  assert.equal(s.results.length, 1);
  assert.equal(analyticsStats(d, '2024-03-01', 'all', '').total, 50 * 60000);
  const blank = analyticsStats(empty(), '2024-03-01', 'all', '');
  assert.equal(blank.days, 1);
  assert.equal(blank.sessions, 0);
});
