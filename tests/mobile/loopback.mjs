// Disposable Rust host only. Replaces Android's socket, retains the production
// mobile packet codec and desktop message handler. Never logs QR or credentials.
import {connect} from 'node:tls';
import {createHash,randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {Client} from '../../src/mobile/standalone/client.ts';
import {encodePhone} from '../../src/mobile/standalone/projection.ts';
import {empty,freshTask} from '../../src/mobile/standalone/model.ts';

export async function loopback(invitation,call,host,edit){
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
  if(process.env.BROWSER_LAN){
    await (await import('./browser-lan.mjs')).browserLan(send,pairId,host,edit);
    assert.ok((await send('revoke')).removed);
    return;
  }
  const {workspace}=await import('../../src/mobile/standalone/storage.ts');
  const {prepare,applyCommit,acknowledge}=await import('../../src/mobile/standalone/transactions.ts');
  globalThis.localStorage={getItem:()=>null};
  let phone=await workspace();
  const local={...empty(),tasks:[freshTask('Synthetic')]};
  await phone.write(local);
  const identity=phone.journal().phone;
  let client=new Client(identity,null,send,new AbortController().signal);
  const check=()=>{};
  const request=action=>{
    const j=phone.journal();
    return client.send(j.rev,j.baseline??null,action);
  };
  const restart=async()=>{
    phone=await workspace();
    client=new Client(identity,'pc-1',send,new AbortController().signal);
    return request({action:'hello',receipt:phone.journal().receipt});
  };
  async function commit(proposal,interrupt=false){
    assert.equal(proposal.action,'prepare');
    await prepare(phone,phone.data,proposal,!proposal.reviewed,check);
    const tx=proposal.tx;
    let result=await request({action:'ready',tx});
    assert.equal(result.action,'commit');
    if(interrupt)result=await restart();
    assert.equal(result.action,'commit');
    await applyCommit(phone,result,check);
    const receipt=await request({action:'ack',tx});
    assert.equal(receipt.baseline,tx);
    await acknowledge(phone,tx);
    phone=await workspace();
    return receipt;
  }
  const hello=await client.send(1,null,{action:'hello'});
  assert.equal(hello.action,'snapshot');
  await phone.transition(1,j=>{j.pc=hello.pc;j.peer=pairId});
  phone=await workspace();
  const raw=await encodePhone(phone.data);
  const snapshot=client.send(1,null,{action:'snapshot',raw,deleted:[]});
  if(process.env.EXPECT_PENDING_PC)await assert.rejects(snapshot,/Review required/);
  else {
    const review=await snapshot;
    assert.equal(review.action,'review');
    assert.equal(host().snapshot.tasks.length,1);
    assert.equal(phone.data.tasks.length,1);
    const {id:planId,pcRev,rows}=review.plan;
    assert.equal(rows.length,2);
    const choices=Object.fromEntries(rows.map(row=>[row.id,row.pc?'pc':'phone']));
    await commit(await request({action:'decide',planId,pcRev,choices}),true);
    assert.equal(phone.data.tasks.length,2);
    assert.equal(host().snapshot.tasks.length,2);
    const refresh=await request({action:'poll'});
    if(refresh.action==='snapshot'){
      const live=await request({action:'snapshot',raw:await encodePhone(phone.data),deleted:[]});
      assert.equal(live.action,'live');
    }else assert.equal(refresh.action,'live');
    const timings=[];
    for(const side of ['pc','phone']){
      const started=performance.now();
      if(side==='pc')edit();
      else {
        await phone.write({...phone.data,tasks:phone.data.tasks.map(t=>t.title==='Synthetic'?{...t,title:'Phone edit'}:t)});
        phone=await workspace();
      }
      assert.equal((await request({action:'poll'})).action,'snapshot');
      const proposed=await request({action:'snapshot',raw:await encodePhone(phone.data),deleted:[]});
      assert.equal(proposed.reviewed,false);
      await commit(proposed);
      timings.push(Math.round(performance.now()-started));
    }
    assert.ok(phone.data.tasks.some(t=>t.title==='Windows edit'));
    assert.ok(host().snapshot.tasks.some(t=>t.title==='Phone edit'));
    assert.equal(phone.journal().pending.length,0);
    console.log('Synthetic storage, real TLS loopback. Commit recovery and live edits passed (ms)',timings);
  }
  assert.ok((await send('revoke')).removed);
  assert.ok((await send('ping')).revoked);
  console.log('Pinned loopback, confirmation, invitation reuse rejection, v2 handshake and revocation passed.');
}
