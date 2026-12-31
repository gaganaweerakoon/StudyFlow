import { localDay } from '../../domain/dateTime';
import { isPlannedStudyBlock } from '../../domain/plannerTaskGoalLinks';
import type { StudySession } from '../../domain/workspaceTypes';
import type { TaskPlacement } from '../../utils/taskPlannerLink';

export type PlannerMode = 'day' | 'week' | 'month' | 'agenda';
export type AgendaStatusFilter = 'all' | 'upcoming' | 'completed' | 'missed';
export type DragPayload =
  | { kind: 'session'; session: StudySession; epoch: number | undefined }
  | { kind: 'task'; placement: TaskPlacement; durationHours: number };

export const WEEKDAY_SHORT = Array.from({ length: 7 }, (_, day) =>
  new Date(2024, 0, day + 1).toLocaleDateString(undefined, { weekday: 'short' }),
);
export const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
export const MIN_HOUR_HEIGHT = 34;
export const MAX_HOUR_HEIGHT = 96;
export const DEFAULT_HOUR_HEIGHT = 56;

export function parseIso(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

export function addDays(iso: string, delta: number): string {
  const d = parseIso(iso);
  d.setDate(d.getDate() + delta);
  return localDay(d);
}

export function addMonths(iso: string, delta: number): string {
  const d = parseIso(iso);
  const targetDay = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + delta);
  const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(targetDay, maxDay));
  return localDay(d);
}

export function getWeekdayIndex(iso: string): number {
  return (parseIso(iso).getDay() + 6) % 7;
}

export function getWeekStart(iso: string): string {
  return addDays(iso, -getWeekdayIndex(iso));
}

export function formatShortDate(iso: string): string {
  return parseIso(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatFullDate(iso: string): string {
  return parseIso(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatMonthYear(iso: string): string {
  return parseIso(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function formatWeekRange(startIso: string, endIso: string): string {
  const s = parseIso(startIso);
  const e = parseIso(endIso);
  if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) {
    return `${s.toLocaleDateString(undefined, { month: 'short' })} ${s.getDate()} – ${e.getDate()}, ${e.getFullYear()}`;
  }
  return `${s.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: s.getFullYear() !== e.getFullYear() ? 'numeric' : undefined })} – ${e.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

export function formatDurationCompact(hours: number): string {
  const mins = Math.round(hours * 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

export function isStudyBlock(ses: StudySession): boolean {
  return isPlannedStudyBlock(ses);
}
