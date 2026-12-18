// Isolated, single-student development workspace. Never open a legacy profile.
import {Sessions} from '../../src/account/session.ts'
import {Replica} from '../../src/sync/replica.ts'
import {digest,records} from '../../src/sync/protocol.ts'
import {activeIntervals,localClock,splitHours} from '../../src/study/intervals.ts'
import {newLanPeerState,transactionalLanPeerStore} from '../../src/sync/lan/index.ts'
import {studyWorkspace} from '../../src/sync/workspace.ts'

export const scope=Object.freeze({project:'demo-studyflow',uid:'studentC',workspace:'journey1'})
export const devices={windows:'pc1',android:'phone1'}
export function requirePilot(ok){if(!ok)throw Error('Pilot operation rejected')}
const iso=ms=>new Date(ms).toISOString()

// Partition the real active spans at every boundary. Never infer pauses, and
// never expose an unsettled run to an award rule. Original runs remain intact.
export function evidence(journal){
  const runs=[],daily={},review=[],settled=[]
  const rows=records(journal)
  for(const op of journal.changes){
    if(op.action!=='create'||op.entityType!=='focus')continue
    const row=rows.get(op.entityId)
    if(row.deleted)continue
    const {zone,subjectId,start,end,breaks}=row.fields
    const spans=activeIntervals({zone,start,end,breaks,subjectId,source:op.origin==='windows'?'pc':'phone'})
    requirePilot(spans)
    runs.push({id:op.entityId,revision:row.revision,source:op.origin,subjectId,zone,spans,accepted:[],disputed:[]})
  }
  const points=[...new Set(runs.flatMap(r=>r.spans.flatMap(s=>[s.start,s.end])))].sort((a,b)=>a-b)
  for(let i=1;i<points.length;i++){
    const start=points[i-1],end=points[i]
    const group=runs.filter(r=>r.spans.some(s=>s.start<=start&&s.end>=end))
    if(group.length>1)review.push({start,end,ids:group.map(r=>r.id)})
    for(const run of group){
      if(group.length>1){run.disputed.push({start,end});continue}
      run.accepted.push({start,end})
      for(const part of splitHours({start,end},localClock(run.zone))){
        const key=part.day+' '+run.zone
        daily[key]=(daily[key]??0)+(part.end-part.start)/1000
      }
    }
  }
  for(const r of runs)if(!r.disputed.length)settled.push(r)
  return {runs,daily,review,settled}
}

