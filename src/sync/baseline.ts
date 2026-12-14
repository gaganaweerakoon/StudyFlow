import type {Session, Sessions} from '../account/session.ts'
import {canonical, id, records, submit} from './protocol.ts'
import type {Journal} from './protocol.ts'
import type {Entry, ReplicaState, Route} from './replica.ts'

type Pair = Extract<Route, {kind: 'peer'}>
type Selection = {pair: Pair; source: Route; entityIds: readonly string[]}
export type PairBaselinePlan = {
  project: string; ownerUid: string; workspaceId: string; deviceId: string; activation: number;
  pair: Pair; source: Route; entityIds: string[]; targetEntries: string[]; sourceEntries: Entry[]; fingerprint: string;
}
export type PairBaselinePreview = Selection & {
  previewId: string; fingerprint: string; operationCount: number; affectedEntityIds: string[];
}

export async function baselineFingerprint(plan: Omit<PairBaselinePlan, 'fingerprint'>) {
  const data = new TextEncoder().encode(canonical(plan))
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

const sameRoute = (a: Route, b: Route) => a.kind === 'cloud' ? b.kind === 'cloud' :
  b.kind === 'peer' && a.peerId === b.peerId && a.pairId === b.pairId
const pairRoute = ({peerId, pairId}: Pair): Pair => ({kind: 'peer', peerId, pairId})

export class PairBaseline<T> {
  private last?: PairBaselinePreview
  private readonly sessions: Sessions
  private readonly session: Session
  private readonly snapshot: () => Promise<ReplicaState>
  private readonly seed: (plan: PairBaselinePlan, signal: AbortSignal) => Promise<T>

  // The trusted host must recheck the account epoch, active pair, verified source entries and complete
  // paired target journal in its seed transaction. A TypeScript preview never grants wire push authority.
  constructor(sessions: Sessions, session: Session, snapshot: () => Promise<ReplicaState>,
    seed: (plan: PairBaselinePlan, signal: AbortSignal) => Promise<T>) {
    sessions.check(session)
    this.sessions = sessions
    this.session = session
    this.snapshot = snapshot
    this.seed = seed
  }

  async preview(selection: Selection, signal = this.session.signal): Promise<PairBaselinePreview> {
    const cancellation = AbortSignal.any([this.session.signal, signal])
    const plan = await this.plan(structuredClone(selection), cancellation)
    this.check(cancellation)
    const preview = {pair: plan.pair, source: plan.source, entityIds: plan.entityIds,
      fingerprint: plan.fingerprint, previewId: crypto.randomUUID(), operationCount: plan.sourceEntries.length,
      affectedEntityIds: [...new Set(plan.sourceEntries.map(entry => entry.operation.entityId))]}
    this.last = structuredClone(preview)
    return preview
  }

  async approve(value: PairBaselinePreview, signal = this.session.signal): Promise<T> {
    const cancellation = AbortSignal.any([this.session.signal, signal])
    this.check(cancellation)
    const preview = structuredClone(value)
    if (!this.last || canonical(this.last) !== canonical(preview)) throw new Error('Baseline preview is stale')
    this.last = undefined
    const plan = await this.plan(preview, cancellation)
    this.check(cancellation)
    if (plan.fingerprint !== preview.fingerprint) throw new Error('Baseline preview is stale')
    const result = await this.seed(plan, cancellation)
    this.check(cancellation)
    return result
  }

  private check(signal: AbortSignal) {
    this.sessions.check(this.session)
    signal.throwIfAborted()
  }

  private async plan(selection: Selection, signal: AbortSignal): Promise<PairBaselinePlan> {
    this.check(signal)
    const {uid, workspace, project, device} = this.session
    const {pair, source} = selection
    if (pair?.kind !== 'peer' || !id(pair.peerId) || !id(pair.pairId) || pair.peerId === device ||
        !source || (source.kind !== 'cloud' && (source.kind !== 'peer' || source.peerId !== pair.peerId || !id(source.pairId))) ||
        sameRoute(pair, source)) throw new Error('Invalid baseline pairing')
    if (!Array.isArray(selection.entityIds) || selection.entityIds.length < 1 || selection.entityIds.length > 128 ||
        !selection.entityIds.every(id)) throw new Error('Invalid baseline selection')
    const entityIds = [...new Set(selection.entityIds)].sort()
    const state = structuredClone(await this.snapshot())
    this.check(signal)
    if (state.version !== 1 || state.project !== project || state.journal.ownerUid !== uid || state.journal.workspaceId !== workspace)
      throw new Error('Baseline owner mismatch')
    if (state.mode === 'independent' || !sameRoute(state.mode, pair)) throw new Error('Baseline pairing is inactive')
    const origin = state.routes.find(route => sameRoute(route.route, source))
    const target = state.routes.find(route => sameRoute(route.route, pair))
    if (!origin || !target || origin.cursor !== origin.entries.length || target.cursor !== target.entries.length ||
        origin.entries.some((entry, index) => entry.sequence !== index + 1) ||
        target.entries.some((entry, index) => entry.sequence !== index + 1)) throw new Error('Unverified baseline cursor')
    if (origin.paused || target.paused) throw new Error('Baseline route requires recovery')
    if (target.provisional.length) throw new Error('Refresh the paired journal before previewing')
    const inPair = ({operation}: Entry) => operation.ownerUid === uid && operation.workspaceId === workspace &&
      (operation.deviceId === device || operation.deviceId === pair.peerId)
    if (!target.entries.every(inPair)) throw new Error('Baseline contains an operation from outside this pair')
    const sourceById = new Map<string, Entry[]>()
    for (const entry of origin.entries) {
      const entries = sourceById.get(entry.operation.entityId) ?? []
      entries.push(entry)
      sourceById.set(entry.operation.entityId, entries)
    }
    const missing = new Set<number>()
    const dependencies = new Set(entityIds)
    const localRows = records(state.journal)
    for (const entityId of dependencies) {
      const history = sourceById.get(entityId)
      if (!history || history[0].operation.action !== 'create') throw new Error('Baseline record requires its full verified history')
      if (history.at(-1)?.operation.action === 'delete' || localRows.get(entityId)?.deleted)
        throw new Error('Baseline record was deleted')
      if (!history.every(inPair)) throw new Error('Baseline contains an operation from outside this pair')
      const paired = target.entries.filter(entry => entry.operation.entityId === entityId)
      if (paired.some((entry, index) => entry.operation.payloadDigest !== history[index]?.operation.payloadDigest))
        throw new Error('Baseline record diverged on this pair')
      for (const entry of history.slice(paired.length)) {
        missing.add(entry.sequence)
        for (const dependency of [entry.operation.changedFields.subjectId, entry.operation.changedFields.taskId,
          ...(entry.operation.changedFields.exceptionIds ?? [])]) {
          if (id(dependency)) dependencies.add(dependency)
        }
      }
    }
    const sourceEntries = origin.entries.filter(entry => missing.has(entry.sequence))
      .map(({operation, revision, sequence}) => ({operation, revision, sequence}))
    const projected: Journal = {ownerUid: uid, workspaceId: workspace, changes: target.entries.map(entry => entry.operation)}
    for (const {operation} of sourceEntries) {
      this.check(signal)
      const result = await submit(projected, {uid, workspaceId: workspace, deviceId: operation.deviceId}, operation, Number.POSITIVE_INFINITY)
      if (result.status !== 'accepted') throw new Error('Baseline cannot be applied to this pair')
    }
    const plan = {project, ownerUid: uid, workspaceId: workspace, deviceId: device, activation: state.activation,
      pair: pairRoute(pair), source: source.kind === 'cloud' ? {kind: 'cloud' as const} : pairRoute(source), entityIds,
      targetEntries: target.entries.map(entry => entry.operation.payloadDigest), sourceEntries}
    return {...plan, fingerprint: await baselineFingerprint(plan)}
  }
}
