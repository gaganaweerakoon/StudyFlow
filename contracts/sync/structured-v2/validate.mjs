import {canonical,id} from '../../../src/sync/protocol.ts'
import {activeIntervals} from '../../../src/study/intervals.ts'
import {list,maxBytes,ownerFields,shape,snapshotShape} from './schema.mjs'

const dayMs = 86_400_000
const sameOwner = (a,b) => a.project === b.project && a.uid === b.uid && a.workspace === b.workspace
const matchesSubject = (record,subjectId) => record?.subjectId === subjectId
const activeFact = (value,now) => Date.parse(value) <= now

function applicableResponse(value, questionVersion) {
  if (questionVersion.mode === 'short') return value.optionIds.length === 0 && value.shortText !== null
  return value.shortText === null && value.optionIds.length >= 1 &&
    (questionVersion.mode !== 'single' || value.optionIds.length === 1) &&
    value.optionIds.every(id => questionVersion.options.some(option => option.id === id))
}

function inSeries(date, series) {
  const step = series.rule.interval * (series.rule.frequency === 'weekly' ? 7 : 1)
  const days = (Date.parse(date) - Date.parse(series.startsOn)) / dayMs
  return days >= 0 && days % step === 0 && (series.rule.until === null || date <= series.rule.until)
}

function uniqueFacts(records) {
  const uniqueness = new Set()
  const latestQuestions = new Map()
  const latestAnswers = new Map()
  for (const row of records) {
    let key
    if (row.type === 'plannedSession' && row.seriesId !== null) key = ['series',row.seriesId,row.originalDate]
    if (row.type === 'plannedSession' && row.taskId !== null) key = ['task',row.taskId]
    if (row.type === 'questionVersion' || row.type === 'answerVersion') {
      const question = row.type === 'questionVersion'
      const parent = question ? row.questionId : row.questionVersionId
      const latest = question ? latestQuestions : latestAnswers
      key = [row.type,parent,row.version]
      if (row.version > (latest.get(parent)?.version ?? 0)) latest.set(parent,row)
    }
    if (key) {
      const serialized = JSON.stringify(key)
      if (uniqueness.has(serialized)) return
      uniqueness.add(serialized)
    }
  }
  return {latestQuestions,latestAnswers}
}

