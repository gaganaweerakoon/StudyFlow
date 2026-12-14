import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { StudySession } from '../types/studyflow';
import { previewPlannerSeriesEdit } from '../study/plannerSeriesPreview';
import { plannerWeekdays, validPlannerSlot } from '../study/plannerSlot';

const date = '2026-12-31';
const zone = 'Asia/Colombo';
const slot = { date, startHour: 23.5, durationHours: 1, zone };

test('Planner validates an overnight slot and rejects invalid dates, times and zones', () => {
  assert.equal(validPlannerSlot(slot), true);
  assert.equal(validPlannerSlot({ ...slot, date: '2024-02-29' }), true);
  assert.equal(validPlannerSlot({ ...slot, date: '2026-02-29' }), false);
  assert.equal(validPlannerSlot({ ...slot, startHour: 24 }), false);
  assert.equal(validPlannerSlot({ ...slot, durationHours: Infinity }), false);
  assert.equal(validPlannerSlot({ ...slot, durationHours: 0 }), false);
  assert.equal(validPlannerSlot({ ...slot, zone: 'Colombo' }), false);
  assert.deepEqual(plannerWeekdays([5, 0, 5]), [0, 5]);
  assert.equal(plannerWeekdays([7]), undefined);
});

const recurringEdit = { ...slot, title: 'Chemistry Recap', subjectId: '', weekdays: [3, 4] };
const id = (originalDate: string) => 'legacy-series-7-' + originalDate;
const archive = {
  recurring_events: [
    {
      id: 7,
      title: 'Chemistry Recap',
      start_time: '21:00',
      end_time: '22:00',
      weekdays: '3',
      valid_from: date,
      valid_until: '2027-01-22',
    },
  ],
  recurrence_exceptions: [{ series_id: 7, date: '2027-01-07' }],
  recurrence_overrides: [
    {
      series_id: 7,
      occurrence_date: '2027-01-14',
      scheduled_date: '2027-01-16',
      start_time: '07:00',
      end_time: '08:00',
    },
  ],
};
const saved: StudySession = {
  id: id('2027-01-21'),
  title: 'Local override',
  subjectId: '',
  date: '2027-01-23',
  dayIndex: 5,
  startHour: 10,
  durationHours: 1,
  status: 'upcoming',
  recurring: true,
};

test('series preview reflects shifted weekdays and excludes stable moves and removals', () => {
  const original = structuredClone(archive);
  const preview = previewPlannerSeriesEdit(archive, [saved], [id('2027-01-08')], id(date), recurringEdit);
  assert.ok(preview);
  assert.equal(preview.from, date);
  assert.equal(preview.through, '2027-01-27');
  assert.deepEqual(
    preview.affected.map((row) => [row.date, row.change]),
    [
      [date, 'changed'],
      ['2027-01-01', 'added'],
      ['2027-01-15', 'added'],
      ['2027-01-22', 'added'],
    ],
  );
  assert.equal(preview.affected[0].previousStart, 21);
  assert.equal(preview.affected[0].nextStart, 23.5);
  assert.deepEqual(archive, original);
});

test('entire series confirmation expires after a changed template or exception', () => {
  const preview = previewPlannerSeriesEdit(archive, [saved], [], id(date), recurringEdit);
  const reviewedAfterRemoval = previewPlannerSeriesEdit(
    archive,
    [saved],
    [id('2028-01-01')],
    id(date),
    recurringEdit,
  );
  assert.ok(preview && reviewedAfterRemoval);
  assert.deepEqual(preview.affected, reviewedAfterRemoval.affected);
  assert.notEqual(preview.fingerprint, reviewedAfterRemoval.fingerprint);
  const changed = {
    ...archive,
    recurring_events: [{ ...archive.recurring_events[0], valid_until: '2027-01-15' }],
  };
  assert.notEqual(
    preview.fingerprint,
    previewPlannerSeriesEdit(changed, [saved], [], id(date), recurringEdit)?.fingerprint,
  );
});
