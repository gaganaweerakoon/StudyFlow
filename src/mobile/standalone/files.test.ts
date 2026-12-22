import test from 'node:test';
import assert from 'node:assert/strict';
import {empty,finish,schema,takeHandoff,change} from './model';
import {validateFiles} from './files';
import {decodePhone,encodePhone} from './projection';

test('PDF ink and same-name attachments survive sync, incomplete files fail closed',async()=>{
  const ink=[{page:2,color:'#000000',points:[[1,2]],width:1}];
  const pdf=(content:string)=>new Blob([content],{type:'application/pdf'});
  const assets=['first','second'].map(id=>({id,name:'same.pdf',file:pdf('%PDF-1.7\n'+id+'\n%%EOF'),ink}));
  const data=schema.parse({...empty(),notes:[{id:'n',subject:'',title:'PDF',body:'',folder:'',assets,ink}]});
  const previous=globalThis.FileReader;
  Object.assign(globalThis,{FileReader:class {
    result='';onload=()=>{};
    async readAsDataURL(blob:Blob){
      this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  }});
  try{
    const result=decodePhone(await encodePhone(data));
    assert.deepEqual(result.notes[0].assets[1].ink,ink);
    for(const [i,a] of result.notes[0].assets.entries())assert.equal(await a.file.text(),await assets[i].file.text());
    data.notes[0].assets[1].file=pdf('%PDF-1.7\ntruncated');
    await assert.rejects(validateFiles(data.notes),/incomplete/);
    data.notes[0].assets[1].file=pdf('');
    await assert.rejects(validateFiles(data.notes),/empty/);
  }finally{Object.assign(globalThis,{FileReader:previous})}
});
test('handoff retry after offline completion cannot duplicate time',()=>{
  const data=schema.parse({...empty(),logs:[{id:'pc',title:'Session',subject:'',task:'',ms:60000,
    date:'2026-01-01',rating:0,handoff:{to:'android',remainingMs:120000}}]});
  const claimed={...data,...takeHandoff(data,'pc',1000)};
  assert.equal(claimed.timer?.mode,'paused');
  assert.deepEqual(takeHandoff(claimed,'pc',2000),{});
  const resumed={...claimed,timer:change(claimed.timer!,'focus',3000)};
  const done=schema.parse({...resumed,...finish(resumed,resumed.timer.id,63000,false,true)});
  assert.equal(done.logs.reduce((n,l)=>n+l.ms,0),120000);
  assert.deepEqual(done.logs[0].handoff,{to:'windows',remainingMs:60000});
  assert.deepEqual(takeHandoff({...done,logs:[done.logs[0],...data.logs]},'pc',65000),{});
});
