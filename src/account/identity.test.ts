import {test} from 'node:test';
import assert from 'node:assert/strict';
import { Accounts, type AccountPort } from './identity';
import { type Identity } from './session';
const a = {project:'p',uid:'owner',workspace:'w',device:'pc',googleSub:'sub'};
const hooks={stopJobs:async()=>{},clearViews:async()=>{},flush:async()=>{},close:async()=>{}};
test('offline trust, failed binding, scoped disconnect, peer revocation and cancellation',async()=>{
 const saved=new Map<string, Identity>();
 const actions:string[]=[];
 const vault={read:async(k:string)=>saved.get(k)??null,remember:async(k:string,x:Identity)=>{saved.set(k,x);},
  forget:async(k:string)=>{saved.delete(k);},disconnect:async(_:string,id:string)=>{actions.push(id);}};
 const remote:AccountPort={verify:async()=>a,enroll:async()=>a,
  status:async()=>({peers:[{id:'phone',name:'test',revoked:false}],deviceName:'test',mode:'local',pending:1}),
  revoke:async(_,id)=>{actions.push(id);}};
 const fresh=()=>new Accounts('p',vault,remote);
 await assert.rejects(fresh().reopen(a));
 const one=fresh();
 const pending=one.login();one.cancel();await assert.rejects(pending);
 await one.login();
 const restarted=fresh();
 await assert.rejects(restarted.reopen({...a,uid:'B'}));
 const s=await restarted.reopen(a);
 const raw={project:a.project,uid:a.uid,workspace:a.workspace,subject:a.googleSub,service:'calendar' as const,expires:Date.now()+5000};
 assert.throws(()=>restarted.sessions.bind(s,raw));
 assert.throws(()=>restarted.sessions.authorize(s,{...s,...raw},'calendar'));
 await restarted.disconnect(s,'drive');
 await assert.rejects(restarted.revokePeer(s,'pc'));
 await restarted.revokePeer(s,'phone');
 assert.deepEqual(actions,['drive','phone']);
 await restarted.signOut(s,hooks);
 await assert.rejects(restarted.status(s));
 await assert.rejects(fresh().reopen(a));
 remote.enroll=async()=>({...a,uid:'B'});
 await assert.rejects(fresh().login());
 assert.equal(saved.size,0);
});

test('a new grant cannot revive a disconnected grant',async()=>{
 const {Sessions}=await import('./session');
 const sessions=new Sessions();
 const s=sessions.open(a);
 const raw={project:a.project,uid:a.uid,workspace:a.workspace,subject:a.googleSub,service:'calendar' as const,expires:Date.now()+5000};
 const old=sessions.bind(s,raw);
 sessions.disconnect(s,'calendar');
 assert.throws(()=>sessions.authorize(s,old,'calendar'));
 assert.throws(()=>sessions.bind(s,raw));
 const fresh=sessions.bind(s,{...raw});
 sessions.authorize(s,fresh,'calendar');
 assert.throws(()=>sessions.authorize(s,old,'calendar'));
});
