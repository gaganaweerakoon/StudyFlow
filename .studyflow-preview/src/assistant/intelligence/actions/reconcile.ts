import { canonicalJsonSha256 as hash } from '../../../domain/canonicalJson';
import type { StoredSnapshot } from '../../../desktop/storage';
import type { ExactDesktopWorkspaceWriter } from '../../../domain/persistenceTypes';
import type { PipWriteReceipt, StudySession, WorkspaceSnapshot } from '../../../domain/workspaceTypes';
import type { CommandLink } from '../../commands';
import { day, snapshot } from '../../scheduling/calendar';
import type { Batch, BatchHost, BatchRow } from './batch';

type Handle = {key:string; payload:string; expectedRevision:number; subject:string; scope:string};
export type Lookup = Handle | {latest:true; subject:string};
export type UndoBlock = {kind:'undoBlock'; original:Handle; before:StudySession; zone:string};
export type RecoveryResult =
  | {kind:'verified'; receipt:PipWriteReceipt; links:CommandLink[]; inverses:BatchRow[]}
  | {kind:'absent'|'changed'|'uncertain'; message:string};

export function batchHandle(op:Batch):Handle {
  const {operation,profile,workspace,subject,expectedRevision} = op;
  return {key:'batch-'+hash([profile,workspace,operation]),payload:hash(op),expectedRevision,subject,
    scope:hash([profile,workspace,subject])};
}

const changed = {kind:'changed',message:'A saved record or its destination changed. Your later edits are preserved.'} as const;
const uncertain = {kind:'uncertain',message:'Cannot verify this save. Reopen and check the records before trying again.'} as const;
function only<T extends {id:string}>(rows:readonly T[],id:string) {
  const hits = rows.filter(row=>row.id===id);
  return hits.length===1 ? hits[0] : undefined;
}

export function editableBlock(data:WorkspaceSnapshot,row:StudySession,zone:string,host:BatchHost) {
  if (!zone || host.zone?.()!==zone || row.status!=='upcoming' || row.seriesId || row.recurring ||
      row.blockType!=='study' || row.countsTowardStudy===false || data.focusClock?.timer.running ||
      data.focusClock?.timer.calendarSessionId===row.id || data.tasks.some(t=>t.lessonSessionId===row.id) ||
      data.focusHistory.some(h=>h.calendarSessionId===row.id) || host.locked?.(row.id)) return false;
  try {
    const calendar = snapshot({now:new Date(host.now()).toISOString(),zone,horizon:row.date,revision:'check',
      windows:[],fixed:[],work:[],caps:{subjects:0,classDay:0,otherDay:0}});
    return day(row.date)+row.startHour*60 > calendar.now;
  } catch { return false; }
}

// Only a generated insert is reversible. A move never owns the existing row.
// Recheck provenance, scope and the entire unchanged row on both preview and save.
export function canUndo(data:WorkspaceSnapshot,change:UndoBlock,subject:string,host:BatchHost) {
  const {before,original,zone}=change;
  const batch=data.pipWriteReceipts?.[original.key]?.batch;
  const item=batch?.items.find(i=>i.route==='planner' && i.itemId===before.id);
  const current=only(data.sessions,before.id);
  return current && !current.linkedTaskId && current.subjectId===subject && subject===original.subject &&
    batch && batch.scope===hash([host.turn.scope.profile,host.workspace(),subject]) && batch.scope===original.scope &&
    batch.payload===original.payload && batch.revision===original.expectedRevision+1 && item && item.zone===zone &&
    item.itemId==='pip-'+hash([original.key,item.row]) && hash(current)===item.afterHash &&
    hash(before)===item.afterHash && editableBlock(data,current,zone,host);
}

function topicExists(subject:WorkspaceSnapshot['subjects'][number],topic:string) {
  const chapters=subject.chapters.filter(c=>c.topics.some(t=>t.id===topic));
  const chapter=chapters[0];
  if (chapters.length!==1 || chapter.archived || !only(chapter.topics,topic)) return false;
  const unit=chapter.unitId && only(subject.units??[],chapter.unitId);
  return !chapter.unitId || (unit && !unit.archived);
}

