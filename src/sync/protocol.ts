// Wire v1. Accept decoded JSON only. Scope each journal to one verified workspace.
export type Fields = Record<string, any>
export type Operation = {
  protocolVersion: number, ownerUid: string, workspaceId: string, deviceId: string,
  operationId: string, entityType: string, entityId: string, baseRevision: number,
  action: 'create' | 'edit' | 'delete', changedFields: Fields,
  origin: 'windows' | 'android', createdAt: string, payloadDigest: string
}
export type Principal = {uid: string, workspaceId: string, deviceId: string}
export type Journal = {ownerUid: string, workspaceId: string, changes: Operation[]}

export function canonical(value: any): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (map(value)) return '{' + Object.keys(value).sort().map(k =>
    JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
  return JSON.stringify(value)
}
export async function digest({payloadDigest, ...body}: Operation) {
  const bytes = new TextEncoder().encode(canonical(body))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('')
}

const map = (x: any) => x !== null && typeof x === 'object' && !Array.isArray(x)
export const id = (x: any) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x)
const title = (x: any) => typeof x === 'string' && x.trim().length > 0 &&
  x.length <= 120 && !/[<>\p{Cc}\p{Cs}]/u.test(x)
const instant = (x: any) => typeof x === 'string' && x.length === 24 &&
  Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x
const date = (x: any) => typeof x === 'string' && instant(x+'T00:00:00.000Z')
const zone = (x: any) => typeof x === 'string' &&
  (x === 'UTC' || x === 'Etc/UTC' || Intl.supportedValuesOf('timeZone').includes(x))
const only = (x: Fields, keys: string[]) => Object.keys(x).every(k => keys.includes(k))
const schema: Record<string, Record<string,(value: any)=>boolean>> = {
  subject: {title},
  task: {title, subjectId:id, completed:x=>typeof x === 'boolean'},
  planner: {title, subjectId:id, taskId:x=>x===null || id(x), date,
    wallTime:x=>typeof x==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x),
    zone, durationMinutes:x=>Number.isInteger(x) && x>0 && x<=1440,
    seriesId:x=>x===null || id(x), originalDate:x=>x===null || date(x),
    recurrence:x=>['none','daily','weekly'].includes(x),
    exceptionIds:x=>Array.isArray(x) && x.length<=100 && x.every(id) && new Set(x).size===x.length},
  focus: {subjectId:id, start:instant, end:instant, zone,
    source:x=>['manual','timer'].includes(x),
    breaks:x=>Array.isArray(x) && x.length<=100 && x.every(b=>map(b) &&
      only(b,['start','end']) && instant(b.start) && instant(b.end))}
}
const keys = 'protocolVersion ownerUid workspaceId deviceId operationId entityType entityId baseRevision action changedFields origin createdAt payloadDigest'.split(' ')
export async function validate(op: Operation) {
  // Check the required version before interpreting any version-specific key.
  if (map(op) && Number.isSafeInteger(op.protocolVersion) && op.protocolVersion>1) return 'version'
  if (!map(op) || !only(op,keys) || ![op.ownerUid,op.workspaceId,op.deviceId,op.operationId,op.entityId,op.entityType].every(id)
    || !Object.hasOwn(schema,op.entityType) || !Number.isSafeInteger(op.baseRevision) || op.baseRevision<0
    || !['windows','android'].includes(op.origin) || !instant(op.createdAt)
    || !['create','edit','delete'].includes(op.action) || (op.action==='create') !== (op.baseRevision===0)
    || !map(op.changedFields)) return 'invalid'
  if (op.protocolVersion!==1) return 'version'
  const fields = op.changedFields, spec = schema[op.entityType]
  if (!only(fields,Object.keys(spec)) || !Object.entries(fields).every(([k,v])=>spec[k](v))
    || (op.action==='delete') !== (Object.keys(fields).length===0)
    || (op.action==='create' && Object.keys(fields).length!==Object.keys(spec).length)) return 'invalid'
  if (await digest(op)!==op.payloadDigest) return 'digest'
}

export function records(j: Journal) {
  const rows = new Map<string,{revision:number, deleted:boolean, fields:Fields}>()
  for (const op of j.changes) {
    const old = rows.get(op.entityId)
    rows.set(op.entityId,{revision:(old?.revision??0)+1, deleted:op.action==='delete',
      fields:{...old?.fields,...op.changedFields}})
  }
  return rows
}

