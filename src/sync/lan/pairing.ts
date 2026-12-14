import {createChannel, type LanChannel} from './channel.ts'
import type {LanPeerRecord, LanPeerStore} from './peers.ts'
import {
  checkCredential, checkOwner, ownerProofBytes, peerIdentity, verifySignature,
  type LanCredential, type LanEnrollment, type LanOwner, type LanPeerIdentity, type LanSigner,
} from './enrollment.ts'
import {
  b64, decryptControl, encryptControl, ephemeral, fromB64, helloBytes, helloKey, invitationId, LanError,
  LAN_INVITATION_TTL_MS, requireLan, secrets, shape, type Control, type Hello, type Mode, type Reply, type Role, type Secrets,
} from './wire.ts'

export type LanInvitation = {version: 1; pairId: string; secret: string; expiresAt: number; ephemeralKey: string}
export type LanVerification = Readonly<{peer: LanPeerIdentity; code?: string}>

type Options = {
  owner: LanOwner
  signer: LanSigner
  enrollment: LanEnrollment
  peers: LanPeerStore
  signal: AbortSignal
  now?: () => number
}
type Ephemeral = Awaited<ReturnType<typeof ephemeral>>
type Issued = {invitation: LanInvitation; key: Ephemeral; attempts: number}
type ClientHello = {tag: 'client-hello'; hello: Hello; key: Ephemeral; secret: string; expectedHostKey?: string}
type Step = ClientHello | {tag: 'host-proof'; keys: Secrets}
  | {tag: 'client-confirm' | 'host-confirm' | 'client-ready'; keys: Secrets; peer: LanPeerIdentity}
  | {tag: 'busy'}
const pendingBrand: unique symbol = Symbol()
export type LanPending = Readonly<{[pendingBrand]: true}>
type Pending = {
  step: Step
  role: Role
  mode: Mode
  pairId: string
  deadline: number
  local?: LanCredential
  pin?: LanPeerRecord
}
type Proof = Control<'proof'>
type Confirmation = Control<'confirmation'>
type Ready = Control<'ready'>

const MAX_ATTEMPTS = 5
const MAX_PENDING = 8
const MAX_SESSION_MS = 60 * 60_000

export function lanManualCode(invitation: LanInvitation) {
  return 'SF1-' + invitation.secret
}

export class LanPairing {
  private readonly pending = new Map<LanPending, Pending>()
  private readonly channels = new Map<string, LanChannel>()
  private readonly revoked = new Set<string>()
  private readonly options: Options
  private readonly owner: LanOwner
  private readonly now: () => number
  private invitation?: Issued
  private issuance = 0
  private closed = false

  constructor(options: Options) {
    checkOwner(options.owner)
    this.options = {...options}
    this.owner = Object.freeze({...options.owner})
    this.now = options.now ?? Date.now
    requireLan(!options.signal.aborted, 'interrupted')
    options.signal.addEventListener('abort', this.close, {once: true})
  }

  async createInvitation(): Promise<LanInvitation> {
    this.check()
    this.cancelInvitation()
    const issuance = this.issuance
    await this.localCredential()
    const key = await ephemeral()
    const secret = b64(crypto.getRandomValues(new Uint8Array(20)))
    const pairId = await invitationId(secret)
    this.check()
    requireLan(issuance === this.issuance, 'interrupted')
    const invitation: LanInvitation = {version: 1, pairId, secret, ephemeralKey: key.publicKey,
      expiresAt: this.now() + LAN_INVITATION_TTL_MS}
    this.invitation = {invitation, key, attempts: 0}
    return {...invitation}
  }

  cancelInvitation() {
    this.issuance++
    this.invitation = undefined
    for (const [handle, state] of this.pending) {
      if (state.role === 'host' && state.mode === 'pair') this.pending.delete(handle)
    }
  }

