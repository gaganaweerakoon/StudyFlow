import {validateFiles} from './files';
import {pcImportChoice} from '../../companion/protocol';
import {sha256Utf8Sync} from '../../domain/canonicalJson';
import {canonical,index,summary,type Index} from '../../companion/reconciliation';
import {decodePhone,encodePhone} from './projection';
import {backup,copies,type workspace} from './storage';
import type {Client,Plan} from './client';
import {schema,type Data} from './model';
import {hasSyncHistory} from './journal';

type Store=Awaited<ReturnType<typeof workspace>>;
type Reply=Awaited<ReturnType<Client['send']>>;

function reviewMatches(actual:object|null,expected:object|null){
  if(!actual||!expected)return actual===expected;
  // Older v2 peers displayed the size and MIME type but no content digest.
  if(!('assets' in actual)||!Array.isArray(actual.assets)||!('assets' in expected)||!Array.isArray(expected.assets))
    return canonical(actual)===canonical(expected);
  const expectedAssets=expected.assets;
  return canonical({...actual,assets:actual.assets.map((asset,i)=>{
    if(expectedAssets[i]?.contentSha256!==undefined)return asset;
    const {contentSha256,...legacy}=asset;
    return legacy;
  })})===canonical(expected);
}

function checkApprovedRows(before:Index,after:Index,plan:Plan,choices:Extract<Reply,{action:'prepare'}>['choices']){
  const rows=new Map(plan.rows.map(row=>[row.id,row]));
  const retained=new Map<string,NonNullable<Index[string]>>();
  const approved=new Set<string>();
  for(const [id,choice] of Object.entries(choices)){
    const row=rows.get(id);
    if(!row||row.id!==row.key||!row.options.includes(choice)||row.kind==='unsupported')throw Error('Invalid approval.');
    const prior=before[row.key],next=after[row.key];
    const actual=summary(next);
    if(choice==='phone'&&canonical(prior)!==canonical(next))throw Error('Approved phone record changed.');
    if((choice==='pc'||choice==='both')&&!reviewMatches(actual,row.pc))throw Error('Approved Windows record changed.');
    if(choice==='merge'){
      if(!actual||!row.phone||!row.pc)throw Error('Invalid approved merge.');
      const merged=Object.fromEntries(Object.entries(actual));
      const fields=new Set([...Object.keys(merged),...Object.keys(row.phone),...Object.keys(row.pc)]);
      for(const field of fields){
        const value=Object.hasOwn(merged,field)?{[field]:merged[field]}:{};
        const from=(side:NonNullable<typeof row.pc>)=>Object.hasOwn(side,field)?{[field]:side[field]}:{};
        if(!reviewMatches(value,from(row.phone))&&!reviewMatches(value,from(row.pc)))throw Error('Approved merge contains a new value.');
      }
    }
    if(choice==='both'){
      if(!prior||!row.pc)throw Error('Invalid retained phone copy.');
      retained.set(row.key,prior);
    }
    approved.add(row.key);
  }
  for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
    if(approved.has(key)||canonical(before[key])===canonical(after[key]))continue;
    const added=after[key];
    const original=added&&!before[key]&&[...retained].find(([oldKey,row])=>
      oldKey.split('/')[0]===key.split('/')[0]&&canonical({...row,id:added.id})===canonical(added));
    if(!original)throw Error('Deferred record changed.');
    retained.delete(original[0]);
  }
  if(retained.size)throw Error('Missing retained phone copy.');
}

