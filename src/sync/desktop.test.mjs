import test from 'node:test'
import assert from 'node:assert/strict'
import {Sessions} from '../account/session.ts'
import {desktopSync,desktopStore,diagnosticExport} from './desktop.ts'
import {Replica} from './replica.ts'
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}

const identity={project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',device:'pc1',googleSub:'private'}
test('one watcher, no independent polling, old callbacks and private data never leave',async()=>{
  const sessions=new Sessions(),s=sessions.open(identity)
  let row=null,reads=0,calls=0,watches=0,old
  const store=desktopStore(sessions,s,'handle',{
    async read(){reads++;return row},
    async commit(handle,expected,operation,data){
      assert.equal(handle,'handle')
      assert.equal(expected,row?.revision??0)
      row={revision:expected+1,data}
      return {revision:row.revision,entity:'sync:replica:v1',operation}
    },
  })
  const replica=new Replica(sessions,s,store,async()=>{
    calls++
    return {status:'page',head:0,entries:[]}
  })
  const peers=[{id:'phone1',name:'Private',revoked:false}]
  const desktop=desktopSync(sessions,s,replica,{
    async list(){return {deviceName:'PC',peers}},
    async revoke(){peers[0].revoked=true},
  },(mode,notify)=>{old=notify;watches++;return ()=>watches--})
  await replica.commit(pilot.operations.subject)
  assert.equal(await desktop.open(),'stopped')
  assert.equal(calls,0)
  await desktop.select({kind:'cloud'})
  await desktop.open('foreground')
  assert.equal(watches,1)
  const stale=old
  await desktop.select({kind:'peer',peerId:'phone1',pairId:'pair1'})
  const n=reads
  stale()
  assert.equal(reads,n)
  assert.equal((await desktop.account.status(s)).mode,'paired')
  await desktop.account.revoke(s,'phone1')
  assert.equal(watches,0)
  assert.equal((await desktop.account.status(s)).mode,'local')
  const exportText=JSON.stringify(await diagnosticExport(replica,'CANARY'))
  for (const word of ['CANARY','ownerA','pilot1','phone1','Private','subject','handle']) assert.ok(!exportText.includes(word))
  await sessions.leave(s,{stopJobs(){},clearViews(){},flush(){},close(){}})
  sessions.open({...identity,uid:'ownerB'})
  await assert.rejects(store.read())
  await assert.rejects(desktop.account.status(s))
})
