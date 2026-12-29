// Prepared app on loopback. WebView state is simulated, the controls are real.
const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const {bridge, button, sample} = require('./acceptance.cjs');
const url = process.env.STUDYFLOW_ORIGIN || 'http://127.0.0.1:4399/';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
const epoch = Date.parse('2026-12-17T10:48:00Z');
const initial = {
  token:'one', phase:'focus', mode:'Countdown', running:true, elapsedSeconds:114,
  secondsLeft:5286, totalSeconds:5400, phaseStartedAtMs:epoch,
  subjectName:'Physics', taskTitle:'Review', theme:'midnight', dark:true,
  accentColor:'#dc143c', reducedMotion:true, cycles:0,
};
async function read(timer, expected) {
  await timer.getByText(expected, {exact:true}).first().waitFor();
  assert.equal(await timer.textContent(), expected);
  assert.ok(await timer.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
}
async function capture(p, name) {
  if (!process.env.SHOTS) return;
  await p.mouse.move(0,0);
  await p.evaluate(()=>document.fonts.ready);
  await p.screenshot({path:process.env.SHOTS+'/'+name+'.png',omitBackground:true});
}
async function surfaceColor(panel, expectedOpacity) {
  // The timer clock is paused. Wait for the real CSS transition to settle.
  await panel.evaluate(async el => {
    getComputedStyle(el).opacity;
    await Promise.all(el.getAnimations().filter(a=>a.transitionProperty==='opacity').map(a=>a.finished));
  });
  assert.equal(await panel.evaluate(el=>Number(getComputedStyle(el).opacity)),expectedOpacity);
  return panel.evaluate(el=>{
    const context=document.createElement('canvas').getContext('2d');
    const css=getComputedStyle(el);
    const rgba=color=>{
      context.clearRect(0,0,1,1);
      context.fillStyle=color;
      context.fillRect(0,0,1,1);
      return [...context.getImageData(0,0,1,1).data];
    };
    return {actual:rgba(css.backgroundColor), theme:rgba(css.getPropertyValue('--bg-elevated').trim())};
  });
}
async function checkHover(p,panel) {
  await p.mouse.move(0,0);
  const idle=await surfaceColor(panel,.25);
  assert.deepEqual(idle.actual,idle.theme);
  await panel.hover();
  const hovered=await surfaceColor(panel,1);
  assert.deepEqual(hovered.actual,hovered.theme);
  if (process.env.SHOTS && await panel.evaluate(el=>el.classList.contains('focus-widget'))) {
    await p.screenshot({path:process.env.SHOTS+'/hover.png',omitBackground:true});
  }
  await p.mouse.move(0,0);
  assert.deepEqual((await surfaceColor(panel,.25)).actual,idle.actual);
}
async function widget(browser) {
  const p=await browser.newPage({viewport:{width:296,height:68},deviceScaleFactor:2});
  await bridge(p,null);
  const commands=[];
  await p.exposeFunction('nativeCall', async(cmd,args)=>{
    if (cmd==='get_focus_overlay_state') return initial;
    if (cmd==='get_focus_overlay_prefs') return {expanded:false};
    if (cmd==='dispatch_focus_overlay_command') commands.push(args);
    if (cmd==='set_focus_overlay_expanded') {
      await p.setViewportSize(args.expanded?{width:332,height:214}:{width:296,height:68});
      return args;
    }
  });
  await p.clock.install({time:new Date(epoch-1000)});
  await p.clock.pauseAt(epoch);
  await p.goto(url+'?window=focus-timer');
  const send=patch=>p.evaluate(data=>window.fire('focus-timer-state',data),{...initial,...patch});
  const timer=p.getByRole('timer');
  await read(timer,'01:28:06');
  await capture(p,'remaining');
  await checkHover(p,p.locator('.focus-widget'));
  assert.equal(await timer.evaluate(el=>!!el.closest('[data-tauri-drag-region]')),false);
  await button(p,'Show elapsed time').click();
  await read(timer,'01:54');
  await capture(p,'elapsed');
  await p.clock.fastForward(3000);
  await read(timer,'01:57');
  await send({running:false,elapsedSeconds:117,secondsLeft:5283});
  await button(p,'Resume').waitFor();
  await p.clock.fastForward(10000);
  await read(timer,'01:57');
  await button(p,'Show time remaining').click();
  await read(timer,'01:28:03');
  await button(p,'Show elapsed time').press('Enter');
  const focused=await surfaceColor(p.locator('.focus-widget'),1);
  assert.deepEqual(focused.actual,focused.theme);
  await button(p,'Expand timer details').click();
  await button(p,'Collapse timer details').waitFor();
  await read(timer,'01:57');
  await button(p,'Show time remaining').press('Space');
  await read(timer,'01:28:03');
  await send({phase:'break',running:false,secondsLeft:250,totalSeconds:300});
  await read(timer,'04:10');
  await button(p,'Show elapsed time').click();
  await read(timer,'00:50');
  await send({running:false,elapsedSeconds:5405,secondsLeft:0});
  await read(timer,'+00:05');
  await button(p,'Show elapsed time').click();
  await read(timer,'01:30:05');
  await send({token:'two',running:false});
  await read(timer,'01:28:06');
  await send({token:'three',mode:'Stopwatch',running:false});
  assert.equal(await timer.textContent(),'01:54');
  assert.equal(await timer.getByRole('button').count(),0);
  assert.deepEqual(commands,[]);
  await p.close();
  console.log('PASS compact widget, hover and leave, live toggle, paused click, keyboard, expand, break, overtime, new run and stopwatch without timer commands');
}
async function mini(browser) {
  const p=await browser.newPage({viewport:{width:1366,height:768}});
  const data=sample(0,'light');
  data.sessions=[];
  data.preferences.focusAlwaysOnTop=false;
  await bridge(p,data);
  await p.exposeFunction('nativeCall',()=>null);
  await p.clock.setFixedTime(new Date(epoch));
  await p.goto(url);
  await button(p,/Focus Timer/).first().click();
  await button(p,/^Start focus$/i).first().click();
  await p.clock.setFixedTime(new Date(epoch+42000));
  await button(p,'Pause').click();
  await button(p,/Study Planner/).click();
  const panel=p.getByRole('region',{name:'Floating Focus Mini-Timer'});
  const timer=panel.getByRole('timer');
  await read(timer,'24:18');
  await checkHover(p,panel);
  await timer.click();
  await read(timer,'00:42');
  await button(panel,'Expand mini timer').click();
  await read(timer,'00:42');
  await button(panel,'Show time remaining').press('Enter');
  await read(timer,'24:18');
  assert.ok(await button(panel,'Resume timer').isVisible());
  await p.close();
  console.log('PASS in-app mini-timer hover and leave, remains paused through toggle and expand');
}
(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox'],executablePath:process.env.PIP_CHROMIUM});
  try {await widget(browser);await mini(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
