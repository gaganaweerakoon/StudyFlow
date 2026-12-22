import {validateFiles} from './files';
import {categories} from '../../companion/records';
import {decodePhone,encodePhone,project} from './projection';
import {backup,copies,type workspace} from './storage';
import type {Client} from './client';
import type {Data} from './model';

type Store=Awaited<ReturnType<typeof workspace>>;
type Reply=Awaited<ReturnType<Client['send']>>;
export async function prepare(store:Store,source:Data,reply:Extract<Reply,{action:'prepare'}>,
  live:boolean,check:()=>void){
  const {phoneRev:rev,tx,pc,raw,choices,planId,reviewed}=reply;
  const state=store.journal();
  if(!state.peer||state.pc!==pc||state.rev!==rev||state.receipt||state.baseline===tx)
    throw Error('Refresh the phone before preparing changes.');
  const next=decodePhone(raw);
  await validateFiles(next.notes);
  if(!reviewed){
    for(const log of next.logs){
      const prior=source.logs.find(row=>row.id===log.id);
      if(JSON.stringify(prior?.handoff)!==JSON.stringify(log.handoff))
        throw Error('Review timer transfers first.');
    }
    const prior=JSON.parse(await encodePhone(source)).notes;
    const assets=(rows:typeof prior)=>rows.filter((n:Data['notes'][number])=>n.assets.length)
      .map((n:Data['notes'][number])=>[n.id,n.assets]).sort(([a]:string[],[b]:string[])=>a.localeCompare(b));
    if(JSON.stringify(assets(prior))!==JSON.stringify(assets(JSON.parse(raw).notes)))
      throw Error('Review attachment changes first.');
  }
  if(source.timer&&next.logs.some(row=>row.id===source.timer?.id))throw Error('Finish the current timer first.');
  const selected=Object.keys(choices);
  if(reviewed){
    if(!selected.length)throw Error('No approved changes.');
    const time=await copies.add(source);
    const copy=await copies.read(time);
    if(await backup(copy)!==await backup(source))throw Error('Recovery copy verification failed.');
  }else{
    const before=project(source);
    if(!live && await encodePhone(source)!==await encodePhone({...source,...next}))
      throw Error('Review required after reconnect.');
    for(const category of categories){
      const ids=new Set(next[category].map(row=>row.id));
      if(before[category].some(row=>!ids.has(row.id)))throw Error('Review required for deletions.');
    }
  }
  check();
  const peer=state.peer;
  await store.transition(rev,j=>{
    check();
    if(j.stage&&j.stage.tx!==tx)throw Error('Resolve the previous transfer first.');
    j.stage={tx,pc,raw,rev,peer,selected,choices,planId};
  });
}

export async function applyCommit(store:Store,reply:Extract<Reply,{action:'commit'}>,check:()=>void){
  return store.transition(reply.phoneRev,(j,current)=>{
    check();
    const stage=j.stage;
    if(!stage||stage.tx!==reply.tx||stage.rev!==j.rev||stage.pc!==reply.pc||
       stage.peer!==j.peer||stage.raw!==reply.raw)throw Error('Unmatched Windows commit. Recovery required.');
    const records=decodePhone(stage.raw);
    j.rev++;
    j.receiptRev=j.rev;
    j.receipt=j.baseline=stage.tx;
    j.applied=stage.selected;
    delete j.stage;
    return {...current,...records,lan:{peer:stage.peer,at:Date.now(),phone:{},pc:{}}};
  });
}
export async function acknowledge(store:Store,tx:string){
  const state=store.journal();
  await store.transition(state.rev,j=>{
    if(j.receipt!==tx||j.baseline!==tx)throw Error('Stale receipt.');
    const applied=new Set(j.applied);
    j.pending=j.pending.filter(op=>op.rev>=(j.receiptRev??j.rev)||!applied.has(op.key));
    delete j.receipt;
    delete j.receiptRev;
    delete j.applied;
  });
}
