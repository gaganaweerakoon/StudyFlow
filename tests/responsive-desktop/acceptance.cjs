// Run against a disposable, prepared offline build served on loopback.
// Real React windows with a test-only in-memory bridge. Native behavior needs Windows.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const url = process.env.STUDYFLOW_ORIGIN || 'http://127.0.0.1:4399/';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
const button = (p,name) => p.getByRole('button',{ name, exact:typeof name==='string' });
const shot = async (p,name) => {
  if (!process.env.SHOTS) return;
  await p.mouse.move(0,0);
  await p.evaluate(()=>document.fonts.ready);
  await p.waitForTimeout(250);
  await p.screenshot({path:process.env.SHOTS+'/'+name+'.png', omitBackground:true});
};
function sample(count,theme) {
  const subjects = ['Physics','Combined Maths','Chemistry'].map((name,i)=>({
    id:'s'+i, name, code:['PHY','MATH','CHEM'][i],color:['#478bed','#ab77ee','#19ae91'][i],units:[],chapters:[],
  }));
  const sessions = [
    [0,8,2,0,'Vectors'],[0,12,2,2,'Atomic structure'],[1,9,2.5,1,'Trigonometry'],
    [1,14,1.5,0,'Thermometry'],[2,7.5,2,2,'Bonding'],[2,11,1.5,1,'Relative velocity'],
    [3,8,2,1,'Binomial theorem'],[3,11.5,2,0,'Thermal physics'],[3,15.25,2,2,'Chemical kinetics'],
    [4,9,2,0,'Newton’s laws'],[4,12.25,2,1,'Quadratics'],[5,10,2.5,2,'Inorganic chemistry'],
    [6,8,1.5,1,'Past paper'],[6,12,2,0,'Simple harmonic motion'],[1,23,6,0,'Sleep'],
  ].map(([dayIndex,startHour,durationHours,i,title],n)=>({
    id:'block'+n,title,dayIndex,date:'2026-12-'+(14+dayIndex),subjectId:'s'+i,startHour,durationHours,
    status:n<7?'completed':'upcoming',blockType:title==='Sleep'?'sleep':'study',countsTowardStudy:title!=='Sleep',
  }));
  return {subjects,sessions,theme,accentColor:'#DC143C',density:'comfortable',
    tasks:Array.from({length:count},(_,i)=>({id:'task'+i,subjectId:'s'+(i%3),
      title:['Review heat transfer','Practise vector proofs'][i] || 'Practice set '+i,
      dueDate:'2026-12-19',dueLabel:'Saturday',estimatedMinutes:i%2?45:30,priority:'medium',status:'todo',subtasks:[]})),
    preferences:{name:'Student',pomodoroFocusMin:25,pomodoroBreakMin:5,focusAlwaysOnTop:true,breaksEnabled:true,
      reducedMotion:true,calendarZone:'UTC',desktopNotifications:false,autoStartBreaks:false},
    focusHistory:[],notes:[],goals:[],notifications:[],challenges:[],xpPoints:0};
}
async function bridge(p,data) {
  p.setDefaultTimeout(5000);
  p.on('pageerror', e=>console.error('Page error',e.message));
  await p.addInitScript(data=>{
    const callbacks=[], listeners={};
    window.isTauri=true;
    window.fire=(event,payload)=>{for(const id of listeners[event]||[])callbacks[id]({event,payload})};
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:(e,id)=>listeners[e]?.delete(id)};
    window.__TAURI_INTERNALS__={
      metadata:{currentWindow:{label:location.search?'focus-timer':'main'},currentWebview:{label:location.search?'focus-timer':'main'}},
      transformCallback:fn=>callbacks.push(fn)-1,unregisterCallback:()=>{},
      invoke:async(cmd,args={})=>{
        if(cmd==='plugin:event|listen'){(listeners[args.event]??=new Set()).add(args.handler);return args.handler;}
        if(cmd==='load_snapshot')return args.document==='workspace'?{data,revision:1}:null;
        if(cmd==='save_snapshot'){if(args.document==='workspace')window.latest=args.data;return args.revision+1;}
        if(cmd==='assistant_saved_providers')return [];
        if(cmd==='check_for_app_update')return {available:false,current_version:'2.0.2'};
        if(cmd.includes('focus_overlay'))return window.nativeCall(cmd,args);
        return null;
      }
    };
  },data);
}
async function main(browser) {
  let opened=0,closed=0,syncs=0,current,widget;
  const p=await browser.newPage({viewport:{width:1536,height:864},timezoneId:'UTC'});
  await bridge(p,sample(2,'light'));
  await p.exposeFunction('nativeCall',async(cmd,args)=>{
    if(cmd==='sync_focus_overlay_state'){
      current=args.payload;syncs++;
      if(widget)await widget.evaluate(x=>window.fire('focus-timer-state',x),current);
    }
    if(cmd==='open_focus_overlay')opened++;
    if(cmd==='close_focus_overlay'){
      closed++;
      current=null;
      if(widget)await widget.evaluate(()=>window.fire('focus-timer-state',null));
    }
  });
  await p.clock.setFixedTime(new Date('2026-12-17T10:48:00Z'));
  await p.goto(url);
  await button(p,/Study Planner/).click();
  const cal=p.locator('.planner-calendar');
  await cal.waitFor();
  const mode=m=>p.getByRole('tab',{name:new RegExp('^'+m+'$','i')}).click();
  await p.getByRole('tab',{selected:true}).press('ArrowLeft');
  assert.equal((await p.getByRole('tab',{selected:true}).textContent()).toLowerCase(),'day');
  await p.keyboard.press('ArrowRight');
  await shot(p,'01-week');
  const timeline = cal.locator('.overscroll-contain');
  const at = selector => p.locator(selector).evaluate(el=>el.getBoundingClientRect().top);
  const header = '.planner-calendar .sticky.top-0';
  const before = await at(header);
  const hour = await p.locator('[data-planner-cell="2026-12-17/15"]').boundingBox();
  const event = cal.locator('.planner-event').filter({has:button(p,/^Chemical kinetics,/)});
  const block = await event.boundingBox();
  assert.ok(Math.abs(block.y-hour.y-hour.height/4)<1);
  assert.equal(await button(cal,/^Sleep,/).count(),2);
  const line = await cal.getByText('10:48 AM',{exact:true}).boundingBox();
  const ten = await p.locator('[data-planner-cell="2026-12-17/10"]').boundingBox();
  assert.ok(Math.abs(line.y+line.height/2-ten.y-ten.height*.8)<1);
  await timeline.evaluate(x=>x.scrollTop+=150);
  assert.equal(await at(header),before);
  await button(cal,'Extend Chemical kinetics by 30 minutes').click();
  assert.ok((await event.boundingBox()).height > block.height);
  await p.locator('.planner-next button').first().click();
  await p.getByRole('region',{name:'Selected session details'}).waitFor();
  console.log('PASS sticky header, overnight continuation, quarter-hour event, now line, resize and Up Next');
  await p.reload();
  await button(p,/Study Planner/).click();
  await cal.waitFor();
  for(const [width,height] of [[1280,720],[1366,768],[1536,864],[1920,1080],[2560,1440],[3840,2160],[960,960],[640,520]]){
    await p.setViewportSize({width,height});
    for(const m of ['day','month','agenda','week']){
      await mode(m);
      assert.equal(await p.getByRole('tab',{selected:true}).count(),1);
      const bounds=await p.evaluate(()=>{
        const box=s=>document.querySelector(s).getBoundingClientRect();
        const bottom=box('.planner-calendar').bottom;
        return [innerHeight-bottom,box('.planner-rail').bottom, bottom,document.querySelector('main').scrollHeight-document.querySelector('main').clientHeight];
      });
      assert.ok(bounds[0]>=16 && bounds[0]<=20 && (!bounds[1]||bounds[1]===bounds[2]) && !bounds[3],JSON.stringify({width,m,bounds}));
    }
    if(width===960){
      await shot(p,'03-narrow');
      await button(p,'Study load and tasks').press('Enter');
      await p.locator('.planner-tasks').waitFor();
      await shot(p,'04-drawer');
      assert.ok(await button(p,'Close planning tools').evaluate(el=>el===document.activeElement));
      await p.keyboard.press('Escape');
      await p.locator('.planner-rail').waitFor({state:'hidden'});
      assert.ok(await button(p,'Study load and tasks').evaluate(el=>el===document.activeElement));
    }
  }
  await p.setViewportSize({width:1366,height:768});
  await button(p,'Collapse sidebar').click();
  await mode('day'); await shot(p,'02-day');
  await button(p,'Expand sidebar').click();
  await mode('week');
  await shot(p,'05-populated');
  await button(p,'Schedule Review heat transfer at a specific time').press('Enter');
  await p.getByRole('dialog',{name:'Schedule Block'}).waitFor();
  await p.keyboard.press('Escape');
  console.log('PASS all sizes, live resize, modes, navigation and drawer');
  for(const [i,scale] of [1,1.25,1.5,1.75].entries()){
    const q=await browser.newPage({viewport:{width:Math.round(1920/scale),height:Math.round(1080/scale)},deviceScaleFactor:scale,timezoneId:'UTC'});
    await bridge(q,sample(i===0?0:24,'dark'));
    await q.clock.setFixedTime(new Date('2026-12-17T10:48:00Z'));
    await q.goto(url); await button(q,/Study Planner/).click();
    await q.locator('.planner-calendar').waitFor();
    if(await button(q,'Study load and tasks').isVisible())await button(q,'Study load and tasks').click();
    if(i===0){await q.getByText('All caught up',{exact:true}).waitFor();assert.ok((await q.locator('.planner-tasks').boundingBox()).height < 145);
      await shot(q,'06-empty');}
    else {
      const tasks=q.locator('.planner-tasks [draggable=true]');
      assert.equal(await tasks.count(),24);
      assert.ok(await tasks.first().evaluate(x=>x.parentElement.scrollHeight>x.parentElement.clientHeight));
      if(i===1)await shot(q,'07-long');
    }
    await q.close();
  }
  console.log('PASS empty and scrolling task lists at simulated scales');
  await button(p,/Focus Timer/).first().click();
  await button(p,/Start Focus/).first().click();
  await p.waitForTimeout(350);
  assert.equal(opened,1);
  widget=await browser.newPage({viewport:{width:296,height:68},timezoneId:'UTC'});
  await bridge(widget,null);
  await widget.exposeFunction('nativeCall',async(cmd,args)=>{
    if(cmd==='get_focus_overlay_state')return current;
    if(cmd==='get_focus_overlay_prefs')return {expanded:false};
    if(cmd==='set_focus_overlay_expanded'){
      await widget.setViewportSize(args.expanded?{width:332,height:214}:{width:296,height:68});
      return args;
    }
    if(cmd==='dispatch_focus_overlay_command')await p.evaluate(x=>window.fire('focus-timer-command',x),{token:args.token,command:args.command});
  });
  await widget.clock.setFixedTime(new Date('2026-12-17T10:48:00Z'));
  await widget.goto(url+'?window=focus-timer');
  const display=widget.getByRole('timer');
  await display.waitFor();
  await shot(widget,'08-compact');
  await widget.evaluate(x=>window.fire('focus-timer-state',x),{...current,theme:'dark',dark:true});
  await shot(widget,'14-dark');
  await widget.evaluate(x=>window.fire('focus-timer-state',x),current);
  await p.clock.setFixedTime(new Date('2026-12-17T10:49:30Z'));
  await widget.clock.setFixedTime(new Date('2026-12-17T10:49:30Z'));
  await button(p,'Pause').click();
  await button(widget,'Resume').waitFor();
  await shot(widget,'09-paused');
  const frozen=await display.textContent();
  assert.equal(frozen,'23:30');
  await button(p,/Study Planner/).click();
  await cal.waitFor();
  await button(p,/Focus Timer/).first().click();
  const messages=syncs;
  await p.waitForTimeout(30100);
  assert.equal(await display.textContent(),frozen);assert.equal(closed,0);assert.equal(syncs,messages);
  await button(widget,'Resume').click();await button(p,'Pause').waitFor();
  await button(widget,'Pause').click();await button(p,'Resume').click();
  await button(widget,'Pause').waitFor();
  assert.equal(opened,1);
  for(let i=0;i<3;i++){
    await button(widget,'Expand timer details').click();
    await button(widget,'Finish session').waitFor();
    await shot(widget,'10-expanded');
    await button(widget,'Collapse timer details').click();
  }
  for(const key of ['Enter','Space']){
    await button(widget,'Expand timer details').press(key);
    const collapse=button(widget,'Collapse timer details');
    await collapse.waitFor();
    assert.ok(await collapse.evaluate(el=>document.activeElement===el));
    assert.ok(await widget.locator('.widget-actions button').evaluateAll(buttons=>buttons.every(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight;
    })));
    await collapse.press(key);
    await button(widget,'Expand timer details').waitFor();
  }
  await button(p,'Take a break without ending session').click();
  await button(p,'Start Break').click();
  await widget.getByText('Break',{exact:true}).waitFor();
  await shot(widget,'11-break');
  await button(widget,'Pause').click();
  await widget.getByText('Break paused').waitFor();
  assert.equal(closed,0);
  await button(widget,'Expand timer details').click();await button(widget,'End break').click();
  await button(p,'Resume').click();await button(widget,'Pause').waitFor();
  await button(widget,'Collapse timer details').click();
  const staleToken=current.token;
  await button(widget,'Hide floating timer without stopping').click();
  await display.waitFor({state:'hidden'});
  assert.equal(current,null);
  await button(p,'Show floating timer').waitFor();
  await button(p,'Pause').click();await button(p,'Resume').click();
  await p.waitForTimeout(300);
  assert.deepEqual([opened,closed],[1,1]);
  await button(p,'Show floating timer').click();await button(p,'Hide floating timer').waitFor();
  assert.deepEqual([opened,closed],[2,1]);
  assert.notEqual(current.token,staleToken);
  await p.evaluate(token=>window.fire('focus-timer-command',{token,command:'toggle'}),staleToken);
  await p.waitForTimeout(150);
  assert.equal(current.running,true);
  await button(widget,'Expand timer details').press('Enter');
  await button(widget,'Take a break').press('Space');
  await widget.getByText('Break',{exact:true}).waitFor();
  await button(widget,'End break').press('Enter');
  await button(widget,'Resume').press('Space');
  await button(widget,'Pause').waitFor();
  await button(widget,'Collapse timer details').press('Enter');
  await button(widget,'Expand timer details').waitFor();
  const later=new Date(current.phaseStartedAtMs+(current.phaseBaseSecondsLeft+504)*1000);
  await p.clock.setFixedTime(later);await widget.clock.setFixedTime(later);
  await widget.getByText('Overtime',{exact:true}).waitFor();
  assert.equal(await display.textContent(),'+08:24');
  await shot(widget,'12-overtime');
  await button(widget,'Expand timer details').click();await button(widget,'Finish session').click();
  await widget.getByText('Completed',{exact:true}).waitFor();await shot(widget,'13-completed');
  await button(p,'Rate focus 4 out of 5').click();await button(p,'Save & Start Break').click();
  await p.waitForFunction(()=>window.latest?.focusHistory.length===1);
  assert.equal(await p.evaluate(()=>window.latest.focusHistory.length),1);
  console.log('PASS two rendered windows, 30s pause, resume, break, hide, reopen, overtime and single completion');
}
module.exports={sample,bridge,button};
if(require.main===module)
(async()=>{
 const browser=await chromium.launch({args:['--no-sandbox'],executablePath:process.env.PIP_CHROMIUM});
 try {await main(browser);}
 catch(error){for(const c of browser.contexts())for(const page of c.pages())console.error((await page.locator('body').innerText()).slice(0,800));throw error;}
 finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1});
