import {AsyncLocalStorage} from 'node:async_hooks'
import {createHash, randomUUID} from 'node:crypto'
import {checkFocusGrant, checkedFocusRequest} from '../../src/assistant/dispatcher.ts'
import {canonical, id} from '../../src/sync/protocol.ts'
import {focusInboxScope} from './focusInbox.mjs'

const denied = () => ({status: 'denied'})
const maxProofMs = 30_000

export function focusArrivalDigest(command) {
  return createHash('sha256').update('studyflow.focus.arrival.v1\0').update(canonical(command)).digest('hex')
}

function scope(session) {
  const {project, uid, workspace, device, generation} = session
  return {project, uid, workspace, device, generation}
}

function matchProof(claims, expected, now) {
  return claims && Object.entries(expected).every(([key, value]) => claims[key] === value) &&
    Number.isSafeInteger(claims.expires) && claims.expires > now && claims.expires - now <= maxProofMs
}

function permissionFor(grant, session, grantId, now, delivery) {
  if (!Number.isSafeInteger(now) || !grant || grant.grantId !== grantId || grant.revoked !== false || grant.scope !== focusInboxScope ||
      grant.project !== session.project || grant.uid !== session.uid || grant.workspace !== session.workspace ||
      !id(grant.principal) || !id(grant.subjectId) || !Number.isSafeInteger(grant.expires) || grant.expires <= now) return
  const {project, uid, workspace, principal, subjectId} = grant
  const permission = {project, uid, workspace, principal, subjectId, grantId, scope: focusInboxScope,
    expires: Math.min(grant.expires, delivery?.expires ?? now + maxProofMs, now + maxProofMs), revoked: false}
  if (delivery) checkFocusGrant(session, delivery.command, permission, now)
  return permission
}

