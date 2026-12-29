// Disposable runner only. Probe read-only SQLite and WebView IndexedDB using
// the same host monotonic clock. No forced sync, flush, or polling changes.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import readPhone from './perf/read-phone.cjs';
export async function measure(phone,fill) {
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
  const db=spawn('python',['-u','-c',String.raw`
import sqlite3,json,time,os,re
from pathlib import Path
path=Path(os.environ['LOCALAPPDATA'])/'io.github.gaganaweerakoon.studyflowoffline'/'studyflow.sqlite'
with sqlite3.connect(path.as_uri()+'?mode=ro',uri=True) as db:
    last=-1
    while True:
        rev=db.execute('PRAGMA data_version').fetchone()[0]
        if rev!=last:
            last=rev
            tasks=json.loads(db.execute("SELECT data FROM documents WHERE name='workspace'").fetchone()[0])['tasks']
            print(json.dumps([v['title'] for v in tasks if re.fullmatch(r'Probe[AB][0-9]{2}',v['title'])]))
        time.sleep(.05)
`],{stdio:['ignore','pipe','inherit']});
  const pc=new Map(),mobile=new Map();
  let failure;
  function record(map,keys) {
    if(new Set(keys).size!==keys.length) failure=Error('Repeated row in native storage');
    for(const k of keys) if(!map.has(k)) map.set(k,performance.now());
  }
  const lines=createInterface({input:db.stdout});
  lines.on('line',line=>record(pc,JSON.parse(line)));
  let stop=false;
  const sample=async()=>{
    while(!stop){
      const keys=await phone.run(`(${readPhone})().then(d=>d.tasks.map(t=>t.title).filter(t=>/^Probe[AB][0-9]{2}$/.test(t)))`);
      record(mobile,keys);
      await sleep(70);
    }
  };
  const monitor=sample().catch(e=>{failure=e});
  try{
    for(const direction of ['A','B']){
      const samples=[];
      for(let i=1;i<=20;i++){
        const title='Probe'+direction+String(i).padStart(2,'0');
        if(direction==='A'){
          const ui=spawn('python',['tests/mobile/windows-ui.py','timing-task'],{stdio:['pipe','ignore','inherit']});
          ui.stdin.end(title+'\n');
          const code=await new Promise((resolve,reject)=>{ui.on('error',reject);ui.on('exit',resolve)});
          assert.equal(code,0,'Windows task creation failed');
        }else{
          await phone.click('Add task');
          await fill(title);
          await phone.click('Save task');
        }
        const end=performance.now()+45000;
        while(!pc.has(title)||!mobile.has(title)){
          if(failure)throw failure;
          assert.equal(db.exitCode,null);
          if(performance.now()>end) throw Error('Missing durable probe '+title+' PC='+pc.has(title)+' Android='+mobile.has(title));
          await sleep(100);
        }
        samples.push(Math.round((direction==='A'?1:-1)*(mobile.get(title)-pc.get(title))));
      }
      console.log('Native durable edits from',direction==='A'?'PC':'Android','n',samples.length,'p95 ms',samples.toSorted((a,b)=>a-b)[18],'samples',JSON.stringify(samples));
    }
    assert.equal(pc.size,40);assert.equal(mobile.size,40);
    if(failure)throw failure;
  }finally{stop=true;db.kill();await monitor}
}
