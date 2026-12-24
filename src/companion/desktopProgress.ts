import {flushSync} from 'react-dom';
import {collection} from '../mobile/standalone/medals';
import {empty} from '../mobile/standalone/model';
import type {UserPreferences,WorkspaceSnapshot} from '../domain/workspaceTypes';
import {progressHash,progressRecords,reconcileProfile,type Progress,type ProgressRequest} from './progress';
import {pairedTone} from './tone';

type Cabinet={
  display:{pins:string[]};
  recent:{reward:string;name:string;tierName:string}[];
  customize:(change:{pins:string[]})=>void;
};
export interface ProgressHost{
  snapshot:WorkspaceSnapshot;
  updatePreferences?:(patch:Partial<UserPreferences>)=>void;
  cabinet?:Cabinet;
}

const allowed=new Set(collection(empty()).badges.map(row=>row.title));
let cached:{w:WorkspaceSnapshot;facts:ReturnType<typeof progressRecords>}|undefined;
function read(host:ProgressHost):Progress{
  const {snapshot:w,cabinet}=host;
  const p=w.preferences;
  const prev=cached?.w;
  if(!cached||prev?.focusHistory!==w.focusHistory||prev.rewardLedger!==w.rewardLedger||
    prev.xpPoints!==w.xpPoints||prev.preferences.calendarZone!==p.calendarZone||
    prev.focusClock?.timer.creditedFocusRuns!==w.focusClock?.timer.creditedFocusRuns)
    cached={w,facts:progressRecords(w)};
  const pcAwards=(cabinet?.recent??[]).map(a=>({id:a.reward,title:a.name+' · '+a.tierName}));
  return {...cached.facts,profile:{
      name:p.name??'',major:p.major??'',email:p.email??'',tone:pairedTone()?.read(),
      phonePin:p.phoneBadge??'',pcPins:cabinet?.display.pins??[]},
    phoneAwards:p.phoneMedals??[],pcAwards};
}
let last:{facts:string[];expiry:string;hash:string}|undefined;
function digest(p:Progress){
  const expiry=JSON.stringify([p.profile,p.phoneAwards,p.pcAwards]);
  if(!last||last.facts!==p.paid||last.expiry!==expiry)last={facts:p.paid,expiry,hash:progressHash(p)};
  return last.hash;
}

export async function shareProgress(host:()=>ProgressHost,request:ProgressRequest,confirm:()=>Promise<void>){
  const current=host();
  if(!current.updatePreferences)return;
  const before=read(current);
  const medals=[...new Set([...before.phoneAwards,...(request.earned??[]).filter(v=>allowed.has(v))])].sort();
  const next=reconcileProfile(before.profile,request,new Set(before.pcAwards.map(a=>a.id)),new Set(medals));
  const patch:Partial<UserPreferences>={};
  for(const k of ['name','major','email'] as const)if(before.profile[k]!==next[k])patch[k]=next[k];
  if(next.phonePin!==before.profile.phonePin)patch.phoneBadge=next.phonePin;
  if(JSON.stringify(medals)!==JSON.stringify(before.phoneAwards))patch.phoneMedals=medals;
  const pinChange=JSON.stringify(next.pcPins)!==JSON.stringify(before.profile.pcPins);
  const toneChange=next.tone!==before.profile.tone&&!!pairedTone();
  const changed=Object.keys(patch).length||pinChange||toneChange;
  if(changed)flushSync(()=>{
    if(Object.keys(patch).length)current.updatePreferences!(patch);
    if(pinChange)current.cabinet?.customize({pins:next.pcPins});
    if(toneChange&&next.tone)pairedTone()?.write(next.tone);
  });
  if(!changed&&request.known===digest(before)&&!request.edit&&!request.earned)return;
  await confirm();
  return read(host());
}
