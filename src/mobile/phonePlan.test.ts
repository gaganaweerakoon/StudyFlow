import test from 'node:test';
import assert from 'node:assert/strict';
import { readPlan, localDate, plannedEvents, isSystemEntry } from './phonePlan.ts';

const row={id:'a',label:'Review',date:'2026-12-13',time:'23:45',minutes:45,done:false};
test('Local tasks persist and only timed sessions reach the widget',()=>{
  const saved=readPlan(JSON.stringify([row,{...row,id:'b',time:''},{...row,id:'c',done:true}]));
  assert.equal(saved.length,3);
  const now=new Date(2026,11,14,0,15).getTime();
  assert.equal(plannedEvents(saved,now).length,1);
  assert.equal(plannedEvents(saved,now+900000).length,0);
  assert.equal(localDate(new Date(2026,0,1,0,1)),'2026-01-01');
  assert.throws(()=>readPlan('[{}]'));
});
test('Keep launchers and system UI under Other without hiding ordinary apps',()=>{
  for (const id of ['com.hihonor.android.launcher','com.android.systemui','com.android.launcher3'])
    assert.ok(isSystemEntry({id,name:'Device',category:'Other'}));
  assert.ok(isSystemEntry({id:'vendor.shell',name:'Home screen',category:'Other'}));
  assert.ok(!isSystemEntry({id:'com.whatsapp',name:'WhatsApp',category:'Communication'}));
});
