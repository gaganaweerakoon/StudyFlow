import type { useApp } from '../../../src/context/AppContext';
import { localClock, validDay, validZone } from '../../../src/study/intervals.ts';
import { duplicate, evidence, kind, replayOf, study, taskLinks, type Kind, type Row } from './lessons.ts';

export type Calendar = Pick<ReturnType<typeof useApp>, 'savedSessions' | 'sessions' | 'subjects' | 'tasks' | 'goals' |
  'preferences' | 'readAgendaDateSessions' | 'readPlanCalendarOccupancy' | 'getTaskWorkspaceEpoch'>;
export type Request = { id: string; type: Kind; available: boolean; minutes: number; expiry?: string };
export type Slot = { date: string; start: number; end: number };
export type Preview = {
  request: Request; epoch?: number; state: string; created: number;
  slots: Slot[]; rejected: string[]; reasons: string[]; details: string[];
};
const day = 1440;
const wrap = 30;
const close = 21*60 + 30;
const quarter = (n: number) => Math.ceil(n/15)*15;
const dateAt = (date: string, n: number) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
const start = (s: Row) => Date.parse(s.date)/60000 + s.startHour*60;
const finish = (s: Row) => start(s) + s.durationHours*60;
export const time = (n: number) => [Math.floor(n/60),Math.floor(n%60)].map(x => String(x).padStart(2,'0')).join(':');
export const describe = (s: Row) => s.title+' · '+s.date+' '+time(s.startHour*60);

export function clock(app: Calendar, now: number) {
  const pref = app.preferences.calendarZone;
  const zone = pref && validZone(pref) ? pref : 'Asia/Colombo';
  const wall = localClock(zone)(now).replace(' ','T');
  return { zone, date: wall.slice(0,10), minute: (Date.parse(wall+'Z') + now%1000)/60000 };
}

export function eligible(row: Row, minute: number) {
  return study(row) && !!row.id && validDay(row.date) && row.durationHours > 0 && finish(row) <= minute &&
    (row.status === 'missed' || row.status === 'upcoming');
}

function limit(value: string) {
  const match = /^(\d{4}-\d\d-\d\d)(?:[T ]([01]\d|2[0-3]):([0-5]\d))?$/.exec(value);
  return match && validDay(match[1]) ? Date.parse(match[1])/60000 +
    (match[2] ? +match[2]*60 + +match[3] : day) : NaN;
}

function orderBounds(app: Calendar, source: Row, info: ReturnType<typeof evidence>, now: number) {
  let after = now, before = Infinity;
  let error = '';
  const rows = app.savedSessions;
  const subject = app.subjects.find(s => s.id === source.subjectId)!;
  const chapters = subject.chapters.filter(c => !c.archived);
  const chapter = (name?: string) => chapters.findIndex(c => c.id === name || c.title === name);
  const current = chapter(info.chapter);
  if (info.chapter && current < 0) error = 'Verify the lesson’s chapter in Subjects.';
  const sequence = info.lesson?.match(/^(.*?)(\d+)$/);
  const needed = new Set(info.prerequisites);
  const parent = replayOf(source);
  for (const row of rows) {
    if (!study(row) || row.id === source.id || row.id === parent) continue;
    const prior = needed.delete(row.id);
    if (!prior && source.subjectId !== row.subjectId) continue;
    const linked = taskLinks(row,app.tasks);
    const other = evidence(row,linked.length === 1 ? linked[0] : undefined);
    if (!prior && other.deferred) continue;
    const index = chapter(other.chapter);
    const number = other.lesson?.match(/^(.*?)(\d+)$/);
    // Use the imported lesson order before falling back to original Planner order.
    const delta = current >= 0 && index >= 0 && current !== index ? index-current :
      sequence && number && sequence[1] === number[1] ? +number[2] - +sequence[2] :
      info.originalDate && other.originalDate && validDay(info.originalDate) && validDay(other.originalDate)
        ? Date.parse(other.originalDate)-Date.parse(info.originalDate) :
      kind(row) !== 'unknown' && !replayOf(row) ? start(row)-start(source) : 0;
    if (prior || delta < 0) {
      if (row.status === 'completed' || (linked.length === 1 && linked[0].status === 'done')) continue;
      const replay = rows.find(s => replayOf(s) === row.id);
      const prerequisite = replay ?? row;
      if (prerequisite.status === 'completed') continue;
      if (other.deferred || prerequisite.status === 'missed' || finish(prerequisite) <= now) {
        error = 'Resolve the earlier lesson first: '+describe(prerequisite);
        break;
      }
      after = Math.max(after, finish(prerequisite) + (kind(prerequisite) === 'live' ? 0 : wrap));
    } else if (delta > 0 && start(row) >= now && row.status !== 'missed') {
      before = Math.min(before,start(row));
    }
  }
  for (const id of needed) {
    const c = chapters.find(c => c.id === id);
    if (!c?.topics.length || !c.topics.every(t => t.completed)) error = 'Unresolved prerequisite: '+id;
  }
  return {after, before, error};
}

