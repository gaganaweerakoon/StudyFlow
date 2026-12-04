// Runs before the bundled Android web entry. All records, PCs and native bridge
// replies are synthetic. No external network, pairing secret or physical phone.
function installFakePc() {
  const key = 'fixture.companion.test';
  const read = () => JSON.parse(sessionStorage.getItem(key) || '{}');
  const write = change => sessionStorage.setItem(key, JSON.stringify({...read(),...change}));
  const observed = [];
  const held = new Map();
  const summarize = (pc, current) => ({
    revision:pc==='A'?1:2, paired:true,
    events:[{id:'fake-'+pc,title:current??'Fixture '+pc+' calendar',
      subjectId:'subject-'+pc,startAt:'2028-02-29T14:00:00Z',durationMinutes:60,type:'study'}],
  });
  const pcReply = pc => ({
    calendar:summarize(pc), userName:'Fixture PC '+pc, serverNowMs:Date.now(),
    focus:{
      at:Date.now(),offlineSyncVersion:1,offlineReceipts:read().receipts?.[pc]??{},
      subjects:[{id:'subject-'+pc,code:pc,name:'Fixture subject '+pc,color:'#4F46E5'}],
      timer:{mode:'Pomodoro',phase:'focus',running:false,secondsLeft:1500,totalSeconds:1500,
        elapsedSeconds:0,subjectId:'subject-'+pc,taskTitle:'Fixture '+pc+' idle',
        cycleCount:0,miniVisible:false,completionModalOpen:false,lastCompletedMinutes:0,
        ...read().timers?.[pc]},
    },
  });
  const respond=(id, body)=>queueMicrotask(()=>window.dispatchEvent(new CustomEvent('studyflow-pairing-result',{detail:{id,...body}})));
  const pcFor=endpoint=>{
    const pin=JSON.parse(endpoint).pin;
    if(pin==='fixture-pin-A') return 'A';
    if(pin==='fixture-pin-B') return 'B';
    throw Error('Unexpected fixture endpoint');
  };
  const assertToken = (token,pc) => {
    if (token !== 'fixture-token-'+pc) throw Error('Wrong synthetic PC authorization');
  };
  const initial = read();
  if (!initial.initialized) {
    const base = Date.now();
    const focus = {
      origin:'phone',phase:'focus',pendingSyncWhenOnline:true,localRunId:'phone-11111111-1111-4111-8111-111111111111',
      sessionTitle:'Legacy quarantine active',sessionId:'legacy-calendar',subjectId:'legacy-subject',
      startedAtMs:base-120000,startedAtAbsMin:598,secondsLeft:1380,totalSeconds:1500,
      intervalMinutes:25,breakMinutes:5,elapsedActiveSeconds:120,showFullScreen:false,showBreakSheet:false,
    };
    const queue = [{
      id:'phone-22222222-2222-4222-8222-222222222222',subjectId:'legacy-subject',subjectName:'Legacy subject',
      title:'Legacy quarantine queue',startedAt:base-400000,endedAt:base-300000,elapsedSeconds:100,
      totalSeconds:1500,remainingSeconds:1400,state:'completed',
    }];
    localStorage.setItem('studyflow.phone.localFocus',JSON.stringify({at:base,focus}));
    localStorage.setItem('studyflow.phone.unsyncedFocus',JSON.stringify(queue));
    localStorage.setItem('studyflow.phone.autosync','false');
    write({initialized:true});
  }

  let widget;
  window.StudyFlowWidget = {update(raw){widget=JSON.parse(raw);}};
  window.fixturePc = {
    offline(pc, flag){write({offline:{...read().offline,[pc]:flag}});},
    select(pc, host = pc === 'A' ? '192.0.2.31' : '192.0.2.32', reconnect = false){write({scanner:{pc,host,reconnect}});},
    receipt(pc,id,value){const prior=read().receipts??{};write({receipts:{...prior,[pc]:{...prior[pc],[id]:value}}});},
    timer(pc, value){write({timers:{...read().timers,[pc]:value}});},
    armHold(pc){write({hold:{...read().hold,[pc]:true}});},
    held(pc){return held.has(pc);},
    release(pc) {
      const id=held.get(pc);
      if (!id) throw Error('No held fixture transfer');
      held.delete(pc);
      respond(id,{accepted:true,...pcReply(pc),calendar:summarize(pc,'LATE '+pc+' calendar'),diagnostic:'LATE '+pc+' callback'});
    },
    calls(){return observed;},
    widget(){return widget;},
  };
  window.StudyFlowPairing = {
    scan(){
      const {pc,host,reconnect}=read().scanner;
      queueMicrotask(()=>window.dispatchEvent(new CustomEvent('studyflow-scan',{detail:{code:JSON.stringify({
        v:1,pc:'Fixture PC '+pc,hosts:[host],port:8475,pin:'fixture-pin-'+pc,code:reconnect?null:'fixture-code-'+pc,
      })}})));
    },
    request(id, endpoint, token) {
      const pc=pcFor(endpoint);
      const payload=JSON.parse(endpoint);
      observed.push({type:token?'authenticated':'pair',pc,host:payload.hosts[0]});
      if(token) assertToken(token,pc);
      if(!token && (payload.code!=='fixture-code-'+pc || typeof payload.token!=='string')) throw Error('Missing synthetic QR credentials');
      if(read().offline?.[pc]) return respond(id,{error:'Fixture PC '+pc+' is offline'});
      respond(id,{...pcReply(pc),...(!token?{token:'fixture-token-'+pc}:{})});
    },
    syncFocus(id, endpoint, token, raw) {
      const pc=pcFor(endpoint);
      assertToken(token,pc);
      const record=JSON.parse(raw);
      observed.push({type:'upload',pc,record});
      if (read().hold?.[pc]) {
        write({hold:{...read().hold,[pc]:false}});
        held.set(pc,id);
        return;
      }
      respond(id,{accepted:true});
    },
    control(id, endpoint, token, command, sessionId) {
      const pc=pcFor(endpoint);
      assertToken(token,pc);
      observed.push({type:'control',pc,command,sessionId});
      respond(id,{accepted:true,...pcReply(pc)});
    },
  };
}
module.exports={installFakePc};
