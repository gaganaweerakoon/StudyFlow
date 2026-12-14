import {verifySync} from '../auth/sync.mjs'
import {submit, validate} from '../../src/sync/protocol.ts'
import {checkTarget, demo} from '../../src/sync/environment.ts'

// Isolated pilot only. A bounded journal permits complete base reconstruction.
// No live client factory or public HTTP route.
export function emulatorExchange(app, auth, db) {
  checkTarget(app.options.projectId,db.databaseId,'emulator')
  if (auth.app!==app || db.projectId!==demo ||
      process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080' ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099') throw Error('emulator required')
  return async (bearer,workspaceId,request) => {
    try {
      const actor=await verifySync(auth,demo,bearer,workspaceId)
      const {uid,deviceId}=actor
      const root=db.doc('users/'+uid+'/workspaces/'+workspaceId)
      const changes=root.collection('changes')
      const read=request.kind==='pull', cursor=request.cursor
      if (read && (!Number.isSafeInteger(cursor) || cursor<0)) return {status:'invalid'}
      if (!read && request.kind!=='push') return {status:'invalid'}
      const op=read?null:structuredClone(request.operation)
      if (!read && (!op || op.ownerUid!==uid || op.workspaceId!==workspaceId ||
          op.deviceId!==deviceId)) return {status:'denied'}
      if (!read) {
        const reason=await validate(op)
        if (reason) return {status:reason}
      }
      return await db.runTransaction(async tx=>{
        const member=(await tx.get(root.collection('devices').doc(deviceId))).data()
        if (!member || member.ownerUid!==uid || member.workspaceId!==workspaceId ||
            member.deviceId!==deviceId || member.enabled!==true || member.epoch!==actor.epoch ||
            member[read?'read':'write']!==true || actor.expires<=Date.now()) return {status:'denied'}
        const count=(await tx.get(root)).get('sequence') ?? 0
        if (!Number.isSafeInteger(count) || count<0 || count>128) return {status:'rebaseline'}
        if (read) {
          if (cursor>count) return {status:'rebaseline'}
          const page=await tx.get(changes.orderBy('sequence').startAfter(cursor).limit(16))
          if (page.size!==Math.min(16,count-cursor)) return {status:'rebaseline'}
          return {status:'page',entries:page.docs.map(d=>d.data()),head:count}
        }
        const receipt=root.collection('receipts').doc(op.operationId)
        const prior=(await tx.get(receipt)).data()
        if (prior) return prior.payloadDigest===op.payloadDigest ? prior.result : {status:'reused'}
        if (count===128) return {status:'quota'}
        const history=await tx.get(changes.orderBy('sequence').limit(128))
        if (history.size!==count || history.docs.some((d,i)=>d.data().sequence!==i+1))
          return {status:'rebaseline'}
        const journal={ownerUid:uid,workspaceId,changes:history.docs.map(d=>d.data().operation)}
        const result=await submit(journal,actor,op)
        if (result.status!=='accepted') return result
        const {sequence,revision,operationId,payloadDigest}=result
        tx.set(root,{sequence},{merge:true})
        tx.create(changes.doc(String(sequence)),{sequence,operation:op,revision})
        tx.create(receipt,{operationId,deviceId,payloadDigest,result})
        tx.set(root.collection('heads').doc(op.entityId),{revision,operationId,deleted:op.action==='delete'})
        return result
      },{maxAttempts:3})
    } catch (error) {
      if (error?.message==='denied' || error?.code===7) return {status:'denied'}
      return {status:error?.code===8?'quota':'unavailable'}
    }
  }
}
