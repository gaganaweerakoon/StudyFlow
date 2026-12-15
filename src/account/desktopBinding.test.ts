import assert from 'node:assert/strict';
import test from 'node:test';
import {openDesktopWorkspace} from '../desktop/workspaceHost';
import {Sessions} from './session';
import {desktopBinding} from './desktopBinding';
test('E desktop host uses opaque native handles, local history and ordered teardown',async()=>{
  const sessions=new Sessions();
  const calls:string[]=[];
  const open={project:'p',uid:'a',workspace:'w',device:'d',googleSub:'s',handle:'handle-a',generation:3,online:false};
  const binding=desktopBinding(sessions,open,{
    async load(h,name){assert.equal(h,'handle-a');calls.push(name);return null;},
    async save(h,name,expected,_,operation){assert.equal(h,'handle-a');assert.ok(operation);calls.push(name);return expected+1;},
    async pause(){calls.push('pause');},async close(){calls.push('close');},
  },{async clearViews(){calls.push('clear');},async stopJobs(){calls.push('stop');}});
  open.handle='handle-b';
  const host=await openDesktopWorkspace(binding);
  assert.ok(!('handle' in binding.session));
  assert.equal(host.workspace.desktopSession?.publisher,undefined);
  await host.desktopHistory.save([{id:'one',title:'one',messages:[]}]);
  await host.workspace.desktopSession!.leave();
  assert.deepEqual(calls,['workspace','assistant_usage','assistant_history','assistant_history','pause','stop','clear','close']);
  await assert.rejects(binding.storage.assistant_usage.save('assistant_usage',0,{records:[]}));
});

test('verified host restores a route, cancels background I/O and fences lifecycle signals on leave', async () => {
  const sessions = new Sessions();
  const events = new EventTarget();
  const page = Object.assign(new EventTarget(), {visibilityState:'visible'});
  const route = {kind:'cloud'} as const;
  const data = {version:1 as const,project:'p',journal:{ownerUid:'a',workspaceId:'w',changes:[]},
    mode:route,activation:1,local:[],reviews:[],routes:[{route,cursor:0,entries:[],pending:[],acks:[],provisional:[],failedAcks:0}]};
  const states:string[] = [];
  const calls:AbortSignal[] = [];
  let watchers = 0;
  const tick = () => new Promise<void>(resolve=>setTimeout(resolve,0));
  const binding = desktopBinding(sessions,
    {project:'p',uid:'a',workspace:'w',device:'pc',googleSub:'s',handle:'verified',generation:1,online:true},
    {async load(){return null},async save(){throw Error()},async pause(){},async close(){}},
    {async clearViews(){},async stopJobs(){}},undefined,{
      port:{
        async read(h){assert.equal(h,'verified');return {revision:1,data}},
        async commit(){throw Error('No changes expected')},
      },
      async transport(target,request,signal){
        assert.deepEqual(target,route);
        assert.deepEqual(request,{kind:'pull',cursor:0});
        calls.push(signal);
        if(calls.length===1) return new Promise<never>(()=>{});
        return {status:'page',head:0,entries:[]};
      },
      peers:{async list(){return {peers:[],deviceName:'PC'}},async revoke(){}},
      watch(){watchers++;return ()=>{watchers--}},
      lifecycle:{page,events},status:value=>states.push(value),
    });
  assert.equal(calls.length,0);
  const host = await openDesktopWorkspace(binding);
  await tick();
  assert.equal(watchers,1);
  page.visibilityState='hidden';
  page.dispatchEvent(new Event('visibilitychange'));
  assert.equal(calls[0].aborted,true);
  assert.equal(watchers,0);
  events.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(calls.length,1);
  page.visibilityState='visible';
  page.dispatchEvent(new Event('visibilitychange'));
  await tick();
  events.dispatchEvent(new Event('online'));
  await tick();
  assert.deepEqual(states,['synced','synced']);
  assert.equal(watchers,1);
  await host.workspace.desktopSession!.leave();
  events.dispatchEvent(new Event('focus'));
  await tick();
  assert.equal(watchers,0);
  assert.equal(calls.length,3);
});
