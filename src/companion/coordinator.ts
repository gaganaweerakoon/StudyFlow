import { safeReconnect, validateDecision, type Choices, type Plan, type Request, type Result } from './protocol';
import { canonical, differences, index, serialize, type Index } from './reconciliation';

export type Commit = { tx: string; raw: string; phoneRev: number; ancestor: Index; pending: string[] };
export type PeerState = {
  phone?: string;
  baseline?: string;
  ancestor?: Index;
  pending?: string[];
  at?: number;
  review?: Plan;
  committed?: Commit;
};
export interface Journal {
  pc: string;
  pcRev: number;
  revision: number;
  epoch: number;
  serial: number;
  changes: { key: string; deleted: boolean; revision: number }[];
  state: PeerState;
}
export interface Boundary {
  changed: () => boolean;
  read: () => Promise<{ raw: string; journal: Journal }>;
  persist: (state: PeerState, content?: string) => Promise<void>;
  backup: () => Promise<void>;
  assertActive: () => void;
}
type Diff = ReturnType<typeof differences>;
type Review = { diff: Diff; pc: string; phone: string; baseline: string | null };
type Prepared = { commit: Commit; pc: string; review: Review };

export class Coordinator {
  journal: Journal;
  private live = false;
  private canReconnectSafely = false;
  private seenRev = -1;
  private expectedSnapshot = false;
  private review?: Review;
  private prepared?: Prepared;
  private approval?: Choices;
  private originalBaseline: string | null = null;
  constructor(journal: Journal) {
    this.journal = journal;
  }
  get plan() {
    return this.review?.diff.plan;
  }
  get deciding() {
    return !!this.approval || !!this.prepared;
  }
  approve(plan: Plan, choices: Choices) {
    if (!this.review || this.plan !== plan || this.deciding) throw Error('Refresh the review.');
    this.review.diff.apply(choices);
    if (!Object.keys(choices).length) throw Error('Select at least one change.');
    this.approval = { ...choices };
  }
  private snapshot(): Result {
    this.expectedSnapshot = true;
    this.review = undefined;
    this.approval = undefined;
    this.prepared = undefined;
    return { action: 'snapshot' };
  }
  private async save(io: Boundary, state: PeerState, content?: string) {
    io.assertActive();
    await io.persist(state, content);
    this.journal.state = state;
    this.journal.serial++;
  }
  private async read(io: Boundary) {
    const { journal, raw } = await io.read();
    io.assertActive();
    if (
      journal.pc !== this.journal.pc ||
      journal.serial !== this.journal.serial ||
      journal.epoch !== this.journal.epoch
    )
      throw Error('Windows workspace changed. Reconnect.');
    this.journal = journal;
    return raw;
  }
  private async prepare(review: Review, choices: Choices, reviewed: boolean, io: Boundary): Promise<Result> {
    const { pc, phone, ancestor, pending } = review.diff.apply(choices);
    const raw = serialize(review.phone, phone);
    const tx = crypto.randomUUID();
    if (reviewed) await io.backup();
    io.assertActive();
    if (io.changed()) throw Error('Windows changed during preparation.');
    this.prepared = {
      review,
      pc: serialize(review.pc, pc),
      commit: { tx, raw, ancestor, pending, phoneRev: this.seenRev },
    };
    this.approval = undefined;
    this.review = undefined;
    return { action: 'prepare', tx, raw, reviewed, planId: review.diff.plan.id, choices };
  }
  private async acknowledge(io: Boundary, commit: Commit, phoneRev: number) {
    // Even an unchanged prepare increments the phone revision in the same
    // transaction as its receipt. A replay of the staging revision proves nothing.
    if (phoneRev <= commit.phoneRev) throw Error('Stale phone receipt.');
    const { tx, ancestor, pending } = commit;
    const { phone } = this.journal.state;
    await this.read(io);
    await this.save(io, { phone, baseline: tx, at: Date.now(), ancestor, pending });
    this.originalBaseline = tx;
    this.prepared = undefined;
    this.live = false;
    this.seenRev = -1;
  }

