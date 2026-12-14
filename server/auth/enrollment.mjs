import {demo} from '../../src/sync/environment.ts'
import {checkCredential, checkOwner, enrollmentBytes} from '../../src/sync/lan/enrollment.ts'
import {b64, domain, fromB64, importPublicKey, LanError, requireLan, shape, signatureAlgorithm} from '../../src/sync/lan/wire.ts'

const challengeLifetime = 30_000
const credentialLifetime = 15 * 60_000
const maxPending = 256

export function enrollmentChallengeBytes(challenge) {
  const {nonce,expiresAt,project,uid,workspace,deviceId,platform,label,publicKey,epoch,generation} = challenge
  return domain('enrollment-challenge', nonce, expiresAt, project, uid, workspace,
    deviceId, platform, label, publicKey, epoch, generation)
}

function sameBinding(left, right) {
  return ['project','uid','workspace','deviceId','platform','label','publicKey','epoch','generation']
    .every(key => left[key] === right[key])
}

// verifyOnline is a trusted native boundary. It must authenticate the opaque
// session and re-read current enrollment, including device epoch and key.
// Its result is {session: B Session, publicKey, platform, label, epoch,
// expiresAt, enabled}. Offline unlock and renderer identity cannot supply it.
export function createLanEnrollmentAuthority({authoritySigningKey, verifyOnline, now = Date.now}) {
  if (authoritySigningKey?.type !== 'private' || authoritySigningKey.algorithm.name !== 'ECDSA' ||
      authoritySigningKey.algorithm.namedCurve !== 'P-256' || !authoritySigningKey.usages.includes('sign') ||
      typeof verifyOnline !== 'function') throw Error('Invalid enrollment authority')
  const pending = new Map()
  let latest = 0

  function time() {
    const value = now()
    if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid enrollment clock')
    latest = Math.max(latest,value)
    return latest
  }

  async function binding(sessionHandle) {
    const record = await verifyOnline(sessionHandle)
    const session = record?.session
    requireLan(session?.project === demo && session.signal?.aborted === false && record.enabled === true &&
      Number.isSafeInteger(session.generation) && session.generation > 0 &&
      Number.isSafeInteger(record.epoch) && record.epoch > 0 &&
      Number.isSafeInteger(record.expiresAt) && record.expiresAt > time(), 'denied')
    const {project,uid,workspace,device:deviceId,generation} = session
    const {publicKey,platform,label,epoch,expiresAt} = record
    const identity = {project,uid,workspace,deviceId,platform,label,publicKey,expiresAt}
    checkOwner(identity)
    checkCredential({...identity,proof:'AA'}, identity, time())
    return {identity,generation,epoch,signal:session.signal}
  }

  async function respond(work) {
    try { return await work() }
    catch (error) {
      return {status:error instanceof LanError ? error.code : 'unavailable'}
    }
  }

  const bindingFields = ({identity,generation,epoch}) => ({...identity,generation,epoch})

  return Object.freeze({
    begin: sessionHandle => respond(async () => {
      const current = await binding(sessionHandle)
      await importPublicKey(current.identity.publicKey, 'ECDSA')
      const currentTime = time()
      const expiresAt = Math.min(currentTime + challengeLifetime, current.identity.expiresAt)
      requireLan(!current.signal.aborted && expiresAt > currentTime, 'denied')
      const scope = JSON.stringify([current.identity.uid,current.identity.workspace,current.identity.deviceId])
      for (const [nonce, entry] of pending) {
        if (entry.challenge.expiresAt <= currentTime || entry.scope === scope) pending.delete(nonce)
      }
      requireLan(pending.size < maxPending, 'rate-limit')
      const nonce = b64(crypto.getRandomValues(new Uint8Array(32)))
      const challenge = Object.freeze({...bindingFields(current), nonce, expiresAt})
      pending.set(nonce,{challenge,scope,signal:current.signal})
      return {status:'challenge',challenge}
    }),
    issue: (sessionHandle, answer) => respond(async () => {
      shape(answer,'nonce signature')
      const {nonce,signature} = answer
      fromB64(nonce,32)
      const proof = fromB64(signature,64)
      const current = await binding(sessionHandle)
      const entry = pending.get(nonce)
      requireLan(entry && entry.signal === current.signal && sameBinding(bindingFields(current),entry.challenge), 'denied')
      const {challenge} = entry
      pending.delete(nonce)
      requireLan(!current.signal.aborted, 'denied')
      requireLan(challenge.expiresAt > time(), 'expired')
      const deviceKey = await importPublicKey(challenge.publicKey, 'ECDSA')
      requireLan(await crypto.subtle.verify(signatureAlgorithm, deviceKey, proof,
        enrollmentChallengeBytes(challenge)), 'denied')
      const expiresAt = Math.min(current.identity.expiresAt,time() + credentialLifetime)
      requireLan(!current.signal.aborted && expiresAt > time(), 'expired')
      const identity = {...current.identity,expiresAt}
      const certificate = await crypto.subtle.sign(signatureAlgorithm, authoritySigningKey, enrollmentBytes(identity))
      const confirmed = await binding(sessionHandle)
      requireLan(current.signal === confirmed.signal && !confirmed.signal.aborted &&
        sameBinding(bindingFields(confirmed),challenge) && confirmed.identity.expiresAt >= expiresAt &&
        challenge.expiresAt > time(), 'denied')
      // The epoch is trusted registration metadata. The v1 signed credential
      // remains an offline pairing proof and grants no cloud access.
      return {status:'issued',credential:Object.freeze({...identity,proof:b64(new Uint8Array(certificate))}),
        deviceEpoch:confirmed.epoch}
    }),
  })
}
