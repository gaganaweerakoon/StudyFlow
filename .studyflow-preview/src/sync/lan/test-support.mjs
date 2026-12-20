import {LanPairing, enrollmentBytes, newLanPeerState, signedLanEnrollment, transactionalLanPeerStore} from './index.ts'

const algorithm = {name: 'ECDSA', namedCurve: 'P-256'}
const signature = {name: 'ECDSA', hash: 'SHA-256'}
const publicKey = async pair => Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url')

export function testPeerStore() {
  let state = newLanPeerState()
  return transactionalLanPeerStore({
    async run(edit) {
      const {result, next} = edit(state)
      if (next) state = structuredClone(next)
      return result
    },
  })
}

export async function createLanTestPair({
  owner = {project: 'demo-studyflow', uid: 'ownerA', workspace: 'pilot1'},
  clientOwner = owner, hostDeviceId = 'pc1', clientDeviceId = 'phone1',
  now = Date.now, expiresAt = now() + 86_400_000, isActive = async () => true,
} = {}) {
  const authority = await crypto.subtle.generateKey(algorithm, false, ['sign', 'verify'])
  const enrollment = signedLanEnrollment(await publicKey(authority), isActive)
  async function signer(identity, platform, deviceId) {
    const key = await crypto.subtle.generateKey(algorithm, false, ['sign', 'verify'])
    const metadata = {...identity, deviceId, platform, label: platform === 'windows' ? 'Study PC' : 'Study Phone',
      publicKey: await publicKey(key), expiresAt}
    const proof = await crypto.subtle.sign(signature, authority.privateKey, enrollmentBytes(metadata))
    return {
      credential: {...metadata, proof: Buffer.from(proof).toString('base64url')},
      async sign(bytes) {
        return new Uint8Array(await crypto.subtle.sign(signature, key.privateKey, bytes))
      },
    }
  }
  const hostOwner = new AbortController()
  const clientSession = new AbortController()
  const hostStore = testPeerStore()
  const clientStore = testPeerStore()
  const hostOptions = {owner, signer: await signer(owner, 'windows', hostDeviceId), enrollment, peers: hostStore,
    signal: hostOwner.signal, now}
  const clientOptions = {owner: clientOwner, signer: await signer(clientOwner, 'android', clientDeviceId), enrollment,
    peers: clientStore, signal: clientSession.signal, now}
  return {host: new LanPairing(hostOptions), client: new LanPairing(clientOptions), hostStore, clientStore,
    hostOptions, clientOptions, hostOwner, clientSession, signer}
}

export async function advanceLanHandshake(host, client, {pairId, invitation} = {}) {
  const start = pairId ? await client.startResume(pairId) : await client.startPairing(invitation ?? await host.createInvitation())
  const {reply, pending: hostPending} = await host.acceptHello(start.hello)
  const {proof, verification: clientVerification} = await client.finishHello(start.pending, reply)
  const hostVerification = await host.acceptProof(hostPending, proof)
  return {clientPending: start.pending, hostPending, hostVerification, clientVerification, hello: start.hello}
}

export async function establishLanChannels(host, client, pairId) {
  const initial = await advanceLanHandshake(host, client, {pairId})
  const confirmation = await client.confirm(initial.clientPending, initial.clientVerification.code)
  const {channel: hostChannel, ready} = await host.acceptConfirmation(initial.hostPending, confirmation, initial.hostVerification.code)
  return {hostChannel, clientChannel: await client.finishConfirmation(initial.clientPending, ready)}
}
