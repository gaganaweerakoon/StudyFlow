import test from 'node:test'
import assert from 'node:assert/strict'
import {connect} from 'node:net'
import {once} from 'node:events'
import {createLanTestPair} from '../../src/sync/lan/test-support.mjs'
import {encodeFrame,frames,listenPaired} from './endpoint.mjs'
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}

test('real loopback socket, two writers, resume after lost reply, unpair while pending', {timeout:10000},async t=>{
  const {host,client,hostOwner}=await createLanTestPair()
  const {subject,task,past}=pilot.operations
  let row,code,local,displayed
  const store={
    async read(){return structuredClone(row)},
    async save(expected,nonce,data,active){
      active()
      assert.equal(row?.revision??0,expected)
      row={data:structuredClone(data),revision:expected+1}
      return row.revision
    },
  }
  const options={pairing:host,session:{project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',
      device:'pc1',signal:hostOwner.signal},
    confirm:async verification=>{assert.equal(verification.code,code);displayed();return code},
    storeFor:async()=>store,onChannel:(_,transport)=>{local=transport}}
  await assert.rejects(listenPaired({...options,address:'0.0.0.0'}))
  async function open(address,pairId) {
    const server=await listenPaired({...options,address})
    t.after(()=>server.close())
    const socket=connect(server.port,address)
    t.after(()=>socket.destroy())
    const messages=frames(socket)
    const read=async()=>{const result=await messages.next();assert.equal(result.done,false);return result.value}
    const {hello,pending}=pairId?await client.startResume(pairId):await client.startPairing(await host.createInvitation())
    const wire=encodeFrame(hello)
    socket.write(wire.subarray(0,3))
    socket.write(wire.subarray(3))
    const {proof,verification}=await client.finishHello(pending,await read())
    code=verification.code
    const shown=new Promise(resolve=>{displayed=resolve})
    socket.write(encodeFrame(proof))
    if (code) await shown
    const confirmation=await client.confirm(pending,code)
    socket.write(encodeFrame(confirmation))
    const channel=await client.finishConfirmation(pending,await read())
    async function send(body,drop=false) {
      const request=encodeFrame(await channel.sealJson(body))
      assert.equal(request.includes(Buffer.from('ownerA')),false)
      socket.write(request)
      const frame=await read()
      if (drop) {socket.destroy();channel.close();return}
      return channel.openJson(frame)
    }
    return {send,channel,socket,server}
  }
  const pc=await open('127.0.0.1')
  const pairId=pc.channel.pairId
  const route={kind:'peer',peerId:'phone1',pairId}
  const push=operation=>({kind:'push',operation})
  assert.deepEqual(await local(route,push(subject)),pilot.steps[0].expected)
  assert.deepEqual(await local(route,push(task)),pilot.steps[1].expected)
  assert.deepEqual(await pc.send(push(task)),{status:'denied'})
  assert.deepEqual((await pc.send({kind:'pull',cursor:0})).entries.map(e=>e.operation),[subject,task])
  await pc.send(push(past),true)
  assert.equal(row.revision,3)
  pc.server.close()
  const next=await open('127.0.0.2',pairId)
  const expected={...pilot.steps[6].expected,sequence:3}
  assert.deepEqual(await next.send(push(past)),expected)
  assert.deepEqual(await next.send(push(past)),expected)
  assert.equal(row.revision,3)
  assert.deepEqual((await local(route,{kind:'pull',cursor:2})).entries.map(e=>e.operation),[past])
  const ended=once(next.socket,'close')
  next.socket.resume()
  await next.server.revoke(pairId)
  await ended
  await assert.rejects(local(route,push(pilot.operations.mine)))
  assert.equal(row.revision,3)
  await assert.rejects(async()=>host.acceptHello((await client.startResume(pairId)).hello))
})
