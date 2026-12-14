// Windows LAN pilot. B supplies an owner + pair scoped CAS handle. Both
// clients see one ordered journal, never the private desktop study snapshot.
import {createServer, isIPv4} from 'node:net'
import {once} from 'node:events'
import {submit, validate} from '../../src/sync/protocol.ts'
import {LAN_MAX_FRAME_BYTES} from '../../src/sync/lan/index.ts'

const size = value => Buffer.byteLength(JSON.stringify(value))
const deny = () => { throw Error('Pair unavailable') }
const checkScope = (host,channel) => {
  channel.check()
  const {peer} = channel
  if (peer.uid!==host.uid || peer.project!==host.project || peer.workspace!==host.workspace ||
      peer.deviceId===host.device || host.signal.aborted) deny()
}

export function pairExchange(host,channel,store) {
  checkScope(host,channel)
  const {pairId,peer} = channel
  const binding = {project:host.project,ownerUid:host.uid,workspaceId:host.workspace,
    hostDevice:host.device,peerDevice:peer.deviceId,pairId,version:1}
  let processing=Promise.resolve()
  async function run(deviceId,request,signal) {
    function active() {
      checkScope(host,channel)
      signal?.throwIfAborted()
    }
    active()
    if (!request || Object.keys(request).length!==2 || !['pull','push'].includes(request.kind) ||
        size(request)>32768) return {status:'invalid'}
    const row=await store.read()
    active()
    const state=row ? structuredClone(row.data) : {...binding,entries:[]}
    if (Object.entries(binding).some(([key,value])=>state[key]!==value) || !Array.isArray(state.entries)) deny()
    if (state.entries.length>128) deny()
    const journal={ownerUid:host.uid,workspaceId:host.workspace,changes:[]}
    const principal=deviceId=>({uid:host.uid,workspaceId:host.workspace,deviceId})
    // Reject malformed persisted rows before either side can read them.
    for (const [index,{sequence,revision,operation}] of state.entries.entries()) {
      if (sequence!==index+1) deny()
      if (![host.device,peer.deviceId].includes(operation?.deviceId)) deny()
      const receipt=await submit(journal,principal(operation.deviceId),operation,Number.MAX_SAFE_INTEGER)
      if (receipt.status!=='accepted' || receipt.sequence!==sequence ||
          journal.changes.length!==sequence || receipt.revision!==revision) deny()
    }
    active()
    const head=state.entries.length
    if (request.kind==='pull') {
      const {cursor}=request
      if (!Number.isSafeInteger(cursor) || cursor<0) return {status:'invalid'}
      if (cursor>head) return {status:'rebaseline'}
      const page={status:'page',head,entries:[]}
      for (const {sequence,revision,operation} of state.entries.slice(cursor,cursor+16)) {
        page.entries.push({sequence,revision,operation})
        if (size(page)>LAN_MAX_FRAME_BYTES) {page.entries.pop(); break}
      }
      return cursor<head && !page.entries.length ? {status:'version'} : page
    }
    const op=request.operation
    if (op?.deviceId!==deviceId) return {status:'denied'}
    const invalid=await validate(op)
    if (invalid) return {status:invalid}
    const receipt=await submit(journal,principal(deviceId),op)
    if (receipt.status==='accepted' && receipt.sequence>head) {
      if (head>=128) return {status:'quota'}
      state.entries.push({sequence:receipt.sequence,revision:receipt.revision,operation:op})
      active()
      const revision=row?.revision??0
      // The native CAS also checks pair/session validity inside its commit.
      if (await store.save(revision,crypto.randomUUID(),state,active)!==revision+1) deny()
    }
    active()
    return receipt
  }
  function schedule(id,request,signal) {
    const copy=structuredClone(request)
    const work=processing.then(()=>run(id,copy,signal))
    processing=work.catch(()=>{})
    return work
  }
  return {
    local(route,request,signal) {
      if (route.kind!=='peer' || route.pairId!==pairId || route.peerId!==peer.deviceId) deny()
      return schedule(host.device,request,signal)
    },
    async receive(frame) {
      const request=await channel.openJson(frame)
      const result=await schedule(peer.deviceId,request,channel.signal)
      return channel.sealJson(result)
    },
  }
}

