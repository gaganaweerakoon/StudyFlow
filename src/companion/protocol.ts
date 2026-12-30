// Workspace protocol inside the authenticated workspace_put/get channel.
// No platform imports. IDs are opaque and never authorize a native request.
export const capabilities = ['review', 'receipts', 'tombstones'];
export const progressCapability='personal-progress-v1';
export const safeReconnect = 'safe-reconnect-v1';
export const pcInitial = 'pc-initial-import-v1';
export const pcImportChoice = 'initial/windows';
export const limits = { packet: 48 * 1024 ** 2, chunk: 256 * 1024, heartbeat: 500, silence: 3000 };
export type State = 'offline' | 'connecting' | 'catching-up' | 'awaiting-review' |
  'live' | 'paused' | 'interrupted' | 'revoked';
export type Choice = 'pc' | 'phone' | 'merge' | 'both';
export type Choices = Record<string, Choice>;
export type Row = { id: string; key: string; kind: 'add'|'edit'|'move'|'delete'|'conflict'|'unsupported';
  pc: object|null; phone: object|null; options: Choice[]; source?: Choice; reason?: string };
export type Plan = { id:string; pcRev:number; phoneRev:number; initial?:boolean;
  pcImport?:{digest:string;counts:Record<string,number>;existingMissingLinks?:number}; rows:Row[] };
type Header = { focus?: import('./liveFocus').FocusMessage; v:2; requestId:string; phone:string; seq:number; phoneRev:number; baseline:string|null };
export type Request = Header & { progress?:import('./progress').ProgressRequest; pc:string|null; session:string|null } & (
  {action:'hello'; capabilities:string[]; receipt?:string; history?:true} |
  {action:'poll'} | {action:'snapshot'; raw:string; deleted:string[]; pending?:string[]} |
  {action:'decide'; planId:string; pcRev:number; choices:Choices} |
  {action:'ready'|'ack'|'cancel'; tx:string});
export type Result = {progress?:import('./progress').Progress;focus?: import('./liveFocus').FocusMessage} & ({action:'snapshot';assets?:string[];recovery?:true}|{action:'live'|'pending'} | {action:'review'; plan:Plan} |
  {action:'prepare'; tx:string; raw:string; reviewed:boolean; planId:string; choices:Choices; reconnectSafe?:true; pcImport?:true} |
  {action:'commit'; tx:string; raw:string} | {action:'error'; error:string});
export type Reply = Header & { pc:string; session:string; pcRev:number; capabilities:string[] } & Result;

function id(x:unknown): x is string {
  return typeof x==='string' && x.length>0 && x.length<=256;
}
function revision(x:unknown) { return Number.isSafeInteger(x) && Number(x)>=0; }
function supported(x:unknown) {
  return Array.isArray(x) && capabilities.every(c=>x.includes(c));
}
export function request(value:unknown):Request {
  const m=value as Request;
  if(m?.v!==2 || !id(m.requestId) || !id(m.phone) || !revision(m.phoneRev) ||
    !revision(m.seq) || !(m.baseline===null || id(m.baseline))) throw Error('Incompatible sync request');
  if(m.action==='hello'){
    if(m.seq!==0 || m.session!==null || !(m.pc===null || id(m.pc)) ||
       !supported(m.capabilities) || (m.receipt!==undefined && !id(m.receipt)) ||
       (m.history!==undefined && m.history!==true)) throw Error('Incompatible hello');
  } else {
    if(!id(m.session)||!id(m.pc)||!m.seq)throw Error('Missing session');
    switch(m.action){
      case 'poll': break;
      case 'snapshot':
        if(typeof m.raw!=='string'||!Array.isArray(m.deleted)||!m.deleted.every(k=>typeof k==='string')||
          (m.pending!==undefined&&(!Array.isArray(m.pending)||!m.pending.every(k=>typeof k==='string'))))
          throw Error('Invalid snapshot');
        break;
      case 'decide':
        if(!id(m.planId)||!revision(m.pcRev)||!m.choices||Array.isArray(m.choices)||typeof m.choices!=='object')throw Error('Invalid decision');
        break;
      case 'ready': case 'ack': case 'cancel':
        if(!id(m.tx))throw Error('Missing transaction');
        break;
      default: throw Error('Unknown sync action');
    }
  }
  return m;
}
export function checkReply(q:Request,value:unknown):Reply {
  const r=value as Reply;
  if(r?.v!==2 || !supported(r.capabilities) || !id(r.session) || !id(r.pc) ||
     (q.pc!==null && q.pc!==r.pc) || (q.session!==null && q.session!==r.session) ||
     q.requestId!==r.requestId || q.seq!==r.seq || q.phone!==r.phone ||
     q.phoneRev!==r.phoneRev || !revision(r.pcRev) || !(r.baseline===null || id(r.baseline)))
    throw Error('Incompatible or stale reply');
  switch(r.action){
    case 'error': throw Error(r.error);
    case 'commit':
      if(!id(r.tx) || typeof r.raw!=='string' || !(q.action==='hello'||(q.action==='ready'&&q.tx===r.tx)))throw Error('Unexpected commit');
      break;
    case 'prepare':
      if(!id(r.tx)||typeof r.raw!=='string'||typeof r.reviewed!=='boolean'||!id(r.planId)||!r.choices)throw Error('Invalid prepare');
      break;
    case 'review':
      if(!id(r.plan?.id)||!Array.isArray(r.plan.rows)||r.plan.pcRev!==r.pcRev||r.plan.phoneRev!==r.phoneRev)throw Error('Stale review');
      break;
    case 'snapshot': case 'live': case 'pending': break;
    default: throw Error('Unknown sync response');
  }
  return r;
}
export function validateDecision(plan:Plan, q:Extract<Request,{action:'decide'}>){
  if(plan.id!==q.planId || plan.pcRev!==q.pcRev || plan.phoneRev!==q.phoneRev)throw Error('Stale review');
  const entries=Object.entries(q.choices);
  if(plan.pcImport){
    if(entries.length!==1||entries[0][0]!==pcImportChoice||entries[0][1]!=='pc')
      throw Error('Confirm the Windows workspace import on Android.');
    return;
  }
  const options=new Map(plan.rows.map(row=>[row.id,row.options]));
  if(!entries.length||entries.some(([key,choice])=>!options.get(key)?.includes(choice)))throw Error('Invalid selection');
}
export function continuous(last:number, now:number){
  return now>=last && now-last<limits.silence;
}
