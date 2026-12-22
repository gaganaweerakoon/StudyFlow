// Disposable Rust host only. Replaces Android's socket, retains the production
// mobile packet codec and desktop message handler. Never logs QR or credentials.
import {connect} from 'node:tls';
import {createHash,randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {Client} from '../../src/mobile/standalone/client.ts';
import {encodePhone} from '../../src/mobile/standalone/projection.ts';
import {empty,freshTask} from '../../src/mobile/standalone/model.ts';

export async function loopback(invitation,call){
  const {pin,code,port}=JSON.parse(invitation);
  assert.equal(port,8475);
  const token=randomBytes(32).toString('hex');
  function send(action,fields={}){
    return new Promise((resolve,reject)=>{
      const socket=connect({host:'127.0.0.1',port,rejectUnauthorized:false},()=>{
        // The fixture generates its own certificate. Verify the QR pin before sending anything.
        if(createHash('sha256').update(socket.getPeerCertificate().raw).digest('base64')!==pin)
          return socket.destroy(Error('Unexpected fixture certificate'));
        const body=Buffer.from(JSON.stringify({key:action==='claim'?code:token,action:'workspace_'+action,...fields}));
        const size=Buffer.alloc(4);
        size.writeUInt32BE(body.length);
        socket.write(Buffer.concat([size,body]));
      });
      socket.setTimeout(15000,()=>socket.destroy(Error('Fixture timeout')));
      let bytes=Buffer.alloc(0);
      socket.on('error',reject);
      socket.on('close',()=>reject(Error('Truncated fixture reply')));
      socket.on('data',chunk=>{
        bytes=Buffer.concat([bytes,chunk]);
        if(bytes.length<4)return;
        const size=bytes.readUInt32BE();
        if(size>2100000)return socket.destroy(Error('Oversized fixture reply'));
        if(bytes.length>=4+size){
          try{resolve(JSON.parse(bytes.subarray(4,4+size).toString()))}catch(error){reject(error)}
          socket.end();
        }
      });
    });
  }
  const {confirm}=await send('claim',{token,phone:'Synthetic'});
  assert.ok(confirm);
  assert.ok((await send('ping')).waiting);
  assert.ok((await send('claim',{token})).error);
  assert.ok((await call('status')).candidate.code===confirm);
  await call('approve',confirm);
  const {pairId}=await send('ping');
  assert.ok(pairId&&pairId===(await call('receive')).peer);
  const client=new Client('phone-test',null,send,new AbortController().signal);
  const hello=await client.send(1,null,{action:'hello'});
  assert.equal(hello.action,'snapshot');
  const raw=await encodePhone({...empty(),tasks:[freshTask('Synthetic')]});
  const snapshot=client.send(1,null,{action:'snapshot',raw,deleted:[]});
  if(process.env.EXPECT_PENDING_PC)await assert.rejects(snapshot,/Review required/);
  else assert.equal((await snapshot).action,'review');
  assert.ok((await send('revoke')).removed);
  assert.ok((await send('ping')).revoked);
  console.log('Pinned loopback, confirmation, invitation reuse rejection, v2 handshake and revocation passed.');
}
