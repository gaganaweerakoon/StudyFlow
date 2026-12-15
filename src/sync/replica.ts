import type {Session, Sessions} from '../account/session.ts'
import {canonical, id, records, submit, validate} from './protocol.ts'
import type {Journal, Operation} from './protocol.ts'

export type Route = {kind: 'cloud'} | {kind: 'peer'; peerId: string; pairId: string}
export type Mode = 'independent' | Route
export type Trigger = 'startup' | 'reconnect' | 'foreground' | 'manual' | 'notification'
export type ReplicaRequest = {kind: 'pull'; cursor: number} | {kind: 'push'; operation: Operation}
export type Entry = {sequence: number; revision: number; operation: Operation}
export type Ack = {status: 'accepted'; sequence: number; revision: number; operationId: string; payloadDigest: string}
const failures = ['denied', 'quota', 'version', 'rebaseline', 'invalid', 'digest', 'reused', 'conflict', 'linked', 'link', 'unavailable'] as const
export type Failure = typeof failures[number]
export type ReplicaResponse = Ack | {status: 'page'; entries: Entry[]; head: number} |
  {status: Failure; revision?: number; blockedBy?: string[]}
export type Transport = (route: Route, request: ReplicaRequest, signal: AbortSignal) => Promise<ReplicaResponse>

type Row = NonNullable<ReturnType<typeof records> extends Map<string, infer R> ? R : never>
type Review = {id: string; route: Route; entityId: string; reason: Failure; mine?: Row; other?: Row; drafts: Operation[]}
type Local = {operation: Operation; base: string[]; at: number}
type RouteState = {
  route: Route; cursor: number; entries: Entry[]; pending: string[]; acks: Ack[]; provisional: Ack[];
  paused?: Failure; failedAcks: number;
}
export type ReplicaState = {
  version: 1; project: string; journal: Journal; mode: Mode; activation: number;
  local: Local[]; routes: RouteState[]; reviews: Review[];
}
export interface ReplicaStore {
  read(): Promise<{revision: number; data: ReplicaState} | null>
  // The bound native handle fences account changes inside the compare-and-swap.
  save(expected: number, nonce: string, value: ReplicaState): Promise<number>
}
type Options = {
  now?: () => number; random?: () => number; wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  timeoutMs?: number;
  onDiagnostic?: (event: DiagnosticEvent) => void;
}
type Summary = {pending: number; oldestPendingMs: number; failedAcks: number; conflicts: number; paused?: Failure}
type SyncStatus = 'synced' | 'rebaselined' | 'stopped' | Failure
type DiagnosticEvent = Summary & {route: Route['kind']; trigger: Trigger | 'rebaseline'; status: SyncStatus}
const key = (route: Mode) => typeof route === 'string' ? route : route.kind === 'cloud' ? 'cloud' :
  `peer:${route.peerId}:${route.pairId}`
const actor = (op: Operation) => ({uid: op.ownerUid, workspaceId: op.workspaceId, deviceId: op.deviceId})
const emptyJournal = (j: Journal): Journal => ({ownerUid: j.ownerUid, workspaceId: j.workspaceId, changes: []})
const history = (j: Journal, entity: string) => j.changes.filter(op => op.entityId === entity)
const known = (base: string[], j: Journal, op: Operation) => {
  const head = history(j, op.entityId).slice(0, op.baseRevision)
  return head.length === base.length && base.every(hash => head.some(prior => prior.payloadDigest === hash))
}
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b)
const ackFor = ({sequence, revision, operation}: Entry): Ack => ({status: 'accepted', sequence, revision,
  operationId: operation.operationId, payloadDigest: operation.payloadDigest})
const isReview = (reason: Failure) => reason === 'conflict' || reason === 'linked' || reason === 'link'
const defaultWait = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const done = () => {
    clearTimeout(timer)
    signal.removeEventListener('abort', done)
    resolve()
  }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, {once: true})
  if (signal.aborted) done()
})
const stopped = Symbol('replica stopped')
const maxPages = 128

