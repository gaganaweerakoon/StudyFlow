import test from 'node:test'
import assert from 'node:assert/strict'
import {LanPairing, LAN_INVITATION_TTL_MS, LAN_MAX_FRAME_BYTES, lanManualCode} from './index.ts'
import {advanceLanHandshake, createLanTestPair, establishLanChannels, testPeerStore} from './test-support.mjs'

const withCode = code => ({name: 'LanError', code})
const tamper = value => (value[0] === 'A' ? 'B' : 'A') + value.slice(1)

test('QR and manual pairing show verified peers and matching codes before data can flow', async () => {
  for (const manual of [false, true]) {
    const {host, client, hostStore, clientStore} = await createLanTestPair()
    const invitation = await host.createInvitation()
    const flow = await advanceLanHandshake(host, client, {invitation: manual ? lanManualCode(invitation) : invitation})
    const {clientPending, hostPending, clientVerification, hostVerification} = flow
    assert.deepEqual([clientVerification.peer.label, hostVerification.peer.label], ['Study PC', 'Study Phone'])
    assert.match(clientVerification.code, /^\d{6}$/)
    assert.equal(hostVerification.code, clientVerification.code)
    assert.equal(await hostStore.read(invitation.pairId), undefined)
    assert.equal(await clientStore.read(invitation.pairId), undefined)
    const confirmation = await client.confirm(clientPending, clientVerification.code)
    assert.equal((await clientStore.read(invitation.pairId)).status, 'pending')
    const {channel: hostChannel, ready} = await host.acceptConfirmation(hostPending, confirmation, hostVerification.code)
    const clientChannel = await client.finishConfirmation(clientPending, ready)
    assert.equal((await clientStore.read(invitation.pairId)).status, 'paired')
    assert.equal(hostChannel.syncVersion, 1)
    assert.equal(hostChannel.pairId, invitation.pairId)
    const clientFrame = await clientChannel.sealJson({kind: 'pull', cursor: 2})
    assert.equal(clientFrame.sequence, 1)
    assert.equal(JSON.stringify(clientFrame).includes('cursor'), false)
    assert.deepEqual(await hostChannel.openJson(clientFrame), {kind: 'pull', cursor: 2})
    const bytes = new Uint8Array(LAN_MAX_FRAME_BYTES).fill(28)
    assert.deepEqual(await clientChannel.open(await hostChannel.seal(bytes)), bytes)
    await assert.rejects(hostChannel.seal(new Uint8Array(LAN_MAX_FRAME_BYTES + 1)), withCode('invalid'))
    await assert.rejects(host.acceptHello(flow.hello), withCode('denied'))
  }
})

test('wrong code, wrong owner, key substitution and invalid enrollment cannot create a channel', async () => {
  {
    const {host, client, hostStore} = await createLanTestPair()
    const flow = await advanceLanHandshake(host, client)
    const confirmation = await client.confirm(flow.clientPending, flow.clientVerification.code)
    await assert.rejects(host.acceptConfirmation(flow.hostPending, confirmation, 'wrong'), withCode('verification'))
    assert.equal(await hostStore.read(flow.hello.pairId), undefined)
  }
  {
    const {host, client} = await createLanTestPair({
      clientOwner: {project: 'demo-studyflow', uid: 'ownerB', workspace: 'pilot1'},
    })
    const start = await client.startPairing(await host.createInvitation())
    const {reply} = await host.acceptHello(start.hello)
    await assert.rejects(client.finishHello(start.pending, reply), withCode('denied'))
  }
  {
    const {host, clientOptions, signer} = await createLanTestPair()
    const substituted = await signer(clientOptions.owner, 'android', 'phone2')
    const client = new LanPairing({...clientOptions, signer: {...substituted, credential: clientOptions.signer.credential}})
    const start = await client.startPairing(await host.createInvitation())
    const {reply} = await host.acceptHello(start.hello)
    await assert.rejects(client.finishHello(start.pending, reply), withCode('denied'))
  }
  {
    let active = true
    const {host, client} = await createLanTestPair({isActive: async credential => active || credential.platform === 'windows'})
    const start = await client.startPairing(await host.createInvitation())
    const {reply, pending} = await host.acceptHello(start.hello)
    const {proof} = await client.finishHello(start.pending, reply)
    active = false
    await assert.rejects(host.acceptProof(pending, proof), withCode('denied'))
  }
})

