import type {LanPeerIdentity} from './enrollment.ts'

export type LanPeerRecord = Readonly<{
  pairId: string
  peer: LanPeerIdentity
  resumeSecret: string
  status: 'pending' | 'paired'
}>

export interface LanPeerStore {
  // All operations are scoped to the original verified owner and generation.
  read(pairId: string): Promise<LanPeerRecord | undefined>
  write(record: LanPeerRecord): Promise<boolean>
  revoke(pairId: string): Promise<void>
}

export type LanPeerState = {
  version: 1
  records: LanPeerRecord[]
  revokedPairs: string[]
  revokedKeys: string[]
}

// Assignment of next and return of result are one owner-fenced transaction.
// The platform stores this value in private protected storage and cannot
// reopen under another generation on behalf of a delayed callback.
export interface LanPeerTransaction {
  run<T>(edit: (state: Readonly<LanPeerState>) => {result: T; next?: LanPeerState}): Promise<T>
}

export const newLanPeerState = (): LanPeerState => ({version: 1, records: [], revokedPairs: [], revokedKeys: []})

function sameDevice(a: LanPeerIdentity, b: LanPeerIdentity) {
  return a.project === b.project && a.uid === b.uid && a.workspace === b.workspace &&
    a.deviceId === b.deviceId && a.publicKey === b.publicKey && a.platform === b.platform
}

export function transactionalLanPeerStore(transaction: LanPeerTransaction): LanPeerStore {
  return {
    read(pairId) {
      return transaction.run(state => ({result: structuredClone(state.records.find(record => record.pairId === pairId))}))
    },
    write(record) {
      const {pairId, peer, resumeSecret, status} = structuredClone(record)
      return transaction.run(state => {
        if (state.revokedPairs.includes(pairId) || state.revokedKeys.includes(peer.publicKey)) return {result: false}
        const previous = state.records.find(other => other.pairId === pairId)
        if (previous && (!sameDevice(previous.peer, peer) || previous.resumeSecret !== resumeSecret ||
          (previous.status === 'paired' && status !== 'paired'))) return {result: false}
        const related = state.records.filter(other => other.pairId !== pairId &&
          (other.peer.deviceId === peer.deviceId || other.peer.publicKey === peer.publicKey))
        // A client confirmation might never reach the host. Keep pending
        // attempts available for resume until a pairing to the same key succeeds.
        if (related.some(other => other.status === 'paired' || !sameDevice(other.peer, peer))) return {result: false}
        const records = state.records.filter(other => other.pairId !== pairId &&
          (status === 'pending' || !sameDevice(other.peer, peer)))
        return {result: true, next: {...state, records: [...records, {pairId, peer, resumeSecret, status}]}}
      })
    },
    revoke(pairId) {
      return transaction.run(state => {
        const old = state.records.find(record => record.pairId === pairId)
        const revokedPairs = Array.from(new Set([...state.revokedPairs, pairId]))
        const revokedKeys = old ? Array.from(new Set([...state.revokedKeys, old.peer.publicKey])) : state.revokedKeys
        const records = state.records.filter(record => record.pairId !== pairId &&
          record.peer.publicKey !== old?.peer.publicKey)
        return {result: undefined, next: {...state, records, revokedPairs, revokedKeys}}
      })
    },
  }
}
