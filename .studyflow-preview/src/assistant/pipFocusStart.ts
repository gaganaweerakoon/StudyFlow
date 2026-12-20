import type { FocusTimerState } from '../domain/workspaceTypes';
import type { Subject } from '../types/studyflow';
import { clampFocusMinutes } from '../utils/focusTimerLogic';
import { validToolArguments } from './toolArguments';

export const PIP_FOCUS_GUIDANCE =
  'No Focus timer was started. Try “Start a 25-minute Countdown focus timer” or “Start a Stopwatch”. Put an optional title in quotes and an optional @Subject at the end. Stopwatch has no set duration. Pomodoro uses your Focus settings.';
export const PIP_FOCUS_BUSY =
  'No Focus timer was started. The timer or workspace changed, or an unfinished session is active. Check Focus and try again from an idle timer.';

export interface PipFocusIntent {
  mode: FocusTimerState['mode'];
  minutes?: number;
  titleText?: string;
}

export interface PipFocusStart {
  mode: FocusTimerState['mode'];
  minutes?: number;
  taskTitle: string;
  subjectId: string;
}

export interface PipFocusBinding {
  intent: PipFocusIntent;
  baseline: FocusTimerState;
  workspaceEpoch: number;
  timerEpoch: number;
  pomodoroMinutes: number;
  explicitSubjectId?: string;
  stillAuthorized: () => boolean;
}

const modes = { pomodoro:'Pomodoro', countdown:'Countdown', stopwatch:'Stopwatch', custom:'Custom' } as const;
const MAX_MINUTES = 180;
type FocusSubject = Pick<Subject, 'id' | 'name' | 'code' | 'archived'>;

// Neither a classifier nor old chat prose is sufficient authorization. Recognize only a
// complete, current imperative. The optional title is data, never another action.
export function readPipFocusIntent(text: string): PipFocusIntent | undefined {
  if (text.length > 320 || /[\u0000-\u001f\u007f]/u.test(text)) return;
  const match = text.trim().match(
    /^(?:please\s+)?start\s+(?:me\s+)?(?:(?:a|an)\s+)?(?:(\d{1,3})\s*[- ]?\s*(?:minutes?|mins?)\s+)?(?:(pomodoro|countdown|stopwatch|custom)\b(?:\s+(?:focus\s+(?:timer|session)|timer))?|focus\s+(?:timer|session)|timer\b)(?:\s+for\s+(\d{1,3})\s*(?:minutes?|mins?))?(?:\s+(?:for|on)\s+(?:"([^"“”]{1,160})"|“([^"“”]{1,160})”))?[.!]?$/iu,
  );
  // Without a quoted label the remaining text has no title interpretation.
  // This precludes treating an unsupported scheduling/correction clause as
  // title data and then starting immediately.
  if (!match || (match[1] && match[3])) return;
  const [, leading, rawMode, trailing, straightTitle, curlyTitle] = match;
  const minutes = leading || trailing ? Number(leading ?? trailing) : undefined;
  if (minutes !== undefined && (minutes < 1 || minutes > MAX_MINUTES)) return;
  const mode = rawMode ? modes[rawMode.toLowerCase() as keyof typeof modes] : minutes ? 'Custom' : 'Pomodoro';
  const titleText = (straightTitle ?? curlyTitle)?.trim();
  if ((straightTitle || curlyTitle) && !titleText) return;
  if (mode === 'Stopwatch' && minutes !== undefined) return;
  return { mode, ...(minutes === undefined ? {} : { minutes }), ...(titleText ? { titleText } : {}) };
}

export function parsePipFocusSubjectTail(text: string, token: string | undefined) {
  const trimmed = text.trim();
  const withoutPunctuation = trimmed.replace(/[.!]$/, '');
  if (!token || !withoutPunctuation.endsWith(token)) return {text:trimmed, subjectDeclared:false};
  const prefix = withoutPunctuation.slice(0, -token.length);
  if (!/\s$/.test(prefix)) return {text:trimmed, subjectDeclared:false};
  return {text:prefix.trim().replace(/\s+(?:for|on)$/i, ''), subjectDeclared:true};
}

export function isIdleForPipFocus(timer: FocusTimerState): boolean {
  return timer.phase === 'focus' && !timer.running && !timer.completionModalOpen &&
    !timer.pausedFocus && timer.startedAtMs === undefined && !timer.mobileRunId &&
    timer.elapsedSeconds === 0 && Number.isFinite(timer.totalSeconds) && timer.totalSeconds >= 60 &&
    (timer.mode === 'Stopwatch' ? timer.secondsLeft === 0 : timer.secondsLeft === timer.totalSeconds);
}

