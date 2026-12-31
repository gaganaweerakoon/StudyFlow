import assert from 'node:assert/strict';
import test from 'node:test';
import {mountPip,send} from './mount.mjs';

const seed = {subjects:[], tasks:[], notes:[], goals:[], sessions:[], focusHistory:[],
  decks:[], quizzes:[], flashcards:[], preferences:{name:'Synthetic'}};

test('Send grants only the filtered turn. Settings opts into review and Escape restores the question', {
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
    await page.evaluate(()=>assistant.setSettingsRequested(true));
    await page.getByRole('switch',{name:'Review before sending',exact:true}).click();
    await page.waitForFunction(()=>assistant.pipPrivacy.confirmBeforeSend);
    await page.evaluate(()=>assistant.setSettingsRequested(false));
    await send(page,'Second question');
    const dialog=page.getByRole('dialog',{name:'What Pip will send'});
    await dialog.waitFor();
    assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await dialog.getByRole('checkbox',{name:'Include Persistent memory'}).uncheck();
    assert.equal(await dialog.getByRole('checkbox',{name:'Include Recent chat'}).isDisabled(),true);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!assistant.busy);
    assert.deepEqual(await page.evaluate(()=>[assistant.draft,requests.length,stages.length]),
      ['Second question',initial.requests.length,initial.requests.length]);
  } finally { await browser.close(); }
});
