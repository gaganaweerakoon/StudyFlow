import type {LanPeerIdentity} from './enrollment.ts'
import {
  b64, cipherParameters, decode, encode, fromB64, LanError, LAN_MAX_FRAME_BYTES, requireLan, shape,
  type Role, type Secrets,
} from './wire.ts'

export type LanFrame = {version: 1; sequence: number; ciphertext: string}

export interface LanChannel {
  readonly pairId: string
  readonly peer: LanPeerIdentity
  readonly signal: AbortSignal
  readonly syncVersion: 1
  check(): void
  close(): void
  seal(bytes: Uint8Array): Promise<LanFrame>
  open(frame: unknown): Promise<Uint8Array>
  sealJson(value: unknown): Promise<LanFrame>
  openJson(frame: unknown): Promise<unknown>
}

// Cap a session's ciphertext volume before AES-GCM usage grows with uptime.
const FRAME_LIMIT = 65_536

export function createChannel(pairId: string, peer: LanPeerIdentity, role: Role, keys: Pick<Secrets, 'transcript' | 'frame'>,
  checkAuthorization: () => void, onClose: () => void): LanChannel {
  const controller = new AbortController()
  const remote = role === 'client' ? 'host' : 'client'
  let sent = 0
  let received = 0
  let sending = false
  let receiving = false

  function close() {
    if (controller.signal.aborted) return
    controller.abort()
    onClose()
  }

  function check() {
    requireLan(!controller.signal.aborted, 'interrupted')
    try {
      checkAuthorization()
    } catch (error) {
      close()
      throw error
    }
  }

  async function seal(bytes: Uint8Array): Promise<LanFrame> {
    check()
    requireLan(bytes instanceof Uint8Array && bytes.length <= LAN_MAX_FRAME_BYTES)
    requireLan(!sending, 'sequence')
    if (sent === FRAME_LIMIT) {
      close()
      throw new LanError('expired')
    }
    sending = true
    const sequence = ++sent
    try {
      const params = cipherParameters(keys.transcript, 'frame', role, sequence)
      const ciphertext = b64(new Uint8Array(await crypto.subtle.encrypt(params, keys.frame[role], Uint8Array.from(bytes))))
      check()
      return {version: 1, sequence, ciphertext}
    } catch (error) {
      close()
      throw error
    } finally {
      sending = false
    }
  }

  async function open(frame: unknown) {
    check()
    requireLan(!receiving, 'sequence')
    receiving = true
    try {
      shape(frame, 'version sequence ciphertext')
      requireLan(frame.version === 1, 'version')
      requireLan(received < FRAME_LIMIT && frame.sequence === received + 1, 'sequence')
      const bytes = fromB64(frame.ciphertext, LAN_MAX_FRAME_BYTES + 16, 16)
      const params = cipherParameters(keys.transcript, 'frame', remote, received + 1)
      let plaintext: ArrayBuffer
      try {
        plaintext = await crypto.subtle.decrypt(params, keys.frame[remote], bytes)
      } catch {
        throw new LanError('denied')
      }
      check()
      received++
      return new Uint8Array(plaintext)
    } catch (error) {
      close()
      throw error
    } finally {
      receiving = false
    }
  }

  return Object.freeze({
    pairId, peer, signal: controller.signal, syncVersion: 1 as const, check, close, seal, open,
    sealJson(value: unknown) {
      const json = JSON.stringify(value)
      requireLan(json !== undefined && json.length <= LAN_MAX_FRAME_BYTES)
      return seal(encode.encode(json))
    },
    async openJson(frame: unknown): Promise<unknown> {
      const bytes = await open(frame)
      check()
      try {
        return JSON.parse(decode.decode(bytes))
      } catch {
        close()
        throw new LanError('invalid')
      }
    },
  })
}
