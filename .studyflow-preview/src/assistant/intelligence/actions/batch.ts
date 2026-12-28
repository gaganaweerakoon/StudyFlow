import { canonicalJson, canonicalJsonSha256 as hash } from '../../../domain/canonicalJson';
import type { ExactDesktopWorkspaceWriter } from '../../../domain/persistenceTypes';
import type { WorkspaceSnapshot, PipWriteReceipt, StudySession } from '../../../domain/workspaceTypes';
import { planCalendarOccupancyOnDate } from '../../../utils/agendaDate';
import { day, span, snapshot as calendarSnapshot } from '../../scheduling/calendar';
import { shift } from '../../scheduling/workspace';
import { taskDateMatches, type TaskDateBinding } from '../../taskDateProposal';
import type { startTurn } from '../controller';
import type { Proposal } from '../contracts';
import { batchHandle, canUndo, editableBlock, verifyReceipt, type UndoBlock } from './reconcile';
import { previewAction } from './index';
import { validateScopedTransition, type ScopedChange, type ScopedSource } from '../memory/scoped';

type Turn = ReturnType<typeof startTurn>;
export type BlockChange = {kind:'block'; title:string; date:string; zone:string; start:number; end:number;
  linkedTaskId?:string; move?:{before:StudySession}};
type Change =
  | {kind:'card'; topicId:string; deckId:string; front:string; back:string}
  | {kind:'note'; topicId:string; title:string; content:string}
  | ({kind:'taskDate'} & Omit<TaskDateBinding,'requiresReview'>)
  | ScopedChange
  | UndoBlock
  | BlockChange;
export type BatchRow = {id:string; requires:string[]; change:Change};
export type Batch = {
  operation:string; profile:string; workspace:string; subject:string;
  expectedRevision:number; expiresAt:number; rows:BatchRow[]; selected:string[];
};
export interface BatchHost {
  turn: Turn;
  workspace(): string;
  now(): number;
  zone?(): string;
  valid?(): boolean;
  locked?(sessionId:string): boolean;
  permits?(source: ScopedSource, pageIndex:number): boolean;
  // Rebuild planner constraints, source access and evidence from live host data.
  calendar?(blocks: readonly BlockChange[]): boolean;
}
type Item = NonNullable<PipWriteReceipt['batch']>['items'][number];

function requireBatch(value:unknown, message='Refresh the action review.'): asserts value {
  if (!value) throw Error(message);
}

function unique<T extends {id:string}>(rows:T[], id:string) {
  const hits = rows.filter(row => row.id === id);
  requireBatch(id && hits.length === 1, 'Missing or ambiguous destination.');
  return hits[0];
}

// Never add an unselected dependency. Resolve in proposal order, even if
// children precede parents. A cycle, dangling reference or duplicate is invalid.
export function eligibleSelection(rows:BatchRow[], selected:string[]) {
  requireBatch(rows.length > 0 && rows.length <= 100);
  const ids = new Set(rows.map(row => row.id));
  const requested = new Set(selected);
  requireBatch(ids.size === rows.length && requested.size === selected.length &&
    selected.every(id => ids.has(id)), 'Invalid selection.');
  const visiting = new Set<string>();
  const resolved = new Map<string, boolean>();
  function check(id:string):boolean {
    if (resolved.has(id)) return resolved.get(id)!;
    requireBatch(!visiting.has(id) && id.trim(), 'Invalid dependency.');
    visiting.add(id);
    const parents = unique(rows,id).requires;
    requireBatch(Array.isArray(parents) && new Set(parents).size === parents.length);
    const enabled = parents.map(check).every(Boolean) && requested.has(id);
    visiting.delete(id);
    resolved.set(id,enabled);
    return enabled;
  }
  return [...ids].filter(check);
}

function authorize(op:Batch,host:BatchHost) {
  const {turn} = host;
  const {scope,selection} = turn.context();
  requireBatch(host.valid?.()!==false && scope.profile === op.profile && host.workspace() === op.workspace && op.workspace.trim() &&
    scope.retention === 'normal' && turn.allowed.study && op.subject.trim() && op.operation.trim() &&
    Number.isSafeInteger(op.expectedRevision) && op.expectedRevision >= 0, 'Action access changed.');
  const ids = eligibleSelection(op.rows,op.selected);
  requireBatch(ids.length && ids.length === op.selected.length, 'Select the required parent or remove its dependent row.');
  const rows = op.rows.filter(row => ids.includes(row.id));
  function target(id:string) {
    const ref = unique(selection.live.slice(),id);
    requireBatch(ref.subject === op.subject && ref.revision === scope.workspaceRevision && ref.profile === op.profile);
    return ref;
  }
  const refs = rows.map(({change}) => {
    switch (change.kind) {
      case 'card': target(change.deckId); return target(change.topicId);
      case 'note': requireBatch(turn.allowed.notes); return target(change.topicId);
      case 'taskDate': return target(change.taskId);
      case 'scopedMemory':
        requireBatch(rows.length===1 && op.rows.length===1, 'Review memory separately.');
        return target(op.subject);
      case 'undoBlock':
        requireBatch(rows.length===1 && op.rows.length===1, 'Review removal separately.');
        target(change.before.id);
        return target(op.subject);
      case 'block':
        if (change.move) target(change.move.before.id);
        if (change.linkedTaskId!==undefined) target(change.linkedTaskId);
        return target(op.subject);
      default: throw Error('Unsupported action.');
    }
  });
  turn.check();
  return {rows, anchor:refs[0], ...batchHandle(op)};
}