function findSubject(subjects: readonly FocusSubject[], value: string) {
  const normalized = value.trim().toLocaleLowerCase();
  const hits = subjects.filter(s => !s.archived &&
    (s.id === value || s.name.trim().toLocaleLowerCase() === normalized || s.code?.trim().toLocaleLowerCase() === normalized));
  return hits.length === 1 ? hits[0] : undefined;
}

function titleNamesSubject(title: string, subject: FocusSubject) {
  const words = (value: string) => value.toLocaleLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ');
  const text = ' ' + words(title) + ' ';
  return [subject.name, subject.code].some(value => {
    const term = value && words(value);
    return Boolean(term && text.includes(' ' + term + ' '));
  });
}

export function validatePipFocusAction(
  input: Record<string, unknown>, binding: PipFocusBinding, subjects: readonly FocusSubject[],
): PipFocusStart | undefined {
  const { action: _action, ...args } = input;
  if (!validToolArguments('start_focus_session', args) || args.autoStart === false) return;
  const { intent, explicitSubjectId } = binding;
  if (args.mode !== intent.mode || args.minutes !== intent.minutes ||
      (intent.mode === 'Pomodoro' && intent.minutes !== undefined && intent.minutes !== binding.pomodoroMinutes)) return;
  if (typeof args.taskTitle !== 'string' || !args.taskTitle.trim() || args.taskTitle.length > 160 || /[\r\n]/.test(args.taskTitle)) return;
  const proposedSubject = typeof args.subjectId === 'string' && args.subjectId.trim()
    ? findSubject(subjects, args.subjectId) : undefined;
  const target = explicitSubjectId
    ? subjects.filter(s => !s.archived && s.id === explicitSubjectId)
    : [];
  if (explicitSubjectId && (target.length !== 1 || (args.subjectId && proposedSubject?.id !== explicitSubjectId))) return;
  if (!explicitSubjectId && args.subjectId &&
      (!proposedSubject || !intent.titleText || !titleNamesSubject(intent.titleText, proposedSubject))) return;
  // Do not let model text rename a task the student's current request explicitly identifies.
  const titleText = intent.titleText;
  if (titleText && args.taskTitle.trim().toLocaleLowerCase() !== titleText.toLocaleLowerCase()) return;
  const minutes = intent.mode === 'Stopwatch' ? undefined : intent.minutes ??
    (intent.mode === 'Pomodoro' ? binding.pomodoroMinutes : intent.mode === 'Countdown' ? 45 : 35);
  return {
    mode: intent.mode, ...(minutes === undefined ? {} : { minutes }),
    taskTitle: titleText ?? 'Focused Study Session',
    subjectId: explicitSubjectId ?? proposedSubject?.id ?? '',
  };
}

export function pipPomodoroMinutes(preference: number): number {
  return clampFocusMinutes(preference || 25);
}

export function buildPipFocusStart(
  current: FocusTimerState, start: PipFocusStart, pomodoroMinutes: number, now: number,
): FocusTimerState | undefined {
  if (!isIdleForPipFocus(current) || !Number.isFinite(now)) return;
  const { mode, minutes, taskTitle, subjectId } = start;
  const seconds = mode === 'Stopwatch' ? 0 : (minutes ?? 0) * 60;
  if (mode === 'Stopwatch' ? minutes !== undefined :
    !Number.isInteger(minutes) || minutes! < 1 ||
      (mode === 'Pomodoro' ? minutes !== pomodoroMinutes : minutes! > MAX_MINUTES)) return;
  return {
    ...current, mode, phase:'focus', running:true, taskTitle, subjectId, calendarSessionId:null,
    startedAtMs:now, mobileRunId:undefined, pausedFocus:undefined, breakDurationMin:undefined,
    manualDurationOverride:true, completionModalOpen:false, elapsedSeconds:0, secondsLeft:seconds,
    totalSeconds:Math.max(60, seconds),
  };
}

export function matchesPipFocusStart(timer: FocusTimerState, start: PipFocusStart, at: number) {
  return timer.running && timer.phase === 'focus' && timer.startedAtMs === at &&
    timer.calendarSessionId === null && !timer.mobileRunId && !timer.pausedFocus && !timer.completionModalOpen &&
    timer.mode === start.mode && timer.subjectId === start.subjectId && timer.taskTitle === start.taskTitle &&
    timer.manualDurationOverride === true && Number.isInteger(timer.elapsedSeconds) && timer.elapsedSeconds >= 0 &&
    (start.mode === 'Stopwatch' ? timer.totalSeconds === 60 && timer.secondsLeft === 0 :
      timer.totalSeconds === start.minutes! * 60 &&
      timer.secondsLeft === Math.max(0, timer.totalSeconds - timer.elapsedSeconds));
}
