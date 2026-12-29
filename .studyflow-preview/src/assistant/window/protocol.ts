// Only display data crosses the boundary. Never spread controller or transcript rows.
export type FileBadge = { id: string; name: string; preview?: string; image: boolean };
export type Intent =
  | { type: 'capture' | 'stop' | 'expand' | 'new' }
  | { type: 'remove'; id: string }
  | { type: 'draft'; text: string }
  | { type: 'send'; text: string; files: string[] };
type Peer = { client: string; instance?: number };
type Stamp = { session: string; revision: number; seq: number };
export type PipAction = Peer & (
  | { type: 'ready'; started: number; revision?: number }
  | (Intent & Stamp)
);
export type PipView = Peer & Stamp & {
  name: string; theme: string; draft: string; busy: boolean; locked: boolean;
  notice: string; shortcut: boolean; supported: boolean; temporary: boolean;
  review: boolean; filesAllowed: boolean; capturing: boolean;
  messages: ReturnType<typeof transcript>; files: FileBadge[];
};

export const draftLimit = 32000;
type Row = {
  id: string; role: string; text: string; hidden?: boolean; localCommand?: boolean;
  commandReview?: unknown; pendingEdits?: unknown[]; edit?: unknown; memoryProposal?: unknown;
  attachments?: {name:string}[]; attachment?: string;
};

export function transcript(rows: Row[], files: boolean) {
  return rows.slice(-32).flatMap(row => {
    if (row.hidden || row.localCommand || !['user','assistant'].includes(row.role)) return [];
    const review = row.commandReview || row.pendingEdits?.length || row.edit || row.memoryProposal;
    const body = review ? 'Open StudyFlow to view this item.' : row.text || '';
    const names = row.attachments?.map(f => f.name) ?? (row.attachment ? [row.attachment] : []);
    return [{
      id: row.id, role: row.role,
      text: body.length > 12000 ? body.slice(0,12000) + '… (open StudyFlow for more)' : body,
      filenames: files && !review ? names.slice(0,5).map(n => n.slice(0,160)) : [],
    }];
  });
}

// The main window advances revision on each projection, including across chat
// changes. A heartbeat can recover a lost projection, never reset the intent fence.
export class WindowLink {
  client = '';
  instance = -1;
  started = -1;
  seq = 0;
  revision = 0;
  private closed = -1;

  connect(action: Extract<PipAction,{type:'ready'}>) {
    const { client, instance = 0, started } = action;
    if (typeof client !== 'string' || !client || client.length > 80 ||
        !Number.isFinite(started) || !Number.isSafeInteger(instance) ||
        instance <= this.closed || instance < this.instance) return false;
    if (instance === this.instance && client === this.client) return true;
    if (instance === this.instance && started <= this.started) return false;
    this.client = client;
    this.instance = instance;
    this.started = started;
    this.seq = 0;
    this.revision++;
    return true;
  }

  close(instance?: number) {
    if (instance != null) {
      if (!Number.isSafeInteger(instance)) return false;
      this.closed = Math.max(this.closed, instance);
      if (instance < this.instance) return false;
    }
    this.client = '';
    this.revision++;
    return true;
  }

  accept(action: Exclude<PipAction,{type:'ready'}>, session: string) {
    if (!this.client || action.client !== this.client || action.session !== session ||
        (action.instance ?? 0) !== this.instance || !Number.isSafeInteger(action.seq) ||
        action.seq <= this.seq || action.revision !== this.revision) return false;
    this.seq = action.seq;
    this.revision++; // consume synchronously, before React can render or dispatch
    return true;
  }
}
