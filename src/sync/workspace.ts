import {activeIntervals,localClock,splitHours,type Interval} from '../study/intervals.ts'
import type {Session} from '../account/session.ts'
import {canonical,digest,records,type Operation} from './protocol.ts'
import type {Replica,ReplicaState} from './replica.ts'

type Edit =
  | {kind:'subject'; title:string}
  | {kind:'task'; title:string; subjectId:string}
  | {kind:'rename'; title:string}
  | {kind:'complete'; completed:boolean}
  | {kind:'delete'}
  | {kind:'schedule'; title:string; subjectId:string; date:string; wallTime:string; durationMinutes:number; zone:string}
  | {kind:'move'; date:string; wallTime:string}

function project(data:ReplicaState) {
  const types=new Map(data.journal.changes.map(op=>[op.entityId,op.entityType]))
  const rows=Array.from(records(data.journal),([id,row])=>({id,type:types.get(id),...row}))
    .filter(row=>!row.deleted)
  // Use the recorded time zone on both clients, even when travelling. A
  // concurrent timer overlap needs review before displaying a daily total.
  const origins=new Map(data.journal.changes.filter(op=>op.action==='create').map(op=>[op.entityId,op.origin]))
  const actual=new Map<string,number>()
  const spans:Interval[]=[]
  let reviewTime=false
  for(const row of rows.filter(row=>row.type==='focus')){
    const {start,end,breaks,zone,subjectId}=row.fields
    const intervals=activeIntervals({start,end,breaks,zone,subjectId,source:origins.get(row.id)==='android'?'phone':'pc'})
    if(!intervals){reviewTime=true;continue}
    const clock=localClock(zone)
    for(const span of intervals){
      spans.push(span)
      for(const part of splitHours(span,clock)){
        const key=part.day+' · '+zone
        actual.set(key,(actual.get(key)??0)+part.end-part.start)
      }
    }
  }
  spans.sort((a,b)=>a.start-b.start)
  if(spans.some((span,i)=>i>0 && spans[i-1].end>span.start)) reviewTime=true
  const active=canonical(data.mode)
  const route=data.routes.find(item=>canonical(item.route)===active)
  return {
    actual:reviewTime?null:Array.from(actual,([day,ms])=>({day,seconds:ms/1000})).sort((a,b)=>a.day.localeCompare(b.day)),
    activation:data.activation,
    mode:data.mode==='independent'?'independent':data.mode.kind,
    pending:route?.pending.length ?? 0,
    paused:route?.paused,
    subjects:rows.filter(row=>row.type==='subject'),
    tasks:rows.filter(row=>row.type==='task'),
    planner:rows.filter(row=>row.type==='planner'),
    reviews:data.reviews.filter(r=>canonical(r.route)===active),
  }
}
export type StudyView=ReturnType<typeof project>
type Target={id:string;revision:number}

// The journal is the durable source for shared rows. Do not mirror a private
// snapshot or enqueue a second write after the UI has reported success.
export function studyWorkspace(owner:Session,replica:Replica,origin:Operation['origin'],wake:()=>void) {
  async function operation(entityType:string,entityId:string,baseRevision:number,
      action:Operation['action'],changedFields:Operation['changedFields']) {
    const op:Operation={protocolVersion:1,ownerUid:owner.uid,workspaceId:owner.workspace,deviceId:owner.device,
      entityType,entityId,baseRevision,action,changedFields,origin,operationId:crypto.randomUUID(),
      createdAt:new Date().toISOString(),payloadDigest:''}
    op.payloadDigest=await digest(op)
    return op
  }
  return {
    signal:owner.signal,
    async view(){return project(await replica.snapshot())},
    async edit(activation:number,change:Edit,target?:Target) {
      let op:Operation
      if(change.kind==='schedule'){
        const {title,subjectId,date,wallTime,durationMinutes,zone}=change
        op=await operation('planner',crypto.randomUUID(),0,'create',{title:title.trim(),subjectId,date,wallTime,
          durationMinutes,zone,taskId:null,seriesId:null,originalDate:null,recurrence:'none',exceptionIds:[]})
      } else if(change.kind==='subject' || change.kind==='task') {
        const fields=change.kind==='subject'?{title:change.title.trim()}:
          {title:change.title.trim(),subjectId:change.subjectId,completed:false}
        op=await operation(change.kind,crypto.randomUUID(),0,'create',fields)
      } else {
        if(!target) throw Error('Choose a record')
        const type=change.kind==='move'?'planner':'task'
        const fields=change.kind==='move'?{date:change.date,wallTime:change.wallTime}:
          change.kind==='rename'?{title:change.title.trim()}:
          change.kind==='complete'?{completed:change.completed}:{}
        op=await operation(type,target.id,target.revision,change.kind==='delete'?'delete':'edit',fields)
      }
      const result=await replica.commit(op,activation)
      if(result.status!=='committed') throw Error('Change rejected: '+result.status)
      wake()
      return op.entityId
    },
    async resolve(activation:number,id:string,decision:'mine'|'other'){
      const state=await replica.snapshot()
      const review=project(state).reviews.find(r=>r.id===id)
      if(!review || review.drafts[0].entityType!=='task' || !review.other) throw Error('Review changed')
      let op:Operation|undefined
      if(decision==='mine'){
        if(!review.mine || review.other.deleted) throw Error('Cannot overwrite deletion')
        const {title,subjectId,completed}=review.mine.fields
        op=await operation('task',review.entityId,review.other.revision,review.mine.deleted?'delete':'edit',
          review.mine.deleted?{}:{title,subjectId,completed})
      }
      if(await replica.resolve(id,decision,op,activation)!=='resolved') throw Error('Review changed')
      wake()
    },
  }
}