  async startPairing(invitationOrManualCode: LanInvitation | string) {
    this.check()
    const deadline = this.now() + LAN_INVITATION_TTL_MS
    if (typeof invitationOrManualCode === 'string') {
      const code = invitationOrManualCode.trim()
      requireLan(code.length === 31 && code.startsWith('SF1-'))
      const secret = code.slice(4)
      return this.start('pair', await invitationId(secret), secret, deadline)
    }
    const invitation = invitationOrManualCode
    shape(invitation, 'version pairId secret expiresAt ephemeralKey')
    requireLan(invitation.version === 1, 'version')
    requireLan(Number.isSafeInteger(invitation.expiresAt) && this.now() < invitation.expiresAt, 'expired')
    fromB64(invitation.ephemeralKey, 65)
    requireLan(invitation.pairId === await invitationId(invitation.secret))
    return this.start('pair', invitation.pairId, invitation.secret, Math.min(deadline, invitation.expiresAt), invitation.ephemeralKey)
  }

  async startResume(pairId: string) {
    this.check(pairId)
    fromB64(pairId, 16)
    const pin = await this.store(() => this.options.peers.read(pairId))
    requireLan(pin?.pairId === pairId, 'denied')
    return this.start('resume', pairId, pin.resumeSecret, this.now() + LAN_INVITATION_TTL_MS, undefined, pin)
  }

  private async start(mode: Mode, pairId: string, secret: string, deadline: number, expectedHostKey?: string, pin?: LanPeerRecord) {
    const {handle, state} = this.reserve('client', mode, pairId, deadline)
    try {
      state.local = await this.localCredential()
      state.pin = pin
      const key = await ephemeral()
      const header = {version: 1, feature: 'sync-v1', mode, pairId, ephemeralKey: key.publicKey} as const
      const authenticator = b64(new Uint8Array(await crypto.subtle.sign('HMAC', await helloKey(secret), helloBytes(header))))
      this.advance(handle, state, {tag: 'client-hello', hello: {...header, authenticator}, key, secret, expectedHostKey})
      return {pending: handle, hello: {...header, authenticator}}
    } catch (error) {
      this.interrupt(handle)
      throw error
    }
  }

  async acceptHello(input: unknown) {
    this.check()
    shape(input, 'version feature mode pairId ephemeralKey authenticator')
    requireLan(input.version === 1 && input.feature === 'sync-v1', 'version')
    requireLan(input.mode === 'pair' || input.mode === 'resume')
    fromB64(input.pairId, 16)
    fromB64(input.ephemeralKey, 65)
    const authenticator = fromB64(input.authenticator, 32)
    const hello = {...input} as Hello
    const issued = hello.mode === 'pair' ? this.invitation : undefined
    if (hello.mode === 'pair') {
      requireLan(issued?.invitation.pairId === hello.pairId, 'denied')
      requireLan(this.now() < issued.invitation.expiresAt, 'expired')
      requireLan(issued.attempts < MAX_ATTEMPTS, 'rate-limit')
    }
    const {handle, state} = this.reserve('host', hello.mode, hello.pairId,
      issued?.invitation.expiresAt ?? this.now() + LAN_INVITATION_TTL_MS)
    try {
      if (issued) issued.attempts++
      else {
        state.pin = await this.store(() => this.options.peers.read(hello.pairId))
        requireLan(state.pin?.pairId === hello.pairId && state.pin.status === 'paired', 'denied')
      }
      const secret = issued?.invitation.secret ?? state.pin!.resumeSecret
      requireLan(await crypto.subtle.verify('HMAC', await helloKey(secret), authenticator, helloBytes(hello)), 'denied')
      this.checkPending(handle, state)
      if (issued) {
        requireLan(this.invitation === issued, 'denied')
        this.invitation = undefined
      }
      state.local = await this.localCredential()
      const key = issued?.key ?? await ephemeral()
      const keys = await secrets(hello, key.publicKey, key.privateKey, secret, 'host')
      const ciphertext = await encryptControl(keys, 'host', 0, await this.makeProof(state.local, keys, 'host'))
      this.advance(handle, state, {tag: 'host-proof', keys})
      return {pending: handle, reply: {version: 1, ephemeralKey: key.publicKey, ciphertext} satisfies Reply}
    } catch (error) {
      this.interrupt(handle)
      throw error
    }
  }