export async function prepare(store:Store,source:Data,reply:Extract<Reply,{action:'prepare'}>,
  live:boolean,check:()=>void,plan?:Plan, progress?:(step:number)=>void){
  // Editors construct fields in UI order. Compare the same validated shape
  // as IndexedDB and the decoded peer, including File versus Blob wrappers.
  source=schema.parse(source);
  const {phoneRev:rev,tx,pc,raw,choices,planId,reviewed}=reply;
  const state=store.journal();
  if(!state.peer||state.pc!==pc||state.rev!==rev||state.receipt||state.baseline===tx)
    throw Error('Refresh the phone before preparing changes.');
  const next=decodePhone(raw);
  await validateFiles(next.notes);
  const before=reply.pcImport?{}:index(await encodePhone(source));
  const after=index(raw);
  if(reply.pcImport){
    if(!reviewed||!plan?.pcImport||plan.id!==planId||plan.phoneRev!==rev||plan.pcRev!==reply.pcRev||
      hasSyncHistory(state)||reply.baseline!==null||state.stage||Object.keys(choices).length!==1||
      choices[pcImportChoice]!=='pc'||sha256Utf8Sync(raw)!==plan.pcImport.digest)
      throw Error('The Windows import no longer matches its confirmation. Review again.');

  }else if(plan?.pcImport){
    throw Error('An initial Windows import must match its explicit confirmation.');
  }else if(reviewed){
    if(reply.autoPlan){
      if (!state.baseline || state.baseline !== reply.baseline || (!live && !reply.reconnectSafe))
        throw Error('Live update needs a current baseline.');
      plan=reply.autoPlan;
      const edited=new Set(state.pending.map(op=>op.key));
      for(const row of plan.rows){
        const side=choices[row.id];
        if(!side)continue;
        const source=row.kind==='delete'?(row.pc?'phone':'pc'):row.source;
        if(side!==source || side==='both' || row.kind==='unsupported' ||
          (reply.reconnectSafe && side!=='pc') ||
          (side==='pc' && edited.has(row.key)) ||
          !reviewMatches(summary(before[row.key]),row.phone))
          throw Error('The automatic update no longer matches this device.');
      }
    }
    if(!plan||plan.id!==planId||plan.phoneRev!==rev||plan.pcRev!==reply.pcRev)
      throw Error('Approval does not match the current review.');
    checkApprovedRows(before,after,plan,choices);
  }else{
    const reconnect = reply.reconnectSafe === true && !!state.baseline
      && reply.baseline === state.baseline;
    const localEdits = reconnect ? new Set(state.pending.map(op=>op.key)) : undefined;
    for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
      const prior=before[key],value=after[key];
      if(canonical(prior)===canonical(value))continue;
      if((!live || reply.reconnectSafe) && (!reconnect || choices[key]!=='pc' || localEdits?.has(key)))
        throw Error('Review required after reconnect.');
      if(!value||key.startsWith('exceptions/'))throw Error('Review required for removals.');
      if(canonical(prior?.handoff)!==canonical(value.handoff))throw Error('Review timer transfers first.');
      if(canonical(prior?.assets??[])!==canonical(value.assets??[]))throw Error('Review attachment changes first.');
      if(!Object.hasOwn(choices,key)||choices[key]==='phone'||choices[key]==='both')throw Error('Unapproved live record change.');
    }
  }
  if(!reply.pcImport&&source.timer&&next.logs.some(row=>row.id===source.timer?.id))throw Error('Finish the current timer first.');
  progress?.(2);
  const selected=Object.keys(choices);
  if(reviewed){
    if(!selected.length)throw Error('No approved changes.');
    const time=await copies.add(source);
    const copy=await copies.read(time);
    if(await backup(copy)!==await backup(source))throw Error('Recovery copy verification failed.');
  }
  check();
  progress?.(3);
  const peer=state.peer;
  await store.transition(rev,j=>{
    check();
    if(j.stage&&j.stage.tx!==tx)throw Error('Resolve the previous transfer first.');
    j.stage={tx,pc,raw,rev,peer,selected,choices,planId,...(reply.pcImport?{pcImport:true as const}:{})};
  });
}

export async function applyCommit(store:Store,reply:Extract<Reply,{action:'commit'}>,check:()=>void){
  return store.transition(reply.phoneRev,(j,current)=>{
    check();
    const stage=j.stage;
    if(!stage||stage.tx!==reply.tx||stage.rev!==j.rev||stage.pc!==reply.pc||
       stage.peer!==j.peer||stage.raw!==reply.raw)throw Error('Unmatched Windows commit. Recovery required.');
    const records=decodePhone(stage.raw);
    if(stage.pcImport){
      if(hasSyncHistory(j))throw Error('An existing history cannot be replaced by first import.');
      // Preserve any later operations. The exact older workspace is backed up,
      // and its pending edits must never be recreated on the PC.
      j.pending=j.pending.filter(op=>op.rev>stage.rev);
    }
    j.rev++;
    j.receiptRev=j.rev;
    j.receipt=j.baseline=stage.tx;
    j.hadBaseline=true;
    j.applied=stage.selected;
    delete j.stage;
    return {...current,...records,...(stage.pcImport?{timer:null,draft:null,lanClaims:[]}:{}),lan:{peer:stage.peer,at:Date.now(),phone:{},pc:{}}};
  });
}
export async function acknowledge(store:Store,tx:string,check=()=>{}){
  const state=store.journal();
  await store.transition(state.rev,j=>{
    check();
    if(j.receipt!==tx||j.baseline!==tx)throw Error('Stale receipt.');
    const applied=new Set(j.applied);
    j.pending=j.pending.filter(op=>op.rev>=(j.receiptRev??j.rev)||!applied.has(op.key));
    delete j.receipt;
    delete j.receiptRev;
    delete j.applied;
  });
}

// A verified hello can find the phone's committed receipt missing on a
// restored PC. Preserve pending operations and pair identity. The next hello
// must start without an ancestor, so old tombstones cannot authorize removal.
export async function recoverMissingReceipt(store:Store,rev:number,receipt:string,check:()=>void){
  await store.transition(rev,j=>{
    check();
    if(j.receipt!==receipt||j.baseline!==receipt)throw Error('Stale recovery.');
    delete j.stage;
    delete j.receipt;
    delete j.receiptRev;
    delete j.applied;
    delete j.baseline;
    j.hadBaseline=true;
    j.resetRev=j.rev;
  });
}

// Only a full snapshot returning live can establish that every pending key
// at this revision already matches. A heartbeat alone cannot compact it.
export async function confirmMatchingSnapshot(store:Store,rev:number,baseline:string,check:()=>void){
  if(!store.journal().pending.length)return;
  await store.transition(rev,j=>{
    check();
    if(j.baseline!==baseline||j.stage||j.receipt)throw Error('Snapshot changed during confirmation.');
    j.pending=j.pending.filter(op=>op.rev>rev);
  });
}
