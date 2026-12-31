// Real Pip and its browser transport against the existing disposable scope fixture.
// Start Vite on loopback and set PIP_SCOPE_URL / PIP_DRIVER to run standalone.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');

const fixtureURL = process.env.PIP_SCOPE_URL || 'http://127.0.0.1:4173/tests/pip/scope-fixture.html';
const origin = new URL(fixtureURL).origin;
const DAY = '2028-02-29';
const YESTERDAY = '2028-02-28';
const TOMORROW = '2028-03-01';
const PHYS = 'qa-phys';
const MATH = 'qa-math';
const GHOST = 'qa-removed';
const twin = 'Shared synthetic item';
const reply = 'Synthetic ordinary answer.';
const task = (id, title, subjectId, dueDate) => ({ id, title, subjectId, dueDate, dueLabel: dueDate,
  status: 'todo', priority: 'high', estimatedMinutes: 45, description: '', subtasks: [] });
const session = (id, title, subjectId, date, startHour, durationHours) => ({
  id, title, subjectId, date, dayIndex: 1, startHour, durationHours, blockType: 'study', status: 'upcoming',
});
const seed = { theme:'dark', density:'comfortable', accentColor:'#818cf8', dashboardWidgets:[],
  subjects: [
    { id: PHYS, name: 'Physics', code: 'PHY', color: '#2563eb', units:[{id:'qa-phys-unit',title:'Mechanics'}], chapters:[] },
    { id: MATH, name: 'Maths', code: 'MAT', color: '#2599eb', units:[], chapters:[] },
  ],
  tasks: [
    task('qa-task-p',twin,PHYS,YESTERDAY),
    task('qa-task-m',twin,MATH,DAY),
    task('qa-task-removed','Deleted-subject task canary',GHOST,DAY),
    task('qa-task-unassigned','Unassigned task canary','',DAY),
  ],
  sessions: [
    session('qa-session-p',twin,PHYS,DAY,11,2),
    session('qa-session-m',twin,MATH,DAY,15,3),
    session('qa-session-overnight','Foreign overnight canary',MATH,YESTERDAY,23,10),
    session('qa-session-removed','Deleted-subject calendar canary',GHOST,DAY,13,2),
    session('qa-session-unassigned','Unassigned calendar canary','',DAY,18,2),
    session('qa-session-p-later','Physics follow-on',PHYS,TOMORROW,9,1),
  ],
  goals:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],xpPoints:0,
  folders:[],challenges:[],notifications:[],
};

function sections(body) {
  const result = new Map();
  let current;
  for (const line of body.trim().split('\n')) {
    if (/^[\w ]+:$/u.test(line)) {
      current = line.slice(0, -1);
      result.set(current, []);
    } else if (line && current) result.get(current).push(JSON.parse(line));
  }
  return result;
}