test('invitation expires, limits manual attempts, and can be redeemed just once under contention', async () => {
  let now = Date.now()
  const {host, client} = await createLanTestPair({now: () => now})
  const expired = await host.createInvitation()
  const stale = await client.startPairing(lanManualCode(expired))
  now += LAN_INVITATION_TTL_MS
  await assert.rejects(host.acceptHello(stale.hello), withCode('expired'))
  await assert.rejects(client.startPairing(expired), withCode('expired'))
  const first = await client.startPairing(lanManualCode(await host.createInvitation()))
  for (let i = 0; i < 5; i++) {
    await assert.rejects(host.acceptHello({...first.hello, authenticator: tamper(first.hello.authenticator)}), withCode('denied'))
  }
  await assert.rejects(host.acceptHello(first.hello), withCode('rate-limit'))
  const invitation = await host.createInvitation()
  const next = await client.startPairing(invitation)
  const requests = await Promise.allSettled([host.acceptHello(next.hello), host.acceptHello(next.hello)])
  assert.equal(requests.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(requests.filter(result => result.status === 'rejected').length, 1)
  await assert.rejects(host.acceptHello(next.hello), withCode('denied'))
})

test('rejects wrong feature, corrupted handshake and tampered, replayed or cross-channel frames', async () => {
  const {host, client} = await createLanTestPair()
  const start = await client.startPairing(await host.createInvitation())
  await assert.rejects(host.acceptHello({...start.hello, feature: 'legacy-focus'}), withCode('version'))
  const {reply} = await host.acceptHello(start.hello)
  await assert.rejects(client.finishHello(start.pending, {...reply, ciphertext: tamper(reply.ciphertext)}), withCode('denied'))

  const channels = await establishLanChannels(host, client)
  const pairId = channels.hostChannel.pairId
  const first = await channels.clientChannel.sealJson({op: 'first'})
  assert.deepEqual(await channels.hostChannel.openJson(first), {op: 'first'})
  await assert.rejects(channels.hostChannel.open(first), withCode('sequence'))
  assert.equal(channels.hostChannel.signal.aborted, true)

  let fresh = await establishLanChannels(host, client, pairId)
  await assert.rejects(fresh.hostChannel.open(first), withCode('denied'))
  assert.equal(fresh.hostChannel.signal.aborted, true)
  fresh = await establishLanChannels(host, client, pairId)
  const ciphertext = await fresh.clientChannel.sealJson({op: 'new'})
  await assert.rejects(fresh.hostChannel.open({...ciphertext, ciphertext: tamper(ciphertext.ciphertext)}), withCode('denied'))
  assert.equal(fresh.hostChannel.signal.aborted, true)
  fresh = await establishLanChannels(host, client, pairId)
  assert.deepEqual(await fresh.clientChannel.openJson(await fresh.hostChannel.sealJson({ok: true})), {ok: true})
})

test('after lost ready, both sides reopen and resume the original pair ID with new key material', async () => {
  const {host, client, hostOptions, clientOptions, hostStore, clientStore} = await createLanTestPair()
  const flow = await advanceLanHandshake(host, client)
  const confirmation = await client.confirm(flow.clientPending, flow.clientVerification.code)
  const {channel: original} = await host.acceptConfirmation(flow.hostPending, confirmation, flow.hostVerification.code)
  const before = await original.sealJson({operationId: 'same-operation'})
  const pairId = original.pairId
  host.close()
  client.close()
  assert.equal((await hostStore.read(pairId)).status, 'paired')
  assert.equal((await clientStore.read(pairId)).status, 'pending')
  const reopened = await establishLanChannels(new LanPairing(hostOptions), new LanPairing(clientOptions), pairId)
  assert.equal((await clientStore.read(pairId)).status, 'paired')
  const after = await reopened.hostChannel.sealJson({operationId: 'same-operation'})
  assert.equal(after.sequence, before.sequence)
  assert.notEqual(after.ciphertext, before.ciphertext)
  assert.deepEqual(await reopened.clientChannel.openJson(after), {operationId: 'same-operation'})
})

test('a client confirmation lost before the host saves the pair allows a fresh invitation for the same key', async () => {
  const {host, client, hostOptions, clientOptions, hostStore, clientStore} = await createLanTestPair()
  const flow = await advanceLanHandshake(host, client)
  await client.confirm(flow.clientPending, flow.clientVerification.code)
  const staleId = flow.hello.pairId
  host.close()
  client.close()
  assert.equal(await hostStore.read(staleId), undefined)
  assert.equal((await clientStore.read(staleId)).status, 'pending')
  const reopenedHost = new LanPairing(hostOptions)
  const reopenedClient = new LanPairing(clientOptions)
  await assert.rejects(establishLanChannels(reopenedHost, reopenedClient, staleId), withCode('denied'))
  const channels = await establishLanChannels(reopenedHost, reopenedClient)
  assert.notEqual(channels.hostChannel.pairId, staleId)
  assert.equal(await clientStore.read(staleId), undefined)
})

test('revocation closes in-flight data, kills invitations, and rejects an old key after reopen', async () => {
  const {host, client, hostOptions, clientOptions, signer} = await createLanTestPair()
  const {hostChannel, clientChannel} = await establishLanChannels(host, client)
  const stale = await client.startPairing(await host.createInvitation())
  const queued = await clientChannel.sealJson({operationId: 'pending'})
  const reading = hostChannel.openJson(queued)
  await host.revoke(hostChannel.pairId)
  await assert.rejects(reading, withCode('interrupted'))
  assert.equal(hostChannel.signal.aborted, true)
  await assert.rejects(host.acceptHello(stale.hello), withCode('denied'))
  host.close()
  client.close()

  const reopenedHost = new LanPairing(hostOptions)
  const oldClient = new LanPairing({...clientOptions, peers: testPeerStore()})
  await assert.rejects(establishLanChannels(reopenedHost, new LanPairing(clientOptions), hostChannel.pairId), withCode('denied'))
  await assert.rejects(establishLanChannels(reopenedHost, oldClient), withCode('denied'))
  const replacement = new LanPairing({...clientOptions, peers: testPeerStore(),
    signer: await signer(clientOptions.owner, 'android', clientOptions.signer.credential.deviceId)})
  const channels = await establishLanChannels(reopenedHost, replacement)
  assert.notEqual(channels.hostChannel.peer.publicKey, hostChannel.peer.publicKey)
})

test('owner generation end and credential expiry fence an open channel', async () => {
  let now = Date.now()
  const {host, client, hostOwner} = await createLanTestPair({now: () => now, expiresAt: now + 5000})
  const {hostChannel, clientChannel} = await establishLanChannels(host, client)
  const pending = await host.createInvitation()
  hostOwner.abort()
  assert.throws(() => hostChannel.check(), withCode('interrupted'))
  await assert.rejects(host.acceptHello((await client.startPairing(pending)).hello), withCode('interrupted'))
  now += 5000
  assert.throws(() => clientChannel.check(), withCode('expired'))
  assert.equal(clientChannel.signal.aborted, true)
})