// One connection carries a bounded, length-prefixed sequence of JSON values.
// No payloads, remote addresses, codes or exception details enter diagnostics.
const wireLimit=96*1024
export function encodeFrame(value) {
  const body=Buffer.from(JSON.stringify(value))
  if (body.length>wireLimit) deny()
  const header=Buffer.alloc(4)
  header.writeUInt32BE(body.length)
  return Buffer.concat([header,body])
}
export async function* frames(socket) {
  let bytes=Buffer.alloc(0)
  for await (const chunk of socket) {
    bytes=Buffer.concat([bytes,chunk])
    while (bytes.length>=4) {
      const length=bytes.readUInt32BE()
      if (!length || length>wireLimit) deny()
      if (bytes.length<4+length) break
      yield JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(4,length+4)))
      bytes=bytes.subarray(length+4)
    }
  }
  if (bytes.length) deny()
}

// Explicitly bind one selected private interface. The host must call close on
// mode change or revocation. Never open a listener on application startup.
export async function listenPaired({address,session,pairing,confirm,storeFor,onChannel}) {
  if (!isIPv4(address) || !/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)) deny()
  session.signal.throwIfAborted()
  const sockets=new Set()
  async function serve(socket) {
    let pending,verification,channel,exchange,decision
    const connection=new AbortController()
    const abort=()=>{
      connection.abort()
      sockets.delete(abort)
      socket.destroy()
      if (pending) pairing.interrupt(pending)
      channel?.close()
    }
    sockets.add(abort)
    socket.on('error',abort)
    socket.setTimeout(120000,abort)
    socket.once('close',abort)
    try {
      for await (const frame of frames(socket)) {
        session.signal.throwIfAborted()
        if (socket.destroyed) break
        let response
        if (!pending) {
          const start=await pairing.acceptHello(frame)
          pending=start.pending
          response=start.reply
        } else if (!verification) {
          verification=await pairing.acceptProof(pending,frame)
          // Display independently before the other device confirms. Never
          // send either screen's code or leave an unanswered prompt on close.
          if (verification.code!==undefined) {
            if (connection.signal.aborted) deny()
            decision=Promise.resolve(confirm(verification,connection.signal))
            decision.catch(abort)
          }
          continue
        } else if (!channel) {
          const code=decision && await Promise.race([decision,new Promise(resolve=>{
            if (connection.signal.aborted) resolve(undefined)
            else connection.signal.addEventListener('abort',()=>resolve(undefined),{once:true})
          })])
          if (socket.destroyed || session.signal.aborted) deny()
          const accepted=await pairing.acceptConfirmation(pending,frame,code)
          channel=accepted.channel
          channel.signal.addEventListener('abort',abort,{once:true})
          checkScope(session,channel)
          exchange=pairExchange(session,channel,await storeFor(channel.pairId,channel.peer))
          onChannel?.(channel,exchange.local)
          response=accepted.ready
        } else response=await exchange.receive(frame)
        if (socket.destroyed) break
        if (!socket.write(encodeFrame(response))) await once(socket,'drain')
      }
    } finally {
      abort()
      sockets.delete(abort)
    }
  }
  const server=createServer(socket=>{
    if (closed || session.signal.aborted) return socket.destroy()
    serve(socket).catch(()=>socket.destroy())
  })
  server.maxConnections=4
  let closed=false
  const close=()=>{
    if (closed) return
    closed=true
    session.signal.removeEventListener('abort',close)
    server.close()
    for (const abort of sockets) abort()
    pairing.cancelInvitation()
  }
  server.listen({host:address,port:0})
  await once(server,'listening')
  server.on('error',close)
  session.signal.addEventListener('abort',close,{once:true})
  if (session.signal.aborted) {close(); deny()}
  return {port:server.address().port,close,async revoke(pairId){close(); await pairing.revoke(pairId)}}
}