function verifyBlocks(data:WorkspaceSnapshot,blocks:BlockChange[],host:BatchHost,subject:string) {
  if (!blocks.length) return;
  const zone = host.zone?.();
  const now = host.now();
  requireBatch(zone && blocks.every(b => b.zone === zone && b.end <= 1440 && b.title.trim()));
  const moving = new Set<string>();
  const linked = new Set<string>();
  for (const b of blocks) {
    requireBatch(Object.keys(b).every(k=>['kind','title','date','zone','start','end','move','linkedTaskId'].includes(k)));
    if (b.move!==undefined) {
      requireBatch(b.move && Object.keys(b.move).length===1);
      const old=unique(data.sessions,b.move.before.id);
      requireBatch(!moving.has(old.id) && old.subjectId===subject && old.title===b.title &&
        old.linkedTaskId===b.linkedTaskId && hash(old)===hash(b.move.before) &&
        Math.abs(old.durationHours*60-(b.end-b.start))<1e-8 &&
        (old.date!==b.date || Math.abs(old.startHour*60-b.start)>1e-8) && editableBlock(data,old,zone,host),
        'Block changed, locked or already in use. Review the calendar again.');
      moving.add(old.id);
    }
    if (b.linkedTaskId!==undefined) {
      const task=unique(data.tasks,b.linkedTaskId);
      requireBatch(!linked.has(task.id) && task.subjectId===subject && task.status!=='done' &&
        !task.lessonSessionId && data.focusClock?.timer.taskId!==task.id &&
        !(data.goals??[]).some(g=>g.milestones.some(m=>m.taskId===task.id && (m.done || g.completedAt))) &&
        !data.sessions.some(s=>s.linkedTaskId===task.id && s.id!==b.move?.before.id && s.status!=='missed'),
        'Task link changed. Review the calendar again.');
      linked.add(task.id);
    }
  }
  const occupancy=moving.size ? {...data,sessions:data.sessions.filter(s=>!moving.has(s.id))} : data;
  const ordered = blocks.map(span).sort((a,b)=>a[0]-b[0]);
  const horizon = blocks.map(b=>b.date).sort().at(-1)!;
  // C1 checks zone transitions and real civil boundaries. No inferred time
  // credits, recurring writes or task substitutes in this lane.
  const calendar = calendarSnapshot({now:new Date(now).toISOString(),zone,horizon,revision:'review',
    windows:[],fixed:[],work:[],caps:{subjects:0,classDay:0,otherDay:0}});
  for (let i=0; i<ordered.length; i++) {
    const [start,end] = ordered[i];
    requireBatch(start >= calendar.now && (!i || ordered[i-1][1] <= start), 'Review the changed time or overlapping blocks.');
  }
  for (const b of blocks) {
    const [start,end] = span(b);
    for (const date of [shift(b.date,-1),b.date]) {
      for (const row of planCalendarOccupancyOnDate(occupancy,date)) {
        const from = day(date)+row.startHour*60;
        const to = from+row.durationHours*60;
        requireBatch(Number.isFinite(from) && to > from && (to <= start+1e-8 || from >= end-1e-8),
          'Calendar occupied. Review another time.');
      }
    }
    for (const exam of data.exams ?? []) {
      if (exam.date !== b.date) continue;
      const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(exam.time)
        ? Number(exam.time.slice(0,2))*60+Number(exam.time.slice(3)) : 0;
      requireBatch(b.end <= time, 'Check exam occupancy.');
    }
  }
  requireBatch(!data.focusClock?.timer.running && host.calendar?.(structuredClone(blocks)) === true,
    'Check live calendar constraints before saving.');
}

