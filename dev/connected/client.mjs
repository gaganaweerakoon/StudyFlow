import {LanPairing,signedLanEnrollment} from '../../src/sync/lan/index.ts'
import {checkCredential} from '../../src/sync/lan/enrollment.ts'
import {b64,domain} from '../../src/sync/lan/wire.ts'
import {scope,devices,requirePilot} from './study.mjs'

// Enrollment is a separate challenge. Trust the authority and PC public keys
// only after out-of-band operator verification on this disposable profile.
export async function connectPhone({study,port,key,dial,config,confirm,dropCompletion=()=>false,now=Date.now}){
  const {address,enroll,sync,authority,pc,invitation,pairId}=config
  const peer=await port.read('pin')
  if(peer)requirePilot(peer.data.authority===authority&&peer.data.pc===pc)
  const identity={...scope,platform:'android',deviceId:devices.android,label:'android',publicKey:key.publicKey}
  const enrollment=signedLanEnrollment(authority,async c=>c.deviceId===devices[c.platform]&&
    c.publicKey===(c.platform==='windows'?pc:key.publicKey))
  const registration=await dial(address,enroll)
  let credential
  try{
    const c=await registration.send({key:key.publicKey})
    requirePilot(Object.entries(identity).every(([k,v])=>c[k]===v)&&c.epoch===1&&c.generation===1&&
      Number.isSafeInteger(c.expiresAt)&&c.expiresAt>now()&&c.expiresAt<=now()+60_000&&/^[\w-]{43}$/.test(c.nonce))
    const bytes=domain('enrollment-challenge',c.nonce,c.expiresAt,c.project,c.uid,c.workspace,c.deviceId,
      c.platform,c.label,c.publicKey,c.epoch,c.generation)
    credential=await registration.send({nonce:c.nonce,signature:b64(await key.sign(bytes))})
    checkCredential(credential,scope,now())
    requirePilot(credential.deviceId===devices.android&&credential.expiresAt<=now()+16*60_000&&await enrollment.verify(credential))
  }finally{registration.close()}
  const pairing=new LanPairing({owner:scope,signer:{credential,sign:key.sign},peers:study.peers,
    enrollment,signal:study.owner.signal,now})
  const socket=await dial(address,sync)
  function close(){socket.close();pairing.close()}
  try{
    const start=invitation?await pairing.startPairing(invitation):await pairing.startResume(pairId)
    const {proof,verification}=await pairing.finishHello(start.pending,await socket.send(start.hello))
    requirePilot(verification.peer.publicKey===pc)
    await socket.send(proof,false)
    const code=verification.code===undefined?undefined:await confirm(verification)
    const confirmation=await pairing.confirm(start.pending,code)
    const link=await pairing.finishConfirmation(start.pending,await socket.send(confirmation))
    requirePilot(link.pairId===pairId)
    if(!peer)await port.save('pin',0,crypto.randomUUID(),{authority,pc})
    link.signal.addEventListener('abort',()=>socket.close(),{once:true})
    await study.attach(link,async(_,request,signal)=>{
      signal.addEventListener('abort',close,{once:true})
      try{
        const reply=await link.openJson(await socket.send(await link.sealJson(request)))
        // Optional pilot fault after acceptance but before the replica sees a receipt.
        if(request.kind==='push' && request.operation.entityType==='task' &&
          request.operation.changedFields.completed===true && reply.status==='accepted' && dropCompletion())
          throw Error('Simulated lost completion reply')
        return reply
      }
      catch(e){close();throw e}
      finally{signal.removeEventListener('abort',close)}
    })
    return {close}
  }catch(e){close();throw e}
}
