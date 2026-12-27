import {breakState} from '../../companion/liveFocus';
import { z } from 'zod';
import {progressSchema} from '../../companion/progress';
import {
  phoneRecord,
  readOfflineQueue,
  restoreOfflineFocus,
  STANDALONE_FOCUS_OWNER,
} from '../../companion/offlineFocus';
import { localDate, readPlan } from '../phonePlan';
import { validDay } from '../../study/intervals';

export const id = () => crypto.randomUUID();
export const today = () => localDate(new Date());
export const dateAt = (date: string) => new Date(date + 'T12:00:00');
export function shift(date: string, n: number) {
  const d = dateAt(date);
  d.setDate(d.getDate() + n);
  return localDate(d);
}
export const pretty = (day: string, locale = 'en-US') =>
  !day ? "Undated" : dateAt(day).toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' });
export const clock = (ms: number) => {
  const seconds = Math.floor(Math.abs(ms) / 1000);
  return (
    (ms < 0 ? '+' : '') +
    (seconds >= 3600 ? String(Math.floor(seconds / 3600)).padStart(2, '0') + ':' : '') +
    String(Math.floor(seconds / 60) % 60).padStart(2, '0') +
    ':' +
    String(seconds % 60).padStart(2, '0')
  );
};
export const duration = (ms: number) =>
  ms < 60000
    ? Math.floor(ms / 1000) + 's'
    : Math.floor(ms / 3600000) + 'h ' + (Math.floor(ms / 60000) % 60) + 'm';
export const subjectDesigns = [
  'Book', 'Flasks', 'Atom', 'Graph', 'DNA', 'Globe',
  'Code', 'Palette', 'Words', 'Chart', 'History', 'Space',
] as const;
export type SubjectDesign = typeof subjectDesigns[number];
export const themes = [
  'light',
  'dark',
  'midnight',
  'ocean',
  'forest',
  'warm',
  'mist',
  'plum',
  'espresso',
] as const;
const text = z.string(),
  key = text.min(1),
  day = text.refine(validDay),
  num = z.number().nonnegative(),
  minutes = z.int().min(1).max(600);
const time = text.regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/);
// The desktop projection allowlists supported extension fields. Keep them
// attached to their stable row even when the mobile editor omits them.
const sync=z.record(z.string(),z.unknown()).optional();
const optionalDay=z.union([day,z.literal('')]);
const base = { sync, id: key, title: key, subject: text };
const check = z.object({ id: key, title: key, done: z.boolean(),
  chapter:text.optional(),unit:text.optional(),confidence:z.number().int().min(1).max(5).optional() });
const task = z.object({
  ...base,
  date: optionalDay,
  time,
  minutes,
  goal: text,
  done: z.boolean(),
  series: text,
  details: text,
  priority: z.enum(['Normal', 'High', 'Low']),
});
const timer = z.object({
  // Local anchors drive the offline clock. Keep the exact shared start for
  // reconciling two offline completions of the same run.
  rest:breakState.optional(),
  pcStart:z.int().nonnegative().optional(),
  version:z.int().nonnegative().optional(),
  ...base,
  task: text,
  start: num,
  since: num,
  spent: num,
  mode: z.enum(['focus', 'paused', 'break']),
  target: num,
}).refine(t => (!t.rest || t.mode === 'break') &&
  (t.pcStart === undefined || Math.abs(t.start - t.pcStart) <= 60000));
