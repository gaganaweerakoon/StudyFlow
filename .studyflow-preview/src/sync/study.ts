import type { Session, Sessions } from '../account/session.ts'
import { applyStudy, type StudyState, type Command } from '../study/operations.ts'
import { digest, records, submit, type Journal, type Operation, type Fields } from './protocol.ts'

function slot(date: string, startHour: number, durationHours: number, zone: string) {
  const minutes = startHour * 60
  if (!Number.isInteger(minutes)) throw Error('Unsupported wall time')
  const two = (n:number) => String(n).padStart(2, '0')
  return {date, zone, durationMinutes: durationHours * 60,
    wallTime: two(Math.floor(minutes / 60)) + ':' + two(minutes % 60)}
}

// Call on a private snapshot after authorization. Commit the returned draft and
// chosen outbox atomically under the original session. No network in this step.
export async function prepareStudySync(
  sessions: Pick<Sessions,'check'>, session: Session, study: StudyState,
  journal: Journal, command: Command, now: number,
  options: {recurrence?: 'daily'|'weekly', capture?: 'manual'|'timer'} = {}
) {
  sessions.check(session)
  if (session.project !== study.project || session.uid !== study.ownerUid ||
      session.workspace !== study.workspaceId || journal.ownerUid !== session.uid ||
      journal.workspaceId !== session.workspace) throw Error('Wrong workspace')
  const result = applyStudy(study, command, now)
  if (result.status !== 'prepared') return result
  const {next,receipt} = result
  const {operationId,entityId} = receipt
  if (journal.changes.some(c => c.operationId === operationId)) throw Error('Operation collision')
  const baseRevision = records(journal).get(entityId)?.revision ?? 0
  const a = command.action
  let action: Operation['action'] = 'edit', entityType: string, changedFields: Fields
  switch (a.kind) {
    case 'createTask':
      action = 'create'
      entityType = 'task'
      changedFields = {title:a.task.title,subjectId:a.task.subjectId,completed:false}
      break
    case 'complete': case 'reopen':
      entityType = 'task'
      changedFields = {completed:a.kind==='complete'}
      break
    case 'schedule': {
      action = 'create'
      entityType = 'planner'
      const b = a.block
      if (b.occurrence && !options.recurrence) throw Error('Missing series rule')
      changedFields = {title:b.title,subjectId:b.subjectId,taskId:b.linkedTaskId ?? null,
        ...slot(b.date,b.startHour,b.durationHours,b.zone),
        seriesId:b.occurrence?.seriesId ?? null, originalDate:b.occurrence?.originalDate ?? null,
        recurrence:b.occurrence ? options.recurrence : 'none',exceptionIds:[]}
      break
    }
    case 'move':
      entityType = 'planner'
      changedFields = slot(a.slot.date,a.slot.startHour,a.slot.durationHours,a.slot.zone)
      break
    case 'removeOccurrence': case 'cancel':
      entityType = a.kind==='cancel' ? 'focus' : 'planner'
      action = 'delete'
      changedFields = {}
      break
    case 'record': case 'correct': case 'undo': {
      entityType = 'focus'
      const past = next.history.find(h=>h.id===entityId)?.versions.at(-1)
      if (a.kind==='undo' && (!past || records(journal).get(entityId)?.deleted))
        return {status:'local-review' as const,next,receipt,reason:'tombstone'}
      if (!past) throw Error('Review historical removal')
      if (past.source!=='pip' && !options.capture) throw Error('Missing capture method')
      action = a.kind==='record' ? 'create' : 'edit'
      changedFields = {subjectId:past.subjectId,zone:past.zone,
        start:new Date(past.start).toISOString(),end:new Date(past.end).toISOString(),
        breaks:past.breaks.map(b=>({start:new Date(b.start).toISOString(),end:new Date(b.end).toISOString()})),
        source:past.source==='pip' ? 'manual' : options.capture}
      break
    }
    default: throw Error('Multiple records require reviewed individual operations')
  }
  const op:Operation = structuredClone({protocolVersion:1,operationId,ownerUid:session.uid,
    workspaceId:session.workspace,deviceId:session.device,entityType,entityId,baseRevision,
    action,changedFields,origin:'windows',createdAt:new Date(now).toISOString(),payloadDigest:''})
  const draft = structuredClone(journal)
  op.payloadDigest = await digest(op)
  const local = await submit(draft,{uid:session.uid,deviceId:session.device,workspaceId:session.workspace},op,now)
  sessions.check(session)
  if (local.status!=='accepted') throw Error('Review projection: '+local.status)
  return {status:'prepared' as const, next, receipt, journal:draft, operation:op}
}
