import { readRecovery } from '../assistant/intelligence/recovery';
import {bindFocusInbox, type InboxGateway} from './focusInbox';
import type {FocusPort} from '../account/nativeStore';
import type {Accounts} from '../account/identity';
import type {DeviceActions} from '../account/deviceLifecycle';
import type {BackupPanelControls} from '../account/BackupPanel';
import { ownerKey, type Session, type Sessions, type Teardown, type Grant } from '../account/session';
import type { WorkspacePersistence } from '../domain/persistenceTypes';
import type { WorkspaceSnapshot } from '../domain/workspaceTypes';
import type { DesktopUsage } from '../assistant/AssistantContext';
import type { Publisher } from '../integrations/googleCalendar/publisher';
import { newPublisherQueue } from '../integrations/googleCalendar/nativeOutbox';
import { desktopAssistantBridge, type HistoryDocument } from './assistantBridge';
import { loadSnapshot, snapshotWriter, type SnapshotStorageOps } from './storage';

type Usage = Pick<DesktopUsage, 'records'>;

// Only the verified native host may supply this binding. The handle must pin
// both owner and epoch inside each native transaction, including during flush.
export interface DesktopBinding extends Omit<Teardown,'flush'> {
  sessions: Sessions;
  session: Session;
  /** Only the exact result of Sessions.bind following fresh native consent. */
  calendar?: Grant;
  sync?: ReturnType<typeof import('../sync/runtime').bindSync>;
  inbox?: {handle:string; port:FocusPort; gateway:InboxGateway};
  devices?: {accounts:Accounts; accountLabel:string; actions:Pick<DeviceActions,'serviceStatus'|'stopServiceJobs'>};
  backups?: Omit<BackupPanelControls, "drive">;
  storage: {
    session: Session;
    workspace: SnapshotStorageOps<WorkspaceSnapshot>;
    assistant_history: SnapshotStorageOps<HistoryDocument>;
    assistant_usage: SnapshotStorageOps<Usage>;
  };
}

export async function openDesktopWorkspace(binding?: DesktopBinding) {
  // Pin the exact session even if the caller replaces its active binding later.
  const sessionHandle = binding?.session;
  const check = () => { if (binding && sessionHandle) binding.sessions.check(sessionHandle); };
  check();
  const ops = binding?.storage;
  if (binding && (!ops || ops.session !== sessionHandle)) throw new Error("Inactive storage handle");
  const [saved, usage, history] = await Promise.all([
    ops ? ops.workspace.load('workspace') : loadSnapshot<WorkspaceSnapshot>('workspace'),
    ops ? ops.assistant_usage.load('assistant_usage') : loadSnapshot<Usage>('assistant_usage'),
    ops ? ops.assistant_history.load('assistant_history') : loadSnapshot<HistoryDocument>('assistant_history'),
  ]);
  check();
  let publisher: Publisher | undefined;
  const initial = saved?.data;
  // Fail closed on a corrupt or unknown local ledger before ordinary autosave.
  readRecovery(initial?.pipRecovery);
  if (binding) {
    const {sessions, calendar} = binding;
    const session = sessionHandle!;
    const state = initial?.nativeCalendarSync;
    if ((initial?.preferences?.googleAccount && initial.preferences.googleAccount.id !== session.googleSub) ||
        (state && (state.ownerKey !== ownerKey(session) || state.workspaceId !== session.workspace ||
          (state.activeAccountSub && state.activeAccountSub !== session.googleSub))))
      throw new Error('Workspace binding needs review');
    if (calendar) {
      // A stale optional Calendar grant must not block local study.
      try {
        sessions.authorize(session,calendar,'calendar');
        publisher = {platform:'windows',session,sessions,grant:calendar};
      } catch { check(); }
    }
  }
  const writer = snapshotWriter<WorkspaceSnapshot>('workspace', saved?.revision ?? 0, ops?.workspace, check);
  const usageWriter = snapshotWriter<Usage>('assistant_usage', usage?.revision ?? 0, ops?.assistant_usage, check);
  const historyWriter = snapshotWriter<HistoryDocument>('assistant_history', history?.revision ?? 0, ops?.assistant_history, check);
  const assistant = desktopAssistantBridge(history?.data ?? {conversations:[]},usage?.data ?? {records:[]},
    historyWriter.save,usageWriter.save,binding && ownerKey(binding.session));
  async function flush() {
    const results = await Promise.allSettled([writer.flush(),usageWriter.flush(),historyWriter.flush()]);
    if (results.some(r=>r.status==='rejected')) throw new Error('Local changes need recovery');
  }
  const workspace: WorkspacePersistence & { writer: typeof writer } = {initial, writer};
  if (binding) {
    const {sessions}=binding;
    const session=sessionHandle!;
    if (binding.devices && binding.devices.accounts.sessions !== sessions) throw Error('Inactive account');
    const inbox = binding.inbox && bindFocusInbox(sessions,session,binding.inbox.handle,binding.inbox.port,binding.inbox.gateway);
    workspace.desktopSession = {session, sync:binding.sync, publisher, inbox, devices:binding.devices, backups:binding.backups,
      newQueue: !saved ? newPublisherQueue(session) : undefined,
      leave: () => {
        const hooks = {
        stopJobs:()=>binding.stopJobs(), clearViews:()=>binding.clearViews(),
        flush, close:()=>binding.close(),
        };
        return binding.devices ? binding.devices.accounts.signOut(session,hooks) : sessions.leave(session,hooks);
      }};

  }
  binding?.sync?.start();
  return {workspace, desktopHistory:assistant.history, desktopUsage:assistant.usage, flush};
}
