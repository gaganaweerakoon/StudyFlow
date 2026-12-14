import test from 'node:test'
import assert from 'node:assert/strict'
import {createConnection} from 'node:net'
import {once} from 'node:events'
import {encodeFrame,frames,listenPaired} from './endpoint.mjs'
import {createLanTestPair} from '../../src/sync/lan/test-support.mjs'

test('Windows displays the comparison code before phone confirmation', async t => {
  const {host,client,hostOptions,clientOptions} = await createLanTestPair()
  const {project,uid,workspace}=hostOptions.owner
  let display
  const displayed = new Promise(resolve => { display = resolve })
  const listener = await listenPaired({
    address:'127.0.0.1',
    session:{project,uid,workspace,device:hostOptions.signer.credential.deviceId,signal:hostOptions.signal},
    pairing:host,
    async confirm(verification) {
      display(verification)
      return verification.code
    },
    storeFor() { throw Error('No replication requested') },
  })
  t.after(() => {listener.close(); host.close(); client.close()})
  const invitation = await host.createInvitation()
  const {pending,hello} = await client.startPairing(invitation)
  const socket = createConnection({host:'127.0.0.1',port:listener.port})
  t.after(() => socket.destroy())
  await once(socket,'connect')
  const stream = frames(socket)
  socket.write(encodeFrame(hello))
  const {value:reply} = await stream.next()
  const {proof,verification} = await client.finishHello(pending,reply)
  assert.equal(verification.peer.deviceId,hostOptions.signer.credential.deviceId)
  socket.write(encodeFrame(proof))
  const observed = await Promise.race([displayed,new Promise(resolve => setTimeout(() => resolve(undefined),2000))])
  assert.equal(observed?.code,verification.code)
  assert.equal(observed?.peer.deviceId,clientOptions.signer.credential.deviceId)
})

test('closing a listener fences a host-side CAS already in flight', async t => {
  const {host,client,hostOptions} = await createLanTestPair()
  const {project,uid,workspace}=hostOptions.owner
  const {operations}= (await import('../../contracts/sync/v1/pilot.json',{with:{type:'json'}})).default
  let readyToClose
  const enteredSave = new Promise(resolve => { readyToClose = resolve })
  let allowSave
  const saving = new Promise(resolve => { allowSave = resolve })
  let row, local
  const listener = await listenPaired({
    address:'127.0.0.1',
    session:{project,uid,workspace,device:'pc1',signal:hostOptions.signal},
    pairing:host,
    confirm: ({code}) => code,
    storeFor: () => ({
      async read() { return row },
      async save(expected,unused,data,active) {
        readyToClose()
        await saving
        active()
        row = {revision:expected+1,data}
        return row.revision
      },
    }),
    onChannel(_,transport) {local=transport},
  })
  t.after(() => {listener.close(); host.close(); client.close()})
  const {pending,hello} = await client.startPairing(await host.createInvitation())
  const socket = createConnection({host:'127.0.0.1',port:listener.port})
  t.after(() => socket.destroy())
  await once(socket,'connect')
  const stream = frames(socket)
  socket.write(encodeFrame(hello))
  const {proof,verification} = await client.finishHello(pending,(await stream.next()).value)
  socket.write(encodeFrame(proof))
  socket.write(encodeFrame(await client.confirm(pending,verification.code)))
  const channel = await client.finishConfirmation(pending,(await stream.next()).value)
  const route = {kind:'peer',peerId:'phone1',pairId:channel.pairId}
  const request = local(route,{kind:'push',operation:operations.subject})
  await enteredSave
  listener.close()
  allowSave()
  await assert.rejects(request)
  assert.equal(row,undefined)
})