// Rebuild the output from checked records. Never echo imported receipt text,
// untrusted labels or the preferences snapshot to the chat.
export function verifyReceipt(data:WorkspaceSnapshot,handle:Handle,host:BatchHost):RecoveryResult {
  const {subject,key,payload,scope}=handle;
  const batch=data.pipWriteReceipts?.[key]?.batch;
  if (!batch || batch.payload!==payload || batch.revision!==handle.expectedRevision+1 ||
      scope!==hash([host.turn.scope.profile,host.workspace(),subject]) || batch.scope!==scope) return uncertain;
  const target=only(data.subjects,subject);
  if (!target || target.archived) return changed;
  const links:CommandLink[]=[];
  const inverses:BatchRow[]=[];
  for (const {route,itemId,afterHash,zone,topic} of batch.items) {
    switch (route) {
      case 'planner': {
        const session=only(data.sessions,itemId);
        if (afterHash===hash(null)) {
          if (data.sessions.some(s=>s.id===itemId)) return changed;
          links.push({route,label:'Open calendar'});
          break;
        }
        if (!session || session.subjectId!==subject || hash(session)!==afterHash ||
            (session.linkedTaskId && only(data.tasks,session.linkedTaskId)?.subjectId!==subject)) return changed;
        links.push({route,itemId,calendarDate:session.date,label:'Open block'});
        const change:UndoBlock={kind:'undoBlock',original:handle,before:session,zone:zone??''};
        if (canUndo(data,change,subject,host)) inverses.push({id:'undo-'+itemId,requires:[],change});
        break;
      }
      case 'flashcards': {
        const card=only(data.flashcards,itemId);
        const deck=card && only(data.decks,card.deckId);
        if (!card || hash(card)!==afterHash || deck?.subjectId!==subject || !topic ||
            !deck.syllabusLinks?.topicIds?.includes(topic) || !topicExists(target,topic)) return changed;
        links.push({route,itemId:deck.id,label:'Open card deck'});
        break;
      }
      case 'notes': {
        const note=only(data.notes,itemId);
        const id=note?.syllabusLinks?.topicIds?.[0];
        if (!host.turn.allowed.notes || !note || hash(note)!==afterHash || note.subjectId!==subject ||
            !id || !topicExists(target,id)) return changed;
        links.push({route,itemId,label:'Open note'});
        break;
      }
      case 'tasks': {
        const task=only(data.tasks,itemId);
        if (!task || task.subjectId!==subject || hash(task)!==afterHash) return changed;
        links.push({route,itemId,subjectId:subject,label:'Open task'});
        break;
      }
      case 'settings':
        if (!host.turn.allowed.memory || hash(data.preferences.pipScopedMemory??null)!==afterHash) return changed;
        links.push({route,label:'Open settings'});
        break;
      default: return uncertain;
    }
  }
  const first=batch.items[0];
  if (!first) return uncertain;
  const receipt={batch,summary:'Saved '+batch.items.length+(batch.items.length===1?' change':' changes'),
    link:{route:first.route,itemId:first.itemId,label:'Open result'}};
  return structuredClone({kind:'verified' as const,receipt,links,inverses});
}

// An ordinary flush after reopening can persist a fresh idle Focus timestamp.
// Only ignore that one field, and only on the first revision after startup.
function idleStartupFlush(opening:StoredSnapshot<WorkspaceSnapshot> | undefined,
  saved:StoredSnapshot<WorkspaceSnapshot>, handle:Handle) {
  if (!opening || opening.revision!==handle.expectedRevision ||
      saved.revision!==opening.revision+1 || opening.data.pipWriteReceipts?.[handle.key]) return false;
  const before=opening.data.focusClock, after=saved.data.focusClock;
  const timer=before?.timer;
  if (!before || !after || !Number.isSafeInteger(before.at) || !Number.isSafeInteger(after.at) ||
      after.at<=before.at || timer?.running!==false || timer.phase!=='focus' || timer.elapsedSeconds!==0 ||
      timer.startedAtMs!=null || timer.pausedFocus || timer.completionModalOpen) return false;
  // Equality includes the entire timer and all receipts on both sides.
  return hash({...opening.data,focusClock:{...before,at:after.at}})===hash(saved.data);
}

export async function inspectBatch(writer:ExactDesktopWorkspaceWriter,input:Lookup,host:BatchHost,
  current:()=>boolean, opening?:StoredSnapshot<WorkspaceSnapshot>):Promise<RecoveryResult> {
  const lookup=structuredClone(input);
  const {subject}=lookup;
  const {turn}=host;
  const scope=hash([turn.scope.profile,host.workspace(),subject]);
  const check=()=>{
    const {selection}=turn.context();
    const ref=only(selection.live,subject);
    if (turn.scope.retention!=='normal' || !turn.allowed.study || !subject || ref?.subject!==subject ||
        ref.revision!==turn.scope.workspaceRevision || ref.profile!==turn.scope.profile ||
        host.valid?.()===false || scope!==hash([turn.scope.profile,host.workspace(),subject]) ||
        !current() || writer.isFenced?.() || writer.hasPending() || writer.isBusy() ||
        String(writer.getRevision())!==turn.scope.workspaceRevision) throw Error('Review the current workspace first.');
    turn.check();
  };
  check();
  const saved=await writer.inspect().catch(()=>null);
  check();
  if (!saved || saved.revision!==writer.getRevision()) return uncertain;
  const {data}=saved;
  let handle:Handle;
  if ('latest' in lookup) {
    const matches=Object.entries(data.pipWriteReceipts??{}).filter(([,r])=>r.batch?.scope===scope)
      .sort((a,b)=>b[1].batch!.revision-a[1].batch!.revision);
    const top=matches[0]?.[1].batch;
    if (!top || matches[1]?.[1].batch?.revision===top.revision) return uncertain;
    handle={key:matches[0][0],scope,subject,payload:top.payload,expectedRevision:top.revision-1};
  } else {
    if (lookup.scope!==scope || !/^batch-[a-f0-9]{64}$/.test(lookup.key) ||
        !/^[a-f0-9]{64}$/.test(lookup.payload)) return uncertain;
    if (!data.pipWriteReceipts?.[lookup.key]) {
      const absent=saved.revision===lookup.expectedRevision || idleStartupFlush(opening,saved,lookup);
      check();
      return absent ? {kind:'absent',message:'No commit at this revision. Review the changes again.'} : uncertain;
    }
    handle=lookup;
  }
  const result=verifyReceipt(data,handle,host);
  check();
  return result;
}
