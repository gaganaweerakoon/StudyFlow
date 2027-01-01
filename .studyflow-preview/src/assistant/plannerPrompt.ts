import { normalizePlannerDate, readSeriesEnd, validSeriesEnd } from '../study/seriesEnd';
import type { StudySession, Subject } from '../types/studyflow';
import type { Scope } from '../study/seriesChange';
import { localDay } from '../domain/dateTime';
import { MAX_FOCUS_MINUTES } from '../utils/focusTimerLogic';
import { readPipFocusIntent, type PipFocusStart } from './pipFocusStart';

export const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
export const dayIndex = (iso: string) => (new Date(iso+'T12:00:00').getDay()+6)%7;
const dayPattern = /\b(mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?\b/gi;
const timePattern = /\b(?:at\s+|from\s+|to\s+|until\s+)?(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?\b/gi;
const spanPattern = /\b(\d+(?:\.\d+)?)\s*[- ]?\s*(hours?|hrs?|h|minutes?|mins?|m)\b/gi;
export type PlannerDraft = {
  kind:'focus'|'event'|'remove'|'end';
  endDate:string; clearEnd:boolean; invalidEnd?:boolean;
  title:string; subjectId:string; minutes?:number; mode:PipFocusStart['mode'];
  date:string; time:string; repeat:'once'|'weekly'|'daily'|''; days:number[];
  blockType: NonNullable<StudySession['blockType']>; scope:Scope;
  needsReview:boolean;
};

export function plannerIntent(text:string) {
  if (text.length>500 || /[\r\n]/.test(text)) return;
  const q = text.trim().replace(/^@[\p{L}\d_-]+\s+/u, '').replace(/^(?:(?:can|could|would) you |please |pip[, ]+)+/i,'');
  if (/^(?:set|change|update|edit|clear|remove|extend|stop|end|make|let)\b/i.test(q) &&
      /\b(?:end date|stop repeating|until|through|ending|ends? (?:on|after)|indefinitely)\b/i.test(q) &&
      !/\b(?:timer|countdown|stopwatch|pomodoro|task|goal|exam)\b/i.test(q)) return 'end';
  if (/^(?:focus timer|countdown|stopwatch|pomodoro|timer)\b/i.test(q) || /^(?:start|tart|set|begin|run)\b.*\b(?:focus|timer|countdown|stopwatch|pomodoro)\b/i.test(q)) return 'focus';
  if (/^(?:remove|delete|cancel)\b/i.test(q) && !/\b(?:tasks?|goals?|notes?|decks?|flashcards?|exams?|subjects?)\b/i.test(q) &&
    /\b(?:classes|class|events?|calendar|blocks?|sessions?|lessons?|series|recurring|repeats?|occurrences?|weekly|every|future|lectures?)\b/i.test(q)) return 'remove';
  if (/^(?:schedule|add|create|plan|book|put|set up)\b/i.test(q) &&
    !/\b(?:tasks?|goals?|notes?|decks?|flashcards?|exams?|subjects?|reminders?)\b/i.test(q) &&
    (/^schedule\b/i.test(q) || /\b(?:class|event|calendar|block|session|lesson|recurring|weekly|daily|every|lecture|sleep|free time)\b/i.test(q))) return 'event';
}

function clockValue(match:RegExpMatchArray) {
  const h = Number(match[1]);
  if (match[3] ? h>12 || h<1 : h>23) return;
  if (!match[2] && !match[3] && !/^(?:at|from|to|until) /i.test(match[0])) return;
  const hour = match[3] ? (h%12) + (/pm/i.test(match[3])?12:0) : h;
  return String(hour).padStart(2,'0')+':'+(match[2] ?? '00');
}
export function parsePlannerPrompt(text:string, subjects:Subject[], today=localDay()): PlannerDraft | undefined {
  const kind=plannerIntent(text);
  if (!kind) return;
  const hits=subjects.filter(s=>!s.archived && [s.name,s.code].some(label=>
    label && (' '+text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ')+' ').includes(' '+label.toLowerCase()+' ')));
  const subjectId=hits.length===1 ? hits[0].id : '';
  const quoted=text.match(/["“]([^"”]+)["”]/)?.[1];
  const raw=text.replace(/["“][^"”]+["”]/g,' ');
  const limit=readSeriesEnd(raw,today);
  let q=kind==='focus'||kind==='remove' ? raw : limit.body;
  if (kind==='end' && !limit.end && /\b(?:to|on|at|until|through)\s+/i.test(raw)) {
    const tail=raw.match(/\b(?:to|on|at|until|through)\s+(.+)$/i)?.[1];
    if (tail) limit.end=readSeriesEnd('until '+tail,today).end;
  }
  if (kind==='event' || kind==='remove') q=normalizePlannerDate(q,today);
  const amounts=['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
  q=q.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|an?)(?=[ -](?:hours?|minutes?)\b)/gi,
    word=>String(Math.max(1,amounts.indexOf(word.toLowerCase())+1)));
  const duration=[...q.matchAll(spanPattern)];
  let minutes=duration.length ? duration.reduce((n,m)=>n+Number(m[1])*(/^h/i.test(m[2])?60:1),0) : undefined;
  const mode:PipFocusStart['mode']=/stopwatch/i.test(q)?'Stopwatch':/pomodoro/i.test(q)?'Pomodoro':/custom/i.test(q)?'Custom':'Countdown';
  const days=[...new Set([...q.matchAll(dayPattern)].map(m=>dayNames.findIndex(d=>d.slice(0,3).toLowerCase()===m[1].slice(0,3).toLowerCase())))];
  let date=q.match(/\b\d{4}-\d\d-\d\d\b/)?.[0] || '';
  if (!date && (days.length || /\b(today|tomorrow|daily|every day)\b/i.test(q))) {
    const start=new Date(today+'T12:00:00');
    const offset=/tomorrow/i.test(q)?1:days.length?Math.min(...days.map(d=>(d-dayIndex(today)+7)%7)):0;
    start.setDate(start.getDate()+(offset===0 && /\bnext\b/i.test(q)?7:offset));
    date=localDay(start);
  }
  const times=[...q.replace(spanPattern,' ').replace(/\d{4}-\d\d-\d\d/g,' ').matchAll(timePattern)].map(clockValue).filter((t):t is string=>!!t);
  const time=times[0]??(/\bnoon\b/i.test(q)?'12:00':/\bmidnight\b/i.test(q)?'00:00':'');
  if (!minutes && times.length===2) {
    const toMinutes=(t:string)=>Number(t.slice(0,2))*60+Number(t.slice(3));
    minutes=(toMinutes(times[1])-toMinutes(time)+1440)%1440;
  }
  let repeat:PlannerDraft['repeat']=/\b(?:no repeat|once|one[- ]off|do not repeat|doesn't repeat)\b/i.test(q)?'once':
    /\b(?:daily|every day)\b/i.test(q)?'daily':/\b(?:weekly|every|each|weekdays|weekends)\b/i.test(q) || /(?:days|mons|tues|weds|thus|fris|sats|suns)\b/i.test(q)?'weekly':
    /\b(?:repeat|recurring|repeating)\b/i.test(q)?'':'once';
  if (kind==='event' && limit.specified && repeat==='once') repeat='';
  if (/\bweekdays\b/i.test(q)) days.splice(0,days.length,0,1,2,3,4);
  if (/\bweekends\b/i.test(q)) days.splice(0,days.length,5,6);
  const blockType=/\b(?:class|classes|lectures?|lessons?)\b/i.test(text)?'class':/\bsleep\b/i.test(q)?'sleep':/\bfree time\b/i.test(q)?'free':'study';
  const scope:Scope=/\b(?:future|upcoming|onward|from now)\b/i.test(q)?'future':/\b(?:all|entire|whole|series|every)\b/i.test(q)?'series':'one';
  const clean=q.replace(spanPattern,' ').replace(/\d{4}-\d\d-\d\d/g,' ').replace(timePattern,(m,...args)=>clockValue([m,...args] as RegExpMatchArray)?' ':m)
    .replace(dayPattern,' ').replace(/\b(?:can|could|would|you|please|pip|start|tart|run|begin|set|up|create|schedule|plan|book|add|put|delete|remove|cancel|a|an|my|the|me|for|on|at|from|to|and|today|tomorrow|next|noon|midnight|every|each|weekly|daily|day|weekdays|weekends|once|no repeat|recurring|repeat|repeating|whole|future|upcoming|all|entire|occurrences?|series|calendar|events?|blocks?|timer|countdown|custom|stopwatch|pomodoro|focus|sessions?)\b/gi,' ')
    .replace(/[@,]/g,' ').replace(/\s+/g,' ').replace(/^[. ·:-]+|[. ·!?-]+$/g,'');
  const namedTitle=clean.match(/\b(?:named|called|titled)\s+(.+)$/i)?.[1];
  const title=quoted || namedTitle || (kind==='focus'?clean.replace(/^[^·]+·\s*/,subjectId?'':'$&'):clean);
  if (repeat==='weekly' && !days.length && date) days.push(dayIndex(date));
  const timerComplete=(mode==='Pomodoro'||mode==='Stopwatch')?minutes===undefined:
    minutes!==undefined && Number.isInteger(minutes) && minutes>=1 && minutes<=MAX_FOCUS_MINUTES;
  const needsReview=kind==='remove'||kind==='end'||(kind==='event' && (limit.invalid || !!limit.end && (repeat==='once'||!validSeriesEnd(date,repeat==='daily'?[0,1,2,3,4,5,6]:days,limit.end))))||hits.length>1||(/@/.test(text)&&!subjectId)||
    (kind==='focus'?(!timerComplete || !!date || !!time || (!readPipFocusIntent(text) && !/\b(timer|countdown|pomodoro|stopwatch)\b/i.test(q))):
      (!date || !time || !minutes || minutes>1440 || !title || !repeat || (repeat==='weekly' && !days.length && !date)));
  return {kind, title, endDate:limit.end, invalidEnd:kind==='event' && !!limit.invalid, clearEnd:limit.specified && !limit.end && !limit.invalid, subjectId, minutes, mode, date, time, repeat, days, blockType, scope, needsReview};
}

export function matchingBlocks(d:PlannerDraft, sessions:StudySession[], today=localDay()) {
  const terms=d.title.toLowerCase().split(/\s+/).filter(word=>word && !/^(class|classes|study|lesson|lecture|repeats?)$/.test(word));
  const results = sessions.filter(s=>(!d.date || s.date===d.date) && (!d.time || Math.round(s.startHour*60)===Number(d.time.slice(0,2))*60+Number(d.time.slice(3))) &&
    (!d.subjectId || s.subjectId===d.subjectId || s.title.toLowerCase().includes(d.title.toLowerCase().split(' ')[0])) &&
    terms.every(word=>s.title.toLowerCase().includes(word) || !!d.subjectId && s.subjectId===d.subjectId))
    .sort((a,b)=>Number(a.date<today)-Number(b.date<today) || a.date.localeCompare(b.date) || a.startHour-b.startHour);
  // Prefer actual classes, while retaining compatibility with old Study blocks named “class”.
  const typed = results.filter(s=>d.blockType==='study' || s.blockType===d.blockType ||
    (d.blockType==='class' && /\b(class|lecture|lesson)\b/i.test(s.title)));
  const candidates = typed.length ? typed : results;
  if (d.scope==='one') return candidates;
  const repeating = candidates.filter(s=>s.recurring && (d.scope!=='future' || d.date || s.date>=today));
  return repeating.length ? repeating : candidates;
}