  async handle(q: Request, io: Boundary): Promise<Result> {
    const state = this.journal.state;
    if (state.phone && state.phone !== q.phone) throw Error('Different paired workspace.');
    if (q.action === 'hello') {
      this.originalBaseline = q.baseline;
      this.canReconnectSafely = q.capabilities?.includes(safeReconnect) === true;
      if (state.committed) {
        const c = state.committed;
        if (q.receipt === c.tx && q.baseline === c.tx) await this.acknowledge(io, c, q.phoneRev);
        else if (q.phoneRev === c.phoneRev && q.baseline === (state.baseline ?? null))
          return { action: 'commit', tx: c.tx, raw: c.raw };
        else {
          // Newer phone edits supersede the old staged output. Reconcile
          // against the previous ancestor and require another explicit review.
          await this.read(io);
          await this.save(io, { ...state, committed: undefined });
        }
      }
      return this.snapshot();
    }
    if (q.action === 'ack') {
      if (q.baseline !== q.tx || state.committed?.tx !== q.tx) throw Error('Unexpected acknowledgement.');
      const c = state.committed;
      await this.acknowledge(io, c, q.phoneRev);
      // The next poll must fetch deferred rows, or edits made while awaiting ack.
      if (
        q.phoneRev !== c.phoneRev + 1 ||
        c.pending.length ||
        this.preparedAtCommit === undefined ||
        this.preparedAtCommit !== this.journal.pcRev
      )
        return { action: 'pending' };
      this.live = true;
      this.seenRev = q.phoneRev;
      return { action: 'live' };
    }
    if (state.committed) throw Error('Recover the previous transaction first.');
    if (q.baseline !== this.originalBaseline) throw Error('Baseline changed. Reconnect.');
    if (q.action === 'cancel') {
      if (!this.prepared || this.prepared.commit.tx !== q.tx) throw Error('Expired transaction.');
      this.live = false;
      return this.snapshot();
    }
    if (q.action === 'ready') {
      const p = this.prepared;
      if (!p || q.tx !== p.commit.tx || q.phoneRev !== p.commit.phoneRev) throw Error('Stale preparation.');
      const before = await this.read(io);
      if (
        this.journal.pcRev !== p.review.diff.plan.pcRev ||
        canonical(index(before)) !== canonical(index(p.review.pc))
      )
        throw Error('Windows changed before commit.');
      const changed = canonical(index(before)) !== canonical(index(p.pc));
      this.preparedAtCommit = changed ? this.journal.revision + 1 : this.journal.pcRev;
      await this.save(
        io,
        { ...state, phone: q.phone, review: undefined, committed: p.commit },
        changed ? p.pc : undefined,
      );
      return { action: 'commit', tx: q.tx, raw: p.commit.raw };
    }
    if (this.prepared) throw Error('Waiting for the prepared transaction.');
    if (q.action === 'poll' || q.action === 'decide') {
      if (io.changed() || q.phoneRev !== this.seenRev) {
        if (this.review || this.approval) this.live = false;
        return this.snapshot();
      }
      if (q.action === 'decide') {
        if (!this.review) throw Error('Review expired.');
        validateDecision(this.review.diff.plan, q);
        if (!this.approval) this.approve(this.review.diff.plan, q.choices);
      }
      if (this.review && this.approval) {
        const before = await this.read(io);
        if (
          this.journal.pcRev !== this.review.diff.plan.pcRev ||
          canonical(index(before)) !== canonical(index(this.review.pc))
        )
          return this.snapshot();
        return this.prepare(this.review, this.approval, true, io);
      }
      if (this.review) return { action: 'pending' };
      if (this.live) return { action: 'live' };
      return this.snapshot();
    }
    if (q.action !== 'snapshot' || !this.expectedSnapshot) throw Error('Unexpected packet.');
    this.expectedSnapshot = false;
    const pc = await this.read(io);
    const known = !!state.baseline && state.baseline === q.baseline;
    this.seenRev = q.phoneRev;
    const diff = differences(
      index(pc),
      index(q.raw),
      known ? state.ancestor : undefined,
      {
        pc: this.journal.changes.filter((c) => c.deleted).map((c) => c.key),
        phone: q.deleted,
      },
      { phoneRev: q.phoneRev, pcRev: this.journal.pcRev },
      crypto.randomUUID(),
    );
    if (!state.baseline && q.baseline === null) diff.plan.initial = true;
    const review = { diff, pc, phone: q.raw, baseline: q.baseline };
    if (!diff.plan.rows.length) {
      if (
        !known ||
        !state.ancestor ||
        state.pending?.length ||
        state.review ||
        canonical(state.ancestor) !== canonical(index(pc))
      )
        return this.prepare(review, {}, false, io);
      this.live = true;
      return { action: 'live' };
    }
    if (known && state.ancestor && (this.live || this.canReconnectSafely)) {
      const held = new Set([...(state.pending ?? []), ...(state.review?.rows.map(row => row.id) ?? [])]);
      const reconnect = !this.live;
      // An older phone cannot validate an automatic write after a reconnect.
      // On reconnect, only take one-sided edits: merged fields wait until a
      // live session or explicit review. Never take a row already in Review.
      // A legacy phone can accept ordinary live edits, but keep mixed batches
      // on the review path unless both peers understand this policy.
      const choices = Object.fromEntries(Object.entries(diff.auto)
        .filter(([key, choice]) => !held.has(key) && (!reconnect || choice !== 'merge'))) as Choices;
      const count = Object.keys(choices).length;
      if (count && (this.canReconnectSafely || count === diff.plan.rows.length)) {
        let complete = true;
        try { diff.apply(choices); } catch { complete = false; }
        // A safe row might depend on a deferred record. Keep that whole batch
        // visible for review rather than partially changing its links.
        if (complete) {
          const result = await this.prepare(review, choices, false, io);
          if (reconnect && result.action === 'prepare') return { ...result, reconnectSafe: true };
          return result;
        }
      }
    }
    this.live = false;
    await this.save(io, { ...state, phone: q.phone, review: diff.plan });
    this.review = review;
    return { action: 'review', plan: diff.plan };
  }
  private preparedAtCommit?: number;
}

// Ordinary edits can arrive while the exact SQLite write is on the worker.
// Publish only the committed rows whose local originals are still unchanged.
export function publishRows<T extends { id: string }>(before: T[], next: T[]) {
  return (current: T[]) => {
    if (before === current) return next;
    const original = new Map(before.map((row) => [row.id, row]));
    const incoming = new Map(next.map((row) => [row.id, row]));
    const out: T[] = [];
    for (const row of current) {
      const candidate = incoming.get(row.id);
      if (row !== original.get(row.id)) out.push(row);
      else if (candidate) out.push(candidate);
      incoming.delete(row.id);
    }
    for (const row of incoming.values()) if (!original.has(row.id)) out.push(row);
    return out;
  };
}