function inspectDay(app: Calendar, date: string, source: Row) {
  const busy: Array<[number,number]> = [];
  const subjects = new Set([source.subjectId]);
  let recordings = 0, live = false;
  for (const offset of [-1,0]) {
    const on = dateAt(date,offset);
    const agenda = app.readAgendaDateSessions(on);
    const occupancy = app.readPlanCalendarOccupancy(on);
    if (occupancy.length !== agenda.length) return {error:'Ambiguous planner entries.'};
    for (const row of agenda) {
      const from = offset*day + row.startHour*60;
      const to = from + row.durationHours*60;
      if (!Number.isFinite(to) || to <= from || row.durationHours > 24 || row.startHour < 0 || row.startHour >= 24)
        return {error:'Check invalid planner times.'};
      const type = kind(row);
      const missedLive = type === 'live' && app.savedSessions.some(item => replayOf(item) === row.id);
      const attended = row.id !== source.id && study(row) && row.status !== 'missed' && !missedLive;
      const recorded = attended && type === 'recording';
      busy.push([from, to + (recorded ? wrap : 0)]);
      if (attended && to > 0) {
        if (row.subjectId) subjects.add(row.subjectId);
        if (recorded) recordings++;
        if (type === 'live') live = true;
      }
    }
  }
  if (subjects.size > 2) return {error:'Two other subjects already planned.'};
  if (recordings >= (live ? 1 : 2)) return {error:live ?
    'Live class and one recording already planned.' : 'Two recordings already planned.'};
  return {busy};
}