async function mount(browser, { delayedStatus = false } = {}) {
  const context = await browser.newContext({ timezoneId:'UTC', serviceWorkers:'block', viewport:{width:1280,height:900} });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  await page.addInitScript(({value}) => {
    const key = 'scope_disposable';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
    // Switch disposable fixture state before AppProvider loads; don't simulate an app write.
    const archived = new URL(location.href).searchParams.get('archive') === '1';
    const snapshot = JSON.parse(localStorage.getItem(key));
    if (Boolean(snapshot.subjects.find(row => row.id === 'qa-phys').archived) !== archived) {
      snapshot.subjects = snapshot.subjects.map(row => row.id === 'qa-phys' ? {...row,archived} : row);
      localStorage.setItem(key, JSON.stringify(snapshot));
    }
    const before = Storage.prototype.setItem;
    window.__projectionWorkspaceWrites = 0;
    Storage.prototype.setItem = function(name, data) {
      if (this === localStorage && name === key) window.__projectionWorkspaceWrites++;
      return before.call(this,name,data);
    };
  }, {value:seed});
  await page.clock.setFixedTime(new Date(DAY+'T08:00:00Z'));
  const normal = [], classifier = [], faults = [];
  let statusCalls = 0;
  const reachedStatus = Promise.withResolvers();
  const releaseStatus = Promise.withResolvers();
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.fallback() : route.abort());
  await page.route('**/api/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/study-assistant/status') {
      if (delayedStatus && ++statusCalls === 1) return route.fulfill({json:{geminiConfigured:false}});
      if (delayedStatus && statusCalls === 2) {
        reachedStatus.resolve();
        return releaseStatus.promise.then(() => route.fulfill({json:{geminiConfigured:true}}));
      }
      return route.fulfill({json:{geminiConfigured:true}});
    }
    if (pathname !== '/api/study-assistant/chat') { faults.push(pathname); return route.abort(); }
    const req = route.request().postDataJSON();
    let text = reply;
    if (req.studyGeneration === 'turn_intent') {
      classifier.push(req);
      text = JSON.stringify({routingText:req.prompt,explicitWrite:false,detailed:false,reminder:'none'});
    } else if (req.prompt.startsWith('Write a crisp 3 to 6 word title')) {
      text = req.prompt.includes('Start separate conversation') ? 'Separate fixture chat' : 'Physics fixture chat';
    } else if (req.prompt.startsWith('Generate 2 or 3 concise')) {
      text = '[]';
    } else if (req.studyGeneration) {
      faults.push(req.studyGeneration); return route.abort();
    } else normal.push(req);
    return route.fulfill({contentType:'application/x-ndjson',
      body: [JSON.stringify({type:'text',text}),JSON.stringify({type:'done'})].join('\n')+'\n'});
  });
  const box = page.getByRole('textbox',{name:'Message Pip'});
  const send = page.getByRole('button',{name:'Send message',exact:true});
  const articles = page.locator('article');
  const waitReady = async () => {
    await (delayedStatus
      ? page.getByRole('button', { name: 'Set up online replies' })
      : page.getByRole('combobox', { name: 'Select chat model' })).waitFor({state:'attached'});
    await box.waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const raw = () => page.evaluate(() => ({ data:localStorage.getItem('scope_disposable'), writes:window.__projectionWorkspaceWrites }));
  const issue = async (prompt, prepare) => {
    const before = normal.length;
    const old = await articles.count();
    await box.fill(prompt);
    await prepare?.();
    await send.click();
    await articles.nth(old+1).getByText(reply,{exact:true}).waitFor({timeout:4500}).catch(async error => {
      throw new Error((await page.locator(".pip-notice").allTextContents()).join(" | ") + " / calls " + classifier.length + "," + normal.length, {cause:error});
    });
    assert.equal(normal.length,before+1);
    assert.deepEqual(normal.at(-1).allowedTools,[]);
    assert.equal(normal.at(-1).workspaceActions,false);
    assert.equal(normal.at(-1).provider,'gemini');
    return normal.at(-1);
  };
  const blocked = async (prompt, notice) => {
    const before = normal.length;
    const old = await articles.count();
    const previousPrompts = await page.locator('article.pip-user').allTextContents();
    await box.fill(prompt);
    await send.click();
    await page.locator('.pip-notice').filter({hasText:notice}).waitFor();
    assert.equal(normal.length,before);
    assert.equal(await box.inputValue(),prompt);
    assert.equal(await articles.count(),old);
    assert.deepEqual(await page.locator('article.pip-user').allTextContents(),previousPrompts);
  };
  await page.goto(fixtureURL);
  await waitReady();
  const chooseChat = async title => {
    const history = page.getByRole('button',{name:'Toggle chat history',exact:true});
    if (await history.getAttribute('aria-expanded') === 'false') await history.click();
    const row = page.getByRole('button').filter({has: page.getByText(title,{exact:true})});
    await row.click();
    assert.equal(await row.getAttribute('aria-current'),'true');
  };
  return {
    context,page,box,send,issue,blocked,raw,waitReady,chooseChat,normal,classifier,faults,
    waitForPendingStatus: () => reachedStatus.promise,
    resolvePendingStatus: releaseStatus.resolve,
  };
}

