import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openNotification, bronzeDestination } from './notificationDestination';
import { lastSyncLabel, updateLabel, updateOutcomeLabel } from './statusLabels';
import type { NotificationItem } from '../../types/studyflow';

const n: NotificationItem = {id:'old', title:'', detail:'', time:'', read:false, route:'achievements'};

test('only current, same-owner gallery items open. Missing gallery or stale targets use Dashboard', () => {
  const seen:string[] = [];
  const open = (id:string) => { seen.push(id); };
  const gallery = {owner:'A',current:new Set(['item']),open,
    resolve:(id:string)=> id === 'old' ? {owner:'A',item:'item'} : undefined};
  openNotification(n,open,open);
  openNotification(n,open,open,gallery);
  openNotification({...n,id:'unknown'},open,open,gallery);
  openNotification(n,open,open,{...gallery,current:new Set()});
  openNotification({...n,companionMessageId:'private'},open,open,{...gallery,owner:'B'});
  openNotification({...n,route:'settings'},open,open);
  openNotification({...n,route:'settings',companionMessageId:'inbox'},open,open);
  assert.deepEqual(seen,['dashboard','item','dashboard','dashboard','dashboard','settings','inbox']);
});

test('only confirmed native checks can show up to date. Paused focus defers restart', () => {
  const model = {status:'up_to_date',lastCheckedAt:1000,currentVersion:'2.0.2',availableUpdate:null} as const;
  assert.doesNotMatch(updateLabel(false,model,false),/up to date/);
  assert.doesNotMatch(updateLabel(true,{...model,lastCheckedAt:null},false),/up to date/);
  assert.doesNotMatch(updateLabel(true,{...model,status:'idle'},false),/up to date/);
  assert.match(updateLabel(true,model,false),/up to date/);
  assert.match(updateLabel(true,{...model,status:'ready'},true),/Finish your focus/);
  assert.doesNotMatch(updateLabel(true,{...model,status:'downloading'},false),/verified/);
});
test('sanitized updater examples show additional bytes and never echo arbitrary reasons', () => {
  for (const reason of ['no_base','bootstrap','insufficient_savings','patch_space','base_mismatch'])
    assert.equal(updateOutcomeLabel({state:'full',reason}),'Downloading the complete update');
  assert.match(updateOutcomeLabel({state:'full',reason:'patch_failed',alreadyReceived:300,fullBytes:1000}),/300 B already received.*additional 1000 B/);
  assert.equal(updateOutcomeLabel({state:'verifying'}),'Checking the digital signature');
  assert.match(updateOutcomeLabel({state:'blocked',reason:'low_disk'}),/Free up disk space/);
  assert.match(updateOutcomeLabel({state:'blocked',reason:'untrusted_target'}),/could not verify/);
  assert.doesNotMatch(updateOutcomeLabel({state:'blocked',reason:'private-user-path'}),/private-user-path/);
});
test('last confirmed pairing timestamps use seconds, include the date and tolerate missing status',()=>{
  for(const time of [null,0,-1,Infinity]) assert.equal(lastSyncLabel(time),'No sync confirmed yet');
  assert.equal(lastSyncLabel(1700000000),'Last synced '+new Date(1700000000000).toLocaleString());
});

test('A tier-one grant keys route only with a matching acknowledged workspace',()=>{
  const seen:string[] = [];
  const open = (id:string) => { seen.push(id); };
  const grant = {owner:'fixture-A', workspace:'fixture-W', achievement_id:'ach.deep_focus_craft', tier:1,
    grant_key:'["fixture-A","fixture-W","ach.deep_focus_craft",1,"once"]'};
  const link = {...n,id:grant.grant_key};
  openNotification(link,open,open,bronzeDestination(grant,open));
  openNotification(link,open,open,bronzeDestination({...grant,workspace:'foreign'},open));
  openNotification(link,open,open,bronzeDestination(undefined,open));
  openNotification({...n,id:grant.achievement_id},open,open,bronzeDestination(grant,open));
  assert.deepEqual(seen,['achievements','dashboard','dashboard','dashboard']);
});
