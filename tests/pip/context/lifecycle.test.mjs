import assert from 'node:assert/strict';
import test from 'node:test';
import {mountPip, send} from './mount.mjs';

const file={id:'one',kind:'text',mime:'text/plain',sizeBytes:4,sizeLabel:'4 bytes',name:'lesson.txt',
  document:{name:'lesson.txt',kind:'text',mime:'text/plain',text:'LESSON_BODY'}};
const seed={subjects:[],tasks:[],notes:[],goals:[],sessions:[],focusHistory:[],decks:[],quizzes:[],flashcards:[],
  preferences:{name:'Synthetic',pipPrivacy:{confirmBeforeSend:true}}};

test('Failed sends, abort, manual retry and interrupted answers remain separate', {
  skip:!process.env.PIP_DRIVER||!process.env.PIP_CHROMIUM,
},async()=>{
  const {chromium}=await import(process.env.PIP_DRIVER+'/index.mjs');
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  try {
    const page=await browser.newPage({serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    await mountPip(page,seed);
    const allow=()=>page.getByRole('button',{name:'Send online'}).click();
    const finish=()=>page.waitForFunction(()=>!assistant.busy);
    const retry=()=>page.evaluate(()=>{
      const id=assistant.failedAttempts[0].id;
      assistant.retryFailedAttempt(id);
      assistant.retryFailedAttempt(id);
    });
    await page.evaluate(item=>{
      assistant.addAttachment(item);
      window.provider=({events})=>{
        events.onmessage({type:'error',status:401,message:'Gemini DEBUG_SECRET'});
      };
    },file);
    await send(page,'Summarize the file');
    await allow();
    await finish();
    const tray=await page.evaluate(()=>assistant.failedAttempts);
    assert.equal(tray.length,1);
    assert.match(tray[0].errorMessage,/AI Settings/);
    assert.equal(tray[0].activity.at(-1).state,'failed');
    assert.doesNotMatch(JSON.stringify(tray),/DEBUG_SECRET|Gemini/);
    assert.equal(tray[0].attachments[0].document.text,'LESSON_BODY');
    await retry();
    await page.getByRole('dialog',{name:'What Pip will send'}).waitFor();
    await page.keyboard.press('Escape');
    await finish();
    assert.deepEqual(await page.evaluate(()=>[assistant.failedAttempts.length,requests.length]),[1,1]);
    await page.evaluate(()=>{
      window.provider=({events})=>{
        if(requests.length===2) return events.onmessage({type:'error',status:503,retryAfter:'1'});
        events.onmessage({type:'text',text:'PRIVATE_THOUGHT',thought:true});
        events.onmessage({type:'text',text:'Visible reply'});
        events.onmessage({type:'done'});
      };
    });
    await retry();
    await allow();
    await finish();
    const result=await page.evaluate(()=>({
      count:requests.length,failures:assistant.failedAttempts.length,messages:assistant.active.messages,
      activity:assistant.activityFor(assistant.active.messages.at(-1).id),
    }));
    assert.deepEqual([result.count,result.failures,result.messages.length],[3,0,2]);
    assert.equal(result.messages[1].text,'Visible reply');
    assert.ok(result.activity.some(s=>s.label==='Retried the request'));
    assert.equal(result.activity.at(-1).state,'done');
    assert.doesNotMatch(JSON.stringify(result.activity),/lesson|SECRET|THOUGHT|Visible reply/i);
    await page.evaluate(()=>{
      window.provider=({events})=>new Promise(resolve=>{
        window.late=()=>{events.onmessage({type:'text',text:'LATE'});resolve();};
      });
    });
    await send(page,'Stop before output');
    await allow();
    await page.waitForFunction(()=>!!window.late);
    await page.getByRole('button',{name:'Stop reply',exact:true}).click();
    await finish();
    assert.equal(await page.getByRole('dialog',{name:'What Pip will send'}).count(),0);
    assert.deepEqual(await page.evaluate(()=>[assistant.active.messages.length,assistant.draft,requests.length]),[2,'Stop before output',4]);
    await page.evaluate(()=>{
      window.late();
      window.provider=({events})=>{
        events.onmessage({type:'text',text:'First part'});
        events.onmessage({type:'error',status:503,retryAfter:'1'});
      };
    });
    await send(page,'Explain rain');
    await allow();
    await finish();
    assert.deepEqual(await page.evaluate(()=>{
      const m=assistant.active.messages.at(-1);
      return [requests.length,m.text,m.state,m.partialReply,assistant.activityFor(m.id).at(-1).state];
    }),[5,'First part','stopped','interrupted','failed']);
    await page.evaluate(()=>host.flush());
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(disk)),/LATE|PRIVATE_THOUGHT|LESSON_BODY|DEBUG_SECRET/);
  } finally {await browser.close();}
});