function validateLinks(records, now) {
  const byId = new Map(records.map(row => [row.id,row]))
  const versions = uniqueFacts(records)
  if (!versions) return false
  const ofType = (id,type) => byId.get(id)?.type === type ? byId.get(id) : undefined
  const subjectLink = (id,type,subjectId) => matchesSubject(ofType(id,type),subjectId)
  const taskLink = row => row.taskId === null || subjectLink(row.taskId,'task',row.subjectId)
  const syllabusLinks = row => row.syllabusRefIds.every(id => subjectLink(id,'syllabusRef',row.subjectId))
  const blockSubject = row => (row.blockType === 'study') === (row.subjectId !== null)

  for (const row of records) {
    if (Object.hasOwn(row,'subjectId') && row.subjectId !== null && !ofType(row.subjectId,'subject')) return false
    let valid
    switch (row.type) {
      case 'chapter':
        valid = row.unitId === null || subjectLink(row.unitId,'unit',row.subjectId)
        break
      case 'task':
        valid = row.chapterId === null || subjectLink(row.chapterId,'chapter',row.subjectId)
        break
      case 'subtask':
        valid = ofType(row.taskId,'task')
        break
      case 'milestone': {
        const goal = ofType(row.goalId,'goal')
        const task = ofType(row.taskId,'task')
        valid = goal && (row.taskId === null ? typeof row.done === 'boolean' :
          row.done === null && task && (goal.subjectId === null || task.subjectId === goal.subjectId))
        break
      }
      case 'series':
        valid = blockSubject(row) && (row.rule.until === null || row.rule.until >= row.startsOn) &&
          row.exceptionIds.every(id => {
            const occurrence = ofType(id,'plannedSession')
            return occurrence?.seriesId === row.id && occurrence.state !== 'scheduled'
          })
        break
      case 'plannedSession': {
        const parent = ofType(row.seriesId,'series')
        valid = blockSubject(row) && taskLink(row) &&
          (row.seriesId === null
            ? row.originalDate === null && row.state === 'scheduled'
            : parent && row.taskId === null && row.originalDate !== null && inSeries(row.originalDate,parent) &&
              (row.state !== 'scheduled' || row.originalDate === row.date) &&
              row.blockType === parent.blockType && row.subjectId === parent.subjectId &&
              parent.exceptionIds.includes(row.id) === (row.state !== 'scheduled'))
        break
      }
      case 'focus':
        // The local interval helper also expects a capture device. The
        // candidate keeps its own approved source and reuses the time checks.
        valid = taskLink(row) && Date.parse(row.end) - Date.parse(row.start) <= dayMs &&
          activeIntervals({...row,source:'pc'},now)
        break
      case 'syllabusRef': {
        const chapter = ofType(row.chapterId,'chapter')
        valid = (row.unitId === null || subjectLink(row.unitId,'unit',row.subjectId)) &&
          (row.chapterId === null || matchesSubject(chapter,row.subjectId) && chapter.unitId === row.unitId)
        break
      }
      case 'exam':
        valid = syllabusLinks(row) && (row.wallTime === null) === (row.zone === null)
        break
      case 'deck':
      case 'questionSet':
        valid = syllabusLinks(row)
        break
      case 'card':
        valid = ofType(row.deckId,'deck')
        break
      case 'reviewEvent':
        valid = ofType(row.cardId,'card') && activeFact(row.reviewedAt,now)
        break
      case 'question': {
        const version = versions.latestQuestions.get(row.id)
        valid = ofType(row.questionSetId,'questionSet') && version?.id === row.currentVersionId &&
          versions.latestAnswers.get(version.id)?.id === row.currentAnswerVersionId
        break
      }
      case 'questionVersion':
        valid = ofType(row.questionId,'question') &&
          (row.mode === 'short' ? row.options.length === 0 : row.options.length >= 2) &&
          new Set(row.options.map(option => option.id)).size === row.options.length
        break
      case 'answerVersion': {
        const version = ofType(row.questionVersionId,'questionVersion')
        valid = version && applicableResponse(row.response,version)
        break
      }
      case 'attempt': {
        const questions = new Set()
        valid = ofType(row.questionSetId,'questionSet') && activeFact(row.submittedAt,now) &&
          row.responses.every(item => {
            const version = ofType(item.questionVersionId,'questionVersion')
            const answer = ofType(item.answerVersionId,'answerVersion')
            const question = ofType(version?.questionId,'question')
            if (!version || !question || question.questionSetId !== row.questionSetId ||
                answer?.questionVersionId !== version.id || questions.has(question.id) ||
                !applicableResponse(item.response,version)) return false
            questions.add(question.id)
            return true
          })
        break
      }
      case 'resourceRef':
        valid = row.syllabusRefId === null || subjectLink(row.syllabusRefId,'syllabusRef',row.subjectId)
        break
      default:
        valid = true
    }
    if (!valid) return false
  }
  return true
}

// The caller supplies a verified owner and a separate trusted opt-in.
// A candidate can never grant itself permission or choose its destination.
export function validateCandidate(input, owner, {enabled = false, now = Date.now()} = {}) {
  if (enabled !== true) return {status:'disabled'}
  if (!shape(owner,ownerFields)) return {status:'denied'}
  if (input?.schemaVersion !== 2) return {status:'version'}
  if (!shape(input.owner,ownerFields)) return {status:'invalid'}
  if (!sameOwner(input.owner,owner)) return {status:'denied'}
  if (!snapshotShape(input) || !Number.isSafeInteger(now) || now < 0) return {status:'invalid'}
  if (new TextEncoder().encode(JSON.stringify(input)).length > maxBytes) return {status:'invalid'}
  const retired = new Set(input.retiredIds)
  const ids = new Set()
  for (const row of input.records) {
    if (ids.has(row.id) || retired.has(row.id)) return {status:'conflict'}
    ids.add(row.id)
  }
  return validateLinks(input.records,now) ? {status:'valid'} : {status:'link'}
}

const immutableFacts = new Set(['reviewEvent','questionVersion','answerVersion','attempt'])

