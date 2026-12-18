// Disposable test enrollment only. The operator registers the full public key
// from the phone's own display before a listener exists. No caller-supplied UID,
// QR, Calendar credential or bearer token is a membership assertion.
import {createServer,isIPv4} from 'node:net'
import {once} from 'node:events'
import {createLanEnrollmentAuthority,enrollmentChallengeBytes} from '../../server/auth/enrollment.mjs'
import {listenPaired,frames,encodeFrame} from '../../server/paired/endpoint.mjs'
import {boundPairStore} from '../../server/paired/store.mjs'
import {LanPairing,signedLanEnrollment} from '../../src/sync/lan/index.ts'
import {importPublicKey,b64} from '../../src/sync/lan/wire.ts'
import {scope,devices,requirePilot} from './study.mjs'
import {deviceKey} from './store.mjs'

export async function hostPilot({study,port,address,phoneKey,confirm,now=Date.now}){
  requirePilot(isIPv4(address)&&/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))
  await importPublicKey(phoneKey,'ECDSA')
  const {owner,peers,store}=study
  const authority=await deviceKey(port,'authority'),pc=await deviceKey(port,'pc')
  const prior=port.read('registration')
  if(!prior)port.save('registration',0,crypto.randomUUID(),{phoneKey,revoked:false})
  const active=()=>{
    const registered=port.read('registration').data
    return registered.phoneKey===phoneKey&&!registered.revoked&&!owner.signal.aborted
  }
  requirePilot(active())
  const windows={},android={}
  const expiry=now()+15*60_000
  const issuer=createLanEnrollmentAuthority({authoritySigningKey:authority.key,now,verifyOnline:async handle=>{
    requirePilot(handle===windows||handle===android)
    const platform=handle===windows?'windows':'android'
    return {session:{...owner,device:devices[platform]},platform,label:platform,epoch:1,enabled:active(),
      publicKey:handle===windows?pc.publicKey:phoneKey,expiresAt:expiry}
  }})
  const {challenge}=await issuer.begin(windows)
  const signed=await issuer.issue(windows,{nonce:challenge.nonce,signature:b64(await pc.sign(enrollmentChallengeBytes(challenge)))})
  requirePilot(signed.status==='issued')
  const enrollment=signedLanEnrollment(authority.publicKey,async c=>active()&&c.deviceId===devices[c.platform]&&
    c.publicKey===(c.platform==='windows'?pc.publicKey:phoneKey))
  const pairing=new LanPairing({owner:scope,signer:{credential:signed.credential,sign:pc.sign},peers,enrollment,signal:owner.signal,now})
  const previous=port.read('peers')?.data.records.find(r=>r.status==='paired')
  const invitation=previous?null:await pairing.createInvitation()
  const listener=await listenPaired({address,session:owner,pairing,confirm,
    async storeFor(pairId,peer){
      requirePilot(active()&&peer.publicKey===phoneKey)
      await study.replica.setMode({kind:'peer',peerId:peer.deviceId,pairId})
      return boundPairStore(store,owner,pairId,peer)
    },
    onChannel(link,send){study.attach(link,send).catch(()=>link.close())}
  })
  const sockets=new Set()
  const registration=createServer(socket=>{
    sockets.add(socket)
    socket.on('error',()=>socket.destroy())
    socket.once('close',()=>sockets.delete(socket))
    socket.setTimeout(30_000,()=>socket.destroy())
    async function serve(){
      const input=frames(socket)
      const first=(await input.next()).value
      requirePilot(first?.key===phoneKey&&active())
      const start=await issuer.begin(android)
      requirePilot(start.status==='challenge')
      socket.write(encodeFrame(start.challenge))
      const result=await issuer.issue(android,(await input.next()).value)
      requirePilot(result.status==='issued'&&active())
      socket.end(encodeFrame(result.credential))
    }
    serve().catch(()=>socket.destroy())
  })
  registration.maxConnections=2
  let closed=false
  function close(){
    if(closed)return
    closed=true
    owner.signal.removeEventListener('abort',close)
    for(const s of sockets)s.destroy()
    registration.close()
    listener.close()
    pairing.close()
    clearTimeout(deadline)
  }
  const deadline=setTimeout(close,Math.max(0,expiry-now()))
  owner.signal.addEventListener('abort',close,{once:true})
  try{
    registration.listen({host:address,port:0})
    await once(registration,'listening')
    registration.on('error',close)
    requirePilot(active())
    return {close,config:{address,enroll:registration.address().port,sync:listener.port,authority:authority.publicKey,
      pc:pc.publicKey,invitation,pairId:previous?.pairId??invitation.pairId},
      async revoke(){
        const row=port.read('registration')
        port.save('registration',row.revision,crypto.randomUUID(),{phoneKey,revoked:true})
        try{await listener.revoke(previous?.pairId??invitation.pairId)}finally{close()}
      }}
  }catch(error){close();throw error}
}
