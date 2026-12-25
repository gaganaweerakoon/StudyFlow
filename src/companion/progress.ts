import {z} from 'zod';
import {sha256Utf8Sync} from '../domain/canonicalJson';
import {focusCredits} from '../utils/focusCredits';
import {rewardLedgerPoints} from '../utils/rewards';
import type {WorkspaceSnapshot} from '../domain/workspaceTypes';
import type {Data} from '../mobile/standalone/model';

// This is an explicit allowlist. Never serialize the preferences, Pip settings,
// conversation history, achievement journal or account objects onto the LAN.
export {progressCapability} from './protocol';
export const xpPerLevel=500;
export const levelFor=(xp:number)=>1+Math.floor(xp/xpPerLevel);
const short=z.string().max(120);
const id=z.string().min(1).max(256);
const tone=z.enum(['balanced','direct','supportive','academic']);
const profile=z.object({
  name:z.string().max(241),major:short,email:short,tone:tone.optional(),
  phonePin:short,pcPins:z.array(id).max(3)
}).strict();
export type Profile=z.infer<typeof profile>;
const medal=z.object({id,title:short}).strict();
const digest=z.string().regex(/^[0-9a-f]{64}$/);
export const requestProgress=z.object({
  known:digest.optional(),base:profile.partial().optional(),edit:profile.partial().optional(),
  earned:z.array(short).max(64).optional(),
}).strict();
export type ProgressRequest=z.infer<typeof requestProgress>;
export const progressSchema=z.object({
  profile,phoneAwards:z.array(short),pcAwards:z.array(medal),
  xp:z.int().nonnegative(),paid:z.array(z.string().max(512)),days:z.array(z.string().max(10)),
}).strict();
export type Progress=z.infer<typeof progressSchema>;
export const progressHash=(p:Progress)=>sha256Utf8Sync(JSON.stringify(progressSchema.parse(p)));
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const keys=['name','major','email','tone','phonePin','pcPins'] as const;

export function profileChanges(current:Profile,previous?:Progress,earned:string[]=[]):ProgressRequest{
  const edit:Partial<Profile>={},base:Partial<Profile>={};
  for(const key of keys){
    if(current[key]===undefined || same(current[key],previous?.profile[key]))continue;
    Object.assign(edit,{[key]:current[key]});
    if(previous?.profile[key]!==undefined)Object.assign(base,{[key]:previous.profile[key]});
  }
  const additions=earned.filter(title=>!previous?.phoneAwards.includes(title));
  return {
    ...(previous?{known:progressHash(previous)}:{}),
    ...(Object.keys(edit).length?{edit,base}:{}),
    ...(additions.length?{earned:additions}:{})
  };
}

// Resolve fields separately. An unchanged phone cannot overwrite a newer
// Windows edit. Concurrent edits to the same field converge on Windows.
export function reconcileProfile(pc:Profile,r:ProgressRequest,earned:Set<string>,allowed:Set<string>){
  const next={...pc};
  for(const key of keys){
    const value=r.edit?.[key];
    if(value===undefined||same(value,pc[key]))continue;
    // A skipped onboarding name isn't a request to clear the Windows profile.
    if(key==='name'&&r.base?.name===undefined&&!r.edit?.name?.trim())continue;
    if(r.base?.[key]!==undefined){
      if(!same(r.base[key],pc[key]))continue;
    }else if(!(key==='name'&&pc.name==='Student')&&
      !(key==='tone'&&pc.tone==='balanced')&&pc[key])continue;
    if(key==='phonePin'&&r.edit?.phonePin&&!allowed.has(r.edit.phonePin))continue;
    if(key==='pcPins'){
      next.pcPins=[...new Set(r.edit?.pcPins)].filter(pin=>earned.has(pin)).slice(0,3);
    }else Object.assign(next,{[key]:value});
  }
  return next;
}

// Only the PC computes confirmed XP. Study transactions submit records, never
// point deltas. Use stable IDs for pending phone estimates and credit receipts.
export function progressRecords(w:WorkspaceSnapshot){
  const ledger=w.rewardLedger??{};
  const paid=new Set(Object.keys(ledger));
  const days=new Set<string>();
  for(const log of w.focusHistory){
    paid.add('session:'+log.id);
    for(const part of focusCredits(log,w.preferences.calendarZone))if(part.seconds>0)days.add(part.day);
  }
  for(const run of w.focusClock?.timer.creditedFocusRuns??[])paid.add('session:'+run);
  return {xp:w.xpPoints+rewardLedgerPoints(ledger),paid:[...paid].sort(),days:[...days].sort()};
}

export function phoneStats(data:Data){
  const confirmed=data.progress;
  const paid=new Set(confirmed?.paid);
  const days=new Set(confirmed?.days);
  let pending=0;
  function add(key:string,points:number){
    if(!paid.has(key)){paid.add(key);pending+=points}
  }
  for(const log of data.logs){
    const key='session:'+log.id;
    if(log.ms>0&&(!confirmed||!paid.has(key)))days.add(log.date);
    if(log.ms>0&&!log.handoff&&/^(shared-|run-)/.test(log.id))add(key,60);
  }
  for(const task of data.tasks)if(task.done&&!task.id.startsWith('event:'))add('task:'+task.id,20);
  for(const goal of data.goals)
    if(goal.milestones.length&&goal.milestones.every(m=>m.done))add('goal:'+goal.id,50);
  for(const [date,n] of Object.entries(data.reviews)){
    let count=0;
    while(count<n&&paid.has('review:'+date+':'+count))count++;
    pending+=Math.max(0,n-count)*5;
  }
  return {xp:confirmed?.xp??0,pending,days};
}

export function streakCount(days:Set<string>,day:string){
  const date=new Date(day+'T12:00:00Z');
  const previous=()=>{date.setUTCDate(date.getUTCDate()-1);return date.toISOString().slice(0,10)};
  if(!days.has(day))day=previous();
  let count=0;
  while(days.has(day)){count++;day=previous()}
  return count;
}
