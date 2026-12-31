import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { mountPip } from '../../pip/context/mount.mjs';

test('Offline alert decoding and automatic rounds with mute and quiet hours', async t=>{
  const {chromium} = await import(process.env.PIP_DRIVER + '/index.mjs');
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  t.after(()=>browser.close());
  const page = await browser.newPage({timezoneId:'UTC'});
  let now = Date.parse('2027-01-01T12:00Z');
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript(()=>{
    window.sounds=[];
    window.Audio = class {
      constructor(src){ this.src=src; }
      async play(){
        window.sounds.push(new URL(this.src).pathname.split('/').at(-1));
        queueMicrotask(()=>this.onended?.());
      }
      pause(){}
      removeAttribute(){}
      load(){}
    };
  });
  await mountPip(page,{
    subjects:[],tasks:[],sessions:[],goals:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
    preferences:{name:'Synthetic',pomodoroFocusMin:5,pomodoroBreakMin:1,autoStartBreaks:true,soundAlerts:false},
  });
  for(const [file,min,max] of [['notify',0.5,1],['study',3,5],['break',3,5]]){
    const bytes = await readFile(new URL('../../../src/utils/soundAlertAssets/'+file+'.mp3',import.meta.url));
    const length = await page.evaluate(async data=>{
      const context = new OfflineAudioContext(1,1,44100);
      const decoded = await context.decodeAudioData(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer);
      return decoded.duration;
    },bytes.toString('base64'));
    assert.ok(min<=length && length<=max);
  }
  const wake = async seconds=>{
    now+=seconds*1000;
    await page.clock.setFixedTime(new Date(now));
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  };
  const round = async expected=>{
    await page.evaluate(()=>window.app.toggleFocusRunning());
    await page.waitForFunction(()=>window.app.focusTimer.running);
    await wake(300);
    await page.waitForFunction(()=>window.app.focusTimer.phase==='break');
    await wake(60);
    await page.waitForFunction(()=>window.app.focusTimer.phase==='focus');
    assert.deepEqual(await page.evaluate(()=>window.sounds),expected);
  };
  await round([]);
  await page.evaluate(()=>window.app.updatePreferences({soundAlerts:true,quietHours:{enabled:true,start:'11:00',end:'13:00'}}));
  await round([]);
  await page.evaluate(()=>window.app.updatePreferences({quietHours:{enabled:false,start:'11:00',end:'13:00'}}));
  await round(['notify.mp3','study.mp3','break.mp3']);
});