const handoff=z.object({to:z.enum(['android','windows']),remainingMs:z.number().int().min(1).max(36000000)});
const log = z.object({ ...base,handoff:handoff.optional(), date: day, ms: num, task: text, rating: num });
const color = text.regex(/^#[a-f0-9]{6}$/i);
const stroke = z.object({ page: num, color, points: z.array(z.tuple([num, num])).min(1), width: num });
const asset = z.object({ id: key, name: key, file: z.instanceof(Blob), ink: z.array(stroke) });
const note = z.object({
  ...base,
  title: text,
  body: text,
  folder: text,
  assets: z.array(asset),
  ink: z.array(stroke),
});
const card = z.object({
  sync,
  id: key,
  deckId: key,
  front: key,
  back: key,
  hint: text.optional(),
  intervalDays: num,
  easeFactor: num,
  dueToday: z.boolean(),
  nextReviewDate: day.optional(),
  lastReviewedAt: text.optional(),
  reviewCount: num.optional(),
  lapses: num.optional(),
  mastery: z.enum(['new', 'learning', 'mature']),
});
const question = z.object({ prompt: key, answer: key, choices: z.array(key), reason: text });
const quiz = z.object({ ...base, questions: z.array(question).min(1), answers: z.array(text) });
const message = z.object({
  ask: key,
  reply: key,
  proposal: task.optional(),
  decision: z.enum(['applied', 'dismissed']).optional(),
});
export const fonts = ['DM Sans','Plus Jakarta Sans','Lora','JetBrains Mono','Roboto Mono','Source Code Pro'] as const;
export function profileNames(profile?: {name: string; firstName?: string; lastName?: string}) {
  const [first, ...rest] = (profile?.name ?? '').trim().split(/\s+/);
  return { firstName: profile?.firstName ?? first, lastName: profile?.lastName ?? rest.join(' ') };
}
const preferences=z.object({
  // Recovery 2.2.6 exports additional alert preferences. Keep these known
  // settings through backup, import and re-export without scheduling alarms.
  wake:z.boolean().optional(), wakeTime:time.refine(v=>!!v).optional(),
  wakeDays:z.int().min(1).max(127).optional(), skipWake:num.optional(),
  snooze:z.int().min(5).max(15).optional(), vibrate:z.boolean().optional(),
  lead:z.int().min(0).max(120).optional(), sleepLead:z.int().min(0).max(120).optional(),
  quietStart:time.optional(), quietEnd:time.optional(), quiet:z.boolean().optional(),
  bedtime:z.boolean().optional(), stretch:z.boolean().optional(), timerAlerts:z.boolean().optional(),
  live:z.boolean().optional(), examTomorrow:z.boolean().optional(), brief:z.boolean().optional(),
  deadlines:z.boolean().optional(), priority:z.boolean().optional(), missed:z.boolean().optional(),
  cardsDue:z.boolean().optional(), goalProgress:z.boolean().optional(), revision:z.boolean().optional(),
  evening:z.boolean().optional(), backupAlerts:z.boolean().optional(), updateAlerts:z.boolean().optional(),
  awards:z.boolean().optional(),
  focusSaver:z.boolean().optional(),
  quickMinutes:z.number().int().min(1).max(180).optional(),name:text.max(241).default(''),firstName:text.max(120).optional(),lastName:text.max(120).optional(),field:text.max(120).default(''),email:text.max(120).default(''),
  language:z.enum(['English (US)','English (UK)']).default('English (US)'),
  automatic:z.boolean().default(false),reopen:z.boolean().default(false), motion:z.boolean().default(false), contrast:z.boolean().default(false),
  accent:z.union([color,z.literal('')]).default(''), smart:z.boolean().default(false),
  font:z.enum(['StudyFlow default',...fonts]).default('StudyFlow default'),
  mono:z.enum(fonts).default('JetBrains Mono'),
  corners:z.enum(['Straight','Standard','Rounded']).default('Standard'),
  density:z.enum(['Compact','Comfortable']).default('Compact'),streak:z.boolean().default(false),
  muted:z.boolean().default(false),before:z.boolean().default(false),after:z.boolean().default(false),recap:z.boolean().default(false),
  sounds:z.boolean().default(true),autoUpdate:z.boolean().default(false),
  sessions:z.boolean().default(true), exams:z.boolean().default(false), weekly:z.boolean().default(false),
  tone:z.enum(['Balanced','Direct and concise','Warm and encouraging','Formal and precise']).default('Balanced'),
});
export const defaults=preferences.parse({focusSaver:true});
export const schema = z
  .object({
    version: z.literal(1),
    preferences:preferences.optional(),
    progress:progressSchema.optional(),
    earnedMedals:z.array(z.string().max(80)).max(64).optional(),
    pcPins:z.array(z.string()).max(3).optional(),
    pinnedBadge:text.max(80).default(''),
    lan:z.object({peer:key,at:num,paused:z.boolean().optional(),pc:z.record(text,text),phone:z.record(text,text)}).optional(),
    theme: z.enum(themes),
    scale: num.min(0.9).max(1.6),
    breakMinutes: minutes,
    notifications: z.boolean().default(false),
    subjects: z.array(z.object({ sync, id: key, title: key, color, illustration: z.enum(subjectDesigns).optional(), topics: z.array(check) })),
    goals: z.array(z.object({ ...base, deadline: optionalDay, milestones: z.array(check) })),
    tasks: z.array(task),
    exams: z.array(z.object({ ...base, date: day, time, room: text, grade: text })),
    timer: timer.nullable(),
    discardedRun:key.optional(),
    logs: z.array(log),
    notes: z.array(note),
    draft: note.nullable(),
    decks: z.array(z.object(base)),
    cards: z.array(card),
    reviews: z.record(day, num),
    lanClaims:z.array(key).optional(),
    removedOccurrences:z.array(key).optional(),
    quizzes: z.array(quiz),
    attempts: z.array(quiz.extend({ date: day, score: num, quizId: key })),
    chats: z.array(z.object({ id: key, title: key, messages: z.array(message) })),
  })
  .refine((data) => {
    for (const rows of [
      data.subjects,
      data.goals,
      data.tasks,
      data.exams,
      data.logs,
      data.notes,
      data.decks,
      data.cards,
      data.quizzes,
      data.attempts,
      data.chats,
    ]) {
      if (new Set(rows.map((r) => r.id)).size !== rows.length) return false;
    }
    if(data.tasks.some(t=>t.id.startsWith("event:")&&!t.date))return false;
    return !data.logs.some((log) => log.id === data.timer?.id);
  });
export type Data = z.infer<typeof schema>;
export type Task = z.infer<typeof task>;
export type Timer = z.infer<typeof timer>;
export type Note = z.infer<typeof note>;
export type Stroke = z.infer<typeof stroke>;
export type Asset = z.infer<typeof asset>;
export type Quiz = z.infer<typeof quiz>;
export type Check = z.infer<typeof check>;
export function empty(): Data {
  return {
    version: 1,
    pinnedBadge:'',
    theme: 'light',
    scale: 1,
    breakMinutes: 5,
    notifications: false,
    subjects: [],
    goals: [],
    tasks: [],
    exams: [],
    logs: [],
    timer: null,
    notes: [],
    draft: null,
    decks: [],
    cards: [],
    reviews: {},
    quizzes: [],
    attempts: [],
    chats: [],
  };
}
export const freshTask = (title: string, date = today()): Task => ({
  id: id(),
  title,
  date,
  time: '',
  minutes: 25,
  subject: '',
  goal: '',
  series: '',
  details: '',
  priority: 'Normal',
  done: false,
});
export function initial() {
  const data = empty();
  const previousAppearance = localStorage.getItem('studyflow.phone.appearance');
  let prefs;
  try {
    prefs = JSON.parse(previousAppearance || 'null');
  } catch {
    // An unreadable optional theme should not block access or drop the old plan.
    // Keep the original key unmodified for recovery.
  }
  if (themes.includes(prefs?.theme)) data.theme = prefs.theme;
  if (minutes.safeParse(prefs?.defaultBreakMinutes).success)
    data.breakMinutes = prefs.defaultBreakMinutes;
  data.tasks = readPlan(localStorage.getItem('studyflow.phone.plan.v1')).map((row) => ({
    ...freshTask(row.label, row.date),
    id: row.id,
    minutes: row.minutes,
    time: row.time,
    done: row.done,
  }));
  // Read only the previous app's explicitly standalone namespace. Never
  // consume or modify a paired profile, its queue or its receipts.
  for (const row of readOfflineQueue(STANDALONE_FOCUS_OWNER)) {
    if (row.state === 'completed')
      data.logs = put(data.logs, {
        id: row.id,
        title: row.title,
        date: localDate(new Date(row.endedAt)),
        subject: '',
        task: '',
        rating: 0,
        ms: row.elapsedSeconds * 1000,
      });
  }
  const previous = restoreOfflineFocus(STANDALONE_FOCUS_OWNER);
  if (previous && ['focus', 'paused', 'break', 'break_paused'].includes(previous.focus.phase)) {
    const now = Date.now();
    const row = phoneRecord(
      previous.focus,
      previous.focus.phase === 'focus' ? 'running' : 'paused',
      previous.at,
      now,
    );
    if (row)
      data.timer = {
        id: row.id,
        title: row.title,
        subject: '',
        task: '',
        start: row.startedAt,
        since: now,
        mode: row.state === 'running' ? 'focus' : 'paused',
        spent: row.elapsedSeconds * 1000,
        target: row.totalSeconds * 1000,
      };
  }
  return schema.parse(data);
}
export function put<T extends { id: string }>(rows: T[], value: T) {
  return rows.some((r) => r.id === value.id)
    ? rows.map((r) => (r.id === value.id ? ("sync" in r && !("sync" in value)?{...value,sync:r.sync}:value) : r))
    : [value, ...rows];
}
export function repeat(t: Task, count: number, days: number) {
  const series = count > 1 ? id() : t.series;
  return Array.from({ length: count }, (_, i) => ({
    ...t,
    id: i ? (t.id.startsWith('event:')?'event:':'')+id() : t.id,
    series,
    date: t.date ? shift(t.date, i * days) : "",
  }));
}
export function elapsed(t: Timer, now: number) {
  return t.spent + (t.mode === 'focus' ? Math.max(0, now - t.since) : 0);
}
export function breakLeft(t: Timer, minutes: number, now: number) {
  const base = t.rest?.remaining ?? minutes * 60;
  return Math.max(0, base * 1000 - (t.rest?.paused ? 0 : Math.max(0,now-t.since)));
}
export function change(t: Timer, mode: Timer['mode'], now: number, minutes = 5): Timer {
  const seconds = minutes * 60;
  const rest = mode === 'break' ? {
    total: t.rest?.total ?? seconds,
    remaining: t.mode === 'break' ? Math.ceil(breakLeft(t,minutes,now)/1000) : seconds,
    paused: t.mode === 'break' && !t.rest?.paused,
  } : undefined;
  const {rest: _previous, ...base} = t;
  // A pause tap can race the last tick after waking a suspended WebView.
  // A break at zero is over, never a permanently frozen countdown.
  if (rest?.remaining === 0) mode = 'paused';
  return { ...base, ...(rest?.remaining ? {rest} : {}), version:(t.version??0)+1, mode, spent: elapsed(t, now), since: Math.max(now,t.start) };
}
export function takeHandoff(data:Data,run:string,now:number):Partial<Data>{
  const log=data.logs.find(l=>l.id===run);
  const continuation='handoff:'+run;
  if(data.lanClaims?.includes(run)||data.timer||log?.handoff?.to!=='android'||data.logs.some(row=>row.id===continuation))return {};
  return {
    lanClaims:[...(data.lanClaims??[]),run],
    logs:data.logs.map(l=>l===log?{...l,handoff:undefined}:l),
    timer:{id:continuation,title:log.title,subject:log.subject,task:log.task,start:now,since:now,spent:0,mode:'paused',target:log.handoff.remainingMs},
  }
}
export function finish(data: Data, run: string, now: number, complete: boolean, transfer=false): Partial<Data> {
  const t = data.timer;
  if (!t || t.id !== run || data.logs.some((l) => l.id === run)) return {};
  const ms = elapsed(t, now);
  if (ms < 1000) return {};
  const log = {
    id: run,
    sync:{startedAtMs:t.pcStart??t.start,endedAtMs:now+((t.pcStart??t.start)-t.start),mode:t.target?'Countdown':'Stopwatch'},
    ...(transfer&&t.target>ms?{handoff:{to:'windows' as const,remainingMs:t.target-ms}}:{}),
    title: t.title,
    task: t.task,
    subject: t.subject,
    ms,
    date: localDate(new Date(now)),
    rating: 0,
  };
  return {
    timer: null,
    logs: [log, ...data.logs],
    tasks: data.tasks.map((task) => (complete && task.id === t.task ? { ...task, done: true } : task)),
  };
}

// Desktop sessions share the phone task store but have reserved event IDs.
export const isPlannerBlock = (row: Task) => row.id.startsWith('event:');
export const isStudyBlock = (row: Task) =>
  isPlannerBlock(row) && !!row.time && !/^(sleep|free time|break)$/i.test(row.title.trim());
