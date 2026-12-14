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
