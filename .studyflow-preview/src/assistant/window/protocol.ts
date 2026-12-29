// Only display data crosses the boundary. Never spread controller or transcript rows.
export type FileBadge = { id: string; name: string; preview?: string; image: boolean };
export type Intent =
  | { type: 'capture' | 'stop' | 'expand' | 'new' }
  | { type: 'remove'; id: string }
  | { type: 'draft'; text: string }
  | { type: 'send'; text: string; files: string[] };
type Peer = { client: string; instance?: number };
type Stamp = { session: string; revision: number; seq: number };
export type PipAction = Peer &
  ({ type: 'ready'; started: number; owner?: string; revision?: number } | (Intent & Stamp));
export type PipView = Peer &
  Stamp & {
    owner: string;
    reduced: boolean;
    name: string;
    theme: string;
    draft: string;
    busy: boolean;
    locked: boolean;
    notice: string;
    shortcut: boolean;
    supported: boolean;
    temporary: boolean;
    openReply: boolean;
    review: boolean;
    filesAllowed: boolean;
    capturing: boolean;
    messages: ReturnType<typeof transcript>;
    files: FileBadge[];
  };

export const draftLimit = 32000;
type Row = {
  id: string;
  role: string;
  text: string;
  hidden?: boolean;
  localCommand?: boolean;
  privateContext?: boolean;
  derived?: boolean;
  stale?: boolean;
  state?: string;
  partialReply?: unknown;
  commandInput?: string;
  sentMentions?: unknown;
  readScope?: unknown;
  pipRoute?: string;
  pdfNoteProvenance?: unknown;
  appliedActions?: string[];
  commandReview?: unknown;
  pendingEdits?: unknown[];
  edit?: unknown;
  memoryProposal?: unknown;
  attachments?: { name: string }[];
  attachment?: string;
};

// Input is the #150 controller's already authorized windowMessages projection.
// Rebuild each row explicitly even when an extended object is passed at runtime.
export function transcript(rows: readonly Row[] | undefined, history: boolean, temporary = false) {
  if (!rows || !history || temporary) return [];
  return rows.slice(-32).flatMap((row) => {
    // A private response can quote notes or selected media even when it has
    // no attachment itself. Do not infer visibility from role alone.
    if (
      row.hidden ||
      row.localCommand ||
      row.privateContext ||
      row.derived ||
      row.stale ||
      row.commandInput ||
      row.readScope ||
      row.sentMentions ||
      row.commandReview ||
      row.pendingEdits?.length ||
      row.edit ||
      row.memoryProposal ||
      row.appliedActions?.length ||
      row.pdfNoteProvenance ||
      row.pipRoute === 'local' ||
      row.attachments?.length ||
      row.attachment ||
      (row.role !== 'user' &&
        !(row.role === 'assistant' && !row.partialReply && (!row.state || row.state === 'complete'))) ||
      typeof row.text !== 'string' ||
      !row.text
    )
      return [];
    return [
      {
        id: row.id,
        role: row.role,
        text:
          row.text.length > 12000 ? row.text.slice(0, 12000) + '… (open StudyFlow for more)' : row.text,
      },
    ];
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

  connect(action: Extract<PipAction, { type: 'ready' }>) {
    const { client, instance = 0, started } = action;
    if (
      typeof client !== 'string' ||
      !client ||
      client.length > 80 ||
      !Number.isFinite(started) ||
      !Number.isSafeInteger(instance) ||
      instance <= this.closed ||
      instance < this.instance
    )
      return false;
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

  accept(action: Exclude<PipAction, { type: 'ready' }>, session: string) {
    if (
      !this.client ||
      action.client !== this.client ||
      action.session !== session ||
      (action.instance ?? 0) !== this.instance ||
      !Number.isSafeInteger(action.seq) ||
      action.seq <= this.seq ||
      action.revision !== this.revision
    )
      return false;
    this.seq = action.seq;
    this.revision++; // consume synchronously, before React can render or dispatch
    return true;
  }
}
