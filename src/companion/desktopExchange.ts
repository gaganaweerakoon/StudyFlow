import { localDay } from '../domain/dateTime';
import {shareProgress,type ProgressHost} from './desktopProgress';
import {progressCapability,requestProgress} from './progress';
import { chooseFocus, desktopFocus, focusMessage, type Command, type FocusMessage } from './liveFocus';
import { setPairedFocus } from './pairedFocus';
import { assetIds, compactAssets, expandAssets } from './assets';
import { Coordinator, type Journal, type Boundary } from './coordinator';
import { canonical, index } from './reconciliation';
import { Session } from './session';
import { capabilities, limits, request, type Request, type Plan, type Choices, type State } from './protocol';
import { invoke } from '@tauri-apps/api/core';
import { toPhone, fromPhone } from './desktopRecords';
import { decodeRecords, encodeRecords, pack, unpack } from './records';
import type { WorkspaceSnapshot } from '../domain/workspaceTypes';

interface Incoming {
  peer: string;
  generation: string;
  packet: string | null;
  progress?: { ageMs: number; idleMs: number; download: boolean } | null;
}
interface Host extends ProgressHost {
  snapshot: WorkspaceSnapshot;
  applySharedFocus?: (command:Command|null)=>void;
  revision?: number;
  commit?: (w: WorkspaceSnapshot, update: object, valid: () => void) => Promise<void>;
  apply?: (w: WorkspaceSnapshot) => void;
  save: () => Promise<void>;
}
// Reward and achievement effects can publish a new snapshot during the SQLite write.
// Retry the durability check only. Never replay the merge or accept changed records.
async function afterSave<T>(host: () => Host, read: (current:Host)=>Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    const current = host();
    try {
      await current.save();
      const value = await read(current);
      if (host().snapshot === current.snapshot) return value;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('Workspace changed or is still saving.'))
        throw error;
    }
    if (attempt >= 8) throw Error('Workspace is still saving. Retry after it is saved.');
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

export function durableRecords(host: () => Host, expected?: string) {
  return afterSave(host, async source => {
    const raw = await encodeRecords(toPhone(source.snapshot));
    if (expected !== undefined && raw !== expected)
      throw Error('Windows save changed. Checking both copies.');
    return { source, raw };
  });
}

const native = <T>(action: string, events?: object) => invoke<T>('local_companion', { action, events });
let active: Session | undefined;
let running = false;
let paused = typeof localStorage !== 'undefined' && localStorage.getItem('studyflow-lan-paused') === '1';
let coordinator: Coordinator | undefined;
let useAssets = false;
let useProgress=false;
let localFiles = '';
let phoneFiles: string[] = [];
let saved: WorkspaceSnapshot | undefined;
let savedMonth = '';
const projectionMonth = () => localDay().slice(0, 7);
let replyGeneration: string | undefined;
type View = { state: State; plan?: Plan; at?: number; message?: string; deciding?: boolean };
let view: View = { state: paused ? 'paused' : 'offline' };
const listeners = new Set<() => void>();
function notify(next: View) {
  if (
    view.plan === next.plan &&
    view.state === next.state &&
    view.at === next.at &&
    view.message === next.message &&
    view.deciding === next.deciding
  )
    return;
  view = next;
  for (const listener of listeners) listener();
}
export const reviews = {
  read: () => view,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  pause(value: boolean) {
    paused = value;
    localStorage.setItem('studyflow-lan-paused', value ? '1' : '0');
    interrupt(value ? 'paused' : 'interrupted');
  },
  approve(plan: Plan, choices: Choices) {
    if (!active?.valid(Date.now()) || !coordinator) throw Error('Review expired. Reconnect.');
    coordinator.approve(plan, choices);
    notify({ ...view, deciding: true });
  },
};

let epoch = 0;

function interrupt(reason: 'interrupted' | 'paused' | 'revoked' = 'interrupted') {
  epoch++;
  active?.interrupt(reason);
  active = undefined;
  coordinator = undefined;
  localFiles = '';
  phoneFiles = [];
  saved = undefined;
  replyGeneration = undefined;
  notify({ state: paused ? 'paused' : reason });
}

export function watchWorkspace(host: () => Host) {
  const reset = () => interrupt();
  const events = ['pageshow', 'pagehide', 'offline', 'online'] as const;
  for (const event of events) window.addEventListener(event, reset);
  const timer = setInterval(() => {
    if (!paused) void serveWorkspace(host).catch(reset);
  }, 100);
  return () => {
    clearInterval(timer);
    for (const event of events) window.removeEventListener(event, reset);
    reset();
  };
}

