import { localDay } from '../../assistant/workspaceContext';
import { legacyOccurrences, type LegacyArchive } from '../../desktop/legacy';
import type { ExamItem, FocusHistoryItem, StudySession, Subject } from '../../types/studyflow';
import { calendarProjectionDates } from '../../utils/calendarLayout';
import { computeCalendarPayloadHash, computeStableCalendarEventId } from './eventId';
import type {
  CalendarEventPayload,
  CalendarSyncCategories,
  CalendarSyncExcludedCounts,
  CalendarSyncItemKind,
} from './types';

export interface ProjectScheduleInput {
  accountSub: string;
  timeZone?: string;
  categories: CalendarSyncCategories;
  subjects: Subject[];
  savedSessions: StudySession[];
  legacyArchive?: LegacyArchive;
  removedOccurrences?: string[];
  exams: ExamItem[];
  focusHistory?: FocusHistoryItem[];
  todayIso?: string;
  projectionDates?: string[];
}

export interface ProjectedScheduleResult {
  timeZone: string;
  events: CalendarEventPayload[];
  excludedCounts: CalendarSyncExcludedCounts;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function resolveScheduleTimeZone(preferredTimeZone?: string): string {
  const candidates = [preferredTimeZone?.trim()];
  try {
    candidates.push(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    // Fallback to UTC when Intl timeZone is unavailable.
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
      return candidate;
    } catch {
      // Try next candidate.
    }
  }
  return 'UTC';
}

function pad2(value: number): string {
  return String(Math.floor(value)).padStart(2, '0');
}

function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function formatWallClockDateTime(isoDate: string, totalMinutesFromMidnight: number): string {
  const dayOffset = Math.floor(totalMinutesFromMidnight / 1440);
  const minuteInDay = ((totalMinutesFromMidnight % 1440) + 1440) % 1440;
  const hours = Math.floor(minuteInDay / 60);
  const minutes = minuteInDay % 60;
  const resolvedDate = dayOffset === 0 ? isoDate : addDaysToIsoDate(isoDate, dayOffset);
  return `${resolvedDate}T${pad2(hours)}:${pad2(minutes)}:00`;
}

function parseExamStartMinutes(timeText: string | undefined): number {
  const raw = (timeText ?? '').trim();
  if (!raw) return 9 * 60;
  const ampmMatch = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(raw);
  if (ampmMatch) {
    let hour = Number(ampmMatch[1]);
    const minute = Number(ampmMatch[2] ?? '0');
    const meridian = ampmMatch[3].toLowerCase();
    if (hour >= 1 && hour <= 12 && minute >= 0 && minute < 60) {
      if (meridian === 'pm' && hour !== 12) hour += 12;
      if (meridian === 'am' && hour === 12) hour = 0;
      return hour * 60 + minute;
    }
  }
  const h24Match = /^(\d{1,2}):(\d{2})/.exec(raw);
  if (h24Match) {
    const hour = Number(h24Match[1]);
    const minute = Number(h24Match[2]);
    if (hour >= 0 && hour < 24 && minute >= 0 && minute < 60) {
      return hour * 60 + minute;
    }
  }
  return 9 * 60;
}

function classifySessionKind(
  session: StudySession,
  isRecurringOccurrence: boolean,
): 'sleep' | 'free' | 'non_study' | CalendarSyncItemKind {
  if (session.blockType === 'sleep') return 'sleep';
  if (session.blockType === 'free') return 'free';
  if (session.countsTowardStudy === false) return 'non_study';
  return isRecurringOccurrence ? 'recurring_occurrence' : 'study_session';
}

function buildEventPayload(params: {
  accountSub: string;
  sourceId: string;
  kind: CalendarSyncItemKind;
  summary: string;
  description: string;
  location?: string;
  startDateTime: string;
  endDateTime: string;
  timeZone: string;
  subjectName?: string;
  recurringSeriesId?: string;
  isOverride?: boolean;
}): CalendarEventPayload {
  const start = { dateTime: params.startDateTime, timeZone: params.timeZone };
  const end = { dateTime: params.endDateTime, timeZone: params.timeZone };
  const location = params.location?.trim() || undefined;
  const payloadHash = computeCalendarPayloadHash({
    sourceId: params.sourceId,
    kind: params.kind,
    summary: params.summary,
    description: params.description,
    location,
    start,
    end,
  });
  const eventId = computeStableCalendarEventId(params.accountSub, params.kind, params.sourceId);
  return {
    eventId,
    sourceId: params.sourceId,
    kind: params.kind,
    summary: params.summary,
    description: params.description,
    ...(location ? { location } : {}),
    start,
    end,
    payloadHash,
    extendedProperties: {
      private: {
        studyflowManaged: 'true',
        studyflowSourceId: params.sourceId,
        studyflowKind: params.kind,
        studyflowHash: payloadHash,
      },
    },
    ...(params.subjectName ? { subjectName: params.subjectName } : {}),
    ...(params.recurringSeriesId ? { recurringSeriesId: params.recurringSeriesId } : {}),
    ...(params.isOverride ? { isOverride: true } : {}),
  };
}

function extractLegacySeriesId(sessionId: string): string | undefined {
  const match = /^legacy-series-([^-]+)-\d{4}-\d{2}-\d{2}$/.exec(sessionId);
  return match?.[1];
}

/**
 * Pure, read-only projection of a StudyFlow schedule into deterministic Google Calendar
 * event payloads. Preserves IANA time zones, recurring exceptions/overrides, and default
 * exclusions (sleep, free, non-study, and focus logs off by default).
 */
export function projectStudyFlowSchedule(input: ProjectScheduleInput): ProjectedScheduleResult {
  const timeZone = resolveScheduleTimeZone(input.timeZone);
  const subjectMap = new Map<string, Subject>();
  for (const subject of input.subjects) {
    subjectMap.set(subject.id, subject);
  }

  const excludedCounts: CalendarSyncExcludedCounts = {
    sleep: 0,
    free: 0,
    nonStudy: 0,
    focusLogs: 0,
    cancelledOccurrences: 0,
  };

  const todayIso = input.todayIso ?? localDay();
  const projectionDates = input.projectionDates ?? calendarProjectionDates(todayIso, todayIso);
  const projectionDateSet = new Set(projectionDates);
  const removedSet = new Set(input.removedOccurrences ?? []);

  // Track recurring series overrides and cancelled occurrences for clear preview accounting.
  const overriddenLegacyIds = new Set<string>();
  const legacyExceptionCount = new Set<string>();
  if (input.legacyArchive) {
    for (const row of input.legacyArchive.recurrence_exceptions ?? []) {
      const seriesId = String(row.series_id ?? '');
      const date = typeof row.date === 'string' ? row.date : '';
      if (seriesId && date && projectionDateSet.has(date)) {
        legacyExceptionCount.add(`legacy-series-${seriesId}-${date}`);
      }
    }
    for (const row of input.legacyArchive.recurrence_overrides ?? []) {
      const seriesId = String(row.series_id ?? '');
      const occurrenceDate = typeof row.occurrence_date === 'string' ? row.occurrence_date : '';
      if (seriesId && occurrenceDate) {
        overriddenLegacyIds.add(`legacy-series-${seriesId}-${occurrenceDate}`);
      }
    }
  }
  for (const removedId of removedSet) {
    legacyExceptionCount.add(removedId);
  }
  excludedCounts.cancelledOccurrences = legacyExceptionCount.size;

  const savedById = new Set<string>();
  const combinedSessions: Array<{ session: StudySession; fromLegacyRecurring: boolean; isOverride: boolean }> = [];

  for (const session of input.savedSessions) {
    savedById.add(session.id);
    if (removedSet.has(session.id)) {
      continue;
    }
    const seriesId = extractLegacySeriesId(session.id);
    combinedSessions.push({
      session,
      fromLegacyRecurring: Boolean(session.recurring || seriesId),
      isOverride: Boolean(seriesId),
    });
  }

  if (input.legacyArchive) {
    const projectedLegacy = legacyOccurrences(input.legacyArchive, projectionDates);
    for (const occurrence of projectedLegacy) {
      if (savedById.has(occurrence.id) || removedSet.has(occurrence.id)) {
        continue;
      }
      combinedSessions.push({
        session: occurrence,
        fromLegacyRecurring: true,
        isOverride: overriddenLegacyIds.has(occurrence.id),
      });
    }
  }

  const events: CalendarEventPayload[] = [];
  const seenSourceIds = new Set<string>();

  for (const { session, fromLegacyRecurring, isOverride } of combinedSessions) {
    if (!ISO_DATE_RE.test(session.date)) continue;
    const startMin = Math.round(session.startHour * 60);
    const durationMin = Math.round(session.durationHours * 60);
    if (!Number.isFinite(startMin) || !Number.isFinite(durationMin) || durationMin < 1 || durationMin > 1440) {
      continue;
    }

    const classification = classifySessionKind(session, fromLegacyRecurring);
    let resolvedKind: CalendarSyncItemKind;
    if (classification === 'sleep') {
      if (!input.categories.sleepBlocks) {
        excludedCounts.sleep += 1;
        continue;
      }
      resolvedKind = 'sleep_block';
    } else if (classification === 'free') {
      if (!input.categories.freeBlocks) {
        excludedCounts.free += 1;
        continue;
      }
      resolvedKind = 'free_block';
    } else if (classification === 'non_study') {
      if (!input.categories.freeBlocks) {
        excludedCounts.nonStudy += 1;
        continue;
      }
      resolvedKind = 'free_block';
    } else {
      if (!input.categories.studyBlocks) {
        continue;
      }
      resolvedKind = classification;
    }

    const sourceId = `session:${session.id}`;
    if (seenSourceIds.has(sourceId)) continue;
    seenSourceIds.add(sourceId);

    const subject = subjectMap.get(session.subjectId);
    const subjectLabel = subject ? `${subject.code ? `${subject.code} · ` : ''}${subject.name}` : undefined;
    const descriptionParts: string[] = [];
    if (subjectLabel) descriptionParts.push(`Subject: ${subjectLabel}`);
    if (session.notes?.trim()) descriptionParts.push(session.notes.trim());
    descriptionParts.push('Managed one-way by StudyFlow.');

    events.push(
      buildEventPayload({
        accountSub: input.accountSub,
        sourceId,
        kind: resolvedKind,
        summary: session.title.trim() || subject?.name || 'Study session',
        description: descriptionParts.join('\n\n'),
        location: session.location,
        startDateTime: formatWallClockDateTime(session.date, startMin),
        endDateTime: formatWallClockDateTime(session.date, startMin + durationMin),
        timeZone,
        subjectName: subject?.name,
        recurringSeriesId: extractLegacySeriesId(session.id),
        isOverride,
      }),
    );
  }

  // Upcoming / scheduled exams (included by default).
  if (input.categories.exams) {
    for (const exam of input.exams) {
      if (!ISO_DATE_RE.test(exam.date)) continue;
      const sourceId = `exam:${exam.id}`;
      if (seenSourceIds.has(sourceId)) continue;
      seenSourceIds.add(sourceId);

      const startMin = parseExamStartMinutes(exam.time);
      const durationMin = 120; // Standard 2h exam calendar block
      const subject = subjectMap.get(exam.subjectId);
      const descriptionParts: string[] = [];
      if (subject) descriptionParts.push(`Subject: ${subject.name}`);
      if (exam.weightPercent > 0) descriptionParts.push(`Weight: ${exam.weightPercent}%`);
      if (exam.syllabusTopics.length > 0) {
        descriptionParts.push(`Topics: ${exam.syllabusTopics.join(', ')}`);
      }
      descriptionParts.push('Managed one-way by StudyFlow.');

      events.push(
        buildEventPayload({
          accountSub: input.accountSub,
          sourceId,
          kind: 'exam',
          summary: exam.title.trim() || (subject ? `${subject.name} Exam` : 'Exam'),
          description: descriptionParts.join('\n'),
          location: exam.room,
          startDateTime: formatWallClockDateTime(exam.date, startMin),
          endDateTime: formatWallClockDateTime(exam.date, startMin + durationMin),
          timeZone,
          subjectName: subject?.name,
        }),
      );
    }
  }

  // Focus logs (OFF by default).
  const focusLogs = input.focusHistory ?? [];
  if (!input.categories.focusLogs) {
    excludedCounts.focusLogs = focusLogs.length;
  } else {
    for (const entry of focusLogs) {
      const dateStr = ISO_DATE_RE.test(entry.completedAt)
        ? entry.completedAt
        : entry.endedAtMs
          ? localDay(new Date(entry.endedAtMs))
          : '';
      if (!ISO_DATE_RE.test(dateStr)) continue;
      const durationMin = Math.max(1, Math.min(600, Math.round(entry.durationMinutes || 25)));
      const endDate = entry.endedAtMs ? new Date(entry.endedAtMs) : null;
      const startDate = entry.startedAtMs ? new Date(entry.startedAtMs) : null;
      const startMin = startDate
        ? startDate.getHours() * 60 + startDate.getMinutes()
        : endDate
          ? Math.max(0, endDate.getHours() * 60 + endDate.getMinutes() - durationMin)
          : 18 * 60;
      const sourceId = `focus:${entry.id}`;
      if (seenSourceIds.has(sourceId)) continue;
      seenSourceIds.add(sourceId);

      const subject = subjectMap.get(entry.subjectId);
      events.push(
        buildEventPayload({
          accountSub: input.accountSub,
          sourceId,
          kind: 'focus_log',
          summary: `Focus: ${entry.taskTitle.trim() || subject?.name || 'Study session'}`,
          description: `Mode: ${entry.mode}\nDuration: ${durationMin} min\nManaged one-way by StudyFlow.`,
          startDateTime: formatWallClockDateTime(dateStr, startMin),
          endDateTime: formatWallClockDateTime(dateStr, startMin + durationMin),
          timeZone,
          subjectName: subject?.name,
        }),
      );
    }
  }

  events.sort(
    (a, b) =>
      a.start.dateTime.localeCompare(b.start.dateTime) ||
      a.sourceId.localeCompare(b.sourceId),
  );

  return { timeZone, events, excludedCounts };
}