function validRecord(type:string, f:Fields, now:number) {
  if (type==='planner') return (f.recurrence==='none' ?
    f.seriesId===null && f.originalDate===null && !f.exceptionIds.length :
    f.seriesId!==null && f.originalDate!==null)
  if (type!=='focus') return true
  let cursor = f.start
  if (f.end<=cursor || Date.parse(f.end)>now || Date.parse(f.end)-Date.parse(cursor)>86400000) return false
  let elapsed = 0
  for (const b of f.breaks) {
    if (b.start<cursor || b.end<=b.start || b.end>f.end) return false
    elapsed += Date.parse(b.start)-Date.parse(cursor)
    cursor = b.end
  }
  return elapsed+Date.parse(f.end)-Date.parse(cursor)>0
}

// Run on a private transactional snapshot. Persist the accepted append atomically.
export async function submit(j:Journal, actor:Principal|null, input:Operation, now=Date.now()) {
  const op = structuredClone(input)
  if (!actor || !op || actor.uid!==j.ownerUid || actor.workspaceId!==j.workspaceId ||
    op.ownerUid!==actor.uid || op.workspaceId!==actor.workspaceId || op.deviceId!==actor.deviceId)
    return {status:'denied'}
  const error = await validate(op)
  if (error) return {status:error}
  const receipt = (sequence:number,revision:number) => ({
    status:'accepted',operationId:op.operationId,payloadDigest:op.payloadDigest,sequence,revision})
  const index = j.changes.findIndex(c=>c.operationId===op.operationId)
  if (index>=0) return j.changes[index].payloadDigest===op.payloadDigest ?
    receipt(index+1,j.changes.slice(0,index+1).filter(c=>c.entityId===op.entityId).length) : {status:'reused'}
  const history = j.changes.filter(c=>c.entityId===op.entityId)
  const rows = records(j), old = rows.get(op.entityId)
  if (op.baseRevision>history.length) return {status:'rebaseline'}
  if (old?.deleted || (old && history[0].entityType!==op.entityType) ||
      (history.length!==op.baseRevision && (op.action!=='edit' || history.slice(op.baseRevision)
        .some(c=>Object.keys(c.changedFields).some(k=>Object.hasOwn(op.changedFields,k))))))
    return {status:'conflict',revision:history.length}
  const f = {...old?.fields,...op.changedFields}
  if (op.entityType==='planner' && old && ['seriesId','originalDate'].some(k=>old.fields[k]!==f[k]))
    return {status:'invalid'}
  if (op.action==='delete') {
    const blockedBy = Array.from(rows).filter(([,r])=>!r.deleted &&
      [r.fields.taskId,r.fields.subjectId].includes(op.entityId)).map(([key])=>key)
    if (blockedBy.length) return {status:'linked',blockedBy}
  } else {
    if (!validRecord(op.entityType,f,now)) return {status:'invalid'}
    if (op.entityType==='planner' && f.seriesId) {
      // An occurrence keeps its key even when moved or removed.
      for (const [key,row] of rows) {
        if (key!==op.entityId && row.fields.seriesId===f.seriesId &&
            row.fields.originalDate===f.originalDate) return {status:'link'}
      }
      if (f.exceptionIds.some((key:string)=>key===op.entityId ||
          rows.get(key)?.fields.seriesId!==f.seriesId)) return {status:'link'}
    }
    for (const [key,type] of [['subjectId','subject'],['taskId','task']]) {
      if (f[key] && (rows.get(f[key])?.deleted ||
        j.changes.find(c=>c.entityId===f[key])?.entityType!==type)) return {status:'link'}
    }
    if (f.taskId && (f.seriesId || Array.from(rows).some(([key,row])=>
      key!==op.entityId && !row.deleted && row.fields.taskId===f.taskId))) return {status:'link'}
    if (f.taskId && rows.get(f.taskId)?.fields.subjectId!==f.subjectId) return {status:'link'}
    if (op.entityType==='task' && Array.from(rows.values()).some(r=>!r.deleted &&
      r.fields.taskId===op.entityId && r.fields.subjectId!==f.subjectId)) return {status:'link'}
  }
  j.changes.push(op)
  return receipt(j.changes.length,history.length+1)
}
