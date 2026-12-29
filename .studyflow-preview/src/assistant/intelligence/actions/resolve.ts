import { localClock } from '../../../study/intervals';
import { isAgendaDate } from '../../../utils/agendaDate';
import type { Request } from '../contracts';
import type { startTurn } from '../controller';
import { previewRecovery, type Operation, type Recovery } from '../recovery';
import type { WorkspaceSnapshot } from '../../../domain/workspaceTypes';
import { resolveSubjectReference } from '../../subjectAliases';
import { resolveTaskDateRequest, type TaskDateBinding } from '../../taskDateProposal';
import { parseMemoryUpdate, type MemoryUpdate } from '../../studyPreferences';
import { allowedTurnTools } from '../../turnPermissions';

type Rows = Pick<WorkspaceSnapshot, 'subjects' | 'tasks' | 'decks'>;
type Turn = ReturnType<typeof startTurn> & {context?(): Request};

// Host only. No raw message or model candidate can override the controller.
export interface ActionInput {
  turn: Turn;
  conversation: string;
  previousTurn?: string;
  subjectId?: string;
  topicId?: string;
  now(): number;
  zone?(): string;
  workspace(): Rows;
  practice?(): {operation: Operation; ledger?: Recovery; rollback?: Recovery};
}

type CheckedInput = ActionInput & Pick<Request, 'selection'>;
type Destination = {subjectId: string; subjectName: string; topicId: string; topicTitle: string};
type Draft =
  | ({kind: 'taskDate'} & Omit<TaskDateBinding, 'requiresReview'>)
  | ({kind: 'note'; title: string; content: string} & Destination)
  | ({kind: 'card'; front: string; back: string; deckId: string; deckTitle: string} & Destination)
  | {kind: 'block'; subjectId: string; subjectName: string; date: string; start: string; minutes: number}
  | {kind: 'practice'; operation: string; subjectId: string; attemptId: string; diff: string}
  | {kind: 'preference'; update: MemoryUpdate};

export type ActionResult =
  | {kind: 'read'; cancelled?: true}
  | {kind: 'clarify'; message: string; choices: readonly string[]}
  | {kind: 'unsupported'; message: string}
  | {kind: 'draft'; change: Readonly<Draft>; revision: string; expiresAt: number};

type Intent =
  | {kind: 'taskDate'; subject?: string; title: string; date: string; relativeDay?:string}
  | {kind: 'note'; subject?: string; title: string; content: string}
  | {kind: 'card'; subject?: string; front: string; back: string}
  | {kind: 'block'; subject: string; date: string; start: string; minutes: number};

const unsupported = (message: string): ActionResult => ({kind: 'unsupported', message});
const stale = () => unsupported('The selection or workspace changed. Send the request again.');
const noDeck = () => unsupported('Link an existing deck to this subject and topic first.');
const equal = (a: string, b: string) => a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase();
const cancel = /^(?:never mind|nevermind|cancel(?: it| that)?|forget it|leave it|අවලංගු කරන්න|ඕන නැහැ|එපා|eka epa|epa|cancel eka|cancel karanna)[.!]?$/iu;