const overview = 'Give me a task and calendar overview for today';
function assertPhysics(req, includesAvailability = false) {
  assert.match(req.clientContext,/Focused syllabus scope: Physics[.]/u);
  const projected = sections(req.context);
  assert.deepEqual(projected.get('Tasks').map(row=>row.id),['qa-task-p']);
  assert.deepEqual(new Set(projected.get('Calendar').map(row=>row.id)),new Set(['qa-session-p','qa-session-p-later']));
  const summary = projected.get('Workspace Overview')[0];
  assert.equal(summary.todayPlannedHours,2);
  assert.equal(summary.openTasksCount,1);
  assert.equal(summary.overdueTasksCount,1);
  assert.equal(Object.hasOwn(summary,'openSlotsToday'),false);
  assert.equal(projected.has('Open Slots'),false);
  assert.equal(projected.has('Available time across calendars'),includesAvailability);
  assert.deepEqual(projected.get('Subjects').map(row=>[row.id,row.pendingTasks]),[[PHYS,1]]);
  assert.doesNotMatch(req.context+'\n'+req.clientContext,/qa-math|qa-task-m|qa-task-removed|qa-session-m|qa-session-overnight|qa-session-removed|qa-\w+-unassigned|canary|Maths/u);
}

async function checkStatusRace(browser, scoped) {
  const f = await mount(browser, { delayedStatus: true });
  try {
    const articles = f.page.locator('article');
    if (scoped) {
      // Establish a real remembered subject without a Gemini request.
      await f.box.fill('/tasks @Physics');
      await f.send.click();
      await articles.nth(1).getByText(twin, { exact:true }).waitFor();
    }
    const priorArticles = await articles.count();
    const before = await f.raw();
    await f.box.fill(overview);
    await f.send.click();
    // Observe the real send path's second status call and hold it while UI scope changes.
    let timeout;
    try {
      await Promise.race([
        f.waitForPendingStatus(),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('Second status request did not start')),4000); }),
      ]);
    } finally { clearTimeout(timeout); }
    assert.deepEqual(f.normal,[]);
    assert.deepEqual(f.classifier,[]);
    if (scoped) {
      await f.page.getByRole('button',{name:'Context and privacy controls'}).click();
      await f.page.getByRole('button',{name:'Clear conversation scope',exact:true}).click();
    } else {
      // A request captured without a subject can still have workspace access changed
      // during status; don't send the captured broad workspace payload.
      await f.page.getByRole('button',{name:'Chat options',exact:true}).click();
      const workspace = f.page.getByRole('button',{name:'Workspace access',exact:true});
      await workspace.click();
      assert.equal(await workspace.getAttribute('aria-pressed'),'false');
    }
    f.resolvePendingStatus();
    await f.page.locator('.pip-notice').filter({hasText:/workspace context changed while Pip was preparing this request/u}).waitFor();
    assert.deepEqual(f.normal,[]);
    assert.equal(await articles.count(),priorArticles);
    assert.equal(await f.box.inputValue(),overview);
    assert.deepEqual(await f.raw(),before);
    assert.deepEqual(f.faults,[]);
    assert.ok(f.classifier.every(req=>req.context==='' && req.history.length===0 && !req.workspaceActions));
    if (scoped) {
      const retry = await f.issue(overview);
      assert.doesNotMatch(retry.clientContext,/Focused syllabus scope:/u);
      assert.ok(sections(retry.context).get('Tasks').some(row=>row.id==='qa-task-m'));
    }
  } finally {
    f.resolvePendingStatus();
    await f.context.close();
  }
}

