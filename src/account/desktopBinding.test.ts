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
