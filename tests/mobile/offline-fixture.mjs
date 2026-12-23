export function watchTestNetwork(phone){
  return phone.run(`(()=>{
    window.__sfTestNetwork={offline:false,online:false};
    window.addEventListener('offline',()=>{window.__sfTestNetwork.offline=true},{once:true});
    window.addEventListener('online',()=>{if(window.__sfTestNetwork.offline)window.__sfTestNetwork.online=true});
    return true;
  })()`,'observe WebView network events');
}

export function durableOfflineFixture(phone,taskId){
  return phone.wait(`new Promise((resolve,reject)=>{
    if(navigator.onLine){resolve(false);return;}
    const req=indexedDB.open('studyflow-standalone',1);
    req.onerror=()=>reject(Error('Cannot inspect synthetic offline journal'));
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('phone'),store=tx.objectStore('phone');
      const ids=store.get('part:'+JSON.stringify(['tasks'])),j=store.get('sync-v2');
      const tasks=[];
      ids.onsuccess=()=>{
        for(const id of ids.result??[]){
          const q=store.get('part:'+JSON.stringify(['tasks',id]));
          q.onsuccess=()=>{if(q.result)tasks.push(q.result)};
        }
      };
      tx.onabort=()=>{db.close();reject(Error('Cannot read synthetic offline journal'))};
      tx.oncomplete=()=>{
        db.close();
        const renamed=tasks.filter(t=>t.title==='Offline rename');
        const safe=tasks.filter(t=>t.title==='Independent offline change');
        const state=j.result;
        const pending=id=>state?.pending?.some(p=>p.key==='tasks/'+id&&!p.deleted);
        resolve(!navigator.onLine&&window.__sfTestNetwork?.offline&&!!state?.baseline&&
          !state.stage&&!state.receipt&&renamed.length===1&&renamed[0].id===${JSON.stringify(taskId)}&&
          safe.length===1&&safe[0].id!==renamed[0].id&&pending(renamed[0].id)&&pending(safe[0].id));
      };
    };
  })`,'both offline edits durable and pending in Android IndexedDB');
}
