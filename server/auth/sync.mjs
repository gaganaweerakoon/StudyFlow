import {id} from '../../src/sync/protocol.ts'

// Inject a server-owned Firebase Admin Auth instance. Never accept decoded
// claims or an expected project from a caller's request body.
export async function verifySync(auth, project, bearer, workspaceId) {
  if (!id(workspaceId) || typeof bearer!=='string' || bearer.length>16384 ||
      !/^Bearer [\w.-]+$/.test(bearer)) throw Error('denied')
  let token
  try { token = await auth.verifyIdToken(bearer.slice(7),true) }
  catch (error) {
    throw Error(['app/network-error','auth/internal-error'].includes(error?.code)?'unavailable':'denied')
  }
  if (!token || !id(token.uid) || token.sub!==token.uid || token.aud!==project ||
      token.iss!=='https://securetoken.google.com/'+project || token.email_verified!==true ||
      typeof token.firebase?.sign_in_provider!=='string' || !token.firebase.sign_in_provider ||
      token.firebase.sign_in_provider==='anonymous' ||
      token.firebase.tenant!==undefined || !id(token.device_id) ||
      !Number.isSafeInteger(token.device_epoch) || token.device_epoch<1 ||
      !Number.isSafeInteger(token.exp) || !Number.isSafeInteger(token.exp*1000) ||
      token.exp*1000<=Date.now()) throw Error('denied')
  return {uid:token.uid, workspaceId, deviceId:token.device_id,epoch:token.device_epoch,expires:token.exp*1000}
}

export function requireCurrent(actor, signal) {
  if (actor.expires <= Date.now() || signal?.aborted) throw Error('denied')
}

export function requireMembership(member, actor, scope, signal) {
  requireCurrent(actor, signal)
  if (!member || member.ownerUid !== actor.uid || member.workspaceId !== actor.workspaceId ||
      member.deviceId !== actor.deviceId || member.enabled !== true || member.epoch !== actor.epoch ||
      member[scope] !== true) throw Error('denied')
}
