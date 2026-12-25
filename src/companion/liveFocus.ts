import { z } from 'zod';
import type { FocusTimerState } from '../domain/workspaceTypes';
import type { Data, Timer } from '../mobile/standalone/model';

// A command describes an anchor, never a sampled tick. Versions advance only
// on user actions. A completion or discard wins over every older active copy.
const id = z.string().min(1).max(256);
const time = z.int().nonnegative();
export const focusCommand = z.object({
  id, start:time, since:time, spent:time, target:time,
  mode:z.enum(['focus','paused','break']), title:z.string().min(1).max(2048),
  task:z.string().max(256), subject:z.string().max(256), version:time,
}).refine(c=>c.since>=c.start && c.target<=86400000 && c.spent<=365*86400000);
export type Command = z.infer<typeof focusCommand>;
export const focusMessage = z.object({active:focusCommand.nullable(), closed:z.array(id).max(66)});
export type FocusMessage = z.infer<typeof focusMessage>;

// Estimate Windows minus phone time from the fastest short round trip in
// this connection. Ignore slow samples, clock jumps and older peers.
export class FocusClock {
  private best = Infinity;
  offset = 0;
  observe(sent:number, received:number, duration:number, remote?:number) {
    if (remote === undefined || !Number.isSafeInteger(remote) || !Number.isFinite(duration) ||
        duration < 0 || duration > 1000 || duration >= this.best ||
        Math.abs(received - sent - duration) > 50) return;
    const estimate = Math.round(remote - (sent + received) / 2);
    if (Math.abs(estimate) > 60000) return;
    this.best = duration;
    this.offset = Math.abs(estimate) <= 50 ? 0 : estimate;
  }
}

export function phoneFocus(data:Data, pending:{key:string}[]=[], offset=0):FocusMessage {
  const t=data.timer;
  const closed=new Set<string>();
  if(data.discardedRun)closed.add(data.discardedRun);
  // The oldest unacknowledged completion may still be running on Windows.
  // Avoid sending the entire history on every idle heartbeat.
  for(const {key} of pending){
    if(key.startsWith('logs/'))closed.add(key.slice(5));
    if(closed.size>=64)break;
  }
  if(data.logs.length)closed.add(data.logs[0].id);
  if (!t) return {active:null, closed:[...closed]};
  const {pcStart, ...timer} = t;
  // Freeze the mapping for a run so jitter cannot turn an echo into a
  // new command. Never send the local-only mapping over the wire.
  const start = pcStart ?? t.start + offset;
  const since = t.since + (start - t.start);
  // Windows persists whole elapsed seconds. Carry a fractional second into
  // the running anchor so resuming on Android cannot lose it on Windows.
  const fraction = t.mode === 'focus' ? t.spent % 1000 : 0;
  const carry = since - fraction >= start ? fraction : 0;
  return {active:{...timer, start, since:since-carry, spent:t.spent-carry, version:t.version??0},
    closed:[...closed]};
}

export function desktopFocus(t:FocusTimerState):Command|null {
  const id=t.mobileRunId||t.runId;
  if(!id || !t.startedAtMs || t.completionModalOpen || (t.phase==='break'&&!t.pausedFocus)) return null;
  const base=t.pausedFocus??t;
  const running=t.running&&t.phase==='focus';
  return {id, start:t.startedAtMs, task:t.taskId??'',subject:t.subjectId??'',title:t.taskTitle||'Focus',
    mode:running?'focus':t.phase==='break'?'break':'paused',
    target:base.mode==='Stopwatch'?0:base.totalSeconds*1000,
    spent:(running?t.phaseBaseElapsedSeconds??base.elapsedSeconds:base.elapsedSeconds)*1000,
    since:Math.max(t.startedAtMs,t.phaseStartedAtMs??t.lastReconciledAtMs??t.startedAtMs),
    version:t.liveVersion??0};
}

// On divergent offline controls use causal order first, then wall time. For
// simultaneous independent starts only one clock survives. Never total ticks.
export function chooseFocus(pc:Command|null,phone:Command|null,closed:Set<string>){
  if(pc&&closed.has(pc.id))pc=null;
  if(phone&&closed.has(phone.id))phone=null;
  if(!pc||!phone)return pc||phone;
  if(pc.id!==phone.id)return phone.start>pc.start?phone:pc;
  if(pc.version!==phone.version)return phone.version>pc.version?phone:pc;
  if(pc.since!==phone.since)return phone.since>pc.since?phone:pc;
  return pc;
}

export function onDesktop(t:FocusTimerState, c:Command|null, now:number):FocusTimerState {
  if(!c)return {...t,runId:undefined,mobileRunId:undefined,startedAtMs:undefined,
    running:false,phase:'focus',pausedFocus:undefined,completionModalOpen:false,
    phaseStartedAtMs:undefined,phaseBaseSecondsLeft:undefined,phaseBaseElapsedSeconds:undefined,
    elapsedSeconds:0,secondsLeft:t.mode==='Stopwatch'?0:t.totalSeconds,
    lastReconciledAtMs:now,activeSpans:undefined,liveVersion:0};
  const same=t.runId===c.id;
  const running=c.mode==='focus';
  const spent=Math.floor(c.spent/1000);
  const total=Math.ceil(c.target/1000);
  const elapsed=spent+(running?Math.max(0,Math.floor((now-c.since)/1000)):0);
  return {...t,runId:c.id,mobileRunId:undefined,startedAtMs:c.start,taskId:c.task||undefined,
    taskTitle:c.title,subjectId:c.subject,calendarSessionId:same?t.calendarSessionId:null,
    mode:!total?'Stopwatch':same&&t.mode!=='Stopwatch'?t.mode:'Countdown',
    phase:'focus',running,totalSeconds:total,elapsedSeconds:elapsed,secondsLeft:Math.max(0,total-elapsed),
    phaseStartedAtMs:running?c.since:undefined,phaseBaseElapsedSeconds:running?spent:undefined,
    phaseBaseSecondsLeft:running?Math.max(0,total-spent):undefined,lastReconciledAtMs:c.since,
    pausedFocus:undefined,completionModalOpen:false,
    activeSpans:same&&t.elapsedSeconds===elapsed?t.activeSpans:undefined,liveVersion:c.version};
}

export function onPhone(data:Data, reply:FocusMessage, offset=0):Timer|null {
  const c=reply.active,t=data.timer;
  if(!c)return t&&reply.closed.includes(t.id)?null:t;
  if(data.logs.some(l=>l.id===c.id)||data.discardedRun===c.id)return t;
  const shift = t?.id===c.id && t.pcStart===c.start ? c.start-t.start : offset;
  const local:Timer = shift ? {...c, pcStart:c.start, start:c.start-shift, since:c.since-shift} : c;
  if(t?.id===c.id && t.pcStart===local.pcStart && t.since===local.since && (t.version??0)===c.version &&
      (t.mode===c.mode || (t.mode==='break'&&c.mode==='paused')) && Math.floor(t.spent/1000)===Math.floor(c.spent/1000))return t;
  return local;
}
