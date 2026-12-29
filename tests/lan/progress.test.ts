import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {empty,defaults} from '../../src/mobile/standalone/model';
import {acceptProgress,personal} from '../../src/mobile/standalone/personal';
import {shareProgress,type ProgressHost} from '../../src/companion/desktopProgress';
import {levelFor,phoneStats,progressRecords,requestProgress,streakCount} from '../../src/companion/progress';
import {registerTone} from '../../src/companion/tone';
import {collectRewards} from '../../src/utils/rewards';
import type {WorkspaceSnapshot} from '../../src/domain/workspaceTypes';

function workspace(){
  return {preferences:{name:'Student',major:'',email:'',pipMemory:{secret:'private'}},xpPoints:470,
    focusHistory:[],rewardLedger:{},focusClock:{timer:{creditedFocusRuns:['shared-older']}}} as unknown as WorkspaceSnapshot;
}
test('skipping the Android name leaves Windows untouched until an explicit edit',async()=>{
  const w=workspace();
  let writes=0;
  const host:ProgressHost={snapshot:w,updatePreferences(p){writes++;Object.assign(w.preferences,p)}};
  const phone={...empty(),preferences:{...defaults}};
  const initial=await shareProgress(()=>host,personal(phone),async()=>{});
  assert.equal(writes,0);
  assert.equal(initial?.profile.name,'Student');
  const cleared=await shareProgress(()=>host,{base:{name:'Student'},edit:{name:''}},async()=>{});
  assert.equal(writes,1);
  assert.equal(cleared?.profile.name,'');
});

test('a retry sends no total, preserves unrelated edits, and never exports private data',async()=>{
  const w=workspace();
  let writes=0;
  const host:ProgressHost={snapshot:w,updatePreferences(p){writes++;Object.assign(w.preferences,p)},
    cabinet:{recent:[{reward:'a',name:'Study',tierName:'Bronze'}],display:{pins:[]},customize({pins}){this.display.pins=pins}}};
  let tone:'balanced'|'direct'|'academic'|'supportive'='balanced';
  const dispose=registerTone({read:()=>tone,write:t=>{tone=t}});
  try{
    const exchange=(q:Parameters<typeof shareProgress>[1])=>shareProgress(()=>host,q,async()=>{});
    const phone={...empty(),preferences:{...defaults,name:'Alex'}};
    const initial=await exchange(personal(phone));
    assert.ok(initial);
    assert.equal(initial.profile.name,'Alex');
    assert.equal(JSON.stringify(initial).includes('private'),false);
    assert.throws(()=>requestProgress.parse({xp:2000}));
    assert.throws(()=>requestProgress.parse({edit:{history:['test']}}));
    const data={...phone,...acceptProgress(phone,initial)};
    assert.equal(await exchange(personal(data)),undefined);
    w.preferences.email='a@example.org';
    const request={known:personal(data).known,base:{major:'',email:'',phonePin:'',pcPins:[],tone:'balanced' as const},
      edit:{major:'Math',email:'b@example.org',phonePin:'First session',pcPins:['a','a','bad'],tone:'direct' as const},
      earned:['First session','First session','invalid']};
    const result=await exchange(request);
    assert.ok(result);
    assert.deepEqual(result.profile,{name:'Alex',major:'Math',email:'a@example.org',phonePin:'First session',pcPins:['a'],tone:'direct'});
    assert.deepEqual(result.phoneAwards,['First session']);
    assert.deepEqual(await exchange(request),result);
    assert.equal(writes,2);
    assert.equal(await exchange(personal({...data,...acceptProgress(data,result)})),undefined);
  }finally{dispose()}
});

test('stable receipts survive a replay, history removal and repeated reviews',()=>{
  const w=workspace(),day='2026-01-01';
  const earn=()=>collectRewards(w.rewardLedger??{},[{id:'x',status:'done'}] as never,[],[{id:'y',target:1,current:1}] as never,{[day]:2},day);
  w.rewardLedger=earn();
  w.rewardLedger=earn();
  const facts=progressRecords(w);
  assert.equal(facts.xp,550);
  assert.equal(levelFor(facts.xp),2);
  const data=empty();
  data.logs=[{id:'shared-older',date:day,ms:60000},{id:'shared-new',date:day,ms:60000}] as never;
  data.tasks=[{id:'x',done:true}] as never;
  data.reviews={[day]:3};
  data.progress={...facts,pcAwards:[],phoneAwards:[],profile:{name:'',major:'',email:'',phonePin:'',pcPins:[]}};
  assert.equal(phoneStats(data).pending,65);
  data.progress.paid.push('session:shared-new','review:'+day+':2');
  assert.equal(phoneStats(data).pending,0);
  assert.equal(streakCount(new Set([day,day,'2025-12-31']),'2026-01-02'),2);
});
test('both Windows download cards match the permanent direct Android channel release',()=>{
  const text=(path:string)=>readFileSync(path,'utf8');
  // A prepared Gradle build can be newer than the published APK.
  const code=11;
  for(const root of ['','.studyflow-preview/']){
    assert.match(text(root+'src/components/views/SettingsView.tsx'), /<AndroidDownloadCard /);
    const card=text(root+'src/updater/AndroidDownloadCard.tsx');
    assert.equal(card,text('src/updater/AndroidDownloadCard.tsx'));
    assert.ok(card.includes("build: "+code+", qr: '/android-download.svg'"));
    assert.ok(text(root+'public/android-download.svg').includes('https://github.com/gaganaweerakoon/StudyFlow/releases/download/android-v'+code+'/StudyFlow-Android.apk'));
  }
});

import {differences} from '../../src/companion/reconciliation';
test('concurrent flashcard reviews add only the two increments since the common day total',()=>{
  const id='2026-01-01',key='reviews/'+id;
  const snapshot=(count:number)=>({[key]:{id,count}});
  for(const [before,left,right] of [[0,1,1],[10,12,15],[10,11,11]]){
    const diff=differences(snapshot(left),snapshot(right),before?snapshot(before):{},
      {pc:[],phone:[]},{pcRev:4,phoneRev:8},'review',true);
    assert.equal(diff.auto[key],'merge');
    const {pc,phone,ancestor}=diff.apply(diff.auto);
    assert.deepEqual(pc,snapshot(left+right-before));
    assert.deepEqual(phone,pc);
    assert.deepEqual(differences(pc,phone,ancestor,{pc:[],phone:[]},{pcRev:5,phoneRev:9},'retry',true).plan.rows,[]);
  }
});
