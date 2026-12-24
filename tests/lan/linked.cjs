// Run with Vite at 127.0.0.1:4174 on a disposable combination of the exact branch tips.
// Real React editors, SQLite, IndexedDB and packet engines. Synthetic IPC and radio.
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const origin = process.env.LAN_TEST_ORIGIN || 'http://127.0.0.1:4174';
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PIP_CHROMIUM || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  const pc = await browser.newPage(),
    phone = await browser.newPage({ viewport: { width: 360, height: 760 } });
  const store = spawn(process.env.LAN_STORE || 'src-tauri/target/debug/examples/lan_store', [], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const queue = [];
  const lines = createInterface({ input: store.stdout });
  lines.on('line', (text) => {
    const { resolve, reject } = queue.shift();
    const reply = JSON.parse(text);
    if (reply.error) reject(Error(reply.error));
    else resolve(reply.result);
  });
  lines.on('close', () => queue.splice(0).forEach((item) => item.reject(Error('Storage fixture exited'))));
  const sql = (message) =>
    new Promise((resolve, reject) => {
      queue.push({ resolve, reject });
      store.stdin.write(JSON.stringify(message) + '\n');
    });
  let generation,
    packet = null,
    reply = null,
    backup = 0,
    offline = true,
    buffer = '',
    paired = true;
  let candidate,approved=false;
  const traffic = [],
    errors = [];
  const inspect = (value) => {
    const msg = JSON.parse(Buffer.from(value, 'base64').toString());
    traffic.push({ action: msg.action, size: value.length });
    if (process.env.LAN_TRACE)
      console.log(
        Date.now(),
        msg.action, msg.control?.intent?.action||'', msg.focus?.accepted??'',
        value.length,
        msg.error || msg.plan?.rows.map((r) => r.kind + ' ' + r.key.split('/')[0]) || '',
      );
  };
  for (const p of [pc, phone]) {
    p.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    p.setDefaultTimeout(60000);
  }
  await pc.exposeFunction('transport', (message) => {
    const { action, events } = message;
    if(action==='status')return {pc:'Desktop',phone:approved?'Phone':null,candidate};
    if(action==='invite')return {qr:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',seconds:120};
    if(action==='approve'){
      assert.equal(events,candidate.code);
      candidate=undefined;
      approved=true;
      return;
    }
    if (action === 'receive') return paired ? { peer: 'pair', generation, packet } : null;
    if (action === 'respond') {
      assert.equal(events.generation, generation);
      reply = events.packet;
      inspect(reply);
      packet = null;
    }
    if (action === 'safety_copy') backup++;
    if (['safety_copy', 'load_snapshot', 'save_snapshot', 'lan_state', 'lan_update'].includes(action)) {
      const binding = action === 'save_snapshot' ? message.lan : events;
      if (binding) {
        assert.equal(binding.peer, 'pair');
        assert.equal(binding.generation, generation);
      }
      return sql(message);
    }
    return action === 'focus_commands' ? [] : null;
  });
  await pc.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === 'local_companion') return window.transport(args);
        if (cmd === 'load_snapshot' || cmd === 'save_snapshot')
          return window.transport({ ...args, action: cmd });
      },
    };
  });
  await phone.exposeFunction('transport', (r) => {
    if (r.action === 'status') return paired ? { pc: 'Desktop', pin: 'test', pairId: 'pair' } : {};
    if (offline || !paired) return { error: 'Offline' };
    if (r.action === 'put') {
      if (!r.offset) {
        buffer = '';
        generation = r.generation;
        reply = null;
      }
      buffer += r.chunk;
      if (r.final) {
        packet = buffer;
        inspect(packet);
      }
      return { accepted: true };
    }
    if (r.action === 'get' && reply)
      return { total:reply.length, chunk: reply.slice(r.offset, r.offset + 262144), final: r.offset + 262144 >= reply.length };
    return { connected: true, pairId: 'pair' };
  });
  await phone.addInitScript(() => {
    window.StudyFlowLan = {
      request: async (id, r) =>
        window.dispatchEvent(
          new CustomEvent('studyflow-workspace', {
            detail: { ...(await window.transport(JSON.parse(r))), id },
          }),
        ),
    };
  });
  const click = (name, p = phone) => {
    if (process.env.LAN_TRACE) console.log('click', name);
    return p.getByRole('button', { name, exact: true }).click();
  };
  const waitStored=async predicate=>{
    for(let i=0;i<200;i++){
      if(predicate(await read()))return;
      await phone.waitForTimeout(100);
    }
    throw Error('Timed out waiting for committed phone data');
  };
  const read = () => phone.evaluate(require('../mobile/perf/read-phone.cjs'));
  const readCopies = () => phone.evaluate(() => new Promise((ok, fail) => {
    const open = indexedDB.open('studyflow-standalone', 1);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('phone');
      const s = tx.objectStore('phone');
      const range = IDBKeyRange.bound('copy:', 'copy;', true, true);
      const ids = s.getAllKeys(range), values = s.getAll(range);
      tx.oncomplete = () => { db.close(); ok(ids.result.map((key, i) => [key, values.result[i].tasks])); };
      tx.onabort = () => { db.close(); fail(tx.error); };
    };
  }));
  const connection = async (value) => {
    offline = !value;
    await phone.evaluate(
      (online) => window.dispatchEvent(new Event(online ? 'studyflow-lan-reset' : 'studyflow-lan-pause')),
      value,
    );
    if (!value) await pc.evaluate(() => window.dispatchEvent(new Event('offline')));
  };
  const live = () => pc.waitForFunction(() => reviews.read().state === 'live');
  const waitPlan = async (n) => {
    await pc.waitForFunction((n) => reviews.read().plan?.rows.length === n, n, {
      polling: 100,
      timeout: 20000,
    });
    const rows = await pc.evaluate(() => reviews.read().plan.rows);
    assert.equal(await phone.locator('dialog[data-sync-review]').count(),0,'only Windows can review offline changes');
    return rows;
  };
  const approve = async (p) => {
    await click('Review selection', p);
    await click('Apply changes', p);
  };
  const edit = async (from, to) => {
    if (!(await phone.getByRole('button', { name: 'Edit ' + from, exact: true }).isVisible()))
      await click('Tasks');
    await click('Edit ' + from);
    await phone.getByLabel('Task name').fill(to);
    await click('Save task');
  };
  try {
    await pc.goto(origin + '/tests/lan/?pair');
    await pc.waitForFunction(() => window.fixture);
    await click('Pair phone',pc);
    const qr=pc.getByRole('dialog',{name:'Scan to pair'});
    await qr.waitFor();
    assert.ok(await qr.evaluate(el=>el.matches(':modal')));
    candidate={name:'Phone',code:'123456'};
    const confirm=pc.getByRole('dialog',{name:'Pair this phone?'});
    await confirm.waitFor();
    assert.ok(await confirm.evaluate(el=>el.matches(':modal')));
    assert.equal(await qr.count(),0);
    await click('Allow phone',pc);
    await confirm.waitFor({state:'hidden'});
    assert.ok(approved);
    console.log('QR and pairing approval use separate modal dialogs');
    await phone.goto(origin + '/mobile');
    await require('./first-launch.cjs')(phone);
    await click('Add task');
    await phone.getByLabel('Task name').fill('Pre-pair phone only');
    await click('Save task');
    await pc.evaluate(() => fixture.setTheme('midnight'));
    const addDesktop = (title) => pc.evaluate((title) =>
      fixture.addTask({
        title,
        subjectId: '',
        dueDate: '2026-12-22',
        dueLabel: 'Today',
        priority: 'medium',
        status: 'todo',
        estimatedMinutes: 15,
        description: '',
        subtasks: [],
      }), title);
    const deferredTitles = ['Deferred Windows one', 'Deferred Windows two'];
    for (const title of ['Desktop task', ...deferredTitles]) await addDesktop(title);
    await pc.waitForFunction(() => fixture.tasks.length === 3);
    const extra=Array.from({length:298},(_,i)=>'Import test '+i);
    await pc.evaluate(titles=>{
      const {id,...fields}=fixture.tasks[0];
      for(const title of titles)fixture.addTask({...fields,title},true);
    },extra);
    await pc.waitForFunction(()=>fixture.tasks.length===301);
    await pc.evaluate(() => fixture.confirmCompanionSnapshot());
    await pc.reload();
    await phone.reload();
    await pc.waitForFunction(() => window.fixture?.tasks.length === 301);
    await phone.getByText('Pre-pair phone only', { exact: true }).first().waitFor();
    const oldPhone = await read();
    const oldCopies = new Set((await readCopies()).map(([key]) => key));
    const originalPc = await sql({ action: 'load_snapshot' });
    const initialTraffic = traffic.length;
    assert.deepEqual(oldPhone.tasks.map((t) => t.title), ['Pre-pair phone only']);
    await connection(true);
    const importDialog = phone.getByRole('dialog', { name: 'Import StudyFlow Database' });
    await importDialog.waitFor();
    assert.equal(await importDialog.locator('select').count(), 0);
    assert.equal(await pc.evaluate(() => Boolean(reviews.read().plan)), false);
    await click('Not now');
    await importDialog.waitFor({ state: 'hidden' });
    assert.deepEqual((await read()).tasks, oldPhone.tasks);
    assert.deepEqual(await sql({ action: 'load_snapshot' }), originalPc);
    assert.equal(backup, 0);
    await click('Import from Windows');
    await importDialog.waitFor();
    assert.ok(Number((await importDialog.innerText()).match(/(\d+) records/)?.[1])>=301);
    assert.ok(await importDialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    if(process.env.LAN_SHOTS)await phone.screenshot({path:process.env.LAN_SHOTS+'/import.png'});
    await click('Pair & import');
    await importDialog.getByRole('progressbar').waitFor();
    if(process.env.LAN_SHOTS){
      await phone.locator('progress[value="4"]').waitFor();
      await phone.screenshot({path:process.env.LAN_SHOTS+'/progress.png'});
    }
    await live();
    assert.equal(backup, 0);
    assert.deepEqual(await sql({ action: 'load_snapshot' }), originalPc);
    assert.equal(await pc.evaluate(() => Boolean(reviews.read().plan)), false);
    const readyIndex = traffic.findIndex((t, i) => i >= initialTraffic && t.action === 'ready');
    assert.ok(readyIndex >= initialTraffic);
    assert.ok(!traffic.slice(initialTraffic, readyIndex).some((t) => t.action === 'snapshot'));
    const imported = await read();
    assert.deepEqual(imported.tasks.map((t) => t.title).sort(), ['Desktop task', ...deferredTitles,...extra].sort());
    const recovery = (await readCopies()).find(([key, tasks]) => !oldCopies.has(key)
      && tasks.some((task) => task.title === 'Pre-pair phone only'));
    assert.ok(recovery, 'first import retained a verified phone recovery copy');
    assert.deepEqual(recovery[1], oldPhone.tasks);
    assert.equal(imported.theme, 'light');
    assert.equal(await pc.evaluate(() => fixture.theme), 'midnight');
    console.log('Android-only first import, verified prior copy, no Windows review or workspace write passed');

    assert.equal(traffic.filter(t=>t.action==='decide').length,1);
    await pc.evaluate(()=>fixture.deleteTasks(fixture.tasks.filter(t=>t.title.startsWith('Import test ')).map(t=>t.id)));
    await waitStored(data=>data.tasks.length===3);
    await live();
    assert.equal(backup,1);
    const bulkBackups=backup;
    console.log('301 tasks imported with one decision, live bulk delete synchronized');

    // Divergence and selective approval only belong to an established pairing.
    await click('Tasks');
    await click('Add task');
    await phone.getByLabel('Task name').fill('Phone task');
    await click('Save task');
    await pc.waitForFunction(() => fixture.tasks.length === 4
      && fixture.tasks.some((task) => task.title === 'Phone task'));
    await live();
    await connection(false);
    // Phone changes made while disconnected must wait for Windows.
    await edit('Deferred Windows one','Offline first');
    await edit('Deferred Windows two','Offline second');
    await connection(true);
    const pending=await waitPlan(2);
    assert.ok(pending.every(row=>row.source==='phone'));
    await click('Review later',pc);
    assert.equal(backup,bulkBackups);
    await click('Review offline changes (2)',pc);
    await click('Review individually',pc);
    await pc.getByLabel('Decision for Offline first').selectOption('phone');
    await approve(pc);
    await waitPlan(1);
    await connection(false);
    await pc.reload();
    await pc.waitForFunction(()=>window.fixture?.tasks.some(t=>t.title==='Offline first'));
    await connection(true);
    await waitPlan(1);
    await click('Keep PC data',pc);
    await click('Apply changes',pc);
    await live();
    assert.equal(backup,bulkBackups+2);
    assert.deepEqual((await read()).tasks.map(t=>t.title).sort(),['Deferred Windows two','Desktop task','Offline first','Phone task']);
    await pc.evaluate(()=>fixture.deleteTasks(fixture.tasks.filter(t=>['Offline first','Deferred Windows two'].includes(t.title)).map(t=>t.id)));
    await waitStored(data=>data.tasks.length===2);
    await live();
    console.log('PC-only offline review, partial decision, restart and live deletion passed');
    const id = (await read()).tasks.find((t) => t.title === 'Phone task').id;
    // Measure an uninterrupted idle window, separately from reconnect traffic.
    // A scheduler stall on the test host must still expire the real session.
    let idle;
    for (let attempt = 0; attempt < 3; attempt++) {
      await live();
      const quiet = traffic.length;
      await phone.waitForTimeout(2300);
      idle = traffic.slice(quiet);
      if (!idle.some((t) => ['error', 'hello'].includes(t.action))) break;
      console.log('Connection interrupted before idle measurement finished');
    }
    assert.ok(idle.some((t) => t.action === 'poll'));
    assert.ok(idle.every((t) => ['poll', 'live'].includes(t.action)));
    console.log(
      'Idle packets and encoded bytes in 2.3 seconds',
      idle.length,
      idle.reduce((sum, t) => sum + t.size, 0),
    );
    await click('Focus');
    await click('Start focus');
    await pc.waitForFunction(()=>fixture.focusTimer.running);
    await phone.getByText('Shared with Desktop',{exact:true}).waitFor();
    await pc.waitForFunction(()=>fixture.focusTimer.elapsedSeconds>=2);
    await click('Pause');
    await pc.waitForFunction(()=>!fixture.focusTimer.running);
    await phone.getByRole('button',{name:'Resume',exact:true}).waitFor();
    await pc.evaluate(()=>fixture.toggleFocusRunning());
    await phone.getByRole('button',{name:'Pause',exact:true}).waitFor();
    await connection(false);
    await phone.getByText('Disconnected from Desktop',{exact:true}).waitFor();
    assert.equal(await pc.evaluate(()=>fixture.focusTimer.running),true);
    await connection(true);
    await phone.getByText('Shared with Desktop',{exact:true}).waitFor();
    await click('Take a break');
    await pc.waitForFunction(()=>fixture.focusTimer.phase==='break');
    await click('End break');
    await pc.waitForFunction(()=>fixture.focusTimer.phase==='focus'&&!fixture.focusTimer.running);
    await click('Resume');
    await pc.waitForFunction(()=>fixture.focusTimer.running);
    await phone.getByRole('button',{name:'Pause',exact:true}).waitFor();
    await click('Finish & save');
    await pc.waitForFunction(()=>fixture.focusHistory.length===1);
    await waitStored(data=>data.logs.length===1);
    assert.equal((await read()).timer,null);
    assert.equal((await read()).logs[0].id,await pc.evaluate(()=>fixture.focusHistory[0].id));
    await pc.evaluate(()=>fixture.resetFocusTimer());
    await phone.getByRole('button',{name:'Start focus'}).waitFor();
    await pc.evaluate(()=>fixture.toggleFocusRunning());
    await click('Pause');
    await pc.waitForFunction(()=>!fixture.focusTimer.running);
    phone.once('dialog',d=>d.accept());
    await click('Discard session');
    await pc.waitForFunction(()=>!fixture.focusTimer.startedAtMs);
    await live();
    await click('Tasks');
    console.log('Shared timer in both directions, break, pause, finish once and discard passed');
    const initialBackups = backup;
    await pc.evaluate((id) => fixture.updateTask(id, { title: 'Live Windows' }), id);
    await phone.locator('main:not([hidden])').getByText('Live Windows', { exact: true }).first().waitFor();
    await live();
    await edit('Live Windows', 'Phone task');
    await pc.waitForFunction(
      () => fixture.tasks.some((t) => t.title === 'Phone task') && reviews.read().state === 'live',
    );
    assert.equal(backup, initialBackups);
    console.log('Verified automatic task edits both ways');
    await connection(false);
    await pc.evaluate((id) => fixture.updateTask(id, { title: 'Windows edit' }), id);
    await edit('Phone task', 'Phone edit');
    await connection(true);
    const [conflict] = await waitPlan(1);
    assert.equal(conflict.kind, 'conflict');
    await click('Keep PC data',pc);
    await click('Apply changes',pc);
    await live();
    assert.ok((await read()).tasks.some((t) => t.title === 'Windows edit'));
    await pc.evaluate((id) => fixture.deleteTasks([id]), id);
    await waitStored(data=>data.tasks.length===1);
    await live();
    assert.equal(await phone.locator('dialog[data-sync-review]').count(),0);
    await pc.reload();
    await phone.reload();
    await live();
    assert.equal((await read()).tasks.length, 1);
    assert.equal(await pc.evaluate(() => fixture.tasks.length), 1);
    console.log('Offline divergence, explicit conflict resolution, no premature delete and restart passed');
    const stored = await read(),
      records = await pc.evaluate(() => window.records());
    assert.equal(await pc.evaluate(() => fixture.theme), 'midnight');
    assert.equal(stored.theme, 'light');
    assert.deepEqual(stored.tasks, records.tasks);
    assert.deepEqual(stored.decks, records.decks);
    await connection(false);
    await click('More');
    await phone.getByRole('dialog').getByRole('button', { name: 'Notes' }).click();
    await click('New note');
    await phone.getByLabel('Note title').fill('Attachment round trip');
    await phone.getByLabel(/Markdown/).fill('Companion');
    const bytes = Buffer.alloc(180000, 65);
    await phone
      .getByLabel(/Attach a PDF/)
      .setInputFiles({ name: 'roundtrip.txt', mimeType: 'text/plain', buffer: bytes });
    await phone.getByText('roundtrip.txt').first().waitFor();
    await click('Save note');
    await phone
      .getByRole('button', { name: /Attachment round trip/ })
      .first()
      .waitFor();
    await connection(true);
    const [attachment] = await waitPlan(1);
    assert.ok(attachment.key.startsWith('notes/'));
    assert.equal((await sql({ action: 'load_snapshot' })).data.notes.length, 0);
    await click('Accept phone changes',pc);
    await click('Apply changes',pc);
    await live();
    const firstFile = (await sql({ action: 'load_snapshot' })).data.notes[0].phoneAssets[0].file;
    assert.deepEqual(Buffer.from(firstFile.split(',')[1], 'base64'), bytes);
    assert.equal(
      traffic.filter((t) => t.size > 262144).length,
      1,
      'unchanged file must not be retransmitted',
    );
    await connection(false);
    await connection(true);
    await live();
    console.log('Verified multi-frame bytes and compact reconnect');
    assert.equal(traffic.filter((t) => t.size > 262144).length, 1);
    assert.equal((await read()).notes.length, 1);
    assert.equal((await sql({ action: 'load_snapshot' })).data.notes[0].phoneAssets[0].file, firstFile);
    paired = false;
    await pc.waitForFunction(() => reviews.read().state === 'revoked');
    await phone.waitForTimeout(1100);
    assert.deepEqual((await read()).tasks, records.tasks);
    assert.deepEqual(await pc.evaluate(() => window.records().tasks), records.tasks);
    assert.deepEqual(errors, []);
  } catch (e) {
    console.error(await pc.evaluate(() => window.reviews?.read().state), traffic.slice(-6), backup);
    throw e;
  } finally {
    await browser.close();
    store.stdin.end();
  }
})();
