import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {serveWorkspace,reviews} from '../../src/companion/desktopExchange.ts';
import {pcImportChoice} from '../../src/companion/protocol.ts';
import {pack,unpack} from '../../src/companion/records.ts';
import {Client} from '../../src/mobile/standalone/client.ts';
import {freshTask} from '../../src/mobile/standalone/model.ts';
import {encodePhone} from '../../src/mobile/standalone/projection.ts';
import {receiveFiles,uploadFiles} from '../../src/mobile/standalone/files.ts';
import {prepare,applyCommit,acknowledge,recoverMissingReceipt} from '../../src/mobile/standalone/transactions.ts';
import {copies,workspace} from '../../src/mobile/standalone/storage.ts';

globalThis.localStorage={getItem:()=>null};
globalThis.FileReader=class {
  async readAsDataURL(blob){this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onload()}
};
const ack=()=>{};
const desktopTask=(id,title)=>({id,title,description:'',subjectId:'',dueDate:'',dueLabel:'',status:'todo',
  priority:'medium',estimatedMinutes:30,subtasks:[]});
const phoneOnly=freshTask('Private synthetic phone task');
const bytes='Exact synthetic phone attachment';
const pcBytes='0123456789'.repeat(28000);
const phoneNote={id:'phone-note',title:'Private synthetic note',body:'',subject:'',folder:'',ink:[],assets:[
  {id:'phone-file',name:'fixture.txt',file:new Blob([bytes],{type:'text/plain'}),ink:[]}
]};

