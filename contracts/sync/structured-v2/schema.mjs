import {id} from '../../../src/sync/protocol.ts'
import {validDay, validZone} from '../../../src/study/intervals.ts'

export const maxRecords = 256
export const maxBytes = 128 * 1024
const boolean = value => typeof value === 'boolean'
const nullable = predicate => value => value === null || predicate(value)
const integer = (min,max) => value => Number.isSafeInteger(value) && value >= min && value <= max
const enumOf = (...values) => value => values.includes(value)
const equality = expected => value => value === expected
const natural = integer(1,10_000)
const minutes = integer(1,1440)
const day = value => typeof value === 'string' && value.length === 10 && validDay(value)
const wall = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
const zone = value => typeof value === 'string' && value.length <= 80 &&
  (value === 'UTC' || /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/.test(value)) && validZone(value)
const plain = max => value => typeof value === 'string' && value.length <= max && value.trim().length > 0 &&
  !/[<>\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value.replace(/[\u200c\u200d]/g,'')) &&
  !/(?:^|\s)(?:[a-z]:[\\/]|\\\\|\/(?:[^/\s]+\/)|~\/)/iu.test(value) &&
  !/\b(?:https?|file|data|blob):\S+/i.test(value)
const title = plain(120)
const studyText = plain(240)
const instant = value => typeof value === 'string' && value.length === 24 &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value

export const map = value => value !== null && typeof value === 'object' &&
  Object.getPrototypeOf(value) === Object.prototype

export function shape(value, fields) {
  return map(value) && Object.keys(value).length === Object.keys(fields).length &&
    Object.entries(fields).every(([key,valid]) => Object.hasOwn(value,key) && valid(value[key]))
}

export const list = (predicate, max, min = 0) => value =>
  Array.isArray(value) && value.length >= min && value.length <= max &&
  Object.keys(value).length === value.length && Array.from(value).every(predicate)

const ids = max => value => list(id,max)(value) && new Set(value).size === value.length
const maybeId = nullable(id)
const scoped = {subjectId:id}
const syllabus = {...scoped,syllabusRefIds:ids(12)}
const slot = {wallTime:wall,zone,durationMinutes:minutes}
const blockType = enumOf('study','sleep','free')
const span = value => shape(value,{start:instant,end:instant})
const studySource = enumOf('manual','timer')
const rules = value => shape(value,{frequency:enumOf('daily','weekly'),interval:integer(1,52),until:nullable(day)})
const response = value => shape(value,{optionIds:ids(8),shortText:nullable(studyText)})
const attemptItem = value => shape(value,{
  questionVersionId:id,answerVersionId:id,response,mark:enumOf('correct','incorrect','ungraded'),
})

const schemas = {
  subject:{title,archived:boolean},
  unit:{...scoped,title,archived:boolean},
  chapter:{...scoped,unitId:maybeId,title,archived:boolean},
  task:{...scoped,chapterId:maybeId,title,completed:boolean,dueDate:nullable(day),
    priority:enumOf('low','medium','high'),estimatedMinutes:integer(0,1440)},
  subtask:{taskId:id,title,done:boolean},
  goal:{subjectId:maybeId,title,category:enumOf('daily','weekly','subject','tasks','syllabus','revision'),
    metric:enumOf('study-minutes','tasks','milestones'),target:natural,deadline:nullable(day)},
  milestone:{goalId:id,title,dueDate:nullable(day),taskId:maybeId,done:nullable(boolean)},
  series:{subjectId:maybeId,title,blockType,startsOn:day,...slot,rule:rules,exceptionIds:ids(100)},
  plannedSession:{subjectId:maybeId,taskId:maybeId,title,blockType,date:day,...slot,
    seriesId:maybeId,originalDate:nullable(day),state:enumOf('scheduled','moved','removed')},
  focus:{...scoped,taskId:maybeId,start:instant,end:instant,zone,source:studySource,breaks:list(span,100)},
  syllabusRef:{...scoped,unitId:maybeId,chapterId:maybeId},
  exam:{...syllabus,title,date:day,wallTime:nullable(wall),zone:nullable(zone),weightBasisPoints:integer(0,10_000)},
  deck:{...syllabus,title},
  card:{deckId:id,front:studyText,back:studyText},
  reviewEvent:{cardId:id,reviewedAt:instant,rating:enumOf('again','hard','good','easy')},
  questionSet:{...syllabus,title,durationMinutes:minutes},
  question:{questionSetId:id,currentVersionId:id,currentAnswerVersionId:id},
  questionVersion:{questionId:id,version:natural,mode:enumOf('single','multiple','short'),prompt:studyText,
    options:list(value => shape(value,{id,label:studyText}),8)},
  answerVersion:{questionVersionId:id,version:natural,response},
  attempt:{questionSetId:id,submittedAt:instant,responses:list(attemptItem,40,1)},
  resourceRef:{...scoped,syllabusRefId:maybeId,resourceType:enumOf('note','pdf','attachment')},
}

export const ownerFields = {project:id,uid:id,workspace:id}

export function recordShape(value) {
  if (!map(value) || typeof value.type !== 'string' || !Object.hasOwn(schemas,value.type)) return false
  return shape(value,{type:equality(value.type),id,...schemas[value.type]})
}

export function snapshotShape(value) {
  return shape(value,{schema:equality('studyflow.structured'),schemaVersion:equality(2),
    owner:owner => shape(owner,ownerFields),records:list(recordShape,maxRecords),retiredIds:ids(maxRecords*2)})
}
