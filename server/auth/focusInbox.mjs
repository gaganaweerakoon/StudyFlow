import {id} from '../../src/sync/protocol.ts'
import {demo} from '../../src/sync/environment.ts'
import {emulatorContext} from '../sync/emulatorContext.mjs'
import {requireCurrent, requireMembership} from './sync.mjs'

export const focusInboxScope = 'focus.past.create'
const maxLeaseMs = 30_000

// The grant is provisioned by a trusted enrollment authority. Callers may
// look up or revoke grants for their enrolled device using a current bearer.
export function emulatorFocusInbox(app, auth, db, {quota} = {}) {
  const context = emulatorContext(app, auth, db, quota)

  function access(revoke, bearer, workspaceId, grantId, {signal} = {}) {
    if (!id(grantId)) return Promise.resolve({status:'denied'})
    return context.authorized(bearer, workspaceId, signal, async (actor, root, tx, charge) => {
      charge({reads:1})
      const member = (await tx.get(root.collection('devices').doc(actor.deviceId))).data()
      requireMembership(member, actor, 'focusInbox', signal)
      const ref = root.collection('focusGrants').doc(grantId)
      charge({reads:1})
      const grant = (await tx.get(ref)).data()
      requireCurrent(actor, signal)
      if (!grant || grant.grantId !== grantId || grant.ownerUid !== actor.uid ||
          grant.workspaceId !== workspaceId || grant.deviceId !== actor.deviceId || grant.epoch !== actor.epoch ||
          grant.scope !== focusInboxScope || !id(grant.principal) || !id(grant.subjectId) ||
          !Number.isSafeInteger(grant.expires) || typeof grant.revoked !== 'boolean') return {status:'denied'}
      if (revoke) {
        if (!grant.revoked) {
          charge({writes:1})
          tx.update(ref, {revoked:true})
        }
        return {status:'revoked'}
      }
      if (grant.revoked) return {status:'revoked', revocation:{
        project:demo, uid:actor.uid, workspace:workspaceId, device:actor.deviceId, grantId,
        scope:focusInboxScope, principal:grant.principal, subjectId:grant.subjectId,
      }}
      const now = Date.now()
      if (grant.expires <= now) return {status:'denied'}
      return {status:'verified', permission:{
        project:demo, uid:actor.uid, workspace:workspaceId, grantId,
        principal:grant.principal, subjectId:grant.subjectId, scope:focusInboxScope,
        expires:Math.min(grant.expires, actor.expires, now + maxLeaseMs), revoked:false,
      }}
    })
  }

  return Object.freeze({
    authorize: (...args) => access(false,...args),
    revoke: (...args) => access(true,...args),
    diagnostic: context.diagnostic,
  })
}