  async finishHello(handle: LanPending, input: unknown) {
    const {state, step} = this.begin(handle, 'client-hello')
    try {
      shape(input, 'version ephemeralKey ciphertext')
      requireLan(input.version === 1, 'version')
      const hostKey = input.ephemeralKey
      requireLan(typeof hostKey === 'string' && (!step.expectedHostKey || hostKey === step.expectedHostKey), 'denied')
      const keys = await secrets(step.hello, hostKey, step.key.privateKey, step.secret, 'client')
      const peer = await this.readProof(state, keys, 'host', input.ciphertext)
      const ciphertext = await encryptControl(keys, 'client', 0, await this.makeProof(state.local!, keys, 'client'))
      this.advance(handle, state, {tag: 'client-confirm', keys, peer})
      return {proof: {version: 1, kind: 'proof', ciphertext} satisfies Proof, verification: this.verification(state, peer, keys)}
    } catch (error) {
      this.interrupt(handle)
      throw error
    }
  }

  async acceptProof(handle: LanPending, input: unknown): Promise<LanVerification> {
    const {state, step} = this.begin(handle, 'host-proof')
    try {
      const peer = await this.readProof(state, step.keys, 'client', controlCiphertext(input, 'proof'))
      this.advance(handle, state, {tag: 'host-confirm', keys: step.keys, peer})
      return this.verification(state, peer, step.keys)
    } catch (error) {
      this.interrupt(handle)
      throw error
    }
  }

  async confirm(handle: LanPending, code?: string): Promise<Confirmation> {
    const {state, step} = this.begin(handle, 'client-confirm')
    try {
      this.checkCode(state, step.keys, code)
      const ciphertext = await encryptControl(step.keys, 'client', 1, 'confirmed')
      if (state.mode === 'pair') await this.remember(handle, state, step, 'pending')
      this.advance(handle, state, {...step, tag: 'client-ready'})
      return {version: 1, kind: 'confirmation', ciphertext}
    } catch (error) {
      this.interrupt(handle)
      throw error
    }
  }

  async acceptConfirmation(handle: LanPending, input: unknown, code?: string) {
    const {state, step} = this.begin(handle, 'host-confirm')
    try {
      this.checkCode(state, step.keys, code)
      const confirmed = await decryptControl(step.keys, 'client', 1, controlCiphertext(input, 'confirmation'))
      requireLan(confirmed === 'confirmed', 'denied')
      const ciphertext = await encryptControl(step.keys, 'host', 1, 'ready')
      if (state.mode === 'pair') await this.remember(handle, state, step, 'paired')
      return {ready: {version: 1, kind: 'ready', ciphertext} satisfies Ready, channel: this.openChannel(handle, state, step)}
    } finally {
      this.interrupt(handle)
    }
  }

  async finishConfirmation(handle: LanPending, input: unknown) {
    const {state, step} = this.begin(handle, 'client-ready')
    try {
      const ready = await decryptControl(step.keys, 'host', 1, controlCiphertext(input, 'ready'))
      requireLan(ready === 'ready', 'denied')
      if (state.mode === 'pair' || state.pin?.status === 'pending') await this.remember(handle, state, step, 'paired')
      return this.openChannel(handle, state, step)
    } finally {
      this.interrupt(handle)
    }
  }

  interrupt(handle: LanPending) {
    this.pending.delete(handle)
  }

  async revoke(pairId: string) {
    this.check()
    fromB64(pairId, 16)
    this.revoked.add(pairId)
    this.cancelInvitation()
    for (const [handle, state] of this.pending) {
      if (state.pairId === pairId) this.interrupt(handle)
    }
    this.channels.get(pairId)?.close()
    await this.store(() => this.options.peers.revoke(pairId))
  }

  close = () => {
    if (this.closed) return
    this.closed = true
    this.cancelInvitation()
    this.pending.clear()
    for (const channel of this.channels.values()) channel.close()
    this.options.signal.removeEventListener('abort', this.close)
  }

  private check(pairId?: string) {
    requireLan(!this.closed && !this.options.signal.aborted, 'interrupted')
    requireLan(!pairId || !this.revoked.has(pairId), 'denied')
  }

  private async store<T>(action: () => Promise<T>) {
    try {
      return await action()
    } catch {
      throw new LanError('storage')
    }
  }

  private reserve(role: Role, mode: Mode, pairId: string, deadline: number) {
    this.check(pairId)
    requireLan(this.now() < deadline, 'expired')
    for (const [handle, state] of this.pending) {
      if (this.now() >= state.deadline) this.interrupt(handle)
    }
    requireLan(this.pending.size < MAX_PENDING && !Array.from(this.pending.values()).some(state =>
      state.role === role && state.pairId === pairId), 'rate-limit')
    const handle: LanPending = Object.freeze({[pendingBrand]: true})
    const state: Pending = {step: {tag: 'busy'}, deadline, role, mode, pairId}
    this.pending.set(handle, state)
    return {handle, state}
  }