test('real client and Windows exchange: first linked PC import only writes Phone, backs it up, replays receipt, then syncs both ways', async()=>{
  let phone=await workspace();
  await phone.write({...phone.data,tasks:[phoneOnly],notes:[phoneNote]});
  phone=await workspace();
  const identity=phone.journal().phone;
  let pc={
    tasks:[desktopTask('linked-task','Synthetic linked PC task')],
    goals:[{id:'linked-goal',title:'Synthetic goal',subjectId:'',deadline:'',category:'tasks',target:1,unit:'tasks',current:0,
      milestones:[{id:'milestone',taskId:'linked-task',label:'Practice',date:'',done:false}]},
    {id:'legacy-goal',title:'Existing legacy reference',subjectId:'',deadline:'',category:'tasks',target:1,unit:'tasks',current:0,
      milestones:[{id:'legacy-milestone',taskId:'absent-task',label:'Originally linked',date:'',done:false}]}],
    subjects:[],exams:[],sessions:[],folders:[],notes:[{id:'pc-note',title:'PC attachment',content:'',folderId:'notes',
      tags:[],linkedResources:[],pdfHighlights:[],phoneAssets:[{id:'pc-file',name:'pc-fixture.txt',ink:[],
        file:'data:text/plain;base64,'+Buffer.from(pcBytes).toString('base64')}]}],flashcards:[],decks:[],quizzes:[],focusHistory:[]
  };
  let packet='',response='',generation='',pcBackups=0,pcWrites=0;
  const seen=[];
  const journal={pc:'windows',revision:1,pcRev:1,epoch:0,serial:0,changes:[],
    state:{phone:identity,review:{id:'old-unsuccessful-review',pcRev:1,phoneRev:1,rows:[]}}};
  const oldWindow=globalThis.window;
  const update=state=>{journal.state=structuredClone(state);journal.serial++};
  globalThis.window={__TAURI_INTERNALS__:{invoke:async(_, {action,events})=>{
    if(action==='receive')return {peer:'synthetic-pair',generation,packet};
    if(action==='respond'){response=events.packet;return}
    if(action==='lan_state')return structuredClone(journal);
    if(action==='lan_update'){update(events.state);return}
    if(action==='safety_copy'){pcBackups++;return}
    throw Error('Unexpected fixture command '+action);
  }}};
  const host=()=>({snapshot:pc,revision:journal.revision,save:async()=>{},commit:async(next,events,valid)=>{
    valid();pcWrites++;pc=next;journal.pcRev=++journal.revision;update(events.state);
  }});
  const transfers=new Map();
  const transport=async(action,fields)=>{
    if(action==='put'){
      const existing=transfers.get(fields.generation)??'';
      assert.equal(fields.offset,existing.length);
      const next=existing+fields.chunk;transfers.set(fields.generation,next);
      if(fields.final){
        packet=next;response='';generation=fields.generation;
        seen.push(JSON.parse(unpack(packet)));
        await serveWorkspace(host);
      }
      return {accepted:true};
    }
    assert.equal(action,'get');
    const chunk=response.slice(fields.offset,fields.offset+262144);
    assert.ok(chunk);
    return {chunk,final:fields.offset+chunk.length===response.length};
  };
  let client=new Client(identity,null,transport,new AbortController().signal);
  const req=(action)=>{
    const j=phone.journal();
    return client.send(j.rev,j.baseline??null,action);
  };
  const copyBefore=structuredClone(pc);
  try{
    const legacy=pack(JSON.stringify({action:'hello',v:2,phone:identity,pc:null,session:null,seq:0,
      requestId:'legacy',phoneRev:phone.journal().rev,baseline:null,capabilities:['review','receipts','tombstones']}));
    await transport('put',{generation:'legacy',offset:0,chunk:legacy,final:true});
    const unsupported=JSON.parse(unpack((await transport('get',{offset:0})).chunk));
    assert.equal(unsupported.action,'error');
    assert.match(unsupported.error,/Update Android/);
    assert.equal(pcWrites,0);
    seen.length=0;
    const offer=await req({action:'hello'});
    assert.equal(offer.action,'review');
    assert.equal(offer.plan.initial,true);
    assert.deepEqual(offer.plan.pcImport.counts,{tasks:1,goals:2,notes:1});
    assert.equal(offer.plan.pcImport.existingMissingLinks,1);
    assert.deepEqual(offer.plan.rows,[]);
    assert.equal(reviews.read().plan,undefined,'Windows never opens the initial review');
    assert.equal(pcWrites,0);
    assert.equal(seen.length,1);
    await phone.transition(phone.journal().rev,j=>{j.pc=offer.pc;j.peer='synthetic-pair'});
    phone=await workspace();
    const proposal=await req({action:'decide',planId:offer.plan.id,pcRev:offer.pcRev,choices:{[pcImportChoice]:'pc'}});
    assert.equal(proposal.action,'prepare');
    assert.equal(proposal.pcImport,true);
    assert.ok(proposal.raw.includes('"sha256"'),'Initial prepare contains verified PC file bytes');
    proposal.raw=await receiveFiles(proposal.raw,'{"notes":[]}');
    const fake=await encodePhone({...phone.data,tasks:[freshTask('Wrong workspace')],notes:[]});
    await assert.rejects(prepare(phone,phone.data,{...proposal,raw:fake},false,ack,offer.plan),/no longer matches/);
    assert.equal(phone.journal().stage,undefined);
    const saveCopy=copies.add;
    try{
      copies.add=async()=>{throw Error('Synthetic backup unavailable')};
      await assert.rejects(prepare(phone,phone.data,proposal,false,ack,offer.plan),/Synthetic backup unavailable/);
    }finally{copies.add=saveCopy}
    assert.ok(phone.journal().pending.some(x=>x.key==='tasks/'+phoneOnly.id));
    await prepare(phone,phone.data,proposal,false,ack,offer.plan);
    const tx=proposal.tx;
    const saved=await req({action:'ready',tx});
    assert.equal(saved.action,'commit',saved.error);
    assert.deepEqual(pc,copyBefore);
    assert.equal(pcWrites,0);
    assert.equal(pcBackups,0);
    assert.equal(journal.state.baseline,undefined,'Ready has not established the ancestor yet');
    assert.ok(seen.every(x=>x.action!=='snapshot'&&!JSON.stringify(x).includes(phoneOnly.title)));
    // Restart after Windows has generated commit, before the handset applies it.
    phone=await workspace();
    client=new Client(identity,'windows',transport,new AbortController().signal);
    const replay=await req({action:'hello'});
    assert.equal(replay.action,'commit');
    assert.equal(replay.tx,tx);
    assert.ok(replay.raw.includes('sha256:'),'Resumed commit reuses the staged PC file by hash');
    replay.raw=await receiveFiles(replay.raw,phone.journal().stage.raw);
    await applyCommit(phone,replay,ack);
    phone=await workspace();
    assert.deepEqual(phone.data.tasks.map(x=>x.id),['linked-task']);
    assert.equal(phone.data.goals[0].sync.milestones[0].taskId,'linked-task');
    assert.equal(phone.data.goals[1].sync.milestones[0].taskId,'absent-task');
    assert.deepEqual(phone.data.notes.map(n=>n.id),['pc-note']);
    assert.equal(await phone.data.notes[0].assets[0].file.text(),pcBytes);
    assert.deepEqual(phone.journal().pending,[]);
    const [recovery]=await copies.list();
    const old=await copies.read(recovery);
    assert.deepEqual(old.tasks,[phoneOnly]);
    assert.equal(await old.notes[0].assets[0].file.text(),bytes);
    // Restart after the handset applied but before the Windows receipt.
    client=new Client(identity,'windows',transport,new AbortController().signal);
    const hello=await req({action:'hello',receipt:tx});
    assert.equal(hello.action,'snapshot');
    assert.equal(hello.baseline,tx);
    await acknowledge(phone,tx);
    assert.equal(journal.state.baseline,tx);
    assert.equal(pcWrites,0);
    assert.deepEqual(pc,copyBefore);

    pc={...pc,tasks:[...pc.tasks,desktopTask('pc-next','Desktop after pairing')]};
    journal.pcRev=++journal.revision;
    await phone.write({...phone.data,tasks:[...phone.data.tasks,freshTask('Phone after pairing')]});
    phone=await workspace();
    const later=await req({action:'snapshot',raw:await uploadFiles(await encodePhone(phone.data),hello.assets??[]),deleted:[]});
    assert.equal(later.action,'prepare',later.error);
    assert.equal(later.reviewed,false);
    assert.equal(later.pcImport,undefined);
    later.raw=await receiveFiles(later.raw,await encodePhone(phone.data));
    await prepare(phone,phone.data,later,false,ack);
    const arrived=await req({action:'ready',tx:later.tx});
    assert.equal(arrived.action,'commit',arrived.error);
    arrived.raw=await receiveFiles(arrived.raw,phone.journal().stage.raw);
    await applyCommit(phone,arrived,ack);
    const receipt=await req({action:'ack',tx:arrived.tx});
    assert.equal(receipt.baseline,arrived.tx);
    await acknowledge(phone,arrived.tx);
    phone=await workspace();
    const titles=['Desktop after pairing','Phone after pairing','Synthetic linked PC task'];
    assert.deepEqual(pc.tasks.map(t=>t.title).sort(),titles);
    assert.deepEqual(phone.data.tasks.map(t=>t.title).sort(),titles);
    assert.equal(pcWrites,1);

    // A restored PC lost the last peer receipt. The previous Android
    // workspace must enter ordinary review, not become a new first import.
    const last=phone.journal().baseline;
    await phone.transition(phone.journal().rev,j=>{j.receipt=last;j.receiptRev=j.rev});
    pc=structuredClone(copyBefore);
    journal.pcRev=++journal.revision;
    update({phone:identity});
    client=new Client(identity,'windows',transport,new AbortController().signal);
    const absent=await req({action:'hello',receipt:last,history:true});
    assert.equal(absent.action,'snapshot');
    assert.equal(absent.baseline,null);
    await recoverMissingReceipt(phone,phone.journal().rev,last,ack);
    phone=await workspace();
    assert.equal(phone.journal().baseline,undefined);
    assert.equal(phone.journal().hadBaseline,true);
    client=new Client(identity,'windows',transport,new AbortController().signal);
    const recovered=await req({action:'hello',history:true});
    assert.equal(recovered.action,'snapshot');
    assert.equal(recovered.recovery,true);
    const manual=await req({action:'snapshot',raw:await uploadFiles(await encodePhone(phone.data),recovered.assets??[]),deleted:[]});
    assert.equal(manual.action,'review',manual.error);
    assert.equal(manual.plan.pcImport,undefined);
    assert.equal(manual.plan.initial,undefined);
    assert.deepEqual(pc,copyBefore);
    assert.deepEqual(phone.data.tasks.map(t=>t.title).sort(),titles);
    assert.equal(pcWrites,1);
  }finally{globalThis.window=oldWindow}
});
