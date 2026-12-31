// Actual AssistantChat and sign-in remount against a loopback-only synthetic desktop storage bridge.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const origin=process.env.ASSISTANT_REMOUNT_ORIGIN || 'http://127.0.0.1:4395';
const path='/tests/assistant-remount/';
const title0='Original retained chat', title1='Local rename awaiting storage', title2='Renamed again after remount';
const removed='Original removable chat';
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const actionsButton=(page,title)=>button(page,'Actions for '+title);
const read=(page,part)=>page.evaluate(part=>JSON.parse(localStorage.getItem('sf-remount-fixture-'+part)),part);
const observation=page=>page.evaluate(()=>window.fixtureAssistant.observe());
const signOut=async page=>{
  await button(page,'Simulate desktop sign-out').click();
  await page.getByText('Desktop account signed out',{exact:true}).waitFor();
};
const openHistory=async(page,title)=>{
  if(!await actionsButton(page,title).isVisible()) await button(page,'Toggle chat history').click();
  await actionsButton(page,title).waitFor();
};
const rename=async(page,old,title)=>{
  await actionsButton(page,old).click();
  await button(page,'Rename').click();
  await page.getByRole('textbox',{name:'Rename conversation',exact:true}).fill(title);
  await button(page,'Save name').click();
  await actionsButton(page,title).waitFor();
};
const deleteChat=async page=>{
  await actionsButton(page,removed).click();
  await button(page,'Delete').click();
  await button(page,'Delete').click();
  await actionsButton(page,removed).waitFor({state:'detached'});
};
const release=async(page,name)=>button(page,name).click();
const waitHeld=async page=>page.waitForFunction(()=>window.fixtureAssistant.observe().held);
const waitRevision=async(page,rev)=>page.waitForFunction(rev=>JSON.parse(localStorage.getItem('sf-remount-fixture-history')).revision===rev,rev);
async function pageFor(browser, storageState) {
  const ctx=await browser.newContext({ viewport:{width:1200,height:860}, serviceWorkers:'block', storageState });
  const page=await ctx.newPage();
  const blockedApiCalls=[];
  page.setDefaultTimeout(12_000);
  await page.route('**/*',route=>{
    const target=new URL(route.request().url());
    if(target.origin!==origin) return route.abort();
    if(target.pathname==='/api/study-assistant/status') return route.fulfill({json:{geminiConfigured:true}});
    if(target.pathname.startsWith('/api/')) {
      blockedApiCalls.push(target.pathname);
      return route.abort();
    }
    return route.fallback();
  });
  await page.goto(origin+path);
  return [ctx,page,blockedApiCalls];
}
async function main() {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  try {
    const [ctx,page,apiCalls]=await pageFor(browser);
    await openHistory(page,title0);
    const base=await read(page,'history');
    const usage0=await read(page,'usage');
    const workspace0=await read(page,'workspace');
    await button(page,'Hold next history write').click();
    await rename(page,title0,title1);
    await waitHeld(page);
    await deleteChat(page);
    await signOut(page);
    await button(page,'Simulate original account sign-in').click();

    if(process.env.CHECK_UNCHANGED_BASE==='1') {
      await openHistory(page,title0);
      assert.equal(await actionsButton(page,title1).count(),0);
      assert.equal(await actionsButton(page,removed).count(),1);
      assert.deepEqual(await read(page,'history'),base);
      assert.equal((await observation(page)).attempts.length,1);
      console.log('REPRO: real remounted Pip reverted to startup title and resurrected optimistically deleted chat while prior write was held.');
      await ctx.close();
      return;
    }
    await openHistory(page,title1);
    assert.equal(await actionsButton(page,removed).count(),0);
    assert.equal((await observation(page)).attempts.length,1);
    assert.deepEqual(await read(page,'history'),base,'UI projection is not durable evidence');
    await release(page,'Release successful acknowledgement');
    await waitRevision(page,base.revision+2);
    await rename(page,title1,title2);
    await waitRevision(page,base.revision+3);
    const saved=await read(page,'history');
    assert.deepEqual(saved.data.conversations.map(chat=>[chat.id,chat.title]),[['fixture-keep',title2]]);
    assert.deepEqual(saved.data.companion,base.data.companion);
    assert.deepEqual(await read(page,'usage'),usage0);
    const workspace1=await read(page,'workspace');
    for (const key of ['tasks','goals','notes','sessions','subjects']) {
      assert.deepEqual(workspace1.data[key],workspace0.data[key],`unrelated workspace ${key} retained`);
    }
    assert.equal(workspace1.data.preferences.major,'SYNTHETIC WORKSPACE CANARY');
    assert.deepEqual((await observation(page)).attempts.map(entry=>entry.data.conversations.map(chat=>chat.title)),
      [[title1,removed],[title1],[title2]],'no hydrate or stale extra history write');

    const [cold,reopened,coldCalls]=await pageFor(browser,await ctx.storageState());
    await openHistory(reopened,title2);
    assert.equal(await actionsButton(reopened,removed).count(),0);
    assert.deepEqual(await read(reopened,'history'),saved);
    assert.equal((await observation(reopened)).attempts.length,0);
    assert.deepEqual(apiCalls,[]);
    assert.deepEqual(coldCalls,[]);
    await cold.close();
    await ctx.close();

    const [failureContext,failure,failureCalls]=await pageFor(browser);
    await openHistory(failure,title0);
    const failureBase=await read(failure,'history');
    await button(failure,'Hold next history write').click();
    await rename(failure,title0,title1);
    await waitHeld(failure);
    await signOut(failure);
    await button(failure,'Simulate different account sign-in').click();
    const foreign=failure.getByText('This StudyFlow window was opened by a different account. Reopen StudyFlow to use this sign-in.',{exact:true});
    await foreign.waitFor();
    assert.equal(await button(failure,'Toggle chat history').count(),0);
    assert.doesNotMatch(await failure.locator('body').innerText(),/Original retained|Local rename awaiting/u);
    await release(failure,'Reject held write');
    await failure.waitForFunction(()=>!window.fixtureAssistant.observe().held);
    await foreign.waitFor();
    assert.deepEqual(await read(failure,'history'),failureBase,'failure and foreign sign-in do not write disk');
    await signOut(failure);
    await button(failure,'Simulate original account sign-in').click();
    await openHistory(failure,title1);
    const failureNotice=failure.getByText('Recent Pip conversations are not saved on this device. Your changes are still open in this window.',{exact:true});
    await failureNotice.waitFor();
    assert.equal((await observation(failure)).attempts.length,1,'retry is not automatic on sign-in');
    assert.deepEqual((await observation(failure)).committedConversations,failureBase.data.conversations);
    await rename(failure,title1,title2);
    await waitRevision(failure,failureBase.revision+1);
    await failureNotice.waitFor({state:'hidden'});
    assert.deepEqual((await read(failure,'history')).data.conversations.map(c=>c.title),[title2,removed]);
    assert.deepEqual((await observation(failure)).attempts.map(x=>x.revision),[failureBase.revision,failureBase.revision]);
    assert.deepEqual(failureCalls,[]);
    await failureContext.close();

    const [crossingContext,crossing,crossingCalls]=await pageFor(browser);
    await openHistory(crossing,title0);
    const crossingBase=await read(crossing,'history');
    await button(crossing,'Hold next history write').click();
    await button(crossing,'Queue independent Companion save').click();
    await waitHeld(crossing);
    await signOut(crossing);
    await button(crossing,'Simulate original account sign-in').click();
    await openHistory(crossing,title0);
    await rename(crossing,title0,title1);
    assert.deepEqual(await read(crossing,'history'),crossingBase);
    await release(crossing,'Release successful acknowledgement');
    await waitRevision(crossing,crossingBase.revision+2);
    const crossingAfter=await read(crossing,'history');
    assert.equal(crossingAfter.data.conversations[0].title,title1);
    assert.deepEqual(crossingAfter.data.companion.messages.map(m=>m.id),['companion-canary','independent-companion']);
    assert.deepEqual((await observation(crossing)).attempts.map(a=>a.data.companion.messages.map(m=>m.id)),
      [['companion-canary','independent-companion'],['companion-canary','independent-companion']]);
    const showCompanion=()=>crossing.getByRole('tab',{name:'Companion',exact:true}).click();
    await showCompanion();
    const staleWarning=crossing.getByText('Companion history changed. Copy any unsent draft, then restart StudyFlow to reload it.',{exact:true});
    const editor=crossing.getByRole('textbox',{name:'Message Pip Companion',exact:true});
    await staleWarning.waitFor();
    await editor.fill('Do not send this from the stale Companion view');
    const send=button(crossing,'Send Companion message');
    assert.equal(await send.isEnabled(),true,'exercise the real submit handler instead of relying on a disabled control');
    await send.click();
    await staleWarning.waitFor();
    assert.equal(await editor.inputValue(),'Do not send this from the stale Companion view');
    assert.deepEqual(crossingCalls,[],'no interpreter/chat request while stale');
    assert.deepEqual(await read(crossing,'history'),crossingAfter);
    assert.equal((await observation(crossing)).attempts.length,2);
    // Remounting under the same account adopts the actual saved independent thread.
    await signOut(crossing);
    await button(crossing,'Simulate original account sign-in').click();
    await showCompanion();
    await crossing.getByText('Independently acknowledged Companion entry',{exact:true}).waitFor();
    await staleWarning.waitFor({state:'hidden'});
    assert.deepEqual(await read(crossing,'history'),crossingAfter);
    assert.deepEqual(crossingCalls,[]);
    await crossingContext.close();

    console.log('PASS actual mounted desktop Pip rename/delete, held ACK remount, fresh reopen, failed ACK recovery, different-account exclusion and newer independent Companion commit preserved.');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
