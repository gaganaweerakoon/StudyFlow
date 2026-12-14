import test from 'node:test'
import assert from 'node:assert/strict'
import {Sessions} from '../../src/account/session.ts'
import {createLanTestPair,establishLanChannels} from '../../src/sync/lan/test-support.mjs'
import {reviewedSeed} from './seed.mjs'
import {pairExchange} from './endpoint.mjs'
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}
import {digest} from '../../src/sync/protocol.ts'

test('reviewed two-device prerequisite retains origin and cannot enter by wire seed',async()=>{
  const {host,client}=await createLanTestPair()
  const {hostChannel,clientChannel}=await establishLanChannels(host,client)
  const sessions=new Sessions()
  const owner=sessions.open({project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',device:'pc1',googleSub:'synthetic'})
  const pair={kind:'peer',peerId:'phone1',pairId:hostChannel.pairId}
  const source={kind:'cloud'}
  const operation={...pilot.operations.subject,deviceId:'phone1',origin:'android'}
  operation.payloadDigest=await digest(operation)
  const data={version:1,project:owner.project,activation:2,mode:pair,
    journal:{ownerUid:owner.uid,workspaceId:owner.workspace,changes:[operation]},local:[],reviews:[],
    routes:[{route:source,cursor:1,entries:[{operation,sequence:1,revision:1}]},
      {route:pair,cursor:0,entries:[],provisional:[]}]}
  let target,revision=1
  const store={async read(){return target},async readReplica(){return {revision,data}},
    async seed(expected,prior,value,check){
      check()
      assert.equal(expected,revision)
      assert.equal(prior,0)
      target={data:value,revision:1}
      return 1
    }}
  const baseline=reviewedSeed(sessions,owner,hostChannel,store)
  const preview=await baseline.preview({pair,source,entityIds:['S1']})
  assert.equal(target,undefined)
  const endpoint=pairExchange(owner,hostChannel,store)
  const send=async req=>clientChannel.openJson(await endpoint.receive(await clientChannel.sealJson(req)))
  assert.deepEqual(await send({kind:'seed',preview}),{status:'invalid'})
  assert.deepEqual(await baseline.approve(preview),{status:'seeded',count:1})
  assert.deepEqual((await send({kind:'pull',cursor:0})).entries[0].operation,operation)
  await assert.rejects(baseline.approve(preview))
  host.close()
  client.close()
})