export function preview(app: Calendar, request: Request, now = Date.now()): Preview {
  const {zone,date,minute} = clock(app,now);
  const rows = app.sessions;
  const result: Preview = {
    request:{...request}, epoch:app.getTaskWorkspaceEpoch(), created:now,
    state: JSON.stringify([zone,rows,app.tasks,app.goals,app.subjects]),
    slots:[], rejected:[], reasons:[], details:[],
  };
  const stop = (reason: string) => { result.reasons.push(reason); return result; };
  const source = rows.find(s => s.id === request.id);
  if (!source || !eligible(source,minute) || new Set(rows.map(r=>r.id)).size !== rows.length)
    return stop('Choose one past, unfinished lesson with a unique ID.');
  if (!Number.isFinite(source.startHour) || source.startHour < 0 || source.startHour >= 24 ||
      source.durationHours > 24 || /[\r\n]/.test(source.id)) return stop('Check the source lesson in Planner.');
  const subject = app.subjects.filter(s => s.id === source.subjectId);
  if (subject.length !== 1 || subject[0].archived) return stop('Check the subject in Planner.');
  const links = taskLinks(source,app.tasks);
  if (links.length > 1 || (source.linkedTaskId && links[0]?.id !== source.linkedTaskId) ||
      (links[0] && links[0].subjectId !== source.subjectId)) return stop('Check the missing or ambiguous task link.');
  const task = links[0];
  const parent = replayOf(source);
  const original = parent && rows.find(row => row.id === parent);
  const info = evidence(original ? {...source,notes:[source.notes,original.notes].join('\n')} : source,task);
  if (info.originalDate && validDay(info.originalDate) && info.originalDate > date)
    return stop('The original class date is still in the future.');
  if (info.deferred) return stop('This lesson is deferred. Confirm its release in Planner first.');
  if (info.unavailable) return stop('The saved recording is unavailable or expired.');
  const existing = duplicate(source,rows.filter(row => row.id !== parent),task);
  if (info.replayId && !existing) return stop('Verify the referenced replay in Planner before adding another.');
  if (existing) return stop('Already linked to a replay or session: '+describe(existing));
  if (request.type === 'unknown' || (kind(source) !== 'unknown' && kind(source) !== request.type))
    return stop('Identify the missed lesson as a recording or a live class.');
  if (!request.available) return stop('Replay availability is unverified. Check access before scheduling.');
  if (!Number.isInteger(request.minutes) || request.minutes <= 0 || request.minutes < (info.minutes ?? 0))
    return stop('Verify the whole recording length in minutes.');
  const live = request.type === 'live';
  const duration = quarter(Math.max(request.minutes, live ? 0 : source.durationHours*60));
  if (duration+wrap > close-300) return stop('The whole recording and wrap-up cannot fit between 05:00 and 21:30.');
  const order = orderBounds(app,source,info,minute);
  if (order.error) return stop(order.error);
  const deadlines = [...info.deadlines, ...(request.expiry ? [request.expiry] : [])];
  const milestones = app.goals.flatMap(g => g.milestones.filter(m => task && m.taskId === task.id)
    .map(m => ({goal:g, milestone:m})));
  if (task?.status === 'done' || milestones.some(m => m.milestone.done))
    return stop('The linked task or milestone is already complete. Check its status first.');
  for (const {goal} of milestones) if (goal.deadline) deadlines.push(goal.deadline);
  const deadline = Math.min(...deadlines.map(limit));
  if (Number.isNaN(deadline)) return stop('Check the saved deadline or expiry. Use YYYY-MM-DD with optional HH:mm.');
  if (deadline <= minute) return stop('The verified deadline or recording expiry has passed.');
  result.details.push((live ? 'Keep the live class fixed and add one replay for ' : 'Move only ') + describe(source),
    duration+' minutes in one block. Leave the next 30 minutes empty.');
  if (deadlines.length) result.details.push('Must finish by '+deadlines.sort((a,b) => limit(a)-limit(b))[0]+' ('+zone+').');
  if (request.expiry) result.details.push('Save the verified expiry in the recording notes.');
  if (kind(source) === 'unknown' && !live) result.details.push('Label the block as a recording in its notes for future daily limits.');
  if (!app.savedSessions.some(s=>s.id === source.id) || source.recurring || source.id.startsWith('legacy-series-'))
    result.reasons.push('A repeating lesson needs a separate Planner exception.');
  if (task) result.details.push('Keep task “'+task.title+'” due '+(task.dueDate || 'unspecified')+
    ' and '+milestones.length+' linked milestone(s) unchanged.');
  if (task && task.id !== source.linkedTaskId)
    result.reasons.push('An imported task references this event without a Planner link. Linking and rescheduling require separate writes.');
  const rejected = (date: string, reason: string) => result.rejected.push(date+' · '+reason);
  let alternative: Slot | undefined;
  for (let i=0; i<90 && result.slots.length<2; i++) {
    const on = dateAt(date,i);
    const base = Date.parse(on)/60000;
    if (base+300+duration > deadline || base+300+duration+wrap > order.before) {
      rejected(on,base+300+duration > deadline ? 'Recording expiry or deadline.' : 'Would pass the next lesson.');
      break;
    }
    const first = Math.max(300,quarter(order.after-base));
    const last = Math.min(close-wrap,deadline-base,order.before-base-wrap)-duration;
    if (first > last) {
      rejected(on,order.after > minute && order.after > base+300 ? 'Waiting for a prerequisite.' :
        last < close-wrap-duration ? 'Deadline or next lesson leaves too little time.' :
        'Too late to finish and wrap up before free time.');
      continue;
    }
    const schedule = inspectDay(app,on,source);
    if (!schedule.busy) { rejected(on,schedule.error!); continue; }
    let found = false;
    for (let t=first; t<=last; t+=15) {
      const end = t+duration;
      if (schedule.busy.some(([a,b]) => t < b && end+wrap > a)) continue;
      const slot = {date:on,start:t,end};
      if (found) { alternative = slot; break; }
      result.slots.push(slot);
      found = true;
      if (result.slots.length === 2) break;
    }
    if (!found) rejected(on,'No uninterrupted gap including wrap-up around existing blocks.');
  }
  if (result.slots.length === 1 && alternative) result.slots.push(alternative);
  if (!result.slots.length) return stop('No safe slot found within 90 days and the verified limits.');
  return result;
}

export function blocked(app: Calendar, plan: Preview, slot: Slot) {
  if (plan.reasons.length) return plan.reasons.join(' ');
  const row = app.sessions.find(s => s.id === plan.request.id);
  const task = row && taskLinks(row,app.tasks)[0];
  if (!task) return;
  const dates = [task.dueDate,...app.goals.flatMap(g => g.milestones.filter(m => m.taskId === task.id).map(m => m.date))];
  if (dates.some(d => d && (!validDay(d) || d < slot.date)))
    return 'Moving the task due date or milestone together with this lesson is not atomic. Review their dates first.';
}
