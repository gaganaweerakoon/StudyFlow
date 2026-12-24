// Disposable Rust host only. Replaces Android's socket, retains the production
// mobile packet codec and desktop message handler. Never logs QR or credentials.
import {connect} from 'node:tls';
import {createHash,randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {uploadFiles,receiveFiles} from '../../src/mobile/standalone/files.ts';
import {Client} from '../../src/mobile/standalone/client.ts';
import {encodePhone} from '../../src/mobile/standalone/projection.ts';
import {empty,freshTask} from '../../src/mobile/standalone/model.ts';
import {pcImportChoice} from '../../src/companion/protocol.ts';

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
  async function approve(){
    await call('approve',confirm);
    const {pairId}=await send('ping');
    assert.ok(pairId&&pairId===(await call('receive')).peer);
    return pairId;
  }
  if(process.env.BROWSER_LAN){
    await (await import('./browser-lan.mjs')).browserLan(send,confirm,approve,host,edit);
    assert.ok((await send('revoke')).removed);
    return;
  }
  const pairId=await approve();
  const {workspace,copies}=await import('../../src/mobile/standalone/storage.ts');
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
  async function commit(proposal,interrupt=false,plan){
    assert.equal(proposal.action,'prepare');
    if(client.supportsFiles)proposal.raw=await receiveFiles(proposal.raw,await encodePhone(phone.data));
    await prepare(phone,phone.data,proposal,!proposal.reviewed,check,plan);
    const tx=proposal.tx;
    let result=await request({action:'ready',tx});
    assert.equal(result.action,'commit');
    if(interrupt)result=await restart();
    assert.equal(result.action,'commit');
    if(client.supportsFiles)result.raw=await receiveFiles(result.raw,phone.journal().stage.raw);
    await applyCommit(phone,result,check);
    const receipt=await request({action:'ack',tx});
    assert.equal(receipt.baseline,tx);
    await acknowledge(phone,tx);
    phone=await workspace();
    return receipt;
  }
  const before=structuredClone(host().snapshot),pcRevision=host().revision;
  const hello=await request({action:'hello'});
  assert.equal(hello.action,'review');
  assert.equal(hello.plan.initial,true);
  assert.ok(hello.plan.pcImport);
  assert.deepEqual(hello.plan.rows,[]);
  await phone.transition(phone.journal().rev,j=>{j.pc=hello.pc;j.peer=pairId});
  phone=await workspace();
  assert.equal(phone.data.tasks[0].id,local.tasks[0].id);
  assert.deepEqual(host().snapshot,before);
  const {id:planId,pcRev}=hello.plan;
  if(process.env.EXPECT_PENDING_PC)
    await assert.rejects(request({action:'decide',planId,pcRev,choices:{['tasks/'+local.tasks[0].id]:'phone'}}),
      /import|approval|decision/i);
  else {
    const offer=await request({action:'decide',planId,pcRev,choices:{[pcImportChoice]:'pc'}});
    assert.equal(offer.pcImport,true);
    await commit(offer,true,hello.plan);
    assert.deepEqual(host().snapshot,before);
    assert.equal(host().revision,pcRevision);
    assert.equal(phone.data.tasks.length,1);
    assert.equal(phone.data.tasks[0].title,'Rust fixture');
    const retained=await Promise.all((await copies.list()).map(time=>copies.read(time)));
    assert.ok(retained.some(data=>data.tasks.some(task=>task.id===local.tasks[0].id)),
      'Android retained the exact pre-pair task in its recovery copy');
    const refresh=await request({action:'poll'});
    if(refresh.action==='snapshot'){
      const live=await request({action:'snapshot',raw:await encodePhone(phone.data),deleted:[]});
      assert.equal(live.action,'live');
    }else assert.equal(refresh.action,'live');
    const newPhoneTask=freshTask('Post-import synthetic');
    await phone.write({...phone.data,tasks:[...phone.data.tasks,newPhoneTask]});
    phone=await workspace();
    assert.equal((await request({action:'poll'})).action,'snapshot');
    const liveInsert=await request({action:'snapshot',raw:await encodePhone(phone.data),deleted:[]});
    assert.equal(liveInsert.reviewed,false);
    await commit(liveInsert);
    assert.ok(host().snapshot.tasks.some(task=>task.id===newPhoneTask.id));
    const timings={pc:[],phone:[]};
    const samples=Number(process.env.LAN_SAMPLES??1);
    assert.ok(Number.isSafeInteger(samples)&&samples>0&&samples<=100);
    for(let i=0;i<samples;i++){
    for(const side of ['pc','phone']){
      const started=performance.now();
      if(side==='pc')edit('Windows edit '+i);
      else {
        await phone.write({...phone.data,tasks:phone.data.tasks.map(t=>t.id===newPhoneTask.id?{...t,title:'Phone edit '+i}:t)});
        phone=await workspace();
      }
      assert.equal((await request({action:'poll'})).action,'snapshot');
      const proposed=await request({action:'snapshot',raw:await encodePhone(phone.data),deleted:[]});
      assert.equal(proposed.reviewed,false);
      await commit(proposed);
      timings[side].push(Math.round(performance.now()-started));
      assert.ok(phone.data.tasks.some(t=>t.title==='Windows edit '+i));
      if(side==='phone')assert.ok(host().snapshot.tasks.some(t=>t.title==='Phone edit '+i));
    }
    }
    if(samples>=20){
      const p95=values=>[...values].sort((a,b)=>a-b)[Math.ceil(.95*values.length)-1];
      console.log('Immediate-poll loopback p95 ms, synthetic storage',samples,p95(timings.pc),p95(timings.phone));
    }
    assert.equal(phone.journal().pending.length,0);
    assert.ok(client.supportsFiles);
    const attachment=new Blob(['%PDF-1.6\n','a'.repeat(310000),'\n%%EOF'],{type:'application/pdf'});
    const note={id:'synthetic-note',title:'Attachment',subject:'',folder:'',body:'',ink:[],assets:[
      {id:'file',name:'same.pdf',file:attachment,ink:[{page:1,color:'#555555',points:[[1,2]],width:1}]}
    ]};
    await phone.write({...phone.data,notes:[note]});
    phone=await workspace();
    const changed=await request({action:'poll'});
    assert.equal(changed.action,'snapshot');
    const upload=await uploadFiles(await encodePhone(phone.data),changed.assets);
    const proposal=await request({action:'snapshot',raw:upload,deleted:[]});
    assert.equal(proposal.action,'review');
    assert.equal(host().snapshot.notes.length,0);
    const approved=await request({action:'decide',planId:proposal.plan.id,pcRev:proposal.plan.pcRev,choices:{'notes/synthetic-note':'phone'}});
    assert.equal(approved.action,'prepare');
    assert.ok(approved.raw.length<50000);
    await commit(approved,false,proposal.plan);
    assert.equal(host().snapshot.notes.length,1);
    assert.deepEqual(phone.data.notes[0].assets[0].ink,note.assets[0].ink);
    const next=await restart();
    assert.ok(next.assets.length);
    const compact=await uploadFiles(await encodePhone(phone.data),next.assets);
    assert.ok(compact.length<50000);
    const clean=await request({action:'snapshot',raw:compact,deleted:[]});
    assert.equal(clean.action,'live');
    console.log('Reviewed PDF and ink, replay-safe compact reconnect passed.');
    console.log('Synthetic storage, real TLS loopback. Commit recovery and live edits passed (ms)',timings);
  }
  assert.ok((await send('revoke')).removed);
  assert.ok((await send('ping')).revoked);
  console.log('Pinned loopback, confirmation, invitation reuse rejection, v2 handshake and revocation passed.');
}
