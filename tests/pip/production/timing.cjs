// Warm reload, one synthetic task, isolated Chromium. Includes locator and input overhead.
module.exports=async ({page,click,assert})=>{
  const samples=[];
  const input=page.locator('.pip-input textarea').first();
  for(let i=0;i<20;i++){
    await page.evaluate(()=>localStorage.removeItem('assistant_history'));
    const started=performance.now();
    await page.reload();
    await click('AI Assistant');
    await input.waitFor();
    const ready=performance.now();
    await input.fill('/tasks open');
    const result=page.getByText(/Tasks · open · 1/);
    const count=await result.count();
    const send=performance.now();
    await input.press('Enter');
    await result.nth(count).waitFor({timeout:5000});
    const end=performance.now();
    const heap=await page.evaluate(()=>performance.memory?.usedJSHeapSize);
    samples.push({reloadMs:Math.round(ready-started),localReplyMs:Math.round(end-send),heap});
  }
  assert.equal(await page.evaluate(()=>window.calls?.length??0),0);
  for(const key of Object.keys(samples[0])){
    const values=samples.map(r=>r[key]).sort((a,b)=>a-b);
    console.log(JSON.stringify({key,p50:values[9],p95:values[18],values}));
  }
};
