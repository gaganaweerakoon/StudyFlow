// Mounted UI and persistence test. Native QR, credential stores and TLS are tested separately.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright');
const origin=process.env.LAN_TEST_ORIGIN||'http://127.0.0.1:4174';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const pc=await browser.newPage(),phone=await browser.newPage({viewport:{width:360,height:760}});
 let generation,packet=null,reply=null,backup=0,offline=false,buffer='';
 for(const p of [pc,phone]){
   p.on('pageerror',e=>console.error(e.message));
   p.setDefaultTimeout(20000);
 }
 await pc.exposeFunction('transport',({action,events})=>{
   if(action==='receive')return {peer:'test',generation,packet};
   if(action==='respond'){reply=events.packet;packet=null}
   if(action==='safety_copy')backup++;
   return action==='focus_commands'?[]:null;
 });
 await pc.addInitScript(()=>{
   window.isTauri=true;
   window.__TAURI_INTERNALS__={invoke:(cmd,args)=>cmd==='local_companion'?window.transport(args):Promise.resolve(null)};
 });
 await phone.exposeFunction('transport',r=>{
   if(r.action==='status')return {pc:'Desktop',pin:'test'};
   if(offline)return {error:'Offline'};
   if(r.action==='put'){
     if(!r.offset){buffer='';generation=r.generation;reply=null}
     buffer+=r.chunk;if(r.final)packet=buffer;
     return {accepted:true};
   }
   if(r.action==='get'&&reply)return {chunk:reply.slice(r.offset,r.offset+262144),final:r.offset+262144>=reply.length};
   return {connected:true};
 });
 await phone.addInitScript(()=>{
   window.StudyFlowLan={request:async(id,r)=>window.dispatchEvent(new CustomEvent('studyflow-workspace',{detail:{...await window.transport(JSON.parse(r)),id}}))};
 });
 const click=name=>phone.getByRole('button',{name,exact:true}).click();
 const open=async()=>{await click('More');await phone.getByRole('dialog').getByRole('button',{name:'Settings'}).click()};
 const read=()=>phone.evaluate(()=>new Promise(resolve=>{
   const db=indexedDB.open('studyflow-standalone',1);
   db.onsuccess=()=>{const r=db.result.transaction('phone').objectStore('phone').get('data');r.onsuccess=()=>{resolve(r.result);db.result.close()}};
 }));
 async function sync(){
   await click('Sync now');
   await phone.getByRole('button',{name:'Sync now'}).and(phone.locator(':enabled')).waitFor();
   await phone.waitForTimeout(300);
 }
 try{
   await pc.goto(origin+'/tests/lan/');
   await pc.waitForFunction(()=>window.fixture);
   await phone.goto(origin+'/mobile');
   await click('Add task');await phone.getByLabel('Task name').fill('Phone task');await click('Save task');
   await click('More');
   await phone.getByRole('dialog').getByRole('button',{name:'Notes'}).click();
   await click('New note');
   await phone.getByLabel('Note title').fill('Attachment round trip');
   await phone.getByLabel(/Markdown/).fill('Companion');
   const bytes=Buffer.alloc(280000,65);
   await phone.getByLabel(/Attach a PDF/).setInputFiles({name:'roundtrip.txt',mimeType:'text/plain',buffer:bytes});
   await phone.getByText('roundtrip.txt').first().waitFor();
   await click('Save note');
   await pc.evaluate(()=>fixture.addTask({title:'Desktop task',subjectId:'',dueDate:'2026-12-22',dueLabel:'Today',priority:'medium',status:'todo',estimatedMinutes:15,description:'',subtasks:[]}));
   await open();await click('Review workspaces');await click('Back up both and enable sync');
   await phone.getByText(/records checked/).waitFor();
   assert.equal(backup,1);
   assert.equal((await read()).tasks.length,2);
   await pc.waitForFunction(()=>fixture.tasks.length===2);
   const firstFile=await pc.evaluate(()=>fixture.notes[0].phoneAssets[0].file);
   assert.deepEqual(Buffer.from(firstFile.split(',')[1],'base64'),bytes);
   console.log('Multi-frame attachment passed');
   console.log('Both workspace directions and first merge passed');
   offline=true;
   const id=(await read()).tasks.find(t=>t.title==='Phone task').id;
   await pc.evaluate(id=>fixture.updateTask(id,{title:'Windows edit'}),id);
   await click('Tasks');await click('Edit Phone task');
   await phone.getByLabel('Task name').fill('Phone edit');await click('Save task');await open();
   offline=false;
   await click("Sync now");
   await click('Keep Windows · Windows edit');await sync();
   assert.ok((await read()).tasks.some(t=>t.title==='Windows edit'));
   await pc.evaluate(id=>fixture.deleteTasks([id]),id);
   await sync();
   assert.equal((await read()).tasks.length,1);
   await pc.reload();await phone.reload();await pc.waitForFunction(()=>window.fixture);await open();await sync();
   assert.equal((await read()).tasks.length,1);
   assert.equal(await pc.evaluate(()=>fixture.tasks.length),1);
   console.log('Offline divergence, explicit conflict resolution, deletion and restart passed');
 }catch(e){
   console.error((await phone.locator('body').innerText()).slice(-700),{packet:!!packet,reply:!!reply,backup});
   throw e;
 }finally{await browser.close()}
})();