export class Replica {
  private readonly sessions: Sessions
  private readonly session: Session
  private readonly store: ReplicaStore
  private readonly transport: Transport
  private readonly options: Options
  private writes: Promise<unknown> = Promise.resolve()
  private job?: {activation: number; trigger: Trigger | 'rebaseline'; controller: AbortController; result: Promise<SyncStatus>}
  private readonly now: () => number
  private readonly random: () => number
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>
  private readonly timeoutMs: number

  constructor(sessions: Sessions, session: Session, store: ReplicaStore, transport: Transport, options: Options = {}) {
    sessions.check(session)
    if (![session.uid, session.workspace, session.device].every(id)) throw new Error('Invalid sync identity')
    this.sessions = sessions
    this.session = session
    this.store = store
    this.transport = transport
    this.options = options
    this.now = options.now ?? Date.now
    this.random = options.random ?? Math.random
    this.wait = options.wait ?? defaultWait
    this.timeoutMs = options.timeoutMs ?? 10_000
    if (!integer(this.timeoutMs) || this.timeoutMs === 0 || this.timeoutMs > 60_000) throw new Error('Invalid sync timeout')
  }

  private async read() {
    this.sessions.check(this.session)
    const stored = await this.store.read()
    this.sessions.check(this.session)
    const {uid, workspace, project} = this.session
    if (!stored) return {revision: 0, data: {version: 1, project, journal: {ownerUid: uid, workspaceId: workspace,
      changes: []}, mode: 'independent', activation: 0, routes: [], local: [], reviews: []} satisfies ReplicaState}
    const data = stored.data
    const owned = (op: Operation) => op?.ownerUid === uid && op.workspaceId === workspace
    if (data?.version !== 1 || data.project !== project || data.journal?.ownerUid !== uid ||
        data.journal.workspaceId !== workspace || !integer(stored.revision) || stored.revision === 0 ||
        !integer(data.activation) || !Array.isArray(data.journal.changes) || !data.journal.changes.every(owned) ||
        !Array.isArray(data.routes) || !Array.isArray(data.local) || !Array.isArray(data.reviews) ||
        !data.local.every(item => owned(item.operation) && item.operation.deviceId === this.session.device &&
          Array.isArray(item.base) && Number.isFinite(item.at)))
      throw new Error('Replica binding or version mismatch')
    const local = new Map(data.local.map(({operation}) => [operation.operationId, operation]))
    if (local.size !== data.local.length) throw Error('Invalid replica local history')
    const keys = new Set<string>()
    for (const route of data.routes) {
      const routeKey = key(this.checkedRoute(route.route))
      if (keys.has(routeKey) || !integer(route.cursor) || !Array.isArray(route.entries) || route.cursor !== route.entries.length ||
          !route.entries.every((entry, index) => entry.sequence === index + 1 && integer(entry.revision) && entry.revision > 0 &&
            owned(entry.operation) && this.authorizedDevice(route.route, entry.operation)) ||
          !Array.isArray(route.pending) || !Array.isArray(route.acks) || !Array.isArray(route.provisional) || !integer(route.failedAcks) ||
          (route.paused !== undefined && !failures.includes(route.paused))) throw new Error('Invalid replica cursor')
      // A restored receipt must match its exact accepted entry. A provisional
      // receipt never authorizes dropping the still-pending local operation.
      const pending = new Set(route.pending)
      if (pending.size !== route.pending.length || route.pending.some(op => !local.has(op)) ||
          route.acks.some(ack => {
            const entry = route.entries[ack?.sequence - 1]
            return !entry || pending.has(ack.operationId) || !same(ack, ackFor(entry))
          }) || route.provisional.some(ack => !pending.has(ack?.operationId) ||
            ack.status !== 'accepted' || !integer(ack.sequence) || ack.sequence <= route.cursor ||
            ack.payloadDigest !== local.get(ack.operationId)?.payloadDigest))
        throw Error('Invalid replica outbox')
      keys.add(routeKey)
    }
    for (const review of data.reviews) {
      if (!review || !id(review.id) || !id(review.entityId) || !keys.has(key(this.checkedRoute(review.route))) ||
          !Array.isArray(review.drafts) || !review.drafts.length ||
          review.drafts.some(op => !owned(op) || op.entityId !== review.entityId))
        throw Error('Invalid replica review')
    }
    if (data.mode !== 'independent' && !keys.has(key(this.checkedRoute(data.mode)))) throw new Error('Invalid replica mode')
    return structuredClone(stored)
  }

