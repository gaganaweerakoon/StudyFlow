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
  const traffic = [],
    errors = [];
  const inspect = (value) => {
    const msg = JSON.parse(Buffer.from(value, 'base64').toString());
    traffic.push({ action: msg.action, size: value.length });
    if (process.env.LAN_TRACE)
      console.log(
        Date.now(),
        msg.action,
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
  // Optional end-to-end timing. Observe the actual local commits without
  // forcing a flush, triggering exchange or changing either polling interval.
  const samples = Number(process.env.LAN_DURABLE_SAMPLES || 0);
  assert.ok(Number.isInteger(samples) && samples >= 0 && samples <= 100);
  const persisted = { pc: new Map(), phone: new Map() };
  const stamp = (side, title) => {
    if (title?.startsWith('Latency ') && !persisted[side].has(title))
      persisted[side].set(title, performance.now());
  };
  if (samples) {
    await phone.exposeFunction('phoneCommit', title => stamp('phone', title));
    await phone.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const result = put.apply(this, args);
        const [row, key] = args;
        if (typeof key === 'string' && key.startsWith('part:["tasks",') && row?.title?.startsWith('Latency ')) {
          const title = row.title;
          this.transaction.addEventListener('complete', () => window.phoneCommit(title), { once: true });
        }
        return result;
      };
    });
  }
  await pc.exposeFunction('transport', (message) => {
    const { action, events } = message;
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
      if (samples && action === 'save_snapshot') return sql(message).then(result => {
        for (const task of message.data.tasks) stamp('pc', task.title);
        return result;
      });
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
      return { accepted: true, clockMs: Date.now() };
    }
    if (r.action === 'get' && reply)
      return { chunk: reply.slice(r.offset, r.offset + 262144), final: r.offset + 262144 >= reply.length };
    return { connected: true, pairId: 'pair', clockMs: Date.now() };
  });
  const skew = Number(process.env.PHONE_CLOCK_SKEW_MS ?? 2500);
  await phone.addInitScript(ms => {
    const now = Date.now;
    Date.now = () => now() + ms;
  }, skew);
  await phone.addInitScript(() => {
    window.StudyFlowLan = {
      keepConnected: enabled => {window.syncService=enabled},
      pollAfter: ms => {
        clearTimeout(window.nativePoll);
        if(ms>=0)window.nativePoll=setTimeout(()=>window.dispatchEvent(new Event('studyflow-lan-poll')),ms);
      },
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
    const dialog = phone.locator('dialog[data-sync-review]');
    await dialog.waitFor({ state: 'attached' });
    if (!(await dialog.isVisible())) await click('Review sync · ' + n);
    for (const row of rows) await dialog.getByText(row.key, { exact: true }).waitFor({state:'attached'});
    return rows;
  };
  const approve = async (p) => {
    await click('Review selection', p);
    await click(p === phone ? 'Confirm and apply' : 'Approve selected changes', p);
  };
  const edit = async (from, to) => {
    if (!(await phone.getByRole('button', { name: 'Edit ' + from, exact: true }).isVisible()))
      await click('Tasks');
    await click('Edit ' + from);
    await phone.getByLabel('Task name').fill(to);
    await click('Save task');
  };
  try {
    await pc.goto(origin + '/tests/lan/');
    await pc.waitForFunction(() => window.fixture);
    await phone.goto(origin + '/mobile');
    await require('./first-launch.cjs')(phone);
    await click('Tasks');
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
    await pc.evaluate(() => fixture.confirmCompanionSnapshot());
    await pc.reload();
    await phone.reload();
    await pc.waitForFunction(() => window.fixture?.tasks.length === 3);
    await click('Tasks');
    await phone.getByRole('button', {name:'Edit Pre-pair phone only', exact:true}).waitFor();
    const oldPhone = await read();
    const oldCopies = new Set((await readCopies()).map(([key]) => key));
    const originalPc = await sql({ action: 'load_snapshot' });
    const initialTraffic = traffic.length;
    assert.deepEqual(oldPhone.tasks.map((t) => t.title), ['Pre-pair phone only']);
    await connection(true);
    const importDialog = phone.getByRole('dialog', { name: 'Import from Windows' });
    await importDialog.waitFor();
    assert.equal(await importDialog.locator('[data-decision]').count(), 0);
    assert.equal(await pc.evaluate(() => Boolean(reviews.read().plan)), false);
    await click('Not now');
    await importDialog.waitFor({ state: 'hidden' });
    assert.deepEqual((await read()).tasks, oldPhone.tasks);
    assert.deepEqual(await sql({ action: 'load_snapshot' }), originalPc);
    assert.equal(backup, 0);
    await click('Import from Windows');
    await importDialog.waitFor();
    await click('Back up and import');
    await live();
    assert.equal(backup, 0);
    assert.deepEqual(await sql({ action: 'load_snapshot' }), originalPc);
    assert.equal(await pc.evaluate(() => Boolean(reviews.read().plan)), false);
    const readyIndex = traffic.findIndex((t, i) => i >= initialTraffic && t.action === 'ready');
    assert.ok(readyIndex >= initialTraffic);
    assert.ok(!traffic.slice(initialTraffic, readyIndex).some((t) => t.action === 'snapshot'));
    const imported = await read();
    assert.deepEqual(imported.tasks.map((t) => t.title).sort(), ['Desktop task', ...deferredTitles].sort());
    const recovery = (await readCopies()).find(([key, tasks]) => !oldCopies.has(key)
      && tasks.some((task) => task.title === 'Pre-pair phone only'));
    assert.ok(recovery, 'first import retained a verified phone recovery copy');
    assert.deepEqual(recovery[1], oldPhone.tasks);
    assert.equal(imported.theme, 'light');
    assert.equal(await pc.evaluate(() => fixture.theme), 'midnight');
    console.log('Android-only first import, verified prior copy, no Windows review or workspace write passed');

    await require('./live-focus.cjs')({pc,phone,live,read,connection,click,sql,skew});
    // Divergence and selective approval only belong to an established pairing.
    await click('Tasks');
    await click('Add task');
    await phone.getByLabel('Task name').fill('Phone task');
    await click('Save task');
    await pc.waitForFunction(() => fixture.tasks.length === 4
      && fixture.tasks.some((task) => task.title === 'Phone task'));
    await live();
    await connection(false);
    await pc.evaluate((titles) => fixture.deleteTasks(fixture.tasks
      .filter((t) => titles.includes(t.title)).map((t) => t.id)), deferredTitles);
    await pc.waitForFunction(() => fixture.tasks.length === 2);
    await connection(true);
    const pending = await waitPlan(2);
    assert.ok(pending.every((row) => row.kind === 'delete' && !row.pc));
    await click('Review later', pc);
    await click('Decide later');
    assert.equal((await read()).tasks.length, 4);
    assert.equal(backup, 0);
    await click('Review sync (2)', pc);
    const selected = pending.find((row) => row.phone.title === deferredTitles[0]);
    const held = pending.find((row) => row.phone.title === deferredTitles[1]);
    await pc.getByLabel('Decision for ' + selected.key).locator('[data-side=pc]').click();
    await approve(pc);
    const remaining = await waitPlan(1);
    assert.equal(remaining[0].key, held.key);
    assert.equal((await read()).tasks.length, 3);
    assert.equal(await pc.evaluate(() => fixture.tasks.length), 2);

    // Deferred rows must survive both storage reloads and reconnect.
    await connection(false);
    await Promise.all([pc.reload(), phone.reload()]);
    await pc.waitForFunction(() => window.fixture?.tasks.length === 2);
    const phoneTitles = (await read()).tasks.map((t) => t.title).sort();
    assert.deepEqual(phoneTitles, ['Desktop task', 'Phone task', deferredTitles[1]].sort());
    await connection(true);
    const resumed = await waitPlan(1);
    assert.equal(resumed[0].key, held.key);
    assert.equal(backup, 1);
    await phone.locator('dialog[data-sync-review]').locator('[data-side=pc]').click();
    await approve(phone);
    await live();
    assert.equal(backup, 2);
    assert.deepEqual((await read()).tasks.map((t) => t.title).sort(), ['Desktop task', 'Phone task']);
    console.log('Post-import defer, partial Windows approval, reopen and Android approval passed');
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
    const initialBackups = backup;
    await click('Tasks');
    await pc.evaluate((id) => fixture.updateTask(id, { title: 'Live Windows' }), id);
    await phone.getByRole('button', {name:'Edit Live Windows', exact:true}).waitFor();
    await live();
    await edit('Live Windows', 'Phone task');
    await pc.waitForFunction(
      () => fixture.tasks.some((t) => t.title === 'Phone task') && reviews.read().state === 'live',
    );
    assert.equal(backup, initialBackups);
    if (samples) {
      const times = { pc: [], phone: [] };
      for (let i = 0; i < samples; i++) {
        const pcTitle = 'Latency desktop ' + i, phoneTitle = 'Latency mobile ' + i;
        for (const [side, title] of [['pc', pcTitle], ['phone', phoneTitle]]) {
          const remote = side === 'pc' ? 'phone' : 'pc';
          if (side === 'pc') await pc.evaluate(({id, title}) => fixture.updateTask(id, {title}), {id, title});
          else await edit(pcTitle, title);
          const deadline = performance.now() + 15000;
          while (!persisted[remote].has(title) || !persisted[side].has(title)) {
            assert.ok(performance.now() < deadline, 'Missing durable commit for ' + title);
            await phone.waitForTimeout(25);
          }
          const latency = persisted[remote].get(title) - persisted[side].get(title);
          assert.ok(latency >= 0);
          times[side].push(latency);
          await live();
          assert.equal((await read()).tasks.find(t => t.id === id).title, title);
          assert.equal((await sql({ action:'load_snapshot' })).data.tasks.find(t => t.id === id).title, title);
        }
      }
      for (const [side, values] of Object.entries(times)) {
        const sorted = values.toSorted((a,b) => a-b);
        console.log('Mounted commits from', side, 'n', samples, 'p95 ms', Math.round(sorted[Math.ceil(samples*.95)-1]));
      }
      await edit('Latency mobile ' + (samples-1), 'Phone task');
      await pc.waitForFunction(() => fixture.tasks.some(t => t.title === 'Phone task') && reviews.read().state === 'live');
      assert.equal(backup, initialBackups);
    }
    console.log('Verified automatic task edits both ways');
    await connection(false);
    await pc.evaluate((id) => fixture.updateTask(id, { title: 'Windows edit' }), id);
    await edit('Phone task', 'Phone edit');
    await connection(true);
    const [conflict] = await waitPlan(1);
    assert.equal(conflict.kind, 'conflict');
    await pc.getByLabel('Decision for ' + conflict.key).locator('[data-side=pc]').click();
    await approve(pc);
    await live();
    assert.ok((await read()).tasks.some((t) => t.title === 'Windows edit'));
    await pc.evaluate((id) => fixture.deleteTasks([id]), id);
    const [deletion] = await waitPlan(1);
    assert.equal(deletion.pc, null);
    await phone.waitForTimeout(1200);
    assert.equal((await read()).tasks.length, 2);
    await phone.locator('dialog[data-sync-review]').locator('[data-side=pc]').click();
    await approve(phone);
    await live();
    assert.equal((await read()).tasks.length, 1);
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
    await click('Home');
    await click('Notes');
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
    await pc.getByLabel('Decision for ' + attachment.key).locator('[data-side=phone]').click();
    await approve(pc);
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
