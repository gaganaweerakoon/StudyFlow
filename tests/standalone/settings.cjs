// Exercise the packaged Android frontend on loopback with an isolated browser profile.
const {chromium}=require(process.env.PIP_DRIVER||'playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:340,height:660}});
  page.setDefaultTimeout(4000);
  const url=process.env.PHONE_URL||'http://127.0.0.1:4176/';
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
  await page.goto(url);
  const open=async()=>{
    await page.getByRole('navigation').getByRole('button',{name:'More'}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Settings'}).click();
  };
  const field=name=>page.getByLabel(new RegExp('^'+name));
  const section=name=>field('Settings section').selectOption({label:name});
  const changes=[
   ['General', [['Display name','සිංහල'],['Stronger text contrast',true],['Reduce motion',true]]],
   ['Appearance', [['Layout density','Comfortable'],['Text size','1.1'],['Panel corners','Straight'],['Interface font','Lora']]],
   ['Notifications',[['Break length','15'],['Sunday evening analytics reminder',true],['Sound alerts and focus chimes',false]]],
   ['Pip',[['Reply tone','Formal and precise'],['Daily recap at 20:30',true],['Mute all local check-ins',true],['Fallback response language','Sinhala'],['Pip timezone','Asia/Colombo'],['Max output tokens per reply','0']]],
  ];
  for(const write of [true,false]){
   await open();
   for(const [name,fields] of changes){
    await section(name);
    if(name==='Pip'){
     await page.getByText('API Usage & Rate Limits',{exact:true}).click();
     await page.getByText('View usage',{exact:true}).click();
     await page.getByText(/Input tokens \/ min/).waitFor();
    }
    for(const [label,value] of fields){
     const el=field(label);
     if(typeof value==='boolean'){
      if(write)await el.setChecked(value);
      assert.equal(await el.isChecked(),value,label);
     }else{
      if(write)await (label==='Display name'?el.fill(value):el.selectOption(value));
      assert.equal(await el.inputValue(),value,label);
     }
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow');
   }
   if(write){await page.waitForTimeout(900);await page.reload()}
  }
  await section('Appearance');
  await field('Accent color').fill('#ffffaa');
  await page.getByRole('navigation').getByText('Tasks').click();
  const add=page.getByRole('button',{name:'Add task'});
  assert.equal(await add.evaluate(el=>getComputedStyle(el).color),'rgb(0, 0, 0)');
  await add.click();
  await field('Task name').focus();
  await page.keyboard.press('Escape');
  assert.ok(await field('Task name').isVisible(), 'Escape dismissed the whole editor');
  await page.getByRole('button',{name:'Back'}).click();
  await open();
  await section('Data & Backup');
  await page.getByText('Back up now',{exact:true}).click();
  await page.getByText(/^Restore backup \([1-9]/).click();
  await page.locator('details[open] button').first().click();
  const review=page.getByRole('region',{name:'Review backup'});
  await review.waitFor();
  assert.ok(await review.evaluate(el=>el===document.activeElement && el.getBoundingClientRect().top<innerHeight));
  await review.getByText('Cancel',{exact:true}).click();
  assert.ok(!await review.isVisible());
  console.log('16 Settings controls persisted across reload at 340px including Sinhala, Comfortable, quiet reminders and Pip usage preferences.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
