import assert from 'node:assert/strict';
import test from 'node:test';
import type { StudySession } from '../types/studyflow';
import { agendaSessionsOnDate, planCalendarOccupancyOnDate } from '../utils/agendaDate';
import { parseWorkspaceEdit, type Workspace } from './workspaceEdit';

const plan = (date: string, startHour: number, title = 'Scoped plan row', durationHours = 0.25) =>
  ({ date, startHour, title, durationHours, subjectId: 'chem' });
const saved = (date: string, startHour: number, durationHours: number, type: StudySession['blockType'] = 'study'): StudySession =>
  ({ id: 'fixture-busy', date, startHour, durationHours, blockType: type, dayIndex: 0,
    status: 'upcoming', title: 'Private blocker', subjectId: 'other' });

function fixture() {
  const reads: string[] = [];
  const rows = new Map<string, StudySession[]>();
  const additions: Omit<StudySession, 'id'>[] = [];
  const current = {
    subjects: [{ id: 'chem', code: 'CHEM', name: 'Chemistry' }],
    sessions: [],
    readPlanCalendarOccupancy: (date: string) => {
      reads.push(date);
      return rows.get(date) ?? [];
    },
    addSession: (next: Omit<StudySession, 'id'>) => {
      additions.push(next);
      return 'planned-' + additions.length;
    },
  } as unknown as Workspace;
  const request = (events: ReturnType<typeof plan>[], exact = true) =>
    parseWorkspaceEdit(JSON.stringify({ action: 'create_events', events }), current, false, exact);
  return { current, reads, rows, additions, request };
}

test('uses a late authoritative start-date read, not cached projected rows, and applies none on any selected conflict', () => {
  const { current, rows, reads, additions, request } = fixture();
  const proposed = request([plan('2028-06-05', 18), plan('2028-06-04', 9)])!;
  assert.deepEqual(reads, []);
  rows.set('2028-06-04', [saved('2028-06-04', 8.75, 1)]);
  assert.equal(proposed.applySelected?.(current, ['ev-0', 'ev-1']), false);
  assert.deepEqual(reads, ['2028-06-05', '2028-06-04']);
  assert.deepEqual(additions, []);
  assert.equal(proposed.itemId?.(), undefined);
  assert.match(proposed.failureMessage!, /^Nothing added\./u);
  assert.doesNotMatch(proposed.failureMessage!, /Private blocker/u);
});

test('preceding civil day crosses month, year and leap day; a protected overnight overlaps but its exact endpoint does not', () => {
  for (const [date, before] of [['2028-03-01', '2028-02-29'], ['2028-01-01', '2027-12-31'], ['2028-11-06', '2028-11-05']]) {
    const { current, rows, reads, additions, request } = fixture();
    rows.set(before, [saved(before, 23.5, 1.5, 'sleep')]);
    assert.equal(request([plan(date, 0.75)])?.apply(current), false);
    assert.equal(request([plan(date, 1)])?.apply(current), true);
    assert.deepEqual(reads, [date, before, date, before]);
    assert.deepEqual(additions.map(row => [row.date, row.startHour]), [[date, 1]]);
  }
});

test('only selected rows participate, their civil dates are de-duplicated at read, generic creates keep existing behavior', () => {
  const { current, rows, reads, additions, request } = fixture();
  rows.set('2028-06-05', [saved('2028-06-05', 9, 1)]);
  const proposed = request([plan('2028-06-05', 9.5), plan('2028-06-05', 10), plan('2028-06-05', 10.25)])!;
  assert.equal(proposed.applySelected?.(current, ['ev-1', 'ev-2']), true);
  assert.deepEqual(reads, ['2028-06-05', '2028-06-04']);
  assert.deepEqual(additions.map(row => row.startHour), [10, 10.25]);
  assert.equal(proposed.itemId?.(), 'planned-1');
  assert.equal(request([plan('2028-06-05', 9.5)], false)?.apply(current), true);
  assert.deepEqual(reads, ['2028-06-05', '2028-06-04']);
});

test('rejects overlapping selected proposals before writes, but not exact half-open adjacent boundaries', () => {
  const { current, additions, request } = fixture();
  assert.equal(request([plan('2028-06-05', 9), plan('2028-06-05', 9)])?.apply(current), false);
  assert.deepEqual(additions, []);
  assert.equal(request([plan('2028-06-05', 9), plan('2028-06-05', 9.25)])?.apply(current), true);
  assert.equal(additions.length, 2);
  assert.equal(request([plan('0000-01-01', 9)]), undefined);
  assert.equal(request([plan('2028-02-30', 9)]), undefined);
});

test('busy intervals survive ambiguous saved and generated IDs without exposing an agenda entity', () => {
  const date = '2028-06-05', next = '2028-06-06';
  const row = (id: string, day: string, hour: number) => ({ ...saved(day, hour, 0.5), id });
  const series = (id: number, start_time: string, end_time: string) => ({
    id, title: 'Private recurrence', weekdays: '0', valid_from: date, valid_until: next, start_time, end_time,
  });
  const source = {
    sessions: [
      row('same-across-days', date, 15), row('same-across-days', next, 16),
      row('same-day-twice', date, 17), row('same-day-twice', date, 17.5),
      row('legacy-series-3-' + date, next, 19),
    ],
    legacyArchive: {
      recurring_events: [
        series(1, '09:00', '09:30'), series(1, '10:00', '10:30'),
        series(2, '11:00', '11:30'), series(3, '12:00', '12:30'), series(4, '13:00', '13:30'),
      ],
      recurrence_exceptions: [{ series_id: 2, date }],
      recurrence_overrides: [],
    },
    removedOccurrences: ['legacy-series-4-' + date],
  };
  assert.deepEqual(agendaSessionsOnDate(source, date), []);
  assert.deepEqual(planCalendarOccupancyOnDate(source, date), [15, 17, 17.5, 9, 10]
    .map(startHour => ({ date, startHour, durationHours: 0.5 })));
  assert.deepEqual(planCalendarOccupancyOnDate(source, next), [16, 19]
    .map(startHour => ({ date: next, startHour, durationHours: 0.5 })));
});
