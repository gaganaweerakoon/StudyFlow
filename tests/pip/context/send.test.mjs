import assert from 'node:assert/strict';
import test from 'node:test';
import {mountPip,send} from './mount.mjs';

const seed = {subjects:[], tasks:[], notes:[], goals:[], sessions:[], focusHistory:[],
  decks:[], quizzes:[], flashcards:[], preferences:{name:'Synthetic',pipPrivacy:{confirmBeforeSend:true}}};

test('Send grants only the filtered turn. Old review settings cannot open a modal in a follow-up', {
  skip:!process.env.PIP_DRIVER || !process.env.PIP_CHROMIUM,
}, async()=>{
  const {chromium} = await import(process.env.PIP_DRIVER+'/index.mjs');
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  try {
    const page = await browser.newPage({viewport:{width:370,height:640},serviceWorkers:'block'});
    page.setDefaultTimeout(10000);
    const dialogs=[];
    page.on('dialog',d=>{dialogs.push(d.message());return d.dismiss();});
    await mountPip(page,seed);
    await page.evaluate(()=>{
      window.provider=({events,request})=>{
        const text=request.studyGeneration==='turn_intent'
          ? JSON.stringify({routingText:'What is evaporation?',explicitWrite:false,detailed:false,reminder:'none'})
          : 'Synthetic reply';
        events.onmessage({type:'text',text});
        events.onmessage({type:'done'});
      };
    });
    await send(page,'What is evaporation? test@example.com');
    await page.waitForFunction(()=>!assistant.busy);
    assert.deepEqual(dialogs,[]);
    const initial=await page.evaluate(()=>({requests,answer:assistant.active.messages.at(-1)?.text}));
    assert.equal(initial.answer,'Synthetic reply');
    assert.doesNotMatch(JSON.stringify(initial),/test@example/);
    await page.evaluate(()=>app.updatePreferences({pipMemoryEnabled:true,pipMemory:{general:'MEMORY_CANARY'}}));
    await page.waitForFunction(()=>app.preferences.pipMemoryEnabled);
    await page.evaluate(()=>assistant.updatePipPrivacy({memory:false}));
    await page.waitForFunction(()=>!assistant.pipPrivacy.memory);
    await send(page,'Can you send me the pending physics work?');
    await page.waitForFunction(()=>!assistant.busy);
    assert.equal(await page.getByRole('dialog',{name:'What Pip will send'}).count(),0);
    assert.deepEqual(dialogs,[]);
    const result=await page.evaluate(()=>({requests,answer:assistant.active.messages.at(-1)?.text}));
    assert.equal(result.answer,'Synthetic reply');
    assert.ok(result.requests.length>initial.requests.length);
    assert.doesNotMatch(JSON.stringify(result.requests),/MEMORY_CANARY/);
  } finally { await browser.close(); }
});
