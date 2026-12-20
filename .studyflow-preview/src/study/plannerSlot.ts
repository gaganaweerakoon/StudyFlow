import type { StudySession } from '../types/studyflow';
import { validDay, validZone } from './intervals';

export type PlannerSlot = Pick<StudySession, 'date' | 'startHour' | 'durationHours'> & { zone: string };

export function validPlannerSlot({ date, startHour, durationHours, zone }: PlannerSlot): boolean {
  return (
    validDay(date) &&
    validZone(zone) &&
    Number.isFinite(startHour) &&
    startHour >= 0 &&
    startHour < 24 &&
    Number.isFinite(durationHours) &&
    durationHours > 0 &&
    durationHours <= 24
  );
}

export function plannerWeekdays(values: readonly number[]): number[] | undefined {
  if (!values.length || values.some((value) => !Number.isInteger(value) || value < 0 || value > 6)) return;
  return [...new Set(values)].sort((a, b) => a - b);
}
