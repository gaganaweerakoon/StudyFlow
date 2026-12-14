import {demo} from '../../src/sync/environment.ts'
import {id} from '../../src/sync/protocol.ts'
import {b64,domain,fromB64,importPublicKey,LanError,requireLan,shape,signatureAlgorithm} from '../../src/sync/lan/wire.ts'

const lifetimeMs = 30_000
const maxPending = 256
const bindingKeys = ['project','uid','workspace','googleSub','epoch']

function fields({project,uid,workspace,googleSub,publicKey,nonce,epoch,expiresAt}) {
  return [project,uid,workspace,googleSub,publicKey,nonce,epoch,expiresAt]
}

export const membershipChallengeBytes = challenge => domain('workspace-membership-challenge', ...fields(challenge))
export const workspaceMembershipBytes = membership => domain('workspace-membership', ...fields(membership))

// readMembership is a trusted authority lookup keyed by verified Firebase
// owner and requested workspace. Its result contains {project, uid, workspace,
// googleSub, epoch, expiresAt, enabled, canEnroll}. It must return current state
// on every call. Advance epoch or disable membership to revoke enrollment.
// Membership permits B's native reservation only. Device provisioning and
// runtime service authorization use independent checks.
export function createEmulatorMembershipAuthority({auth,readMembership,authoritySigningKey,now = Date.now}) {
  if (auth?.app?.options?.projectId !== demo || typeof auth.verifyIdToken !== 'function' ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
      typeof readMembership !== 'function' || authoritySigningKey?.type !== 'private' ||
      authoritySigningKey.algorithm.name !== 'ECDSA' || authoritySigningKey.algorithm.namedCurve !== 'P-256' ||
      !authoritySigningKey.usages.includes('sign')) throw Error('Invalid emulator membership authority')

  const pending = new Map()
  let latest = 0

  function time() {
    const value = now()
    if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid membership clock')
    latest = Math.max(latest,value)
    return latest
  }

  async function authenticate(bearer) {
    requireLan(process.env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099', 'denied')
    requireLan(typeof bearer === 'string' && bearer.length <= 16_384 && /^Bearer [\w.-]+$/.test(bearer), 'denied')
    let token
    try {
      token = await auth.verifyIdToken(bearer.slice(7),true)
    } catch (error) {
      if (['app/network-error','auth/internal-error'].includes(error?.code)) throw error
      throw new LanError('denied')
    }
    const subjects = token?.firebase?.identities?.['google.com']
    requireLan(id(token?.uid) && token.uid === token.sub && token.aud === demo &&
      token.iss === 'https://securetoken.google.com/'+demo && token.email_verified === true &&
      token.firebase?.sign_in_provider === 'google.com' && token.firebase.tenant === undefined &&
      Array.isArray(subjects) && subjects.length === 1 && id(subjects[0]) &&
      Number.isSafeInteger(token.exp) && Number.isSafeInteger(token.exp * 1000) && token.exp * 1000 > time(), 'denied')
    return {project:demo,uid:token.uid,googleSub:subjects[0],tokenExpiresAt:token.exp*1000}
  }

  async function authorize(actor,workspace,signal) {
    requireLan(id(workspace) && !signal?.aborted, 'denied')
    const record = await readMembership({project:actor.project,uid:actor.uid,workspace})
    const at = time()
    requireLan(!signal?.aborted && record?.project === actor.project && record.uid === actor.uid &&
      record.workspace === workspace && record.googleSub === actor.googleSub && record.enabled === true &&
      record.canEnroll === true && Number.isSafeInteger(record.epoch) && record.epoch > 0 &&
      Number.isSafeInteger(record.expiresAt) && record.expiresAt > at && actor.tokenExpiresAt > at, 'denied')
    return {project:actor.project,uid:actor.uid,workspace,googleSub:actor.googleSub,epoch:record.epoch,
      expiresAt:Math.min(record.expiresAt,actor.tokenExpiresAt)}
  }

  function checkBinding(binding,challenge) {
    requireLan(bindingKeys.every(key => binding[key] === challenge[key]) &&
      binding.expiresAt >= challenge.expiresAt, 'denied')
  }

  async function respond(work) {
    try {
      return await work()
    } catch (error) {
      return {status:error instanceof LanError ? error.code : 'unavailable'}
    }
  }

  return Object.freeze({
    begin: (bearer,request,{signal} = {}) => respond(async () => {
      shape(request,'workspace publicKey')
      const {workspace,publicKey} = request
      const actor = await authenticate(bearer)
      const deviceKey = await importPublicKey(publicKey,'ECDSA')
      const binding = await authorize(actor,workspace,signal)
      const current = time()
      const scope = JSON.stringify([binding.uid,binding.workspace])
      for (const [nonce, entry] of pending) {
        if (entry.challenge.expiresAt <= current || entry.scope === scope) pending.delete(nonce)
      }
      requireLan(pending.size < maxPending, 'rate-limit')
      const nonce = b64(crypto.getRandomValues(new Uint8Array(32)))
      const expiresAt = Math.min(binding.expiresAt,current+lifetimeMs)
      requireLan(expiresAt > current && !signal?.aborted, 'denied')
      const challenge = Object.freeze({...binding,publicKey,nonce,expiresAt})
      pending.set(nonce,{challenge,deviceKey,scope})
      return {status:'challenge',challenge}
    }),
    issue: (bearer,answer,{signal} = {}) => respond(async () => {
      shape(answer,'nonce signature')
      const {nonce,signature} = answer
      fromB64(nonce,32)
      const proof = fromB64(signature,64)
      const actor = await authenticate(bearer)
      const entry = pending.get(nonce)
      requireLan(entry && entry.challenge.uid === actor.uid && entry.challenge.googleSub === actor.googleSub, 'denied')
      const {challenge,deviceKey} = entry
      const binding = await authorize(actor,challenge.workspace,signal)
      checkBinding(binding,challenge)
      requireLan(pending.get(nonce) === entry, 'denied')
      pending.delete(nonce)
      requireLan(challenge.expiresAt > time(), 'expired')
      requireLan(await crypto.subtle.verify(signatureAlgorithm,deviceKey,proof,membershipChallengeBytes(challenge)), 'denied')
      requireLan(challenge.expiresAt > time() && !signal?.aborted, 'denied')
      const signed = await crypto.subtle.sign(signatureAlgorithm,authoritySigningKey,workspaceMembershipBytes(challenge))
      const confirmed = await authorize(await authenticate(bearer),challenge.workspace,signal)
      checkBinding(confirmed,challenge)
      requireLan(challenge.expiresAt > time() && !signal?.aborted, 'denied')
      return {status:'issued',membership:Object.freeze({...challenge,proof:b64(new Uint8Array(signed))})}
    }),
  })
}
