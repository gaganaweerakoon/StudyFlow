import assert from 'node:assert/strict';
import test from 'node:test';
import {mountPip,send} from './mount.mjs';

const image = {mime:'image/png',detail:'standard',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
const shot = {id:'shot',name:'Screenshot.png',sizeBytes:68,sizeLabel:'68 bytes',kind:'image',mime:image.mime,image};

test('Image-only review, duplicate send, projection and attachment revocation for #152',{
  skip:!process.env.PIP_DRIVER||!process.env.PIP_CHROMIUM,
},async()=>{
  const {chromium}=await import(process.env.PIP_DRIVER+'/index.mjs');
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  const page=await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  try {
    await mountPip(page,{subjects:[],tasks:[],notes:[],goals:[],sessions:[],focusHistory:[],
      decks:[],quizzes:[],flashcards:[],preferences:{name:'Synthetic',pipPrivacy:{confirmBeforeSend:true}}});
    const review=page.getByRole('dialog',{name:'What Pip will send'});
    const allow=review.getByRole('button',{name:'Send to Gemini'});
    const finish=()=>page.waitForFunction(()=>!assistant.busy);
    const attach=async()=>{
      await page.evaluate(item=>assistant.addAttachment(item),shot);
      await page.waitForFunction(()=>assistant.attachments.length===1);
    };
    const submit=()=>page.getByRole('button',{name:'Send message'}).click();
    await attach();
    await submit();
    assert.match(await review.textContent(),/Image only/);
    await review.getByLabel('Include Attachments').uncheck();
    assert.equal(await allow.isDisabled(),true);
    await review.getByRole('button',{name:'Cancel'}).click();
    await finish();
    assert.deepEqual(await page.evaluate(()=>[requests.length,stages.length,assistant.attachments.length]),[0,0,1]);
    await page.evaluate(()=>{void assistant.send();void assistant.send();});
    await allow.click();
    await finish();
    const result=await page.evaluate(()=>({requests,stages,visible:assistant.windowMessages}));
    assert.equal(result.requests.length,1);
    assert.deepEqual(result.stages,result.requests);
    const [request]=result.requests;
    assert.deepEqual(request.image,image);
    assert.deepEqual([request.prompt,request.context,request.history,request.allowedTools,request.workspaceActions],['','',[],[],false]);
    for(const key of ['documents','clientContext','studyGeneration']) assert.equal(request[key],undefined);
    assert.deepEqual(result.visible,[]);
    await send(page,'What is evaporation?');
    await allow.click();
    await finish();
    const projection=await page.evaluate(()=>assistant.windowMessages);
    assert.deepEqual(projection.map(m=>m.text),['What is evaporation?','Synthetic reply']);
    assert.ok(projection.every(m=>Object.keys(m).sort().join(',')==='id,role,text'));
    await attach();
    await submit();
    await page.evaluate(()=>assistant.updatePipPrivacy({files:false}));
    await finish();
    assert.deepEqual(await page.evaluate(()=>[requests.length,stages.length,assistant.attachments.length,
      assistant.previousAttachments.length,assistant.failedAttempts.length,assistant.windowMessages]),[2,2,0,0,0,[]]);
  } finally {await browser.close();}
});
