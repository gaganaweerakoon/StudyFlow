import type { ReminderTiming } from './turnMeaning';
import type { StudySession, Subject } from '../types/studyflow';
import type {
  CompanionFollowUp,
  CompanionFollowUpOffer,
  CompanionMessage,
  RequestClock,
} from './companion';
import { formatTimeLabel } from './companion';
import { requestClock } from './workspaceContext';

const OFFER_TAG_RE = /\[Pip follow-up-offer:\s*([^|\]]+?)\s*\|\s*([^\]]+)\]/i;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function buildLocalTimestamp(
  dueDate: string,
  dueTime: string,
  fallbackNow: number,
  timezone = '',
): number {
  const wallTime = Date.parse(`${dueDate}T${dueTime}:00Z`);
  if (!Number.isFinite(wallTime)) return fallbackNow + 3_600_000;
  const offsetAt = (timestamp: number) => {
    const clock = requestClock(timezone, new Date(timestamp));
    return Date.parse(`${clock.date}T${clock.time}:00Z`) - timestamp;
  };
  // Sample both sides of a DST transition. Use the earlier occurrence when a clock
  // time repeats, and move forward by the gap when the clock skips that time.
  const offsets = new Set([offsetAt(wallTime - 86_400_000), offsetAt(wallTime + 86_400_000)]);
  const candidates = [...offsets].map(offset => wallTime - offset).sort((a, b) => a - b);
  return candidates.find(candidate => candidate + offsetAt(candidate) === wallTime) ?? candidates[candidates.length - 1];
}

function addDaysToDate(dateStr: string, days: number): string {
  const date = new Date(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return dateStr;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function normalizeLessonName(text: string) {
  return text.normalize('NFC').trim().toLowerCase();
}

function matchingLessons(text: string, date: string, sessions: StudySession[], subjects: Subject[]) {
  const name = normalizeLessonName(text);
  if (!name) return [];
  const eligible = sessions.filter(session => session.date === date &&
    session.status !== 'completed' && session.status !== 'missed' &&
    (!session.blockType || session.blockType === 'study'));
  const exact = eligible.filter(session => session.id === text || normalizeLessonName(session.title) === name);
  if (exact.length) return exact;
  const matchingSubjects = new Set(subjects
    .filter(subject => [subject.name, subject.code].some(value => normalizeLessonName(value) === name))
    .map(subject => subject.id));
  return eligible.filter(session => matchingSubjects.has(session.subjectId));
}

function lessonEnd(session: StudySession, date: string) {
  const minutes = Math.round((session.startHour + session.durationHours) * 60);
  return {
    date: addDaysToDate(date, Math.floor(minutes / 1440)),
    topic: session.title,
    time: `${pad2(Math.floor(minutes / 60) % 24)}:${pad2(minutes % 60)}`,
  };
}

/**
 * Parses an optional structured `[Pip follow-up-offer: topic | HH:mm]` or
 * `[Pip follow-up-offer: topic | YYYY-MM-DD HH:mm]` marker from Pip's reply,
 * or detects an explicit one-time follow-up offer in natural text.
 */
export function parseFollowUpOfferFromReply(
  text: string,
  clock: RequestClock,
  now: number,
  sessions: StudySession[],
  subjects: Subject[],
  timezone = '',
): { cleanedText: string; offer?: CompanionFollowUpOffer } {
  const tagMatch = text.match(OFFER_TAG_RE);
  if (tagMatch) {
    const cleanedText = text.replace(OFFER_TAG_RE, '').trim();
    const rawTopic = tagMatch[1].trim().slice(0, 120);
    const rawWhen = tagMatch[2].trim();
    const dateTimeMatch = rawWhen.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})$/);
    const timeOnlyMatch = rawWhen.match(/^(\d{1,2}:\d{2})$/);

    let dueDate = clock.date;
    let dueTime = '20:00';
    if (dateTimeMatch) {
      dueDate = dateTimeMatch[1];
      dueTime = dateTimeMatch[2];
    } else if (timeOnlyMatch) {
      const [h, m] = timeOnlyMatch[1].split(':');
      dueTime = `${pad2(Number(h))}:${m}`;
      if (dueTime <= clock.time) {
        dueDate = addDaysToDate(clock.date, 1);
      }
    } else {
      return { cleanedText };
    }

    const dueAt = buildLocalTimestamp(dueDate, dueTime, now, timezone);
    const dayPrefix = dueDate === clock.date ? 'Today' : dueDate;
    return {
      cleanedText,
      offer: {
        id: `offer-${dueDate}-${dueTime}-${rawTopic.toLowerCase().normalize('NFC')}`,
        topic: rawTopic,
        dueAt,
        dueDate,
        dueTime,
        dueLabel: `${dayPrefix} at ${formatTimeLabel(dueTime)}`,
      },
    };
  }

  return { cleanedText: text };
}