const studyFields = [
  'tasks',
  'subjects',
  'goals',
  'notes',
  'decks',
  'flashcards',
  'cardReviews',
  'sessions',
  'legacyArchive',
  'removedOccurrences',
  'exams',
  'quizzes',
  'focusHistory',
] as const;
function boundary(
  host: () => Host,
  binding: { peer: string; generation: string },
  stamp: number,
  owner: Coordinator,
): Boundary {
  const changed = () => !saved || savedMonth !== projectionMonth() || studyFields.some((k) => host().snapshot[k] !== saved?.[k]);
  const assertActive = () => {
    if (epoch !== stamp || !active?.valid(Date.now()) || owner !== coordinator)
      throw Error('Review session expired.');
  };
  return {
    changed,
    assertActive,
    async read() {
      const month = projectionMonth();
      const { raw, source } = await durableRecords(host);
      const journal = await native<Journal>('lan_state', binding);
      if (
        host().snapshot !== source.snapshot ||
        (source.revision !== undefined && source.revision !== journal.revision)
      )
        throw Error('Workspace changed. Recheck both copies.');
      savedMonth = month;
      saved = source.snapshot;
      return { raw, journal };
    },
    backup: () => native('safety_copy', { ...binding, revision: owner.journal.revision }),
    async persist(state, content) {
      const { revision, serial } = owner.journal;
      const update = { ...binding, revision, serial, state };
      if (changed()) throw Error('Workspace changed. Recheck both copies.');
      if (content === undefined) return native<void>('lan_update', update);
      const source = host();
      if (!source.commit) throw Error('Durable Windows storage unavailable.');
      const next = await fromPhone(source.snapshot, decodeRecords(content));
      // Publish the imported completion and its reward in the same exact
      // SQLite write. An ack retry or a second finish must not mint more XP.
      const timer=next.focusClock?.timer;
      if(timer){
        const known=new Set([...source.snapshot.focusHistory.map(row=>row.id), ...timer.completedRunIds??[],...timer.creditedFocusRuns??[]]);
        const credits=next.focusHistory.filter(row=>/^(shared-|run-)/.test(row.id) &&
          !known.has(row.id) && row.durationMinutes>0 && !row.handoff);
        if(credits.length){
          next.xpPoints=(next.xpPoints??0)+credits.length*60;
          next.focusClock={...next.focusClock!,timer:{...timer,
            creditedFocusRuns:[...(timer.creditedFocusRuns??[]),...credits.map(row=>row.id)],
            completedRunIds:[...timer.completedRunIds??[],...credits.map(row=>row.id)].slice(-64)}};
        }
      }
      const actual = index(await encodeRecords(toPhone(next)));
      if (canonical(actual) !== canonical(index(content)))
        throw Error('Unsupported conversion. Both copies retained.');
      assertActive();
      if (changed()) throw Error('Windows changed before commit.');
      await source.commit(next, update, assertActive);
    },
  };
}

// Only an established authenticated peer may control the focus clock.
// Completed runs are terminal even when the final acknowledgement was lost.
async function exchangeFocus(host:()=>Host, phone:FocusMessage):Promise<FocusMessage|undefined>{
  const current=host();
  const timer=current.snapshot.focusClock?.timer;
  if(!timer || !current.applySharedFocus || timer.completionModalOpen)return;
  const pc=desktopFocus(timer);
  const closed=new Set(phone.closed);
  if(timer.discardedRun)closed.add(timer.discardedRun);
  if(phone.active && (timer.completedRunIds?.includes(phone.active.id) || timer.creditedFocusRuns?.includes(phone.active.id) ||
     current.snapshot.focusHistory.some(row=>row.id===phone.active?.id)))closed.add(phone.active.id);
  // Reconnecting two independent offline sessions must not discard either.
  // Continue exchanging records, but leave both clocks local until one ends.
  if (pc && phone.active && pc.id !== phone.active.id &&
      !closed.has(pc.id) && !closed.has(phone.active.id)) return;
  const active=chooseFocus(pc,phone.active,closed);
  if(active!==pc){
    current.applySharedFocus(active);
    // Timer ticks may publish a newer snapshot while SQLite is saving.
    // Retry only the durability check, without reapplying the phone command.
    await afterSave(host, async () => undefined);
  }
  return {active,closed:phone.active&&closed.has(phone.active.id)?[phone.active.id]:[]};
}