async function main() {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  try {
    const f = await mount(browser);
    const before = await f.raw();
    assertPhysics(await f.issue(overview+' @Physics'));
    assertPhysics(await f.issue(overview+' with the same scope'));

    const availability = await f.issue(overview+' and find free time');
    const availabilitySections = sections(availability.context);
    const slots = availabilitySections.get('Available time across calendars');
    assert.ok(slots.length > 0);
    assert.deepEqual(slots[0],{date:DAY,startHour:9,endHour:11,label:'9:00 AM–11:00 AM'});
    assert.equal(slots.some(slot=>slot.startHour<18 && slot.endHour>15),false,
      'a private foreign busy block constrains the gap without appearing as a calendar row');
    assert.equal(availabilitySections.has('Open Slots'),false);
    assertPhysics(availability, true);

    const scopeButton = label => f.page.getByRole('button',{name:label,exact:true});
    const showContext = async () => {
      const trigger = scopeButton('Context and privacy controls');
      if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
    };
    await showContext();
    await scopeButton('Skip conversation scope for this message').click();
    const skipped = await f.issue(overview+' for the skipped turn');
    assert.doesNotMatch(skipped.clientContext,/Focused syllabus scope:/u);
    assert.ok(sections(skipped.context).get('Tasks').some(row=>row.id==='qa-task-m'));
    assertPhysics(await f.issue(overview+' after Skip'));
    const calendarOnly = await f.issue(overview+' with Tasks dismissed', async () => {
      await showContext();
      await scopeButton('Remove #tasks from this request').click();
    });
    const calendarOnlySections = sections(calendarOnly.context);
    assert.equal(calendarOnlySections.has('Tasks'),false);
    assert.doesNotMatch(calendarOnly.context,/openTasksCount|overdueTasksCount|pendingTasks|qa-task-/u);
    assert.ok(calendarOnlySections.get('Calendar').every(row=>row.subjectId===PHYS));
    const noAvailability = await f.issue(overview+". Don't show free time.");
    assertPhysics(noAvailability);

    await scopeButton('New chat').click();
    const independent = await f.issue('Start separate conversation. '+overview);
    assert.doesNotMatch(independent.clientContext,/Focused syllabus scope:/u);
    assert.deepEqual(independent.history,[]);
    assert.ok(sections(independent.context).get('Calendar').some(row=>row.id==='qa-session-m'));
    // Ensure the latest chat has an independent scope, not a shared subject.
    const maths = await f.issue(overview+' @Maths');
    assert.match(maths.clientContext,/Focused syllabus scope: Maths[.]/u);
    assert.deepEqual(sections(maths.context).get('Tasks').map(row=>row.id),['qa-task-m']);

    await f.chooseChat('Physics fixture chat');
    assertPhysics(await f.issue(overview+' upon return'));
    assert.deepEqual(await f.raw(),before);
    await f.page.reload();
    await f.waitReady();
    await f.chooseChat('Physics fixture chat');
    assertPhysics(await f.issue(overview+' after reopen'));

    const invalid = /Choose one current subject with @ before sending task or calendar context/u;
    await f.blocked(overview+' @{qa-removed}',invalid);
    await f.blocked(overview+' @UnknownSubject',invalid);
    await f.blocked(overview+' @Physics @Maths',invalid);
    await f.blocked(overview+' @Physics @Mechanics',/Task and calendar context support subject filters only/u);
    assert.deepEqual(await f.raw(),before);
    await f.page.goto(fixtureURL+'?archive=1');
    await f.waitReady();
    await f.chooseChat('Physics fixture chat');
    const archivedBefore = await f.raw();
    await f.blocked(overview+' with the archived remembered scope',/conversation scope is no longer available/u);
    assert.deepEqual(await f.raw(),archivedBefore);

    await f.page.goto(fixtureURL);
    await f.waitReady();
    await f.chooseChat('Physics fixture chat');
    const unarchivedBefore = await f.raw();
    assert.equal(unarchivedBefore.writes,0);
    await showContext();
    await scopeButton('Clear conversation scope').click();
    const cleared = await f.issue(overview+' after Clear');
    assert.doesNotMatch(cleared.clientContext,/Focused syllabus scope:/u);
    assert.ok(sections(cleared.context).get('Tasks').some(row=>row.id==='qa-task-m'));
    assert.deepEqual(await f.raw(),unarchivedBefore);
    await f.page.reload();
    await f.waitReady();
    await f.chooseChat('Physics fixture chat');
    const afterReopen = await f.issue(overview+' after Clear and reopen');
    assert.doesNotMatch(afterReopen.clientContext,/Focused syllabus scope:/u);
    assert.ok(sections(afterReopen.context).get('Tasks').some(row=>row.id==='qa-task-m'));
    assert.deepEqual(JSON.parse((await f.raw()).data),JSON.parse(unarchivedBefore.data));
    assert.equal((await f.raw()).writes,0);
    assert.ok(f.classifier.length >= f.normal.length);
    for (const req of f.classifier) {
      assert.equal(req.context,'');
      assert.deepEqual(req.history,[]);
      assert.equal(req.workspaceActions,false);
      assert.deepEqual(req.allowedTools,[]);
    }
    assert.deepEqual(f.faults,[]);
    assert.equal(before.writes,0);
    await f.context.close();
    await checkStatusRace(browser, true);
    await checkStatusRace(browser, false);
    console.log('PASS: delayed Gemini status cannot publish captured scoped or unscoped task/calendar context after scope changes.');
    console.log('PASS: actual Pip Gemini request projects Tasks/Calendar rows and totals, preserves explicit anonymous availability, and verifies Skip/Clear, isolated chats, reopen, stale/ambiguous scope and no workspace writes.');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
