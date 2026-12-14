import {id} from '../protocol.ts'
import {domain, fromB64, importPublicKey, requireLan, shape, signatureAlgorithm, type Role} from './wire.ts'

export type LanOwner = Readonly<{project: string; uid: string; workspace: string}>
export type LanPeerIdentity = LanOwner & Readonly<{
  deviceId: string
  platform: 'windows' | 'android'
  label: string
  publicKey: string
  expiresAt: number
}>
export type LanCredential = LanPeerIdentity & Readonly<{proof: string}>

// A native Windows key provider or Android Keystore signs bytes with P-256/SHA-256.
// The signer returns raw 64-byte IEEE P1363 signatures.
export interface LanSigner {
  credential: LanCredential
  sign(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array>
}

export interface LanEnrollment {
  verify(credential: LanCredential): Promise<boolean>
}

export function checkOwner(owner: LanOwner) {
  requireLan([owner.project, owner.uid, owner.workspace].every(id))
}

export function peerIdentity({project, uid, workspace, deviceId, platform, label, publicKey, expiresAt}: LanCredential): LanPeerIdentity {
  return Object.freeze({project, uid, workspace, deviceId, platform, label, publicKey, expiresAt})
}

export function checkCredential(input: unknown, owner: LanOwner, now: number): asserts input is LanCredential {
  shape(input, 'project uid workspace deviceId platform label publicKey expiresAt proof')
  requireLan(input.project === owner.project && input.uid === owner.uid && input.workspace === owner.workspace, 'denied')
  requireLan(id(input.deviceId) && (input.platform === 'windows' || input.platform === 'android'))
  requireLan(typeof input.label === 'string' && input.label.trim().length && input.label.length <= 80
    && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(input.label))
  fromB64(input.publicKey, 65)
  fromB64(input.proof, 2048, 1)
  requireLan(typeof input.expiresAt === 'number' && Number.isSafeInteger(input.expiresAt))
  requireLan(now < input.expiresAt, 'expired')
}

function identityFields({project, uid, workspace, deviceId, platform, label, publicKey, expiresAt}: LanPeerIdentity) {
  return [project, uid, workspace, deviceId, platform, label, publicKey, expiresAt]
}

export const enrollmentBytes = (credential: LanPeerIdentity) =>
  domain('enrollment', ...identityFields(credential))

export const ownerProofBytes = (transcript: string, role: Role, credential: LanCredential) =>
  domain('owner-proof', transcript, role, ...identityFields(credential), credential.proof)

// The authority key comes from trusted platform configuration. The membership
// callback checks the exact credential against the platform's verified device state.
export function signedLanEnrollment(authorityKey: string, isActive: (credential: LanCredential) => Promise<boolean>): LanEnrollment {
  return {
    async verify(credential) {
      const key = await importPublicKey(authorityKey, 'ECDSA')
      const signature = fromB64(credential.proof, 64)
      return await crypto.subtle.verify(signatureAlgorithm, key, signature, enrollmentBytes(credential))
        && await isActive(credential)
    },
  }
}

export async function verifySignature(credential: LanCredential, transcript: string, role: Role, signature: unknown) {
  const key = await importPublicKey(credential.publicKey, 'ECDSA')
  return crypto.subtle.verify(signatureAlgorithm, key, fromB64(signature, 64), ownerProofBytes(transcript, role, credential))
}
