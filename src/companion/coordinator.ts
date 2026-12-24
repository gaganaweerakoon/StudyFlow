import { pcReview, pcInitial, safeReconnect, validateDecision, type Choices, type Plan, type Request, type Result } from './protocol';
import { sha256Utf8Sync } from '../domain/canonicalJson';
import { canonical, differences, index, serialize, countExistingMissingLinks, type Index } from './reconciliation';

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
type PcOffer = { plan: Plan; raw: string };
type Prepared = { commit: Commit; pc: string; pcRev: number; original: string; pcImport?: true };

export class Coordinator {
  journal: Journal;
  private live = false;
  private desktopDecisions = false;
  private canReconnectSafely = false;
  private recoveryLineage = false;
  private seenRev = -1;
  private expectedSnapshot = false;
  private review?: Review;
  private pcOffer?: PcOffer;
  private prepared?: Prepared;
  private approval?: Choices;
  private originalBaseline: string | null = null;
  constructor(journal: Journal, private readonly authoritativeFirst = false) {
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
    this.pcOffer = undefined;
    this.review = undefined;
    this.approval = undefined;
    this.prepared = undefined;
    return { action: 'snapshot', ...(this.recoveryLineage && this.originalBaseline === null ? {recovery:true as const} : {}) };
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
      pcRev: review.diff.plan.pcRev,
      original: review.pc,
      pc: serialize(review.pc, pc),
      commit: { tx, raw, ancestor, pending, phoneRev: this.seenRev },
    };
    this.approval = undefined;
    this.review = undefined;
    return { action: 'prepare', tx, raw, reviewed, planId: review.diff.plan.id, choices };
  }
  private async offerPc(io: Boundary, phoneRev: number): Promise<Result> {
    const raw = await this.read(io);
    const records = index(raw);
    // Windows' persisted links (including existing missing targets) are
    // imported verbatim; no new links are created relative to this snapshot.
    const existingMissingLinks = countExistingMissingLinks(records);
    const counts: Record<string, number> = {};
    for (const key of Object.keys(records)) {
      const category = key.startsWith('tasks/event:') ? 'schedule' : key.split('/')[0];
      counts[category] = (counts[category] ?? 0) + 1;
    }
    const plan: Plan = { id: crypto.randomUUID(), pcRev: this.journal.pcRev, phoneRev, rows: [],
      initial: true, pcImport: { digest: sha256Utf8Sync(raw), counts, existingMissingLinks } };
    this.seenRev = phoneRev;
    this.expectedSnapshot = false;
    this.review = undefined;
    this.approval = undefined;
    this.prepared = undefined;
    this.pcOffer = { plan, raw };
    return { action: 'review', plan };
  }
  private async preparePcImport(q: Extract<Request, { action: 'decide' }>, io: Boundary): Promise<Result> {
    const offer = this.pcOffer;
    if (!offer || this.journal.state.baseline || q.baseline !== null) throw Error('Windows import has expired.');
    validateDecision(offer.plan, q);
    const raw = await this.read(io);
    if (this.journal.pcRev !== offer.plan.pcRev || raw !== offer.raw)
      return this.offerPc(io, q.phoneRev);
    const tx = crypto.randomUUID();
    this.prepared = { pc: raw, original: raw, pcRev: offer.plan.pcRev, pcImport: true,
      commit: { tx, raw, ancestor: index(raw), pending: [], phoneRev: offer.plan.phoneRev } };
    this.pcOffer = undefined;
    return { action: 'prepare', tx, raw, reviewed: true, pcImport: true, planId: offer.plan.id, choices: q.choices };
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
      this.desktopDecisions = q.capabilities?.includes(pcReview) === true;
      this.originalBaseline = q.baseline;
      this.recoveryLineage = q.history === true;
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
      if (this.authoritativeFirst && !this.journal.state.baseline && q.baseline === null && !q.receipt && !this.recoveryLineage) {
        if (!q.capabilities.includes(pcInitial))
          return { action: 'error', error: 'Update Android StudyFlow before importing the Windows workspace.' };
        return this.offerPc(io, q.phoneRev);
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
      if (this.prepared.pcImport) return this.offerPc(io, q.phoneRev);
      return this.snapshot();
    }
    if (q.action === 'ready') {
      const p = this.prepared;
      if (!p || q.tx !== p.commit.tx || q.phoneRev !== p.commit.phoneRev) throw Error('Stale preparation.');
      const before = await this.read(io);
      if (
        this.journal.pcRev !== p.pcRev ||
        (p.pcImport ? before !== p.original : canonical(index(before)) !== canonical(index(p.original)))
      )
        throw Error('Windows changed before commit.');
      const changed = !p.pcImport && canonical(index(before)) !== canonical(index(p.pc));
      this.preparedAtCommit = changed ? this.journal.revision + 1 : this.journal.pcRev;
      await this.save(
        io,
        { ...state, phone: q.phone, review: undefined, committed: p.commit },
        changed ? p.pc : undefined,
      );
      return { action: 'commit', tx: q.tx, raw: p.commit.raw };
    }
    if (this.prepared) throw Error('Waiting for the prepared transaction.');
    if (this.pcOffer) {
      if (q.action !== 'poll' && q.action !== 'decide') throw Error('Confirm the initial Windows import on Android.');
      if (io.changed() || q.phoneRev !== this.seenRev) return this.offerPc(io, q.phoneRev);
      if (q.action === 'decide') return this.preparePcImport(q, io);
      return { action: 'pending' };
    }
    if (q.action === 'poll' || q.action === 'decide') {
      if (io.changed() || q.phoneRev !== this.seenRev) {
        if (this.review || this.approval) this.live = false;
        return this.snapshot();
      }
      if (q.action === 'decide') {
        if (this.authoritativeFirst) throw Error('Review offline changes on Windows.');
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
    if (!state.baseline && q.baseline === null && !this.recoveryLineage) diff.plan.initial = true;
    const review = { diff, pc, phone: q.raw, baseline: q.baseline };
    if (this.desktopDecisions && known && state.ancestor) {
      const held = new Set([...(state.pending ?? []), ...(state.review?.rows.map(row => row.id) ?? [])]);
      const candidates: Choices = {};
      for (const row of diff.plan.rows) {
        // A new phone record may be rejected on Windows, including its linked
        // dependents. The ordinary link checks still apply to the whole batch.
        if (!row.pc && row.phone && row.source === 'phone' && !row.options.includes('pc')) row.options.push('pc');
        if (held.has(row.key) || row.kind === 'unsupported') continue;
        // A proven deletion is one-sided only when the survivor is unchanged.
        const source = row.kind === 'delete' ? (row.pc ? 'phone' : 'pc') : row.source;
        if (!source || (!this.live && source !== 'pc')) continue;
        // Independent creations can share a title. Overlapping timer
        // intervals and two edits of one record still need an explicit choice.
        if (row.kind === 'conflict' && (row.key.startsWith('logs/') || (row.pc && row.phone))) continue;
        if (source === 'merge' && row.reason) continue;
        if (row.options.includes(source)) candidates[row.key] = source;
      }
      const choices = diff.safeSubset(candidates);
      diff.explainDeferred(candidates, choices);
      if (Object.keys(choices).length) {
        // Use the same verified backup path for destructive live edits. The
        // receiver validates the complete change set before staging the write.
        const protect = Object.keys(choices).some(key => !diff.auto[key]);
        const result = await this.prepare(review, choices, protect, io);
        if (result.action === 'prepare') return { ...result,
          ...(protect ? {autoPlan:diff.plan} : {}),
          ...(!this.live ? {reconnectSafe:true as const} : {}) };
      }
    }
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
    if (!this.desktopDecisions && known && state.ancestor && (this.live || this.canReconnectSafely)) {
      const held = new Set([...(state.pending ?? []), ...(state.review?.rows.map(row => row.id) ?? [])]);
      const reconnect = !this.live;
      // An older phone cannot validate an automatic write after a reconnect.
      // On reconnect, only take one-sided edits: merged fields wait until a
      // live session or explicit review. Never take a row already in Review.
      // A legacy phone can accept ordinary live edits, but keep mixed batches
      // on the review path unless both peers understand this policy.
      const candidates = Object.fromEntries(Object.entries(diff.auto)
        .filter(([key, choice]) => !held.has(key) && (!reconnect || choice !== 'merge'))) as Choices;
      const choices = diff.safeSubset(candidates);
      diff.explainDeferred(candidates, choices);
      const count = Object.keys(choices).length;
      if (count && (this.canReconnectSafely || count === diff.plan.rows.length)) {
        const result = await this.prepare(review, choices, false, io);
        if (reconnect && result.action === 'prepare') return { ...result, reconnectSafe: true };
        return result;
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