export function openStudy(platform,port,{now=Date.now,wait}={}){
  const sessions=new Sessions()
  const owner=sessions.open({...scope,device:devices[platform],googleSub:'synthetic'},false,true)
  const check=()=>{sessions.check(owner);port.check()}
  function slot(name){
    return {
      async read(){check();const row=await port.read(name);check();return row},
      async save(expected,nonce,value){
        check()
        const revision=await port.save(name,expected,nonce,value)
        check()
        requirePilot(revision===expected+1)
        return revision
      }
    }
  }
  const store=slot('replica')
  async function change(name,update){
    const s=slot(name),row=await s.read()
    const {next,result}=update(row?.data)
    if(next!==undefined)await s.save(row?.revision??0,crypto.randomUUID(),next)
    return result
  }
  const peers=transactionalLanPeerStore({run:edit=>change('peers',old=>edit(old??newLanPeerState()))})
  let exchange,channel
  const replica=new Replica(sessions,owner,store,async(route,req,signal)=>{
    check()
    requirePilot(channel && route.pairId===channel.pairId && route.peerId===channel.peer.deviceId)
    channel.check()
    return exchange(route,req,signal)
  },{now,wait})
  const view=studyWorkspace(owner,replica,platform,()=>{})
  async function attach(link,transport){
    check()
    link.check()
    requirePilot(link.peer.deviceId===(platform==='windows'?devices.android:devices.windows))
    const route={kind:'peer',peerId:link.peer.deviceId,pairId:link.pairId}
    const prior=(await replica.snapshot()).mode
    requirePilot(prior==='independent'||prior.pairId===link.pairId)
    await replica.setMode(route)
    channel=link
    exchange=transport
  }
  async function commit(entityType,entityId,changedFields,baseRevision=0,opId=crypto.randomUUID()){
    const op={protocolVersion:1,ownerUid:owner.uid,workspaceId:owner.workspace,deviceId:owner.device,
      operationId:opId,entityType,entityId,baseRevision,action:baseRevision?'edit':'create',changedFields,
      origin:platform,createdAt:iso(now()),payloadDigest:''}
    op.payloadDigest=await digest(op)
    const result=await replica.commit(op)
    requirePilot(result.status==='committed')
  }
  // A resumable, deterministic subject/task/block graph for the first journey.
  async function capture(date=localClock('Asia/Colombo')(now()).slice(0,10)){
    const plans=[
      ['subject','physics',{title:'Physics'}],
      ['task','motion',{title:'Mechanics exercise',subjectId:'physics',completed:false}],
      ['planner','block',{title:'Motion',subjectId:'physics',taskId:'motion',date,wallTime:'23:50',
        zone:'Asia/Colombo',durationMinutes:90,seriesId:null,originalDate:null,recurrence:'none',exceptionIds:[]}]
    ]
    for(const [kind,id,fields] of plans){
      if(!records((await replica.snapshot()).journal).has(id))await commit(kind,id,fields,0,'create_'+id)
    }
  }
  // Persist a finishing intent before the operation. A crash between the
  // replica CAS and timer cleanup reuses the exact original bytes.
  async function recover(){
    const row=await slot('timer').read()
    const intent=row?.data?.intent
    if(!intent)return
    requirePilot((await replica.commit(intent)).status==='committed')
    await slot('timer').save(row.revision,crypto.randomUUID(),{finished:intent.entityId})
  }
  async function timer(action){
    await recover()
    const {wall,elapsed,boot}=await port.clock()
    requirePilot(Number.isSafeInteger(wall)&&Number.isSafeInteger(elapsed)&&Number.isSafeInteger(boot))
    const row=await slot('timer').read()
    const run=row?.data
    let next
    if(action==='start'){
      requirePilot(!run?.id && records((await replica.snapshot()).journal).has('block'))
      next={id:crypto.randomUUID(),wall,elapsed,boot,breaks:[],last:wall}
    }else{
      requirePilot(run?.id && boot===run.boot && elapsed>=run.elapsed)
      const at=run.wall+elapsed-run.elapsed
      requirePilot(at>=run.last && Math.abs(wall-at)<5000)
      next={...run,last:at}
      if(action==='pause'){requirePilot(!run.paused);next.paused=at}
      else if(action==='resume'){
        requirePilot(run.paused && at>run.paused)
        next.breaks.push({start:iso(run.paused),end:iso(at)})
        delete next.paused
      }else{
        requirePilot(action==='finish')
        const end=run.paused??at
        const fields={subjectId:'physics',source:'timer',start:iso(run.wall),end:iso(end),breaks:run.breaks,zone:'Asia/Colombo'}
        requirePilot(activeIntervals({...fields,source:platform==='windows'?'pc':'phone'},now()) && fields.breaks.length<=100)
        const op={protocolVersion:1,ownerUid:owner.uid,workspaceId:owner.workspace,deviceId:owner.device,
          operationId:'finish_'+run.id,entityType:'focus',entityId:run.id,baseRevision:0,action:'create',
          changedFields:fields,origin:platform,createdAt:iso(wall),payloadDigest:''}
        op.payloadDigest=await digest(op)
        next={intent:op}
      }
    }
    await slot('timer').save(row?.revision??0,crypto.randomUUID(),next)
    if(next.intent)await recover()
  }
  async function share(){
    const data=await replica.snapshot()
    requirePilot(data.mode!=='independent')
    requirePilot(!data.reviews.length)
    return replica.share(data.mode,data.local.filter(l=>data.journal.changes.some(o=>
      o.operationId===l.operation.operationId)).map(l=>l.operation.operationId))
  }
  async function sync(){
    await recover()
    const result=await replica.sync('reconnect')
    const state=await view.view()
    const full=await replica.snapshot()
    const log=full.pairJournals?.find(r=>r.data.pairId===full.mode.pairId)
    const route=full.routes.find(r=>r.route.pairId===full.mode.pairId)
    if(result==='synced'&&!state.pending&&!state.reviews.length&&!state.paused&&
      (!log||log.data.entries.length===route.cursor)&&route.entries.length===full.journal.changes.length){
      channel.check()
      await change('confirmation',()=>({next:{at:now(),pairId:channel.pairId}}))
    }
    return result
  }
  async function status(){
    await recover()
    const data=await replica.snapshot(), route=data.routes.find(r=>r.route.pairId===data.mode.pairId)
    const task=records(data.journal).get('motion')
    const facts=evidence(data.journal)
    const confirmed=(await slot('confirmation').read())?.data
    let online=false
    try{channel.check();online=true}catch{}
    const reviews=data.reviews.map(r=>({id:r.id,mine:r.mine?.fields.title,other:r.other?.fields.title}))
    const lastConfirmed=route&&confirmed?.pairId===route.route.pairId?confirmed.at:null
    const pending=route?.pending.length??0
    // The authoritative host pair log may be ahead of the UI between pulls.
    const acceptedHead=data.pairJournals?.find(r=>r.data.pairId===route?.route.pairId)?.data.entries.length
    const settled=online&&lastConfirmed&&(acceptedHead===undefined||acceptedHead===route.cursor)&&!pending&&!reviews.length&&!route?.paused&&
      route.entries.length===data.journal.changes.length&&route.entries.every(e=>
        data.journal.changes.some(op=>op.payloadDigest===e.operation.payloadDigest))
    const unshared=data.local.filter(l=>!route?.pending.includes(l.operation.operationId)&&
      !route?.acks.some(a=>a.operationId===l.operation.operationId)&&data.journal.changes.some(o=>o.operationId===l.operation.operationId)).length
    return {online,pending,unshared,reviews,lastConfirmed,paused:route?.paused,mode:route?'linked':'independent',
      task:task&&!task.deleted?{...task.fields,revision:task.revision}:null,
      // Fixture M1 links only to task motion. No additional milestone write.
      milestones:task?.fields.completed&&!task.deleted?[{id:'M1',taskId:'motion',completed:true}]:[],
      timer:(await slot('timer').read())?.data,planned:records(data.journal).get('block')?.fields.durationMinutes,
      daily:facts.daily,overlaps:facts.review,accepted:facts.runs.map(r=>({id:r.id,spans:r.accepted})),
      evidence:settled?facts.settled:[]}
  }
  async function receipt(grant_key,event){
    requirePilot(typeof grant_key==='string'&&grant_key.trim()&&grant_key.length<=512&&['presented','dismissed'].includes(event))
    return change('delivery', (rows=[])=>{
      const key=JSON.stringify([owner.project,owner.uid,owner.workspace,grant_key])
      if(rows.some(r=>r.key===key&&(r.event===event||r.event==='dismissed')))return {result:false}
      return {next:[...rows,{key,event,at:now()}],result:true}
    })
  }
  async function edit(title,revision){
    const row=records((await replica.snapshot()).journal).get('motion')
    requirePilot(row&&!row.deleted&&row.revision===revision)
    if(title===null && row.fields.completed)return
    await commit('task','motion',title===null?{completed:true}:{title},revision)
  }
  async function resolve(id,decision){
    requirePilot(['mine','other'].includes(decision))
    await view.resolve((await view.view()).activation,id,decision)
  }
  async function close(){
    await sessions.leave(owner,{stopJobs:async()=>channel?.close(),clearViews:async()=>{},flush:async()=>{},close:async()=>port.close()})
  }
  return {owner,store,peers,replica,attach,capture,timer,status,share,edit,resolve,sync,receipt,close}
}