export async function serveWorkspace(host: () => Host) {
  if (running || paused) return;
  running = true;
  let stamp = epoch;
  try {
    const sampledAt = Date.now();
    const link = await native<Incoming | null>('receive');
    if (epoch !== stamp) return;
    if (!link || (active && link.peer !== active.peer)) {
      if(!link)setPairedFocus(false);
      if (active) interrupt('revoked');
      return;
    }
    if (active) {
      const now = Date.now();
      const { progress } = link;
      if (progress && progress.idleMs >= 0 && progress.ageMs >= progress.idleMs) {
        if (!progress.download || link.generation === replyGeneration)
          active.observeTransfer(link.generation, now - progress.ageMs, sampledAt - progress.idleMs, now, progress.download);
      }
      if (!active.valid(now)) {
        interrupt();
        stamp = epoch;
      }
    }
    if (!link.packet) return;
    const { peer, generation } = link;
    const binding = { peer, generation };
    async function respond(value: object, synced = false) {
      const packet = pack(JSON.stringify(value));
      if (packet.length > limits.packet) throw Error('Transfer too large. Both copies retained.');
      await native('respond', { ...binding, packet, synced });
    }
    let q: Request | undefined;
    try {
      q = request(JSON.parse(unpack(link.packet)));
      if (q.action === 'hello') {
        await host().save();
        const journal = await native<Journal>('lan_state', binding);
        if (stamp !== epoch || (journal.state.phone && journal.state.phone !== q.phone))
          throw Error('Pairing changed.');
        active?.interrupt();
        active = new Session(peer, journal.pc, q, Date.now());
        coordinator = new Coordinator(journal, true);
        replyGeneration = undefined;
        useAssets = q.capabilities.includes('assets-v1');
        useProgress=!!host().updatePreferences&&q.capabilities.includes(progressCapability);
        localFiles = '';
        phoneFiles = [];
        notify({ state: 'connecting' });
      }
      if (!active || !coordinator) throw Error('Open a new session.');
      const owner = coordinator;
      const io = boundary(host, binding, stamp, owner);
      let fresh = false;
      const reply = await active.exchange(peer, q, async (current) => {
        fresh = true;
        if (current.action === 'snapshot') {
          const raw = useAssets ? await expandAssets(current.raw, localFiles) : current.raw;
          phoneFiles = await assetIds(raw);
          current = { ...current, raw };
          localFiles = '';
        }
        let result = await owner.handle(current, io);
        if((current.action==='hello'||current.action==='poll') &&
           current.baseline && current.baseline===owner.journal.state.baseline &&
           (result.action==='live'||result.action==='snapshot'||result.action==='pending')){
          const {focus}=current;
          if(focus){
            io.assertActive();
            const message=focusMessage.parse(focus);
            setPairedFocus(true);
            const response=await exchangeFocus(host,message);
            if(response)result={...result,focus:response};
          }else if(current.action==='hello')setPairedFocus(false);
          // A new phone cannot send personal fields before its initial import,
          // nor can it change a prepared transaction or submit a balance.
          if(useProgress&&current.action==='poll'&&current.progress&&result.action!=='snapshot'){
            io.assertActive();
            const progress=await shareProgress(host,requestProgress.parse(current.progress),
              ()=>afterSave(host,async()=>undefined));
            if(progress)result={...result,progress};
          }
        }
        if (result.action === 'snapshot') {
          const { raw } = await durableRecords(host);
          const assets = await assetIds(raw);
          if (useAssets) {
            localFiles = raw;
            result = { ...result, assets };
          }
        }
        if (useAssets && (result.action === 'prepare' || result.action === 'commit')) {
          const known = result.action === 'prepare' ? phoneFiles : await assetIds(result.raw);
          result = { ...result, raw: await compactAssets(result.raw, known) };
        }
        const journal = owner.journal;
        return { result, pcRev: journal.pcRev, baseline: journal.state.baseline ?? null };
      });
      if (stamp !== epoch) throw Error('Interrupted.');
      await respond(
        {...reply,capabilities:[...reply.capabilities,...(useAssets?['assets-v1']:[]),
          ...(useProgress?[progressCapability]:[])]},
        q.action === 'ack',
      );
      if (fresh && stamp === epoch) replyGeneration = generation;
      if (active && epoch === stamp)
        notify({
          state: active.state,
          plan: owner.plan,
          deciding: owner.deciding,
          at: owner.journal.state.at,
        });
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 180) : 'Could not confirm sync. Retry.';
      const session = active?.id ?? 'expired';
      const journal = coordinator?.journal;
      if (epoch === stamp) {
        interrupt();
        notify({ state: 'interrupted', message: error });
      }
      await respond({
        v: 2,
        action: 'error',
        error,
        capabilities,
        requestId: q?.requestId,
        seq: q?.seq,
        pc: journal?.pc ?? 'unknown',
        pcRev: journal?.pcRev ?? 0,
        phone: q?.phone,
        phoneRev: q?.phoneRev,
        session,
        baseline: null,
      });
    }
  } finally {
    running = false;
  }
}