/**
 * Detects when the user directly asks for a one-time follow-up ("check in after chemistry tonight")
 * or explicitly agrees ("yes", "sure", "please do") to Pip's most recent pending follow-up offer.
 */
export function detectUserFollowUpRequest(input: {
  reminder: 'accept' | 'request' | 'none';
  timing?: ReminderTiming;
  recentMessages: CompanionMessage[];
  clock: RequestClock;
  now: number;
  sessions: StudySession[];
  subjects: Subject[];
  timezone?: string;
}): { followUp?: CompanionFollowUp; acceptedOfferMessageId?: string; choices?: StudySession[] } {


  // 1. Check agreement to Pip's latest pending follow-up offer
  const lastAssistantWithOffer = input.recentMessages.at(-1);
  if (input.reminder === 'accept' && lastAssistantWithOffer?.role === 'assistant' &&
      lastAssistantWithOffer.followUpOffer && !lastAssistantWithOffer.followUpOffer.accepted &&
      !lastAssistantWithOffer.followUpOffer.dismissed && lastAssistantWithOffer.followUpOffer.dueAt > input.now) {
    const offer = lastAssistantWithOffer.followUpOffer;
    return {
      acceptedOfferMessageId: lastAssistantWithOffer.id,
      followUp: {
        id: `fu-${offer.dueDate}-${offer.dueTime}-${offer.topic.toLowerCase().normalize('NFC')}`,
        topic: offer.topic,
        dueAt: offer.dueAt,
        dueDate: offer.dueDate,
        dueTime: offer.dueTime,
        status: 'scheduled',
        createdAt: input.now,
        sourceMessageId: lastAssistantWithOffer.id,
      },
    };
  }

  const timing = input.timing;
  if (input.reminder === 'request' && timing && /^\d{4}-\d{2}-\d{2}$/.test(timing.date)) {
    let dueDate = timing.date;
    const calendarDay = new Date(dueDate + 'T00:00:00Z');
    if (!Number.isFinite(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== dueDate) return {};
    const matches = timing.afterSession ? matchingLessons(timing.afterSession, dueDate, input.sessions, input.subjects)
      .filter(lesson => {
        const end = lessonEnd(lesson, dueDate);
        return buildLocalTimestamp(end.date, end.time, input.now, input.timezone) > input.now;
      }) : [];
    if (matches.length > 1) {
      return { choices: matches.sort((a, b) => a.startHour - b.startHour || a.id.localeCompare(b.id)) };
    }
    if (timing.afterSession && !matches.length) return {};
    const session = matches[0] && lessonEnd(matches[0], dueDate);
    const dueTime = session ? session.time : timing.time;
    if (session) dueDate = session.date;
    if (!dueTime || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dueTime)) return {};
    const dueAt = buildLocalTimestamp(dueDate, dueTime, input.now, input.timezone);
    if (dueAt <= input.now) return {};
    const topic = (session ? session.topic : timing.topic).trim().slice(0, 120);
    if (!topic) return {};
    return { followUp: { id: `fu-${dueDate}-${dueTime}-${topic.normalize('NFC')}`, topic,
      dueAt, dueDate, dueTime, status: 'scheduled', createdAt: input.now } };
  }

  return {};
}

export function buildRescheduledFollowUp(
  item: CompanionFollowUp,
  dueDate: string,
  dueTime: string,
  fallbackNow = Date.now(),
  timezone = '',
): CompanionFollowUp {
  const dueAt = buildLocalTimestamp(dueDate, dueTime, fallbackNow, timezone);
  return {
    ...item,
    dueDate,
    dueTime,
    dueAt,
    status: 'scheduled',
  };
}