function plan(data:WorkspaceSnapshot,op:Batch,host:BatchHost,auth:ReturnType<typeof authorize>) {
  const {key,rows,payload,anchor} = auth;
  const {scope} = host.turn;
  requireBatch(scope.workspaceRevision === String(op.expectedRevision) && host.now() < op.expiresAt &&
    op.expiresAt <= scope.expiresAt && Number.isSafeInteger(op.expiresAt), 'Review expired or workspace changed.');
  const subject = unique(data.subjects,op.subject);
  requireBatch(!subject.archived && !data.pipWriteReceipts?.[key]);
  verifyBlocks(data,rows.flatMap(row=>row.change.kind==='block'?[row.change]:[]),host,op.subject);
  const next = {...data};
  const items:Item[] = [];
  const changes = rows.map(({id,requires,change}) => {
    const operation = hash([key,id]);
    const itemId = 'pip-'+operation;
    function record(route:Item['route'], target:string, label:string, before:unknown, after:unknown) {
      requireBatch(!items.some(i=>i.itemId===target && i.route===route), 'Duplicate target.');
      items.push({row:id,route,itemId:target,
        afterHash:hash(route==='settings' ? next.preferences.pipScopedMemory??null : after),
        ...(change.kind==='block' ? {zone:change.zone} : {}),
        ...(change.kind==='card' ? {topic:change.topicId} : {})});
      return {id,requires,route,target,label,before,after};
    }
    switch (change.kind) {
      case 'note':
      case 'card': {
        const {topicId,...content} = change;
        const chapter = subject.chapters.filter(c=>c.topics.some(t=>t.id===topicId));
        requireBatch(chapter.length===1 && !chapter[0].archived);
        if (chapter[0].unitId) requireBatch(!unique(subject.units??[],chapter[0].unitId).archived);
        const topic = unique(chapter[0].topics,topicId);
        const proposal = previewAction(next,{operation,profile:op.profile,subject:op.subject,
          topic:topicId,expectedRevision:op.expectedRevision,change:content},op.expiresAt);
        const {add} = JSON.parse(proposal.diff);
        if (change.kind==='card') {
          const deck = unique(data.decks,change.deckId);
          next.flashcards=[add.flashcards,...next.flashcards];
          return record('flashcards',add.flashcards.id,topic.title+' / '+deck.title,null,add.flashcards);
        }
        next.notes=[add.notes,...next.notes];
        return record('notes',add.notes.id,topic.title,null,add.notes);
      }
      case 'scopedMemory': {
        const {before,after} = validateScopedTransition(change,data.preferences.pipScopedMemory ?? null,{
          profile:op.profile,workspace:op.workspace,subject:op.subject,now:host.now(),
          temporary:scope.retention==='temporary',
          enabled:host.turn.allowed.memory && data.preferences.pipMemoryEnabled!==false,
          permits:(source,page) => (source.kind==='lesson' || host.turn.allowed.notes) &&
            host.permits?.(source,page)===true,
        });
        // Do not send sibling rules, excluded cues or unrelated subjects to review.
        const changed = (a:typeof before,b:typeof before) => a?.entries.find(entry =>
          !b?.entries.some(other=>canonicalJson(other)===canonicalJson(entry))) ?? null;
        const prior = changed(before,after);
        const updated = changed(after,before);
        next.preferences = {...data.preferences};
        if (after) next.preferences.pipScopedMemory=after;
        else delete next.preferences.pipScopedMemory;
        // Forget and replacement must never redisplay a withdrawn cue. The
        // full immutable transition remains bound by the payload fingerprint.
        const visible = prior && (prior.rule.kind==='checkpoint' || !host.turn.allowed.memory)
          ? {id:prior.id,subject:prior.subject,unavailable:true} : prior;
        return record('settings',itemId,'Scoped memory',visible,updated);
      }
      case 'taskDate': {
        const {taskId,previousDate,requestedDate} = change;
        const task = unique(data.tasks,taskId);
        requireBatch(task.subjectId===op.subject && change.subjectId===op.subject &&
          taskDateMatches(data,{...change,requiresReview:true},previousDate) && previousDate!==requestedDate);
        day(requestedDate);
        requireBatch(!data.goals.some(g=>g.milestones.some(m=>m.taskId===taskId)) &&
          !data.sessions.some(s=>s.linkedTaskId===taskId) && data.focusClock?.timer.taskId!==taskId,
          'Review linked tasks in Planner first.');
        const updated = {...task,dueDate:requestedDate,dueLabel:requestedDate};
        next.tasks=next.tasks.map(t=>t.id===taskId?updated:t);
        return record('tasks',taskId,task.title,task,updated);
      }
      case 'undoBlock': {
        requireBatch(canUndo(data,change,op.subject,host), 'Block changed or in use. Your changes are preserved.');
        next.sessions=next.sessions.filter(s=>s.id!==change.before.id);
        return record('planner',change.before.id,change.zone,change.before,null);
      }
      case 'block': {
        const {title,date,start,end,zone,linkedTaskId} = change;
        const timing={date,dayIndex:(new Date(date).getUTCDay()+6)%7,startHour:start/60,durationHours:(end-start)/60};
        if (change.move) {
          const before=change.move.before;
          const updated={...before,...timing};
          next.sessions=next.sessions.map(s=>s.id===before.id ? updated : s);
          return record('planner',before.id,zone,before,updated);
        }
        requireBatch(!next.sessions.some(s=>s.id===itemId) && !(next.tasks??[]).some(t=>t.lessonSessionId===itemId));
        const session:StudySession = {id:itemId,title,subjectId:op.subject,...timing,
          ...(linkedTaskId ? {linkedTaskId} : {}),status:'upcoming',blockType:'study',countsTowardStudy:true};
        next.sessions=[...next.sessions,session];
        return record('planner',itemId,zone,null,session);
      }
      default: throw Error('Unsupported action.');
    }
  });
  const first = items[0];
  const receipt:PipWriteReceipt = {summary:'Saved '+items.length+(items.length===1?' change':' changes'),
    link:{route:first.route,itemId:first.itemId,label:'Open result'},
    batch:{version:1,scope:auth.scope,payload,revision:op.expectedRevision+1,items}};
  next.pipWriteReceipts = {...data.pipWriteReceipts,[key]:receipt};
  const diff = canonicalJson({workspace:op.workspace,subject:op.subject,subjectName:subject.name,
    revision:op.expectedRevision,epoch:scope.epoch,changes,receipt});
  const proposal:Proposal = {operation:op.operation,subject:op.subject,expiresAt:op.expiresAt,diff,
    target:{profile:op.profile,id:anchor.id,revision:anchor.revision}};
  host.turn.check();
  return {proposal,receipt,next};
}

