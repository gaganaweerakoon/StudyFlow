import {categories} from '../../companion/records';
import {canonical} from '../../companion/reconciliation';
import type {Data} from './model';

export interface Stage {
  tx:string; raw:string; rev:number; peer:string; pc:string; selected:string[]; choices:Record<string,string>; planId:string; pcImport?:true;
}
export interface Journal {
  phone:string;
  rev:number;
  peer?:string;
  pc?:string;
  baseline?:string;
  resetRev?:number;
  hadBaseline?:true;
  stage?:Stage;
  receipt?:string;
  receiptRev?:number;
  applied?:string[];
  pending:{id:string;key:string;deleted:boolean;rev:number}[];
}
// Older versions persisted resetRev after receipt recovery but did not retain
// its cause. Treat those ambiguous histories conservatively as recovery.
export function hasSyncHistory(journal:Journal) {
  return !!(journal.hadBaseline||journal.baseline||journal.receipt||journal.resetRev!==undefined);
}
// Only a new, confirmed native pairing identity can start a new import.
// A lost receipt or a restored database on the same pairing stays in recovery.
export function startNewPair(j:Journal) {
  delete j.pc; delete j.peer; delete j.stage; delete j.baseline;
  delete j.receipt; delete j.applied; delete j.receiptRev;
  delete j.hadBaseline; delete j.resetRev;
}
export function freshJournal():Journal {
  return {phone:crypto.randomUUID(),rev:0,pending:[]};
}

async function equal(a:unknown,b:unknown){
  if(a===b)return true;
  if(canonical(a)!==canonical(b))return false;
  if(!a || !b || typeof a!=='object'||typeof b!=='object'||!('assets' in a)||!('assets' in b))return true;
  const left=a.assets as {file:Blob}[],right=b.assets as {file:Blob}[];
  for(let i=0;i<left.length;i++){
    const x=left[i].file,y=right[i].file;
    if(x===y)continue;
    if(x.type!==y.type||x.size!==y.size)return false;
    const bytes=new Uint8Array(await x.arrayBuffer()),other=new Uint8Array(await y.arrayBuffer());
    if(!bytes.every((v,j)=>other[j]===v))return false;
  }
  return true;
}
export async function recordChanges(journal:Journal,before:Data,after:Data,restore=false){
  const next=structuredClone(journal);
  if(restore){
    // Keep old operations for recovery, but never send old tombstones into a new history.
    if(next.baseline||next.receipt)next.hadBaseline=true;
    next.baseline=undefined;
    delete next.stage;
    delete next.receipt;
    delete next.receiptRev;
    delete next.applied;
    next.rev++;
  }
  const entries:Journal['pending']=[];
  for(const category of categories){
    const prior=new Map(before[category].map(row=>[row.id,row] as const));
    for(const row of after[category]){
      if(!await equal(prior.get(row.id),row))
        entries.push({id:crypto.randomUUID(),key:category+'/'+row.id,deleted:false,rev:next.rev+1});
      prior.delete(row.id);
    }
    for(const id of prior.keys())entries.push({id:crypto.randomUUID(),key:category+'/'+id,deleted:true,rev:next.rev+1});
  }
  const extras=(data:Data)=>new Map<string,number>([
    ...Object.entries(data.reviews).map(([date,count])=>['reviews/'+date,count] as const),
    ...(data.removedOccurrences??[]).map(id=>['exceptions/'+id,1] as const),
  ]);
  const previous=extras(before),current=extras(after);
  for(const key of new Set([...previous.keys(),...current.keys()])){
    if(previous.get(key)!==current.get(key))
      entries.push({id:crypto.randomUUID(),key,deleted:!current.has(key),rev:next.rev+1});
  }
  if(entries.length){
    next.rev++;
    next.pending=next.pending.concat(entries);
  }
  if(restore){
    next.resetRev=next.rev;
  }
  return next;
}
export function deletions(journal:Journal){
  if(!journal.baseline)return [];
  const last=new Map(journal.pending.filter(op=>op.rev>(journal.resetRev??-1)).map(op=>[op.key,op.deleted]));
  return [...last].filter(([,deleted])=>deleted).map(([key])=>key);
}
