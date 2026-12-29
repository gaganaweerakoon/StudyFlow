// Disposable runner only. Probe read-only SQLite and WebView IndexedDB using
// the same host monotonic clock. No forced sync, flush, or polling changes.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
// Read only the ordered task index and task rows, never attachments or journals.
export function taskProbes(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('studyflow-standalone',1);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('phone'),store=tx.objectStore('phone');
      const ids=store.get('part:["tasks"]');
      const rows=store.getAll(IDBKeyRange.bound('part:["tasks",','part:["tasks"-',false,true));
      tx.onabort=()=>{db.close();reject(tx.error)};
      tx.oncomplete=()=>{
        db.close();
        const byId=new Map(rows.result.map(t=>[t.id,t.title]));
        if(!Array.isArray(ids.result)||ids.result.some(id=>!byId.has(id))){
          reject(Error('Incomplete task index'));return;
        }
        resolve(ids.result.map(id=>byId.get(id)).filter(t=>/^Probe[AB][0-9]{2}$/.test(t)));
      };
    };
  });
}
// Disposable WebView only. Attribute matched native replies and read/write
// transaction durations. Never retain a request, reply, row or identity.
export function startCounters() {
  const add = window.addEventListener, remove = window.removeEventListener;
  const begin = IDBDatabase.prototype.transaction;
  const pending = new WeakMap();
  const keys = ['put','get','pending','ping','other','write','aborted'];
  const bins = keys.map(() => []);
  let phase = 4;
  function record(i, start) {
    if (bins[i].length < 20000) bins[i].push(Math.round(performance.now() - start));
  }
  function classify(event) {
    const d = event.detail;
    phase = d?.accepted ? 0 : typeof d?.chunk === 'string' ? 1 :
      d?.connected && !d?.pairId ? 2 : d?.connected ? 3 : 4;
  }
  add.call(window,'studyflow-workspace',classify,true);
  // The bridge registers one callback immediately before a request and
  // removes that specific callback when the matching reply arrives.
  window.addEventListener = function(type,fn,...args) {
    if (type === 'studyflow-workspace' && typeof fn === 'function') pending.set(fn,performance.now());
    return add.call(this,type,fn,...args);
  };
  window.removeEventListener = function(type,fn,...args) {
    if (type === 'studyflow-workspace' && pending.has(fn)) {
      record(phase,pending.get(fn));
      pending.delete(fn);
    }
    return remove.call(this,type,fn,...args);
  };
  IDBDatabase.prototype.transaction = function(...args) {
    const start = performance.now();
    const tx = begin.apply(this,args);
    if (this.name === 'studyflow-standalone' && tx.mode === 'readwrite') {
      tx.addEventListener('complete',()=>record(5,start),{once:true});
      tx.addEventListener('abort',()=>record(6,start),{once:true});
    }
    return tx;
  };
  window.__qaCounters = (stop=false) => {
    if (stop) {
      window.addEventListener = add;
      window.removeEventListener = remove;
      remove.call(window,'studyflow-workspace',classify,true);
      IDBDatabase.prototype.transaction = begin;
      delete window.__qaCounters;
    }
    return Object.fromEntries(keys.map((key,i)=>{
      const list=bins[i].splice(0).sort((a,b)=>a-b);
      const percentile=q=>list[Math.ceil(q*list.length)-1]??0;
      return [key,[list.length,list.reduce((a,b)=>a+b,0),percentile(.5),percentile(.95)]];
    }));
  };
  return true;
}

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
  const readTimes=[];
  const sample=async()=>{
    while(!stop){
      const start=performance.now();
      const keys=await phone.run(`(${taskProbes})()`);
      readTimes.push(Math.round(performance.now()-start));
      record(mobile,keys);
      await sleep(125);
    }
  };
  const monitor=sample().catch(e=>{failure=e});
  try{
    await phone.run(`(${startCounters})()`);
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
      const bins=await phone.run('window.__qaCounters()');
      console.log('Native stages [count,total ms,median ms,p95 ms]', direction, JSON.stringify(bins));
      console.log('Native durable edits from',direction==='A'?'PC':'Android','n',samples.length,'p95 ms',samples.toSorted((a,b)=>a-b)[18],'samples',JSON.stringify(samples));
    }
    console.log('Android task read p95 ms',readTimes.toSorted((a,b)=>a-b)[Math.ceil(readTimes.length*.95)-1]);
    assert.equal(pc.size,40);assert.equal(mobile.size,40);
    if(failure)throw failure;
  }finally{stop=true;db.kill();await monitor;
    await phone.run('window.__qaCounters?.(true)');
  }
}