// Instantiate once for the original verified desktop session. The credential
// comes from the trusted host. verifyProof authenticates a producer and returns
// independently verified claims for the exact digest and recipient session.
// onRevoked must persist a marker in the original E Focus document with native
// CAS, rechecking the owner's handle and session after a competing commit.
export function bindFocusArrival({sessions, session, service, getBearer, verifyProof, onRevoked, now = Date.now}) {
  sessions.check(session)
  if (![service?.authorize, service?.revoke, getBearer, verifyProof, onRevoked].every(fn => typeof fn === 'function'))
    throw new Error('Incomplete Focus arrival authority')
  const binding = Object.freeze({...scope(session), sessionNonce: randomUUID()})
  const context = new AsyncLocalStorage()
  const inflight = new Map()
  const verified = new Map()
  const blocked = new Set()
  const pendingMarkers = new Set()
  let attached = false

  const check = signal => {
    sessions.check(session)
    if (signal?.aborted) throw new Error('Denied')
  }
  function active(grantId, signal) {
    check(signal)
    if (!id(grantId) || blocked.has(grantId)) throw new Error('Denied')
  }
  async function forGrant(grantId, signal, action) {
    active(grantId, signal)
    const controller = new AbortController()
    const group = inflight.get(grantId) ?? new Set()
    group.add(controller)
    inflight.set(grantId, group)
    try {
      return await action(AbortSignal.any([session.signal, signal, controller.signal]))
    } finally {
      group.delete(controller)
      if (!group.size) inflight.delete(grantId)
    }
  }

  async function lookup(candidate, grantId, signal = session.signal) {
    if (candidate !== session) return denied()
    const delivery = context.getStore()
    if (delivery && delivery.command.grantId !== grantId) return denied()
    try {
      const result = await forGrant(grantId, delivery ? AbortSignal.any([signal, delivery.signal]) : signal, async current => {
        const bearer = await getBearer(session, current)
        active(grantId, current)
        if (typeof bearer !== 'string' || !bearer) return {status: 'unavailable'}
        let result
        try { result = await service.authorize(bearer, session.workspace, grantId, {signal: current}) }
        catch { result = {status: 'unavailable'} }
        active(grantId, current)
        if (result?.status === 'unavailable' || result?.status === 'quota') return {status: result.status}
        const known = verified.get(grantId)
        if (result?.status === 'revoked' && known) {
          const record = result.revocation
          const {project, uid, workspace, device} = session
          const exact = {project, uid, workspace, device, grantId, scope: focusInboxScope, ...known}
          return {status: 'denied', confirmedRevocation: !!record &&
            Object.entries(exact).every(([key, value]) => record[key] === value)}
        }
        if (result?.status !== 'verified') return denied()
        const permission = permissionFor(result.permission, session, grantId, now(), delivery)
        if (!permission) return denied()
        if (known && (permission.principal !== known.principal || permission.subjectId !== known.subjectId)) return denied()
        verified.set(grantId, {principal: permission.principal, subjectId: permission.subjectId})
        return {status: 'verified', permission}
      })
      if (delivery) {
        delivery.status = result.status
        if (result.status === 'verified') delivery.expires = result.permission.expires
      }
      return result
    } catch {
      if (delivery) delivery.status = 'denied'
      return denied()
    }
  }

  async function authorize(candidate, grantId, signal) {
    const {status, permission} = await resolveLookup(grantId, await lookup(candidate, grantId, signal))
    return status === 'verified' ? {status, permission} : {status}
  }

  function fence(grantId) {
    blocked.add(grantId)
    verified.delete(grantId)
    for (const controller of inflight.get(grantId) ?? []) controller.abort()
  }

  async function markRevoked(grantId) {
    check(session.signal)
    pendingMarkers.add(grantId)
    await onRevoked(session, grantId, session.signal)
    check(session.signal)
    pendingMarkers.delete(grantId)
  }

  async function resolveLookup(grantId, result) {
    if (!result.confirmedRevocation) return result
    try {
      check(session.signal)
      fence(grantId)
      await markRevoked(grantId)
      return denied()
    } catch { return session.signal.aborted ? denied() : {status: 'unavailable'} }
  }

  // A locally verified grant can be blocked offline. An unknown grant must first
  // be confirmed by the provider before it gets a marker in this workspace.
  async function revoke(grantId) {
    if (!id(grantId)) return denied()
    try {
      check(session.signal)
      const known = verified.has(grantId)
      fence(grantId)
      let marked = false
      if (known) {
        try { await markRevoked(grantId); marked = true }
        catch { check(session.signal) }
      }
      const bearer = await getBearer(session, session.signal)
      check(session.signal)
      if (typeof bearer !== 'string' || !bearer) return {status: 'unavailable'}
      const result = await service.revoke(bearer, session.workspace, grantId, {signal: session.signal})
      check(session.signal)
      if (result?.status === 'quota' || result?.status === 'unavailable') return {status: result.status}
      if (result?.status !== 'revoked') return denied()
      if (!marked) await markRevoked(grantId)
      return {status: 'revoked'}
    } catch { return session.signal.aborted ? denied() : {status: 'unavailable'} }
  }

  // A notification may prompt a refresh for a previously verified grant. The
  // hint carries no authority. Only this fresh provider result can suppress it.
  async function refresh(grantId) {
    if (pendingMarkers.has(grantId)) return resolveLookup(grantId, {confirmedRevocation: true})
    if (!verified.has(grantId)) return denied()
    const result = await resolveLookup(grantId, await lookup(session, grantId))
    return {status: result.status}
  }

  function deliveryFence() {
    const delivery = context.getStore()
    if (delivery) {
      const {signal, expires, command} = delivery
      return Object.freeze({signal, expires, command})
    }
  }

  function attach(inbox) {
    check(session.signal)
    if (attached || typeof inbox?.propose !== 'function') throw new Error('Missing Focus inbox')
    const propose = inbox.propose.bind(inbox)
    attached = true
    return Object.freeze({revoke, refresh, async arrive(input, proof, signal = session.signal) {
      try {
        check(signal)
        if (typeof proof !== 'string' || proof.length === 0 || proof.length > 16_384) return denied()
        const command = checkedFocusRequest(session, input)
        return await forGrant(command.grantId, signal, async current => {
          const {grantId, principal, subjectId} = command
          const expected = {...binding, grantId, principal, subjectId, scope: focusInboxScope,
            digest: focusArrivalDigest(command)}
          const claims = await verifyProof(proof, Object.freeze({...expected}), current)
          active(grantId, current)
          if (!matchProof(claims, expected, now())) return denied()
          const lifetime = new AbortController()
          const delivery = {command: Object.freeze({...command, principal: claims.principal}), expires: claims.expires,
            signal: AbortSignal.any([current, lifetime.signal]), status: 'denied'}
          try { await context.run(delivery, () => propose(delivery.command)) }
          catch {
            return delivery.status === 'unavailable' || delivery.status === 'quota' ? {status: delivery.status} : denied()
          } finally { lifetime.abort() }
          active(grantId, current)
          return delivery.status === 'verified' ? {status: 'proposed'} : denied()
        })
      } catch { return denied() }
    }})
  }

  return Object.freeze({binding, gateway: Object.freeze({authorize}), attach, deliveryFence})
}
