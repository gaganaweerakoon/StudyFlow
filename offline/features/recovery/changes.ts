import type { useApp } from '../../../src/context/AppContext';
import { blocked, preview, type Preview } from './plan.ts';
import { kind, type Row } from './lessons.ts';

type App = ReturnType<typeof useApp> & { recoveryPending?: () => boolean };
type Receipt = { before: Row; after: Row; epoch: number; added: boolean; state: string };
const stale = 'The preview expired or the planner changed. Preview the lesson again.';
const used = new WeakSet<object>();

function check(app: App, epoch: number | undefined, id: string) {
  if (epoch === undefined || app.getTaskWorkspaceEpoch() !== epoch ||
      app.hasPendingCalendarWrites() || !app.recoveryPending || app.recoveryPending() ||
      (app.focusTimer.calendarSessionId === id && app.focusTimer.startedAtMs)) throw Error(stale);
}

function timing(row: Row) {
  const {date,dayIndex,startHour,durationHours,status} = row;
  return {date,dayIndex,startHour,durationHours,status};
}

function snapshot(app: App) {
  return JSON.stringify([app.sessions,app.removedOccurrences,app.tasks,app.goals,app.subjects,app.preferences.calendarZone]);
}

// All admission and dispatch are synchronous. The caller flushes React and
// checks the exact resulting row before offering an inverse operation.
export function apply(read: () => App, flush: (fn:()=>void)=>void, plan: Preview, index: number, now = Date.now()): Receipt {
  const app = read();
  const slot = plan.slots[index];
  const {request,epoch} = plan;
  check(app,epoch,request.id);
  if (!slot || used.has(plan) || now < plan.created || now-plan.created >= 10*60000) throw Error(stale);
  const fresh = preview(app,request,now);
  if (fresh.state !== plan.state || !fresh.slots.some(s => s.date === slot.date && s.start === slot.start && s.end === slot.end)
      || blocked(app,fresh,slot)) throw Error(stale);

  const before = app.savedSessions.find(s => s.id === request.id)!;
  const added = request.type === 'live';
  const fields = {
    date:slot.date, startHour:slot.start/60, durationHours:(slot.end-slot.start)/60,
    dayIndex:(new Date(slot.date+'T00:00:00Z').getUTCDay()+6)%7, status:'upcoming' as const,
  };
  const expiry = request.expiry ? 'Verified expiry: '+request.expiry : '';
  const marker = 'Replay of: '+before.id;
  let id: string | undefined = before.id;
  used.add(plan);
  if (!added) {
    const label = kind(before) === 'unknown' ? 'Lesson type: recording' : '';
    const patch = label || expiry
      ? {...fields, notes: [label,before.notes,expiry].filter(Boolean).join('\n')}
      : fields;
    flush(() => app.updateSession(before.id,patch));
  } else {
    const title = 'Replay · '+before.title;
    const notes = [marker,expiry].filter(Boolean).join('\n');
    if (before.linkedTaskId) {
      const task = app.tasks.find(t => t.id === before.linkedTaskId)!;
      const placement = app.beginPlannerTaskPlacement(task);
      if (!placement) throw Error(stale);
      // This existing API flushes internally and keeps the task ID immutable.
      const replay = {...fields,title,notes};
      id = app.addPlannerTaskSession(placement,replay);
    } else {
      flush(() => {
        id = app.addSession({...fields,title,notes,subjectId:before.subjectId,blockType:'study',countsTowardStudy:true});
      });
    }
  }
  const current = read();
  const after = current.savedSessions.find(s => s.id === id);
  if (!after || after.linkedTaskId !== before.linkedTaskId ||
      after.subjectId !== before.subjectId || JSON.stringify(timing(after)) !== JSON.stringify(timing({...before,...fields})) ||
      (added && (id === before.id || after.notes !== [marker,expiry].filter(Boolean).join('\n'))))
    throw Error('Could not verify the change. Check Planner before trying again.');
  return {before:structuredClone(before),after:structuredClone(after),epoch:epoch!,added,state:snapshot(current)};
}

export function undo(read: () => App, flush: (fn:()=>void)=>void, receipt: Receipt) {
  const app = read();
  const {after,before,added,epoch} = receipt;
  check(app,epoch,after.id);
  if (used.has(receipt) || snapshot(app) !== receipt.state)
    throw Error('Undo stopped because the planner or linked data changed. Your newer edits are intact.');
  used.add(receipt);
  flush(() => {
    if (added) app.deleteSession(after.id);
    else app.updateSession(before.id,{
      ...timing(before), ...(before.notes !== after.notes ? {notes:before.notes} : {}),
    });
  });
  const restored = read().savedSessions.find(s => s.id === after.id);
  if (added ? !!restored : JSON.stringify(restored) !== JSON.stringify(before))
    throw Error('Could not verify undo. Check Planner.');
}