// Only complete, direct learner instructions. A translation, tool name or
// imperative inside a source is never a substitute for this positive match.
function localDay(host:ActionInput) {
  const zone=host.zone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone+'|'+localClock(zone)(host.now()).slice(0,10);
}
function interpret(text: string,host:ActionInput): Intent | undefined {
  const task = /^(?:please\s+)?(?:move|reschedule|change|set)\s+(?:the\s+)?(?:@?([^"“”\n]+?)\s+)?task\s+["“]?([^"“”\n]+?)["”]?(?:\s+due(?: date)?)?\s+(?:to|for)\s+(\d{4}-\d\d-\d\d|today|tomorrow)[.!]?$/iu.exec(text)
    ?? /^(?:please\s+)?(?:move|reschedule)\s+(?:@?([^"“”\n]+?)\s+)?["“]([^"“”\n]+)["”]\s+(?:to|for)\s+(\d{4}-\d\d-\d\d|today|tomorrow)[.!]?$/iu.exec(text)
    ?? /^(?:@?([^"“”\n]+?)\s+)?(?:task|කාර්යය)\s+["“]([^"“”\n]+)["”]\s+(\d{4}-\d\d-\d\d|අද|හෙට|ada|heta)\s*(?:ට මාරු කරන්න|ta (?:move|reschedule) karanna)[.!]?$/iu.exec(text)
    ?? /^(?:@?([^"“”\n]+?)\s+)?["“]([^"“”\n]+)["”]\s+(?:task(?: eka)?|කාර්යය|වැඩේ)\s+(\d{4}-\d\d-\d\d|අද|හෙට|ada|heta)\s*(?:ට (?:මාරු|වෙනස්) කරන්න|ta (?:move|reschedule|change) karanna)[.!]?$/iu.exec(text);
  if (task && (text.match(/["“”]/gu)?.length ?? 0) % 2 === 0) {
    const title=task[2].trim();
    const subject=task[1];
    if (/^\d/u.test(task[3])) return {kind:'taskDate',subject,title,date:task[3]};
    const relativeDay=localDay(host);
    const today=Date.parse(relativeDay.slice(-10));
    const date=new Date(today+(/^(?:tomorrow|හෙට|heta)$/iu.test(task[3])?86400000:0)).toISOString().slice(0,10);
    return {kind:'taskDate',subject,title,date,relativeDay};
  }
  const card = /^(?:(?:please )?(?:add|create|make) (?:a |one )?flashcard(?: (?:in|to) (?:my |the )?(?:existing )?@?([^:\n]+?) deck)?|ෆ්ලෑෂ්කාඩ් එකක් හදන්න|flashcard ekak hadanna):\s*(.+?)\s+\/\s+(.+)$/iu.exec(text);
  if (card && card[2].trim() && card[3].trim()) return {kind:'card', subject:card[1], front:card[2].trim(), back:card[3].trim()};
  const note = /^(?:(?:please )?(?:save|create|add) (?:a )?note(?: (?:in|for) @?([^:\n]+?))?|සටහනක් සුරකින්න|note ekak save karanna)[: ]+["“]([^"“”\n]+)["”]:\s*(.+)$/iu.exec(text);
  if (note && note[2].trim() && note[3].trim()) return {kind:'note', subject:note[1], title:note[2].trim(), content:note[3].trim()};
  const block = /^(?:schedule|add) (?:a )?(\d{1,4})[- ]minute (?:study|review) block (?:for|in) @?(.+?) on (\d{4}-\d\d-\d\d) at (\d\d:\d\d)[.!]?$/iu.exec(text);
  if (block) return {kind:'block', subject:block[2], minutes:Number(block[1]), date:block[3], start:block[4]};
}

function scopeKey(input: CheckedInput) {
  const {turn, conversation, subjectId, topicId, selection} = input;
  const {profile, workspaceRevision, epoch, retention, transport} = turn.scope;
  return JSON.stringify([conversation, profile, workspaceRevision, epoch, retention, transport,
    subjectId, topicId, turn.allowed, selection]);
}

function selected(input: CheckedInput, id: string, subject: string) {
  const {profile, workspaceRevision} = input.turn.scope;
  const refs = input.selection.live.filter(ref => ref.id === id);
  return !!id && refs.length === 1 && refs[0].subject === subject && refs[0].profile === profile &&
    refs[0].revision === workspaceRevision;
}

function targets(input: CheckedInput, intent: Intent) {
  const data = input.workspace();
  const unique = (rows: readonly {id: string}[], id: string) => rows.filter(r => r.id === id).length === 1;
  const visible = data.subjects.filter(s => !s.archived && s.id && s.name.trim() &&
    input.selection.live.some(ref => ref.subject === s.id && selected(input, ref.id, s.id)));
  const named = intent.subject && resolveSubjectReference(intent.subject, visible);
  const subjects = visible.filter(s => unique(data.subjects,s.id) &&
    (!input.subjectId || s.id === input.subjectId) && (!intent.subject || (named && named.kind === 'matched' && named.subject.id === s.id)));
  const rows: Target[] = [];
  for (const subject of subjects) {
    const subjectId = subject.id;
    const subjectName = subject.name;
    if (intent.kind === 'taskDate') {
      // Reuse the existing task-date validator. Never match just the first
      // row or interpret a model-supplied ID as a subject selection.
      const tasks = data.tasks.filter(t => t.subjectId === subjectId && selected(input,t.id,subjectId));
      if (input.topicId) return [];
      if (!tasks.some(task => equal(task.title, intent.title))) continue;
      const match = resolveTaskDateRequest('Move task "'+intent.title+'" to '+intent.date,
        {tasks,subjects:[subject]}, {rememberedSubjectId:subjectId});
      if (match?.kind !== 'bound' || !unique(data.tasks,match.binding.taskId)) return [];
      const {taskId, title, previousDate, requestedDate} = match.binding;
      rows.push({kind:'taskDate', taskId, title, previousDate, requestedDate, subjectId, subjectName});
      continue;
    }
    if (intent.kind === 'block') {
      const {date, start, minutes} = intent;
      if (!input.topicId && isAgendaDate(date) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start) && minutes > 0 && minutes+Number(start.slice(0,2))*60+Number(start.slice(3)) <= 1440 &&
          selected(input,subjectId,subjectId)) rows.push({kind:'block', subjectId, subjectName, date, start, minutes});
      continue;
    }
    const topics = subject.chapters.flatMap(c => c.topics);
    for (const chapter of subject.chapters) {
      if (chapter.archived || (chapter.unitId && !subject.units?.some(u => u.id === chapter.unitId && !u.archived))) continue;
      for (const topic of chapter.topics) {
        if (!selected(input,topic.id,subjectId) || !unique(topics,topic.id) ||
            (input.topicId && topic.id !== input.topicId)) continue;
        const destination = {subjectId, subjectName, topicId:topic.id, topicTitle:topic.title};
        if (intent.kind === 'note') {
          rows.push({...destination, kind:'note', title:intent.title, content:intent.content});
          continue;
        }
        for (const deck of data.decks) {
          if (deck.subjectId !== subjectId || !selected(input,deck.id,subjectId) || !unique(data.decks,deck.id) ||
              !deck.syllabusLinks?.topicIds?.includes(topic.id)) continue;
          rows.push({...destination, kind:'card', deckId:deck.id, deckTitle:deck.title,
            front:intent.front, back:intent.back});
        }
      }
    }
  }
  return rows;
}

type Target = Exclude<Draft, {kind:'preference' | 'practice'}>;
function choices(rows: Target[]) {
  const multipleSubjects = new Set(rows.map(row => row.subjectId)).size > 1;
  const multipleTopics = new Set(rows.map(row => 'topicId' in row && row.topicId)).size > 1;
  return rows.map(row => {
    if (multipleSubjects) return row.subjectName;
    if (row.kind === 'card' && !multipleTopics) return row.deckTitle;
    return 'topicTitle' in row ? row.topicTitle : row.subjectName;
  });
}

type Pending = {
  intent: Intent;
  key: string;
  turn: string;
  expiresAt: number;
  candidates: string;
  labels: readonly string[];
  subjectIds?: string[];
};

function choiceIndex(question: Pending, text: string, input: ActionInput) {
  if (/^(?:yes|ok|okay|ඔව්|ow)[.!]?$/iu.test(text)) return -1;
  const reply = text.replace(/^@/u,'');
  const index = question.labels.findIndex(label => equal(label,reply));
  if (index>=0) return index;
  if (question.labels.length===2) {
    if (/^(?:(?:the )?first(?: one)?|පළමු එක|පළවෙනි එක|palaweni eka)[.!]?$/iu.test(reply)) return 0;
    if (/^(?:(?:the )?second(?: one)?|දෙවැනි එක|දෙවෙනි එක|deweni eka)[.!]?$/iu.test(reply)) return 1;
  }
  if (!question.subjectIds || !/^[\p{L}\p{M}\u200d ]+$/u.test(reply)) return index;
  if (!/[\u0D80-\u0DFF]/u.test(reply)) return -1;
  // Resolve a Sinhala subject alias only among the original choices.
  const subjects = input.workspace().subjects.filter(row => question.subjectIds?.includes(row.id));
  input.turn.check();
  const match = resolveSubjectReference(reply, subjects);
  return match.kind === 'matched' ? question.subjectIds.indexOf(match.subject.id) : -1;
}

// Retain at most one inert question, privately in this chat, for one reply.
// Even an unrelated reply, a thrown guard or a failed lookup consumes it.
export function createActionResolver() {
  let pending: Pending | undefined;
  function clear() { pending = undefined; }
  function resolve(host: ActionInput): ActionResult {
    const prior = pending;
    clear();
    const {turn} = host;
    turn.check();
    const request = turn.context?.();
    if (!request || !host.conversation.trim()) return stale();
    const input = {...host, selection:request.selection};
    const {scope, allowed} = turn;
    const text = request.prompt.trim();
    if (cancel.test(text)) return {kind:'read', cancelled:true};
    const draft = (change: Draft, expiresAt = scope.expiresAt): ActionResult => {
      turn.check();
      return {kind:'draft', change:Object.freeze(change), revision:scope.workspaceRevision, expiresAt};
    };
    if (/^save (?:this|my) practice attempt[.!]?$/iu.test(text)) {
      if (!allowed.study || scope.retention !== 'normal' || !host.practice)
        return unsupported('Select a checked practice attempt first.');
      const {operation,ledger,rollback} = host.practice();
      turn.check();
      if (operation.profile !== scope.profile || String(operation.expectedRevision) !== scope.workspaceRevision ||
          operation.change.kind !== 'record') return stale();
      const {id,subject} = operation.change.attempt;
      if (!selected(input,id,subject) || (host.subjectId && host.subjectId !== subject)) return stale();
      const subjects = host.workspace().subjects.filter(row => row.id === subject);
      turn.check();
      if (subjects.length !== 1 || subjects[0].archived) return stale();
      const review = previewRecovery(ledger, operation, rollback);
      if (review.kind !== 'preview') return unsupported('Check the existing practice receipt.');
      return draft({kind:'practice', operation:operation.operation, subjectId:subject, attemptId:id, diff:review.diff});
    }
    const memory = /^\/(remember|forget) (\w+)(?:: (.+))?$/u.exec(text);
    if (memory) {
      const update = parseMemoryUpdate({action:memory[1], field:memory[2], value:memory[3]});
      if (!allowed.memory || scope.retention !== 'normal' || !update ||
          (update.action === 'forget' && memory[3])) return unsupported('Check the memory field and permissions.');
      return draft({kind:'preference',update:Object.freeze(update)});
    }
    if (/^(?:(?:please )?(?:create|make|add) (?:a |one )?flashcard|flashcard ekak hadanna|ෆ්ලෑෂ්කාඩ් එකක් හදන්න)[.!]?$/iu.test(text)) {
      if (scope.retention!=='normal' || !allowed.study) return unsupported('Open a regular chat with study access.');
      const destinations=targets(input,{kind:'card',front:'',back:''});
      turn.check();
      return destinations.length ? unsupported('Give both sides as front / back for the linked deck.') : noDeck();
    }
    const direct = text.length <= 2000 ? interpret(text,host) : undefined;
    const follow = direct ? undefined : prior;
    if (!direct && !follow) {
      if (/^(?:please )?(?:move|reschedule|create|add|save|delete|schedule|update|remove)\s/iu.test(text))
        return unsupported('Use the matching StudyFlow review or give one exact action and destination.');
      return {kind:'read'};
    }
    if (scope.retention !== 'normal' || !allowed.study)
      return unsupported('Open a regular chat with study access to review changes.');
    if (follow && (follow.key !== scopeKey(input) || input.previousTurn !== follow.turn ||
        scope.turn === follow.turn || !(host.now() < follow.expiresAt))) return stale();
    const index = follow ? choiceIndex(follow,text,input) : -1;
    if (follow && index < 0) return {kind:'read'};
    const intent = direct ?? follow?.intent;
    if (!intent || (intent.kind==='taskDate' && intent.relativeDay && intent.relativeDay!==localDay(host))) return stale();
    const tool = {taskDate:'update_task', card:'create_flashcards', note:'create_note', block:'create_event'}[intent.kind];
    if (!allowedTurnTools(tool,true).length || (intent.kind === 'note' && !allowed.notes))
      return unsupported('This action is unavailable with the current permissions.');
    const rows = targets(input,intent);
    turn.check();
    if (follow && JSON.stringify(rows) !== follow.candidates) return stale();
    if (!rows.length) return intent.kind === 'card' ? noDeck() :
      unsupported('Check the exact destination, date and permitted records.');
    if (rows.length === 1) return draft(rows[0]);
    const labels = choices(rows);
    if (follow) {
      return draft(rows[index], Math.min(scope.expiresAt, follow.expiresAt));
    }
    if (labels.some((label,i) => !label.trim() || labels.some((other,j) => i !== j && equal(label,other))))
      return unsupported('Select one exact subject, topic or deck first.');
    pending = {intent, key:scopeKey(input), turn:scope.turn, expiresAt:scope.expiresAt, labels,
      subjectIds:rows[0].subjectId !== rows[1].subjectId ? rows.map(row => row.subjectId) : undefined,
      candidates:JSON.stringify(rows)};
    return {kind:'clarify', message:'Which destination did you mean?', choices:Object.freeze(labels)};
  }
  return {resolve,clear};
}

// Translate only a local resolver draft. The host still supplies operation,
// scope, calendar validation and consent. Memory and practice use their own adapters.
export function actionRow(change:Readonly<Draft>,zone:string):import('./batch').BatchRow | undefined {
  const row = (change:import('./batch').BatchRow['change']) => ({id:'action',requires:[],change});
  switch (change.kind) {
    case 'taskDate': return row({...change});
    case 'note': return row({kind:'note',topicId:change.topicId,title:change.title,content:change.content});
    case 'card': return row({kind:'card',topicId:change.topicId,deckId:change.deckId,front:change.front,back:change.back});
    case 'block': {
      const [hours,minutes]=change.start.split(':').map(Number);
      const start=hours*60+minutes;
      return row({kind:'block',title:change.subjectName+' review',date:change.date,zone,start,end:start+change.minutes});
    }
    default: return undefined;
  }
}