  private checkPending(handle: LanPending, state: Pending) {
    this.check(state.pairId)
    requireLan(this.pending.get(handle) === state, 'interrupted')
    requireLan(this.now() < Math.min(state.deadline, state.local?.expiresAt ?? Infinity), 'expired')
  }

  private advance(handle: LanPending, state: Pending, step: Step) {
    this.checkPending(handle, state)
    state.step = step
  }

  private begin<T extends Step['tag']>(handle: LanPending, tag: T) {
    const state = this.pending.get(handle)
    requireLan(state, 'interrupted')
    this.checkPending(handle, state)
    const step = state.step
    requireLan(step.tag === tag, 'sequence')
    state.step = {tag: 'busy'}
    return {state, step: step as Step & {tag: T}}
  }

  private async localCredential() {
    const credential = Object.freeze({...this.options.signer.credential})
    checkCredential(credential, this.owner, this.now())
    requireLan(await this.options.enrollment.verify(credential), 'denied')
    this.check()
    return credential
  }

  private async makeProof(credential: LanCredential, keys: Secrets, role: Role) {
    const signature = b64(await this.options.signer.sign(ownerProofBytes(keys.transcript, role, credential)))
    requireLan(await verifySignature(credential, keys.transcript, role, signature), 'denied')
    return {credential, signature}
  }

  private async readProof(state: Pending, keys: Secrets, role: Role, ciphertext: unknown) {
    const proof = await decryptControl(keys, role, 0, ciphertext)
    shape(proof, 'credential signature')
    const credential = proof.credential
    checkCredential(credential, this.owner, this.now())
    requireLan(credential.deviceId !== state.local!.deviceId && credential.publicKey !== state.local!.publicKey, 'denied')
    const pin = state.pin?.peer
    requireLan(!pin || (pin.deviceId === credential.deviceId && pin.publicKey === credential.publicKey
      && pin.platform === credential.platform), 'denied')
    requireLan(await this.options.enrollment.verify(credential) &&
      await verifySignature(credential, keys.transcript, role, proof.signature), 'denied')
    return peerIdentity(credential)
  }

  private verification(state: Pending, peer: LanPeerIdentity, keys: Secrets): LanVerification {
    return Object.freeze({peer, code: state.mode === 'pair' ? keys.code : undefined})
  }

  private checkCode(state: Pending, keys: Secrets, code?: string) {
    requireLan(state.mode === 'resume' ? code === undefined : code === keys.code, 'verification')
  }

  private async remember(handle: LanPending, state: Pending, step: {keys: Secrets; peer: LanPeerIdentity},
    status: LanPeerRecord['status']) {
    this.checkPending(handle, state)
    requireLan(this.now() < step.peer.expiresAt, 'expired')
    const resumeSecret = state.pin?.resumeSecret ?? step.keys.resumeSecret
    const stored = await this.store(() => this.options.peers.write({pairId: state.pairId, peer: step.peer, resumeSecret, status}))
    requireLan(stored, 'denied')
    this.checkPending(handle, state)
  }

  private openChannel(handle: LanPending, state: Pending, {keys, peer}: {keys: Secrets; peer: LanPeerIdentity}) {
    this.checkPending(handle, state)
    const {pairId, role} = state
    const expiry = Math.min(peer.expiresAt, state.local!.expiresAt, this.now() + MAX_SESSION_MS)
    requireLan(this.now() < expiry, 'expired')
    this.channels.get(pairId)?.close()
    const channel = createChannel(pairId, peer, role, {transcript: keys.transcript, frame: keys.frame}, () => {
      this.check(pairId)
      requireLan(this.now() < expiry, 'expired')
    }, () => this.channels.delete(pairId))
    this.channels.set(pairId, channel)
    return channel
  }
}

function controlCiphertext(input: unknown, kind: string) {
  shape(input, 'version kind ciphertext')
  requireLan(input.version === 1, 'version')
  requireLan(input.kind === kind)
  return input.ciphertext
}
