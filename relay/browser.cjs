// Production offline frontend and real downloaded worker. Synthetic vault, disk and relay.
const { chromium } = require('playwright');
const { WebSocketServer } = require('ws');
const assert = require('node:assert/strict');
const { preview } = require('vite');
const { execFileSync } = require('node:child_process');
const https = require('node:https'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { once } = require('node:events');
const config = require('../src/chatgpt/config.json');
const host = new URL(config.origin).hostname;
assert.match(host, /^studyflow-connect\.[a-z0-9-]+\.workers\.dev$/);
assert.equal(config.origin, 'https://' + host);
async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-test-'));
  const key = path.join(tmp, 'key'),
    cert = path.join(tmp, 'cert');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=' + host,
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '1',
    ],
    { stdio: 'ignore' },
  );
  let requests = 0,
    tamper = true,
    truncate = false;
  const server = https.createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
    (req, res) => {
      const bytes = fs.readFileSync(path.join(__dirname, 'public', config.sha256 + '.js'));
      requests++;
      if (tamper) bytes[0] ^= 1;
      res
        .writeHead(200, { 'Content-Type': 'application/javascript', 'Access-Control-Allow-Origin': '*' })
        .end(truncate ? bytes.subarray(1) : bytes);
    },
  );
  let outage = false;
  const wss = new WebSocketServer({ server, verifyClient: () => !outage });
  const sockets = [];
  wss.on('connection', (ws) => {
    sockets.push(ws);
    ws.send(
      JSON.stringify(
        sockets.length === 1
          ? { status: 'pair', code: 'example', expires: Date.now() + 300000 }
          : { status: 'linked' },
      ),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const app = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  const origin = 'http://127.0.0.1:' + app.httpServer.address().port;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
    args: ['--no-sandbox', '--ignore-certificate-errors'],
  });
  const page = await browser.newPage({ timezoneId:'Asia/Colombo', viewport: { width: 1440, height: 920 } });
  // Only replace the deployment origin in the disposable test page. Keep the actual release digest.
  await page.route('**/assets/main-*.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()).replaceAll(config.origin, 'https://127.0.0.1:' + server.address().port),
    });
  });
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => console.error(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 180));
  });
  try {
    await page.addInitScript(() => {
      if (!localStorage.workspace)
        localStorage.workspace = JSON.stringify({
          revision: 1,
          data: {
            subjects: [
              {
                id: 'chem',
                name: 'Chemistry',
                code: 'CHEM',
                icon: 'flask',
                color: '#4060ac',
                units: [],
                chapters: [],
              },
            ],
            tasks: [{
              id: 't', subjectId:'chem', title:'Ionic bonds', status:'todo', priority:'medium',
              dueDate:'2026-01-02', dueLabel:'Friday', description:'', estimatedMinutes:30, subtasks:[],
            }],
            goals: [],
            notes: [],
            sessions: [{
              id:'s', subjectId:'chem', title:'Bond revision', status:'upcoming', date:'2026-01-02',
              dayIndex:4, startHour:14, durationHours:1, blockType:'study',
            }],
            focusHistory: [],
            preferences: { localBackupAuto: false, calendarZone:'Asia/Colombo' },
          },
        });
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        unregisterCallback: () => {},
        invoke: async (cmd, args = {}) => {
          if (cmd === 'chatgpt_device') {
            if (args.action === 'pair') localStorage.fixture = (args.write ? 'w' : 'r') + 'a'.repeat(64);
            if (args.action === 'forget') delete localStorage.fixture;
            return localStorage.fixture || null;
          }
          if (cmd === 'load_snapshot') return JSON.parse(localStorage[args.document] || 'null');
          if (cmd === 'save_snapshot') {
            const key = args.document;
            if ((JSON.parse(localStorage[key] || 'null')?.revision ?? 0) !== args.revision)
              throw Error('CAS conflict');
            const revision = args.revision + 1;
            localStorage[key] = JSON.stringify({ revision, data: args.data });
            return revision;
          }
          if (cmd === 'assistant_saved_providers') return [];
          if (cmd === 'check_for_app_update') return { available: false };
          if (cmd === 'plugin:event|listen') return 1;
          return null;
        },
      };
    });
    const settings = async () => {
      await page.goto(origin);
      await page.getByText('Settings', { exact: true }).first().click();
      await page.getByText('Pip', { exact: true }).first().click();
    };
    const card = page.getByRole('region', { name: 'ChatGPT connection' });
    const install = () => card.getByText(/Download & connect/).click();
    const remove = () => card.getByText('Disconnect & remove').click();
    const request = async (name, args = {}) => {
      const ws = sockets.at(-1);
      const reply = once(ws, 'message', { signal: AbortSignal.timeout(4000) });
      ws.send(JSON.stringify({ name, id: crypto.randomUUID(), expires: Date.now() + 10000, args }));
      return JSON.parse((await reply)[0]).result;
    };
    const checkOfflineStudy = async () => {
      await page.getByText('Study Planner', { exact: true }).first().click();
      await page.getByText('Tasks', { exact: true }).first().click();
      await page.getByText('Focus Timer', { exact: true }).first().click();
      await page.getByRole('tab', { name: /History/ }).click();
      await page.getByText('Log study time', { exact: true }).click();
      const form = page.getByRole('dialog');
      await form.locator('[name=date]').fill('2026-01-02');
      await form.locator('[name=time]').fill('09:00:00');
      await form.locator('[name=hours]').fill('0');
      await form.locator('[name=minutes]').fill('20');
      await form.locator('select').first().selectOption('chem');
      await page.getByText('Save study time', { exact: true }).click();
      await form.waitFor({ state: 'detached' });
      await page.waitForFunction(() => JSON.parse(localStorage.workspace).data.focusHistory.length === 1);
    };
    await settings();
    await card.getByText('Optional download').waitFor();
    await checkOfflineStudy();
    await settings();
    await card.getByText('Optional download').waitFor();
    assert.equal(requests, 0);
    assert.equal(sockets.length, 0);
    console.log('PASS offline study log with add-on disabled and no relay requests');
    await install();
    await card.getByText(/Could not load/).waitFor();
    assert.equal(sockets.length, 0);
    tamper = false;
    await remove();
    await install();
    await card.getByText('Ready to pair').waitFor();
    sockets[0].send(JSON.stringify({ status: 'linked' }));
    await card.getByText('Connected on this PC').waitFor();
    assert.equal((await request('study_overview')).rows[0].subject, 'Chemistry');
    assert.equal((await request('study_tasks')).rows[0].title, 'Ionic bonds');
    assert.equal((await request('study_agenda', {date:'2026-01-02'})).rows[0].title, 'Bond revision');
    assert.equal((await request('study_focus', {from:'2026-01-02', to:'2026-01-02'})).rows[0].minutes, 20);
    console.log('PASS all four reads on synthetic workspace');
    const note = { subject: 'Chemistry', title: 'Ions', content: 'Atoms with a charge' };
    assert.match((await request('create_note', note)).error, /not enabled/);
    await remove();
    await card.getByRole('checkbox').check();
    await install();
    await card.getByText('Connected on this PC').waitFor();
    assert.deepEqual(await request('create_note', note), { saved: true, duplicate: false });
    const count = requests;
    outage = true;
    sockets.at(-1).terminate();
    await card.getByText(/Retrying automatically/).waitFor();
    await page.getByText('Focus Timer', { exact: true }).first().click();
    await page.getByRole('tab', { name: /History/ }).click();
    await page.getByText('Log study time', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.workspace).data.focusHistory.length), 1);
    await page.getByText('Settings', { exact: true }).first().click();
    await page.getByText('Pip', { exact: true }).first().click();
    await card.getByText(/Retrying automatically/).waitFor();
    console.log('PASS persisted focus history available through Worker outage');
    outage = false;
    await card.getByText('Connected on this PC').waitFor();
    assert.equal((await request('study_overview')).rows[0].subject, 'Chemistry');
    await settings();
    await card.getByText('Connected on this PC').waitFor();
    assert.equal(requests, count);
    assert.deepEqual(await request('create_note', note), { saved: true, duplicate: true });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.workspace).data.notes.length), 1);
    // Reopen after an on-disk mutation. Neither the corrupt cache hit nor a
    // truncated replacement should reach a worker or replace the pairing.
    const connections = sockets.length;
    await page.evaluate(async () => {
      const cache = await caches.open('studyflow-chatgpt');
      const [entry] = await cache.keys();
      const bytes = new Uint8Array(await (await cache.match(entry)).arrayBuffer());
      bytes[0] ^= 1;
      await cache.put(entry, new Response(bytes));
    });
    truncate = true;
    await settings();
    await card.getByText(/Could not load/).waitFor();
    assert.equal(requests, count + 1);
    assert.equal(sockets.length, connections);
    assert.equal(await page.evaluate(async () =>
      (await (await caches.open('studyflow-chatgpt')).keys()).length), 0);
    truncate = false;
    await card.getByText('Retry', { exact: true }).click();
    await card.getByText('Connected on this PC').waitFor();
    assert.equal(requests, count + 2);
    assert.equal((await request('study_overview')).rows[0].subject, 'Chemistry');
    console.log('PASS corrupt cache eviction, short download rejection and verified recovery');
    await remove();
    await card.getByText('Optional download').waitFor();
    assert.equal(await page.evaluate(() => localStorage.fixture), undefined);
    assert.equal(await page.evaluate(() => caches.has('studyflow-chatgpt')), false);
    console.log(
      'PASS tamper rejection, opt-in, pairing, reads, write permission, save, restart, replay and removal',
    );
  } catch (e) {
    console.log((await page.locator('body').innerText()).slice(0, 750), {
      requests,
      sockets: sockets.length,
    });
    throw e;
  } finally {
    await browser.close();
    for (const socket of sockets) socket.terminate();
    wss.close();
    server.close();
    await app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
