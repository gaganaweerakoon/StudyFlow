import {verify} from 'node:crypto'
import {canonical} from '../../src/sync/protocol.ts'

// Dedicated producer key, pinned by the trusted host for this principal and
// account. The proof never selects its own verification key or algorithm.
export function producerMessage(binding,expires) {
  return Buffer.from('studyflow.focus.producer.v1\0'+canonical({...binding,expires}))
}

export function verifyFocusProducer(resolvePublicKey, now=Date.now) {
  return async (proof, expected, signal)=>{
    if (signal.aborted || typeof proof!=='string' || proof.length>103 ||
        !/^[1-9][0-9]{0,15}\.[A-Za-z0-9_-]{86}$/.test(proof)) return
    const [timestamp,raw]=proof.split('.')
    const expires=Number(timestamp), signature=Buffer.from(raw,'base64url')
    if (!Number.isSafeInteger(expires) || signature.toString('base64url')!==raw) return
    const claims=Object.freeze({...expected})
    const key=await resolvePublicKey(claims,signal)
    if (signal.aborted || key?.type!=='public' || key.asymmetricKeyType!=='ec' ||
        key.asymmetricKeyDetails?.namedCurve!=='prime256v1') return
    if (!verify('sha256',producerMessage(claims,expires),{key,dsaEncoding:'ieee-p1363'},signature)) return
    const at=now()
    if (Number.isSafeInteger(at) && at>=0 && expires>at && expires-at<=30000) return {...claims,expires}
  }
}