export function previewBatch(data:WorkspaceSnapshot,input:Batch,host:BatchHost):Proposal {
  const op = structuredClone(input);
  const result = plan(data,op,host,authorize(op,host));
  host.turn.parseDecision({kind:'review',proposal:result.proposal});
  return Object.freeze({...result.proposal,target:Object.freeze(result.proposal.target)});
}

export async function commitBatch(writer:ExactDesktopWorkspaceWriter,input:Batch,host:BatchHost,
  token:ReturnType<Turn['approve']>, current:()=>boolean) {
  const op = structuredClone(input);
  const check = () => {
    host.turn.check();
    requireBatch(host.valid?.()!==false && current() && host.workspace() === op.workspace && writer.exactDurableCas === true &&
      !writer.isFenced?.() && !!writer.fence && !writer.hasPending() && !writer.isBusy(), 'Workspace busy or changed.');
  };
  check();
  const auth = authorize(op,host);
  const start = await writer.inspect();
  check();
  requireBatch(start && start.revision===writer.getRevision());
  const prior = start.data.pipWriteReceipts?.[auth.key];
  if (prior) {
    requireBatch(prior.batch?.payload===auth.payload, 'Operation conflict.');
    const verified=verifyReceipt(start.data,auth,host);
    check();
    if (verified.kind!=='verified') return verified;
    return {kind:'duplicate',receipt:verified.receipt} as const;
  }
  requireBatch(start.revision===op.expectedRevision);
  const {proposal,next,receipt} = plan(start.data,op,host,auth);
  const approved = host.turn.consume(token);
  requireBatch(canonicalJson(approved)===canonicalJson(proposal), 'Review changed. Check the selected rows.');
  check();
  try { await writer.saveExact(next); } catch { /* Only durable inspection settles a lost acknowledgement. */ }
  const actual = await writer.inspect().catch(()=>null);
  if (actual && actual.revision===start.revision && writer.getRevision()===start.revision &&
      hash(actual.data)===hash(start.data)) throw Error('No commit. Review again.');
  if (!actual || actual.revision!==start.revision+1 || hash(actual.data)!==hash(next) ||
      (writer.getRevision()!==actual.revision && !writer.adoptCommittedRevision(start.revision,actual.revision))) {
    writer.fence?.('Study changes uncertain. Reload before editing.');
    throw Error('Save uncertain. Reopen to verify.');
  }
  try {
    check();
  } catch {
    // Data may have reached disk. Prevent any stale ordinary snapshot overwriting it.
    writer.fence?.('Workspace changed during save. Reload to verify.');
    throw Error('Reload to verify saved changes.');
  }
  return {kind:'committed',receipt,snapshot:next} as const;
}
