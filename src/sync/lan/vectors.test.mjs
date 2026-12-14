import test from 'node:test'
import assert from 'node:assert/strict'
import suite from '../../../contracts/sync/lan-v1/vectors.json' with {type: 'json'}
import {createChannel} from './channel.ts'
import {checkCredential, peerIdentity, signedLanEnrollment, verifySignature} from './enrollment.ts'
import {decryptControl, ec, encryptControl, fromB64, helloBytes, helloKey, invitationId, secrets} from './wire.ts'

const owner = {project: 'demo-studyflow', uid: 'ownerA', workspace: 'pilot1'}
const authority = signedLanEnrollment(suite.authorityPublicKey, async () => true)

for (const vector of suite.vectors) {
  test(`native-compatible LAN v1 ${vector.mode} vector`, async () => {
    const {hello, reply, proof, secret} = vector
    const clientPrivate = await crypto.subtle.importKey('jwk', vector.clientEphemeralJwk, ec('ECDH'), false, ['deriveBits'])
    const hostPrivate = await crypto.subtle.importKey('jwk', vector.hostEphemeralJwk, ec('ECDH'), false, ['deriveBits'])
    assert.equal(await crypto.subtle.verify('HMAC', await helloKey(secret), fromB64(hello.authenticator, 32), helloBytes(hello)), true)
    const clientKeys = await secrets(hello, reply.ephemeralKey, clientPrivate, secret, 'client')
    const hostKeys = await secrets(hello, reply.ephemeralKey, hostPrivate, secret, 'host')
    if (vector.mode === 'pair') {
      assert.equal(await invitationId(secret), hello.pairId)
      assert.equal(clientKeys.code, vector.code)
    } else {
      assert.equal(secret, suite.vectors[0].derivedResumeSecret)
    }
    assert.equal(clientKeys.transcript, vector.transcript)
    assert.equal(hostKeys.resumeSecret, vector.derivedResumeSecret)

    async function verifyProof(keys, role, ciphertext) {
      const {credential, signature} = await decryptControl(keys, role, 0, ciphertext)
      checkCredential(credential, owner, suite.now)
      assert.equal(await authority.verify(credential), true)
      assert.equal(await verifySignature(credential, vector.transcript, role, signature), true)
      assert.equal(await encryptControl(keys, role, 0, {credential, signature}), ciphertext)
      assert.equal(await verifySignature(credential, vector.transcript, role === 'host' ? 'client' : 'host', signature), false)
      return peerIdentity(credential)
    }

    const host = await verifyProof(clientKeys, 'host', reply.ciphertext)
    const client = await verifyProof(hostKeys, 'client', proof.ciphertext)
    assert.equal(await decryptControl(hostKeys, 'client', 1, vector.confirmation.ciphertext), 'confirmed')
    assert.equal(await encryptControl(clientKeys, 'client', 1, 'confirmed'), vector.confirmation.ciphertext)
    assert.equal(await decryptControl(clientKeys, 'host', 1, vector.ready.ciphertext), 'ready')
    assert.equal(await encryptControl(hostKeys, 'host', 1, 'ready'), vector.ready.ciphertext)
    const hostChannel = createChannel(hello.pairId, client, 'host', hostKeys, () => {}, () => {})
    const clientChannel = createChannel(hello.pairId, host, 'client', clientKeys, () => {}, () => {})
    assert.deepEqual(await hostChannel.sealJson(vector.framePlaintext), vector.frame)
    assert.deepEqual(await clientChannel.openJson(vector.frame), vector.framePlaintext)
  })
}
