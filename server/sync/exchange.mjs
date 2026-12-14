import {requireCurrent, requireMembership} from '../auth/sync.mjs'
import {submit, validate} from '../../src/sync/protocol.ts'
import {emulatorContext} from './emulatorContext.mjs'

const capacity = 128
const pageSize = 16
export const maxExchangeBytes = 32 * 1024

function prepare(input) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype) return
  const field = input.kind === 'pull' ? 'cursor' : 'operation'
  if (!['pull','push'].includes(input.kind) || Object.keys(input).length !== 2 ||
      !Object.hasOwn(input,'kind') || !Object.hasOwn(input,field)) return
  try {
    if (Buffer.byteLength(JSON.stringify(input)) <= maxExchangeBytes) return structuredClone(input)
  } catch {
    // Callers supply decoded JSON. Cyclic or nonserializable values are invalid.
  }
}

async function changeAt(doc, sequence, actor) {
  const entry = doc.data()
  if (!entry || doc.id !== String(sequence) || entry.sequence !== sequence ||
      !Number.isSafeInteger(entry.revision) || entry.revision < 1 || entry.revision > sequence ||
      entry.operation?.ownerUid !== actor.uid || entry.operation.workspaceId !== actor.workspaceId ||
      await validate(entry.operation)) return
  return {sequence,operation:entry.operation,revision:entry.revision}
}

export function emulatorExchange(app, auth, db, {quota,owner} = {}) {
  const context = emulatorContext(app, auth, db, quota)
  const exchange = async (bearer, workspaceId, input, {signal} = {}) => {
    const request = prepare(input)
    if (!request) return {status:'invalid'}
    const read = request.kind === 'pull'
    const {cursor, operation:op} = request
    if (read && (!Number.isSafeInteger(cursor) || cursor < 0)) return {status:'invalid'}

    return await context.authorized(bearer, workspaceId, signal, async (actor, root, tx, charge) => {
      const {uid,deviceId} = actor
      if (owner && (owner.signal.aborted || owner.project!==app.options.projectId || owner.uid!==uid ||
          owner.workspace!==workspaceId || owner.device!==deviceId)) return {status:"denied"}
      if (!read && (!op || op.ownerUid !== uid || op.workspaceId !== workspaceId || op.deviceId !== deviceId))
        return {status:'denied'}
      if (!read) {
        const reason = await validate(op)
        if (reason) return {status:reason}
      }
      requireCurrent(actor, signal)
      charge({reads:1})
      const member = (await tx.get(root.collection('devices').doc(deviceId))).data()
      requireMembership(member, actor, read ? 'read' : 'write', signal)
      charge({reads:1})
      const storedCount = (await tx.get(root)).get('sequence')
      const count = storedCount === undefined ? 0 : storedCount
      if (!Number.isSafeInteger(count) || count < 0 || count > capacity) return {status:'rebaseline'}
      const changes = root.collection('changes')
      if (read) {
        if (cursor > count) return {status:'rebaseline'}
        const size = Math.min(pageSize, count - cursor)
        if (size === 0) return {status:'page',entries:[],head:count}
        charge({reads:size})
        const page = await tx.get(changes.orderBy('sequence').startAfter(cursor).limit(size))
        if (page.size !== size) return {status:'rebaseline'}
        const entries = []
        for (const item of page.docs) {
          const entry = await changeAt(item, cursor + entries.length + 1, actor)
          if (!entry) return {status:'rebaseline'}
          entries.push(entry)
        }
        return {status:'page',entries,head:count}
      }

      const receipt = root.collection('receipts').doc(op.operationId)
      charge({reads:1})
      const prior = (await tx.get(receipt)).data()
      if (prior) {
        if (prior.deviceId !== deviceId || prior.payloadDigest !== op.payloadDigest) return {status:'reused'}
        const {sequence,revision,status,operationId,payloadDigest} = prior.result ?? {}
        if (prior.operationId !== op.operationId || !Number.isSafeInteger(sequence) || sequence < 1 ||
            sequence > count || status !== 'accepted' || operationId !== op.operationId || payloadDigest !== op.payloadDigest)
          return {status:'rebaseline'}
        charge({reads:1})
        const entry = await changeAt(await tx.get(changes.doc(String(sequence))), sequence, actor)
        if (!entry || entry.revision !== revision || entry.operation.payloadDigest !== payloadDigest) return {status:'rebaseline'}
        return {status:'accepted',operationId,payloadDigest,sequence,revision}
      }
      if (count === capacity) return {status:'quota'}
      const scan = Math.min(capacity, count + 1)
      charge({reads:scan})
      const history = await tx.get(changes.orderBy('sequence').limit(scan))
      if (history.size !== count) return {status:'rebaseline'}
      const journal = {ownerUid:uid,workspaceId,changes:[]}
      const revisions = new Map()
      const operations = new Set()
      for (const item of history.docs) {
        const entry = await changeAt(item, journal.changes.length + 1, actor)
        if (!entry || operations.has(entry.operation.operationId)) return {status:'rebaseline'}
        const {entityId,operationId} = entry.operation
        const expected = (revisions.get(entityId) ?? 0) + 1
        if (entry.revision !== expected) return {status:'rebaseline'}
        revisions.set(entityId, expected)
        operations.add(operationId)
        journal.changes.push(entry.operation)
      }
      if (operations.has(op.operationId)) return {status:"rebaseline"}
      const result = await submit(journal, actor, op)
      if (result.status !== 'accepted') return result
      const {sequence,revision,operationId,payloadDigest} = result
      requireCurrent(actor, signal)
      charge({writes:4})
      tx.set(root,{sequence},{merge:true})
      tx.create(changes.doc(String(sequence)),{sequence,operation:op,revision})
      tx.create(receipt,{operationId,deviceId,payloadDigest,result})
      tx.set(root.collection('heads').doc(op.entityId),{revision,operationId,deleted:op.action==='delete'})
      return result
    })
  }
  return Object.assign(exchange, {diagnostic:context.diagnostic})
}
