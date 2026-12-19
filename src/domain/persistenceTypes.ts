import type { BackupPanelControls } from '../account/BackupPanel';
import type { DeviceActions } from '../account/deviceLifecycle';
import type { Accounts } from '../account/identity';
import type { Session } from '../account/session';
import type { bindFocusInbox } from '../desktop/focusInbox';
import type { StoredSnapshot } from '../desktop/storage';
import type { NativeCalendarWorkspaceState } from '../integrations/googleCalendar/nativeTypes';
import type { Publisher } from '../integrations/googleCalendar/publisher';
import type { BrowserLocalRecovery } from '../localRecovery';
import type { ReviewedNoteFixtureTransport } from '../notes/reviewedNoteFixtureSave';
import type { bindSync } from '../sync/runtime';
import type { WorkspaceCapabilityFlags } from './capabilities';
import type { WorkspaceSnapshot } from './workspaceTypes';

export interface ExactDesktopWorkspaceWriter {
  exactDurableCas: true;
  flush: () => Promise<void>;
  save: ((data: WorkspaceSnapshot) => Promise<void>) & {
    flushOrdinary?: () => Promise<void>;
    trackDeferredWrites?: (completion: Promise<void>) => void;
  };
  hasPending: () => boolean;
  isBusy: () => boolean;
  getRevision: () => number;
  inspect: () => Promise<StoredSnapshot<WorkspaceSnapshot> | null>;
  saveExact: (data: WorkspaceSnapshot, onCommitted?: () => void) => Promise<number>;
  adoptCommittedRevision: (expectedCurrentRevision: number, nextRevision: number) => boolean;
  /** Permanently fence this writer after an unverified post-commit failure so stale edits cannot overwrite disk. */
  fence?: (reason: string) => void;
  isFenced?: () => boolean;
}

export interface WorkspacePersistence {
  beforeWorkspaceReplacement?: () => Promise<void>;
  /** Legacy flag preserved for compatibility; achievements only. */
  offlineAchievements?: boolean;
  /** Explicit independent workspace capability flags. */
  capabilities?: WorkspaceCapabilityFlags;
  desktopSession?: {
    sync?: ReturnType<typeof bindSync>;
    session: Session;
    inbox?: ReturnType<typeof bindFocusInbox>;
    devices?: { accounts: Accounts; accountLabel: string; actions: Pick<DeviceActions, 'serviceStatus' | 'stopServiceJobs'> };
    backups?: Omit<BackupPanelControls, 'drive'>;
    publisher?: Publisher;
    newQueue?: NativeCalendarWorkspaceState;
    leave: () => Promise<void>;
  };
  initial: WorkspaceSnapshot | undefined;
  /** Explicit disposable/test host only. Production desktop/browser constructors do not set this. */
  reviewedNoteFixtureTransport?: ReviewedNoteFixtureTransport;
  writer: {
    localRecovery?: BrowserLocalRecovery;
    flush: () => Promise<void>;
    inspectSavedRecurringWorkspace?: () => Promise<WorkspaceSnapshot | undefined>;
    commitPipMemoryWorkspace?: (build: () => WorkspaceSnapshot, verify: () => void) => Promise<WorkspaceSnapshot>;
    save: (data: WorkspaceSnapshot) => Promise<void>;
    restoreBrowserWorkspace?: (
      build: () => WorkspaceSnapshot,
      verify: () => void,
      verifyConnection: () => Promise<void>,
    ) => Promise<void>;
    withCurrentBrowserWorkspace?: <T>(work: (persist: (data: WorkspaceSnapshot) => Promise<void>) => Promise<T>) => Promise<T>;
    exactDurableCas?: true;
    hasPending?: () => boolean;
    isBusy?: () => boolean;
    getRevision?: () => number;
    inspect?: () => Promise<StoredSnapshot<WorkspaceSnapshot> | null>;
    saveExact?: (data: WorkspaceSnapshot, onCommitted?: () => void) => Promise<number>;
    adoptCommittedRevision?: (expectedCurrentRevision: number, nextRevision: number) => boolean;
    fence?: (reason: string) => void;
    isFenced?: () => boolean;
  };
}
