import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPairSync,sign} from 'node:crypto'
import fixture from '../../docs/parallel/E/a10.json' with {type:'json'}
import {Sessions} from '../../src/account/session.ts'
import {bindFocusInbox} from '../../src/desktop/focusInbox.ts'
import {bindFocusArrival,focusArrivalDigest} from './arrival.mjs'
import {guardedFocusPort} from './proposalPort.mjs'
import {verifyFocusProducer,producerMessage} from './producer.mjs'

for (const mode of ['deliver','expire','cancel','lease','revoke']) test('signed delivery at proposal commit • '+mode,async()=>{
  const c=fixture.request
  const {project,uid,workspace,grantId,principal,subjectId,scope}=c
  const sessions=new Sessions(), session=sessions.open({project,uid,workspace,googleSub:'synthetic',device:'pc'},true)
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  let clock=fixture.now
  const now=()=>clock
  const controller=new AbortController()
  const permission={project,uid,workspace,grantId,principal,subjectId,scope,revoked:false,expires:clock+(mode==='lease'?10:30000)}
  const binder=bindFocusArrival({sessions,session,now,getBearer:async()=>'synthetic',
    service:{authorize:async()=>({status:'verified',permission}),revoke:async()=>({status:'revoked'})},
    verifyProof:verifyFocusProducer(async claims=>claims.principal===principal?publicKey:null,now),
    onRevoked:async()=>{row.revision++}})
  const row={revision:1,data:{study:{project,ownerUid:uid,workspaceId:workspace,subjects:[subjectId],
    history:[],receipts:[]},effects:[],reviews:[],outbox:[],grants:[]}}
  let reached=false
  const port=guardedFocusPort({
    read:async()=>structuredClone(row),
    commit:async()=>assert.fail('unguarded storage'),
    async commitProposal(handle,revision,operation,data,guard){
      assert.equal(handle,'owner')
      reached=true
      await Promise.resolve()
      if (mode==='expire') clock+=100
      if (mode==='lease') clock+=10
      if (mode==='cancel') controller.abort()
      if (mode==='revoke') await arrival.revoke(grantId)
      sessions.check(session)
      guard.check()
      if (revision!==row.revision) throw Error('stale')
      row.data=structuredClone(data)
      return {operation,entity:'focus',revision:++row.revision}
    }
  },binder,now)
  const arrival=binder.attach(bindFocusInbox(sessions,session,'owner',port,binder.gateway,now))
  const expected={...binder.binding,grantId,principal,subjectId,scope,digest:focusArrivalDigest(c)}
  const expiry=clock+100
  const proof=expiry+'.'+sign('sha256',producerMessage(expected,expiry),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')
  const result=await arrival.arrive(c,proof,controller.signal)
  assert.equal(reached,true)
  assert.equal(result.status,mode==='deliver'?'proposed':'denied')
  assert.equal(row.data.reviews.length,mode==='deliver'?1:0)
  assert.equal(row.data.study.history.length,0)
  assert.equal(row.data.grants.length,0)
})