  async snapshot(): Promise<ReplicaState> { return (await this.read()).data }

  private mutate<T>(apply: (data: ReplicaState) => Promise<[T, boolean]> | [T, boolean]): Promise<T> {
    const work = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const {revision, data} = await this.read()
        const [result, changed] = await apply(data)
        this.sessions.check(this.session)
        if (!changed) return result
        const nonce = crypto.randomUUID()
        try {
          const saved = await this.store.save(revision, nonce, data)
          this.sessions.check(this.session)
          if (saved !== revision + 1) throw new Error('Replica revision mismatch')
          return result
        } catch (error) {
          const current = await this.read()
          if (current.revision === revision + 1 && same(current.data, data)) return result
          if (current.revision <= revision || attempt === 2) throw error
        }
      }
      throw new Error('Replica save failed')
    }
    const result = this.writes.then(work)
    this.writes = result.catch(() => undefined)
    return result
  }

  private checkedRoute(route: Route): Route {
    if (route?.kind === 'cloud') return {kind: 'cloud'}
    if (route?.kind === 'peer' && id(route.peerId) && route.peerId !== this.session.device && id(route.pairId))
      return {kind: 'peer', peerId: route.peerId, pairId: route.pairId}
    throw new Error('Invalid sync route')
  }

  private authorizedDevice(route: Route, operation: Operation) {
    return route.kind === 'cloud' || operation.deviceId === route.peerId || operation.deviceId === this.session.device
  }

  private ensureRoute(data: ReplicaState, route: Route) {
    const existing = data.routes.find(entry => key(entry.route) === key(route))
    if (existing) return existing
    const created: RouteState = {route, cursor: 0, entries: [], pending: [], acks: [], provisional: [], failedAcks: 0}
    data.routes.push(created)
    return created
  }

  async setMode(value: Mode) {
    const mode = value === 'independent' ? value : this.checkedRoute(value)
    const activation = await this.mutate(data => {
      if (key(mode) === key(data.mode)) return [data.activation, false]
      data.mode = mode
      if (mode !== 'independent') this.ensureRoute(data, mode)
      return [++data.activation, true]
    })
    if (this.job && this.job.activation < activation) this.job.controller.abort()
  }

  async commit(value: Operation, activation?: number) {
    const operation = structuredClone(value)
    return this.mutate(async data => {
      const {uid, workspace, device} = this.session
      if (activation !== undefined && (data.activation !== activation || data.mode === 'independent'))
        return [{status: 'stopped'}, false]
      if (operation?.ownerUid !== uid || operation.workspaceId !== workspace || operation.deviceId !== device)
        return [{status: 'denied'}, false]
      const error = await validate(operation)
      if (error) return [{status: error}, false]
      const previous = data.local.find(item => item.operation.operationId === operation.operationId)
      if (previous) return [{status: previous.operation.payloadDigest === operation.payloadDigest ? 'committed' : 'reused'}, false]
      if (this.seen(data, operation.operationId)) return [{status: 'reused'}, false]
      if (data.reviews.some(review => review.entityId === operation.entityId)) return [{status: 'conflict'}, false]
      // The base lineage stays private and prevents sharing an edit against a different route's revision.
      const base = history(data.journal, operation.entityId).slice(0, operation.baseRevision).map(op => op.payloadDigest)
      const result = await submit(data.journal, actor(operation), operation, this.now())
      if (result.status !== 'accepted') return [result, false]
      data.local.push({operation, base, at: this.now()})
      if (data.mode !== 'independent') this.ensureRoute(data, data.mode).pending.push(operation.operationId)
      return [{status: 'committed'}, true]
    })
  }

  // Consent applies to these local operations and this route. Selecting a mode queues only future edits.
  async share(value: Route, operationIds: readonly string[]) {
    const route = this.checkedRoute(value)
    const ids = new Set(operationIds)
    if (Array.from(ids).some(value => !id(value))) throw new Error('Invalid operation selection')
    return this.mutate(data => {
      const queue = this.ensureRoute(data, route)
      const selected = data.local.filter(({operation}) => ids.has(operation.operationId) &&
        data.journal.changes.some(op => op.operationId === operation.operationId))
      if (selected.length !== ids.size) throw new Error('Operation selection is unavailable')
      const added = selected.filter(({operation}) => !queue.pending.includes(operation.operationId) &&
        !queue.acks.some(ack => ack.operationId === operation.operationId))
      queue.pending.push(...added.map(({operation}) => operation.operationId))
      return [added.length, added.length > 0]
    })
  }

  private seen(data: ReplicaState, operationId: string) {
    return data.journal.changes.find(op => op.operationId === operationId) ??
      data.local.find(row => row.operation.operationId === operationId)?.operation ??
      data.routes.flatMap(route => route.entries).find(row => row.operation.operationId === operationId)?.operation
  }

  private routeJournal(data: ReplicaState, route: RouteState): Journal {
    return {...emptyJournal(data.journal), changes: route.entries.map(entry => entry.operation)}
  }

  private acknowledge(route: RouteState, ack: Ack) {
    const previous = route.acks.find(a => a.operationId === ack.operationId)
    if (previous && !same(previous, ack)) return false
    if (!previous) route.acks.push(ack)
    route.provisional = route.provisional.filter(prior => prior.operationId !== ack.operationId)
    route.pending = route.pending.filter(operationId => operationId !== ack.operationId)
    return true
  }

  private review(data: ReplicaState, route: RouteState, operation: Operation, reason: Failure, mine?: Row) {
    const entityId = operation.entityId
    const current = data.reviews.find(r => key(r.route) === key(route.route) && r.entityId === entityId)
    const drafts = [...(current?.drafts ?? [])]
    if (!drafts.some(op => op.operationId === operation.operationId)) drafts.push(operation)
    const local = mine ?? current?.mine ?? records(data.journal).get(entityId)
    const other = records(this.routeJournal(data, route)).get(entityId)
    const next = {id: crypto.randomUUID(), route: route.route, entityId, reason, drafts,
      ...(local && {mine: local}), ...(other && {other})}
    if (current) Object.assign(current, next)
    else data.reviews.push(next)
  }

  private refreshReviews(data: ReplicaState, route: RouteState) {
    const rows = records(this.routeJournal(data, route))
    for (const review of data.reviews.filter(item => key(item.route) === key(route.route))) {
      const latest = rows.get(review.entityId)
      if (same(latest, review.other)) continue
      review.id = crypto.randomUUID()
      if (latest) review.other = latest
      else delete review.other
    }
  }

  private active(data: ReplicaState, activation: number, route: Route) {
    this.sessions.check(this.session)
    if (data.activation !== activation || key(data.mode) !== key(route)) throw stopped
    return this.ensureRoute(data, route)
  }

  private transfer(route: Route, request: ReplicaRequest, lifecycle: AbortSignal): Promise<ReplicaResponse> {
    return new Promise(resolve => {
      const timeout = new AbortController()
      const signal = AbortSignal.any([timeout.signal, lifecycle])
      const finish = (response: ReplicaResponse) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        resolve(response)
      }
      const abort = () => finish({status: 'unavailable'})
      const timer = setTimeout(() => timeout.abort(), this.timeoutMs)
      signal.addEventListener('abort', abort, {once: true})
      if (signal.aborted) return abort()
      try {
        this.sessions.check(this.session)
        this.transport(structuredClone(route), structuredClone(request), signal).then(response => {
          if (signal.aborted) return
          try { finish(structuredClone(response)) }
          catch { finish({status: 'invalid'}) }
        }, abort)
      } catch { abort() }
    })
  }

  private async request(route: Route, activation: number, request: ReplicaRequest, signal: AbortSignal): Promise<ReplicaResponse> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const data = await this.snapshot()
      const record = this.active(data, activation, route)
      if (signal.aborted) throw stopped
      if (request.kind === 'push' && (!record.pending.includes(request.operation.operationId) || record.paused ||
          data.reviews.some(item => item.entityId === request.operation.entityId))) throw stopped
      const result = await this.transfer(route, request, signal)
      this.sessions.check(this.session)
      if (signal.aborted) throw stopped
      if (result?.status !== 'unavailable' || attempt === 2) return result
      const jitter = Math.max(0, Math.min(1, this.random()))
      await this.wait(Math.round(200 * 2 ** attempt * (0.5 + jitter / 2)), signal)
    }
    return {status: 'unavailable'}
  }

  private async verifyPage(data: ReplicaState, route: Route, cursor: number, journal: Journal, response: ReplicaResponse) {
    if (response?.status !== 'page') return this.failure(response)
    if (!integer(response.head) || response.head < cursor || !Array.isArray(response.entries) ||
        response.entries.length > 16 || (response.entries.length === 0 && response.head > cursor) ||
        cursor + response.entries.length > response.head) return 'rebaseline'
    for (const [index, entry] of response.entries.entries()) {
      const op = entry?.operation
      if (!entry || entry.sequence !== cursor + index + 1 || !integer(entry.revision) || !op) return 'rebaseline'
      if (op.ownerUid !== journal.ownerUid || op.workspaceId !== journal.workspaceId || !this.authorizedDevice(route, op))
        return 'denied'
      const previous = this.seen(data, op.operationId)
      if (previous && previous.payloadDigest !== op.payloadDigest) return 'reused'
      // The authenticated exchange accepted this record under its own clock.
      const result = await submit(journal, actor(op), op, Number.POSITIVE_INFINITY)
      if (result.status !== 'accepted' || !('sequence' in result)) return this.failure(result)
      if (result.sequence !== entry.sequence || result.revision !== entry.revision) return 'rebaseline'
    }
  }

  private failure(response?: {status: string}): Failure {
    const status = response?.status as Failure | undefined
    return status && failures.includes(status) ? status : 'invalid'
  }

  private async pause(route: Route, activation: number, reason: Failure, push = false) {
    await this.mutate(data => {
      const record = this.active(data, activation, route)
      if (push) record.failedAcks++
      if (reason !== 'unavailable') record.paused = reason
      return [undefined, push || reason !== 'unavailable']
    })
    return reason
  }

  private async pull(route: Route, activation: number, signal: AbortSignal): Promise<Failure | undefined> {
    for (let page = 0; page < maxPages; page++) {
      const snapshot = await this.snapshot()
      const {cursor} = this.active(snapshot, activation, route)
      const response = await this.request(route, activation, {kind: 'pull', cursor}, signal)
      const error = await this.mutate(async data => {
        const record = this.active(data, activation, route)
        if (record.cursor !== cursor) return ['rebaseline' as const, false]
        const journal = this.routeJournal(data, record)
        const issue = await this.verifyPage(data, route, cursor, journal, response)
        if (issue || response.status !== 'page') return [issue, false]
        for (const entry of response.entries) {
          const op = entry.operation
          const prior = this.seen(data, op.operationId)
          const base = history(this.routeJournal(data, record), op.entityId).slice(0, op.baseRevision)
            .map(old => old.payloadDigest)
          record.entries.push({sequence: entry.sequence, revision: entry.revision, operation: op})
          const existing = [...record.acks, ...record.provisional]
            .find(ack => ack.operationId === op.operationId || ack.sequence === entry.sequence)
          if (existing && !same(existing, ackFor(entry))) return ['rebaseline' as const, false]
          if (op.deviceId === this.session.device || existing) this.acknowledge(record, ackFor(entry))
          if (!prior) {
            const result = known(base, data.journal, op) ?
              await submit(data.journal, actor(op), op, Number.POSITIVE_INFINITY) : {status: 'conflict'}
            if (result.status !== 'accepted') this.review(data, record, op, this.failure(result))
          }
        }
        if ([...record.acks, ...record.provisional].some(ack => ack.sequence > response.head)) return ['rebaseline' as const, false]
        record.cursor += response.entries.length
        this.refreshReviews(data, record)
        return [undefined, response.entries.length > 0]
      })
      if (error) return this.pause(route, activation, error,
        error === 'rebaseline' && this.active(snapshot, activation, route).provisional.length > 0)
      if (response.status === 'page' && cursor + response.entries.length === response.head) return
    }
    return this.pause(route, activation, 'unavailable')
  }

  private async push(route: Route, activation: number, local: Local, signal: AbortSignal) {
    const {operation, base} = local
    const snapshot = await this.snapshot()
    const record = this.active(snapshot, activation, route)
    const journal = this.routeJournal(snapshot, record)
    const check = known(base, journal, operation) ? await submit(journal, actor(operation), operation, Number.POSITIVE_INFINITY) :
      {status: 'conflict'}
    let response: ReplicaResponse
    if (check.status !== 'accepted') response = {status: this.failure(check)}
    else response = await this.request(route, activation, {kind: 'push', operation}, signal)
    if (response?.status === 'accepted') {
      if (response.operationId !== operation.operationId || response.payloadDigest !== operation.payloadDigest ||
          !integer(response.sequence) || response.sequence === 0 || !integer(response.revision) ||
          response.revision <= operation.baseRevision || response.revision > response.sequence)
        return this.pause(route, activation, 'invalid', true)
      const ack: Ack = {status: 'accepted', sequence: response.sequence, revision: response.revision,
        operationId: response.operationId, payloadDigest: response.payloadDigest}
      const stored = await this.mutate(data => {
        const queue = this.active(data, activation, route)
        const observed = queue.entries[ack.sequence - 1]
        const received = [...queue.acks, ...queue.provisional].find(a => a.sequence === ack.sequence || a.operationId === ack.operationId)
        if ((observed && !same(ack, ackFor(observed))) || (received && !same(received, ack)))
          return [false, false]
        if (observed) return [this.acknowledge(queue, ack), true]
        if (!received) queue.provisional.push(ack)
        return [true, !received]
      })
      return stored ? undefined : this.pause(route, activation, 'rebaseline', true)
    }
    const reason = this.failure(response)
    if (!isReview(reason)) return this.pause(route, activation, reason, true)
    // The exchange can advance between pull and push. Refresh the competing version before review.
    if (check.status === 'accepted') {
      const error = await this.pull(route, activation, signal)
      if (error) return error
    }
    await this.mutate(data => {
      const queue = this.active(data, activation, route)
      if (!queue.pending.includes(operation.operationId)) return [undefined, false]
      this.review(data, queue, operation, reason)
      if (check.status === 'accepted') queue.failedAcks++
      return [undefined, true]
    })
  }

  private async cycle(route: Route, activation: number, signal: AbortSignal) {
    const initial = this.active(await this.snapshot(), activation, route)
    if (initial.paused) return initial.paused
    const failure = await this.pull(route, activation, signal)
    if (failure) return failure
    for (let sent = 0; sent < 128; sent++) {
      const snapshot = await this.snapshot()
      const record = this.active(snapshot, activation, route)
      if (record.paused) return record.paused
      const next = record.pending.map(operationId => snapshot.local.find(item => item.operation.operationId === operationId))
        .find(item => item && !snapshot.reviews.some(review => review.entityId === item.operation.entityId))
      if (!next) return record.pending.length || snapshot.reviews.some(item => key(item.route) === key(route)) ?
        'conflict' as const : 'synced' as const
      const issue = await this.push(route, activation, next, signal)
      if (issue) return issue
      const pullIssue = await this.pull(route, activation, signal)
      if (pullIssue) return pullIssue
    }
    const snapshot = await this.snapshot()
    const queue = this.active(snapshot, activation, route)
    if (snapshot.reviews.some(item => key(item.route) === key(route))) return 'conflict' as const
    return queue.pending.length ? 'unavailable' as const : 'synced' as const
  }

  async sync(trigger: Trigger = 'manual', lifecycle?: AbortSignal) { return this.start(trigger, lifecycle) }

  private async start(trigger: Trigger | 'rebaseline', lifecycle?: AbortSignal): Promise<SyncStatus> {
    const {mode, activation} = await this.snapshot()
    if (lifecycle?.aborted || mode === 'independent') return 'stopped' as const
    if (this.job?.activation === activation) {
      if (trigger !== 'rebaseline' || this.job.trigger === trigger) return this.job.result
      await this.job.result
      if (this.session.signal.aborted || (await this.snapshot()).activation !== activation) return 'stopped'
      return this.start(trigger)
    }
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, this.session.signal, ...(lifecycle ? [lifecycle] : [])])
    const run = async () => {
      try {
        const status = trigger === 'rebaseline' ? await this.resetBaseline(mode, activation, signal) :
          await this.cycle(mode, activation, signal)
        const snapshot = await this.snapshot()
        const queue = this.active(snapshot, activation, mode)
        try { this.options.onDiagnostic?.({...this.summary(snapshot, queue), route: mode.kind, trigger, status}) }
        catch { /* Observation does not affect replication. */ }
        return status
      } catch (error) {
        if (signal.aborted || error === stopped) return 'stopped' as const
        throw error
      } finally {
        if (this.job?.controller === controller) this.job = undefined
      }
    }
    const result = run()
    this.job = {activation, trigger, controller, result}
    return result
  }

  async resume() {
    await this.mutate(data => {
      if (data.mode === 'independent') return [undefined, false]
      const route = this.ensureRoute(data, data.mode)
      // Rebaseline pauses require a new verified baseline, never just a retry of a stale write.
      if (!route.paused || route.paused === 'rebaseline') return [undefined, false]
      delete route.paused
      return [undefined, true]
    })
    return this.sync('manual')
  }

  async rebaseline() { return this.start('rebaseline') }

  private async resetBaseline(mode: Route, activation: number, signal: AbortSignal) {
    const initial = await this.snapshot()
    this.active(initial, activation, mode)
    const entries: Entry[] = []
    const journal = emptyJournal(initial.journal)
    for (let page = 0; page < maxPages; page++) {
      const cursor = entries.length
      const response = await this.request(mode, activation, {kind: 'pull', cursor}, signal)
      const error = await this.verifyPage(initial, mode, cursor, journal, response)
      if (error || response.status !== 'page') return this.pause(mode, activation, error ?? 'invalid')
      entries.push(...response.entries.map(({sequence, revision, operation}) => ({sequence, revision, operation})))
      if (entries.length !== response.head) continue
      const installed = await this.mutate<false | 'conflict' | 'rebaselined'>(async data => {
        const route = this.active(data, activation, mode)
        if (route.acks.some(ack => !entries[ack.sequence - 1] || !same(ack, ackFor(entries[ack.sequence - 1]))))
          return [false, false]
        if (entries.some(entry => {
          const seen = this.seen(data, entry.operation.operationId)
          return seen && seen.payloadDigest !== entry.operation.payloadDigest
        })) return [false, false]
        route.entries = entries
        route.cursor = entries.length
        route.provisional = []
        for (const entry of entries) if (entry.operation.deviceId === this.session.device) this.acknowledge(route, ackFor(entry))
        await this.adopt(data, route)
        this.refreshReviews(data, route)
        delete route.paused
        return [data.reviews.some(item => key(item.route) === key(mode)) ? 'conflict' as const : 'rebaselined' as const, true]
      })
      if (installed) return installed
      return this.pause(mode, activation, 'rebaseline')
    }
    return this.pause(mode, activation, 'rebaseline')
  }

  private async adopt(data: ReplicaState, route: RouteState, discardEntity?: string) {
    const prior = data.journal
    const baseline = this.routeJournal(data, route)
    const included = new Set(baseline.changes.map(op => op.operationId))
    const discarded = new Set<string>()
    const previousRows = records(prior)
    for (const op of prior.changes) {
      if (included.has(op.operationId)) continue
      if (op.entityId === discardEntity) {
        discarded.add(op.operationId)
        continue
      }
      const base = history(prior, op.entityId).slice(0, op.baseRevision).map(item => item.payloadDigest)
      const result = known(base, baseline, op) ? await submit(baseline, actor(op), op, Number.POSITIVE_INFINITY) : {status: 'conflict'}
      if (result.status !== 'accepted') this.review(data, route, op, this.failure(result), previousRows.get(op.entityId))
    }
    data.journal = baseline
    for (const queue of data.routes) {
      queue.pending = queue.pending.filter(operationId => !discarded.has(operationId))
      queue.provisional = queue.provisional.filter(ack => !discarded.has(ack.operationId))
    }
  }

  // The caller supplies a new reviewed v1 command for Keep mine. Tombstones can recover only under a new ID.
  async resolve(reviewId: string, decision: 'mine' | 'other', value?: Operation, activation?: number) {
    const replacement = structuredClone(value)
    return this.mutate(async data => {
      const review = data.reviews.find(current => current.id === reviewId)
      if (!review || (activation !== undefined && (data.activation !== activation || key(data.mode) !== key(review.route))))
        return ['stale' as const, false]
      const route = this.ensureRoute(data, review.route)
      const other = records(this.routeJournal(data, route)).get(review.entityId)
      if (!same(other, review.other)) return ['stale' as const, false]
      if (decision === 'mine') {
        if (!replacement || this.seen(data, replacement.operationId)) return ['invalid' as const, false]
        const {uid, workspace, device} = this.session
        if (replacement.ownerUid !== uid || replacement.workspaceId !== workspace || replacement.deviceId !== device ||
            replacement.entityType !== review.drafts[0].entityType) return ['invalid' as const, false]
        if (other?.deleted) {
          if (replacement.action !== 'create' || replacement.entityId === review.entityId) return ['invalid' as const, false]
        } else if (replacement.entityId !== review.entityId || replacement.baseRevision !== (other?.revision ?? 0)) {
          return ['invalid' as const, false]
        }
      } else if (decision !== 'other') return ['invalid' as const, false]
      await this.adopt(data, route, review.entityId)
      const abandoned = new Set([...review.drafts.map(op => op.operationId), ...data.local
        .filter(item => item.operation.entityId === review.entityId && !data.journal.changes.some(op => op.operationId === item.operation.operationId))
        .map(item => item.operation.operationId)])
      for (const queue of data.routes) {
        queue.pending = queue.pending.filter(op => !abandoned.has(op))
        queue.provisional = queue.provisional.filter(ack => !abandoned.has(ack.operationId))
      }
      data.reviews = data.reviews.filter(current => current.id !== reviewId)
      if (decision === 'mine' && replacement) {
        const base = history(data.journal, replacement.entityId).slice(0, replacement.baseRevision).map(op => op.payloadDigest)
        const result = await submit(data.journal, actor(replacement), replacement, this.now())
        if (result.status !== 'accepted') return [this.failure(result), false]
        data.local.push({operation: replacement, base, at: this.now()})
        route.pending.push(replacement.operationId)
      }
      return ['resolved' as const, true]
    })
  }

  private summary(data: ReplicaState, route: RouteState): Summary {
    const oldest = data.local.filter(item => route.pending.includes(item.operation.operationId))
      .reduce((at, item) => Math.min(at, item.at), this.now())
    return {pending: route.pending.length, oldestPendingMs: Math.max(0, this.now() - oldest), failedAcks: route.failedAcks,
      conflicts: data.reviews.filter(review => key(review.route) === key(route.route)).length, paused: route.paused}
  }

  async diagnostics() {
    const data = await this.snapshot()
    return {mode: data.mode === 'independent' ? data.mode : data.mode.kind,
      routes: data.routes.map(route => ({route: route.route.kind, ...this.summary(data, route)}))}
  }
}
