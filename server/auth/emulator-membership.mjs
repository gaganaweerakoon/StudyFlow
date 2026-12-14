import test from 'node:test'
import assert from 'node:assert/strict'
import {initializeApp,deleteApp} from 'firebase-admin/app'
import {getAuth} from 'firebase-admin/auth'
import {getFirestore} from 'firebase-admin/firestore'
import {databaseId,demo} from '../../src/sync/environment.ts'
import {createEmulatorMembershipAuthority,membershipChallengeBytes,workspaceMembershipBytes} from './membership.mjs'
import {createLanEnrollmentAuthority,enrollmentChallengeBytes,workspaceIssuanceBytes} from './enrollment.mjs'
import {signedLanEnrollment} from '../../src/sync/lan/index.ts'

const algorithm={name:'ECDSA',namedCurve:'P-256'}
const signParams={name:'ECDSA',hash:'SHA-256'}
const key=()=>crypto.subtle.generateKey(algorithm,false,['sign','verify'])
const publicPoint=async pair=>Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('base64url')
test('Auth emulator Google provider to named membership to signed device proof',async t=>{
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080')
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099')
  const app=initializeApp({projectId:demo}),auth=getAuth(app),db=getFirestore(app,databaseId)
  t.after(async()=>{await db.terminate();await deleteApp(app)})
  const workspace='pilot1',googleSub='synthGoogleA'
  // Only the local Auth emulator accepts a synthetic JSON identity provider.
  const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo',{
    method:'POST',redirect:'error',headers:{'content-type':'application/json'},
    body:JSON.stringify({requestUri:'http://localhost',returnSecureToken:true,postBody:new URLSearchParams({
      providerId:'google.com',id_token:JSON.stringify({sub:googleSub,email:'alice@example.invalid',email_verified:true})
    }).toString()})})
  assert.equal(response.status,200)
  const {idToken,localId:uid}=await response.json()
  const bearer='Bearer '+idToken
  const membershipRef=db.doc('users/'+uid+'/workspaces/'+workspace+'/membership/current')
  const authority=await key(),native=await key(),publicKey=await publicPoint(native)
  const service=createEmulatorMembershipAuthority({auth,authoritySigningKey:authority.privateKey,
    async readMembership(actor){
      if (actor.project!==demo || actor.uid!==uid || actor.workspace!==workspace) return
      return (await membershipRef.get()).data()
    }})
  const answer=async(challenge,bytes)=>({nonce:challenge.nonce,signature:Buffer.from(
    await crypto.subtle.sign(signParams,native.privateKey,bytes(challenge))).toString('base64url')})
  const begin=()=>service.begin(bearer,{workspace,publicKey})
  assert.equal((await begin()).status,'denied')
  const expiresAt=Date.now()+900000
  await membershipRef.set({project:demo,uid,workspace,googleSub,epoch:4,enabled:true,canEnroll:true,expiresAt})
  const {challenge}=await begin()
  assert.ok(challenge)
  const signed=await answer(challenge,membershipChallengeBytes)
  const {membership}=await service.issue(bearer,signed)
  assert.ok(await crypto.subtle.verify(signParams,authority.publicKey,
    Buffer.from(membership.proof,'base64url'),workspaceMembershipBytes(membership)))
  assert.equal((await service.issue(bearer,signed)).status,'denied')

  // Synthetic B reservation. An enrolled device still needs its own proof.
  const controller=new AbortController()
  const session={project:demo,uid,workspace,device:'d_test',generation:1,signal:controller.signal}
  const issuer=createLanEnrollmentAuthority({authoritySigningKey:authority.privateKey,
    async verifyOnline(handle){
      const record=(await membershipRef.get()).data()
      if (handle!=='test-handle' || record.epoch!==membership.epoch || !record.enabled) return
      return {session,publicKey,membershipNonce:membership.nonce,membershipEpoch:membership.epoch,platform:'windows',label:'Synthetic PC',epoch:1,enabled:true,expiresAt}
    }})
  const first=await issuer.begin('test-handle')
  const result=await issuer.issue('test-handle',await answer(first.challenge,enrollmentChallengeBytes))
  assert.equal(result.status,'issued')
  const {issuance,credential}=result
  assert.equal(issuance.deviceEpoch,1)
  assert.equal(issuance.expiresAt,Math.min(credential.expiresAt,first.challenge.expiresAt))
  const validReceipt=nonce=>crypto.subtle.verify(signParams,authority.publicKey,
    Buffer.from(issuance.proof,'base64url'),workspaceIssuanceBytes(nonce,membership.epoch,
      credential.proof,issuance.deviceEpoch,issuance.expiresAt))
  assert.ok(await validReceipt(membership.nonce))
  assert.equal(await validReceipt(first.challenge.nonce),false)
  const verifier=signedLanEnrollment(await publicPoint(authority),async credential=>
    credential.deviceId===session.device && credential.publicKey===publicKey && (await membershipRef.get()).data().enabled)
  assert.ok(await verifier.verify(result.credential))
  const refresh=await issuer.begin('test-handle')
  await membershipRef.update({enabled:false})
  assert.equal(await verifier.verify(result.credential),false)
  assert.equal((await issuer.issue('test-handle',await answer(refresh.challenge,enrollmentChallengeBytes))).status,'denied')
  assert.equal((await begin()).status,'denied')
})