// Compare against the trusted prior candidate under the same owner fence.
// Only new records may introduce new identities, including a new version.
export function validateTransition(previous,next,owner,options) {
  for (const input of [previous,next]) {
    const result = validateCandidate(input,owner,options)
    if (result.status !== 'valid') return result
  }
  const rows = new Map(next.records.map(row => [row.id,row]))
  const removedTasks = previous.records.filter(row => row.type === 'task' && !rows.has(row.id))
  if (removedTasks.length) {
    // Retirement is a single reviewed action. Never accept a batch that
    // removes unrelated study, rewrites history or substitutes another link.
    if (removedTasks.length !== 1) return {status:'conflict'}
    const task = removedTasks[0]
    const expected = new Map()
    for (const row of previous.records) {
      if (row.id === task.id || (row.taskId === task.id && row.type === 'subtask')) continue
      const detached = row.taskId === task.id ? {...row,taskId:null} : row
      if (row.taskId === task.id && row.type === 'milestone') detached.done = task.completed
      expected.set(row.id,detached)
    }
    if (expected.size !== rows.size || next.records.some(row => canonical(expected.get(row.id)) !== canonical(row)))
      return {status:'conflict'}
  }
  const previousIds = new Set(previous.records.map(row => row.id))
  const priorRetired = new Set(previous.retiredIds)
  const retired = new Set(next.retiredIds)
  if (previous.retiredIds.some(id => !retired.has(id)) ||
      next.retiredIds.some(id => !priorRetired.has(id) && !previousIds.has(id))) return {status:'conflict'}

  for (const row of previous.records) {
    const replacement = rows.get(row.id)
    const occurrence = row.type === 'plannedSession' && row.seriesId !== null
    if (!replacement) {
      if (!retired.has(row.id) || immutableFacts.has(row.type) || occurrence ||
          (row.type === 'plannedSession' && row.taskId !== null && !rows.has(row.taskId))) return {status:'conflict'}
      continue
    }
    if (row.type !== replacement.type ||
        (immutableFacts.has(row.type) && canonical(row) !== canonical(replacement)) ||
        (row.type === 'question' && row.questionSetId !== replacement.questionSetId) ||
        (row.type === 'plannedSession' &&
          (row.seriesId !== replacement.seriesId || row.originalDate !== replacement.originalDate ||
            row.state === 'removed' && canonical(row) !== canonical(replacement)))) return {status:'conflict'}
  }
  return {status:'valid'}
}

export function previewTaskRemoval(snapshot,owner,taskId,options) {
  const result = validateCandidate(snapshot,owner,options)
  if (result.status !== 'valid') return result
  if (!snapshot.records.some(row => row.type === 'task' && row.id === taskId)) return {status:'missing'}
  return {status:'preview',links:snapshot.records.filter(row => row.taskId === taskId)
    .map(({id,type}) => ({id,type}))}
}

// Availability is inferred from a same-owner local registry of readable IDs.
// It never records a path or claims another device has the resource.
export function localResourceAvailability(snapshot,owner,registry,options) {
  const result = validateCandidate(snapshot,owner,options)
  if (result.status !== 'valid') return result
  if (!shape(registry,{owner:value => shape(value,ownerFields),availableIds:list(id,256)}) ||
      !sameOwner(registry.owner,owner)) return {status:'denied'}
  const ids = new Set(registry.availableIds)
  return {status:'resolved',resources:snapshot.records.filter(row => row.type === 'resourceRef')
    .map(({id}) => ({id,availability:ids.has(id) ? 'available' : 'missing'}))}
}

// Caller holds the trusted original row and the matching review from an
// owner-bound transaction. Never accept a renderer-provided prior snapshot.
export function prepareTaskRemoval(snapshot,owner,taskId,approval,options) {
  const preview = previewTaskRemoval(snapshot,owner,taskId,options)
  if (preview.status !== 'preview') return preview
  if (!approval || approval.taskId !== taskId || approval.confirmed !== true ||
      canonical(approval.links) !== canonical(preview.links) ||
      canonical(approval.reviewedSnapshot) !== canonical(snapshot)) return {status:'review'}
  const next = structuredClone(snapshot)
  const task = next.records.find(row => row.id === taskId)
  next.records = next.records.filter(row => {
    if (row.id === taskId || (row.taskId === taskId && row.type === 'subtask')) {
      next.retiredIds.push(row.id)
      return false
    }
    if (row.taskId === taskId) {
      row.taskId = null
      if (row.type === 'milestone') row.done = task.completed
    }
    return true
  })
  const result = validateTransition(snapshot,next,owner,options)
  return result.status === 'valid' ? {status:'prepared',next} : result
}
