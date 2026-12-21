import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startTurn } from '../controller/index.ts';

const require = createRequire(import.meta.url);
const wasm = () => require.resolve('sql.js/dist/sql-wasm.wasm');
const bundle = await build({
  stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)), contents: `
    export * from './index';
    export { previewRecovery } from '../recovery';
    export { snapshotWriter } from '../../../desktop/storage';
    export { createSqliteExport } from '../../../desktop/databaseExport';
    export { inspectSqliteDatabaseBytes } from '../../../desktop/databaseImport';
  ` },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{ name: 'local-sql', setup(b) {
    b.onResolve({ filter: /^sql\.js$/ }, () => ({ path: pathToFileURL(require.resolve('sql.js')).href, external: true }));
  } }],
});
const { previewAction, commitAction, feedback, previewRecovery, snapshotWriter, createSqliteExport,
  inspectSqliteDatabaseBytes } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const profile = 'synthetic';
const q = (value, unit = 'mol/L/s') => ({ value, unit, confirmed: true });
const problem = { equation: '2A → 3B', equationConfirmed: true, fixedVolume: true,
  initial: q('0.80', 'mol/L'), final: q('0.20', 'mol/L'), elapsed: q('4', 's') };
const pair = normalized => ({ disappearance: q('0.15'), normalized: q(normalized) });
const record = (id, parents = [], assisted = false) => ({
  kind: 'record', key: null, attempt: { id, subject: 'chem', parents, assisted, places: null,
    problem, submission: pair('0.075') },
});
const op = (expectedRevision, change) => ({ operation: 'op-' + expectedRevision, profile, expectedRevision, change });
const first = op(7, record('a'));
function workspace() {
  return {
    subjects: ['chem', 'physics'].map(id => ({ id, chapters: [{ id: 'chapter-' + id,
      topics: [{ id: 'topic-' + id, title: 'Rates' }] }] })),
    sessions: [{ id: 'finished', status: 'completed', title: 'Rates', subjectId: 'chem', dayIndex: 6, date: '2026-12-20', startHour: 8, durationHours: 1 }], focusHistory: [{ id: 'past', completedAt: '2026-12-20T00:00:00Z', durationMinutes: 25, subjectId: 'chem', taskTitle: 'Rates', mode: 'Countdown', qualityRating: 0 }],
    tasks: [{ id: 'other', subjectId: 'physics', title: 'Rates', dueDate: '2026-12-23' }],
    decks: [{ id: 'deck', subjectId: 'chem', syllabusLinks: { topicIds: ['topic-chem'] } }],
    goals: [], notes: [], quizzes: [], flashcards: [], preferences: {}, pipWriteReceipts: {},
  };
}

const changes = {
  notes: { kind: 'note', title: 'Rates', content: 'Check the coefficient.' },
  flashcards: { kind: 'card', deckId: 'deck', front: 'Factor?', back: 'Two' },
  quizzes: { kind: 'practice', title: 'Rates', minutes: 5, prompt: 'Factor?', answer: '2', explanation: '2A' },
  tasks: { kind: 'schedule', title: 'Rates', minutes: 20, date: '2026-12-23' },
};
const action = change => ({ profile, subject: 'chem', topic: 'topic-chem', operation: 'add-' + change.kind,
  expectedRevision: 7, change });

function approve(data, input, notes = true) {
  const proposal = previewAction(data, input, 90);
  const current = { prompt: 'Review', mode: 'source', language: 'en',
    selection: { documents: [], preferences: [], live: [{ ...proposal.target, subject: input.subject }] } };
  const turn = startTurn({
    scope: () => ({ profile, workspaceRevision: '7', epoch: 1, turn: 'turn', expiresAt: 100,
      transport: 'local', retention: 'normal' }),
    signal: new AbortController().signal, now: () => 1, permittedSources: () => ({ study: true, notes }),
    current: () => current, page: () => undefined, reviewed: () => false,
  });
  return { turn, token: turn.approve(proposal, 80), current, proposal };
}

function store(data, failure = '') {
  let disk = { revision: 7, data };
  const writer = snapshotWriter('workspace', 7, {
    async load() {
      if (failure === 'lost' && disk.revision > 7) throw Error('unreadable');
      return structuredClone(disk);
    },
    async save(name, revision, next) {
      assert.equal(revision, disk.revision);
      if (failure === 'before') throw Error('interrupted');
      disk = { revision: revision + 1, data: structuredClone(next) };
      if (failure === 'after') throw Error('lost acknowledgement');
      return disk.revision;
    },
  });
  return writer;
}

for (const [collection, change] of Object.entries(changes)) {
  test(collection + ' exact preview, durable receipt, SQLite reopen and safe retry', async () => {
    const data = workspace();
    const input = action(change);
    const approval = approve(data, input);
    const diff = JSON.parse(approval.proposal.diff);
    const writer = store(data, 'after');
    const saved = await commitAction(writer, input, approval, () => true);
    assert.equal(saved.kind, 'committed');
    const bytes = await createSqliteExport(saved.snapshot, wasm);
    const { workspace: copy } = await inspectSqliteDatabaseBytes(bytes, 'actions.sqlite', { locateWasm: wasm });
    assert.deepEqual(copy[collection], [diff.add[collection], ...data[collection]]);
    assert.deepEqual(copy.pipWriteReceipts[diff.key], diff.receipt);
    assert.equal(diff.receipt.link.itemId, copy[collection][0].id);
    assert.deepEqual(copy.sessions, data.sessions);
    assert.deepEqual(copy.focusHistory, data.focusHistory);
    assert.equal((await commitAction(writer, input, approval, () => true)).kind, 'duplicate');
    assert.equal(writer.getRevision(), 8);
    await assert.rejects(commitAction(writer, { ...input, topic: 'other' }, approval, () => true), /conflict/);
  });
}

test('wrong destination, stale input, forged approval, changed selection and revoked access fail closed', async () => {
  const data = workspace();
  const input = action(changes.notes);
  assert.throws(() => previewAction(data, { ...input, subject: 'physics' }, 90));
  assert.throws(() => previewAction(data, action({ ...changes.tasks, date: '2026-02-29' }), 90));
  data.decks[0].subjectId = 'physics';
  assert.throws(() => previewAction(data, action(changes.flashcards), 90));
  const writer = store(data);
  const save = (approval, op = input) => commitAction(writer, op, approval, () => true);
  await assert.rejects(save(approve(data, input, false)));
  await assert.rejects(save({ ...approve(data, input), token: {} }));
  await assert.rejects(save(approve(data, input), { ...input, expectedRevision: 6 }));
  await assert.rejects(save(approve(data, input), action({ ...changes.notes, content: 'changed' })));
  const approval = approve(data, input);
  approval.current.selection.live = [];
  await assert.rejects(save(approval));
  const cancelled = approve(data, input);
  cancelled.turn.stop();
  await assert.rejects(save(cancelled));
  assert.equal(writer.getRevision(), 7);
});

test('unverified saves fence edits and known failures require fresh approval', async () => {
  const data = workspace();
  const input = action(changes.tasks);
  const writer = store(data, 'lost');
  await assert.rejects(commitAction(writer, input, approve(data, input), () => true));
  assert.ok(writer.isFenced());
  const before = store(data, 'before');
  const approval = approve(data, input);
  await assert.rejects(commitAction(before, input, approval, () => true), /No commit/);
  await assert.rejects(commitAction(before, input, approval, () => true));
  assert.equal(before.getRevision(), 7);
});

test('coaching uses independent attempts and corrections invalidate drafts without touching sessions', async () => {
  const data = workspace();
  data.pipRecovery = previewRecovery(undefined, first).next;
  data.pipRecovery = previewRecovery(data.pipRecovery, op(8, record('b', [], true))).next;
  data.pipRecovery = previewRecovery(data.pipRecovery, op(9, record('c', ['b']))).next;
  const rows = feedback(data, profile, 'chem');
  assert.deepEqual(rows.independent.map(r => r.id), ['a']);
  assert.equal(rows.suggestion.attempt, 'a');
  assert.equal(feedback(data, profile, 'physics').suggestion, null);
  assert.deepEqual(rows.hinted.map(r => r.id), ['b', 'c']);
  const input = { ...action(changes.tasks), attempt: 'a' };
  assert.throws(() => previewAction(data, { ...input, attempt: 'b' }, 90));
  const review = approve(data, input);
  data.pipRecovery = previewRecovery(data.pipRecovery, op(10, { kind: 'challenge', id: 'a' })).next;
  assert.equal(feedback(data, profile, 'chem').suggestion, null);
  assert.throws(() => previewAction(data, input, 90));
  data.pipRecovery = previewRecovery(data.pipRecovery, op(11, { kind: 'correct', id: 'a', key: pair('0.075') })).next;
  const writer = store(data);
  await assert.rejects(commitAction(writer, input, review, () => true), /Review changed/);
  assert.deepEqual((await writer.inspect()).data.sessions, workspace().sessions);
});

test('a queued review cannot cross a workspace switch or a revision change', async () => {
  const data = workspace();
  const input = action(changes.tasks);
  const writer = store(data);
  const approval = approve(data, input);
  let owns = true;
  const pending = commitAction(writer, input, approval, () => owns);
  owns = false;
  await assert.rejects(pending);
  assert.equal(writer.getRevision(), 7);
  await writer.saveExact({ ...data, tasks: [] });
  await assert.rejects(commitAction(writer, input, approval, () => true), /Refresh/);
  assert.deepEqual((await writer.inspect()).data.tasks, []);
});

test('offline caller reviews a precise action and reopens the saved target', {
  skip: !process.env.PIP_DRIVER || !process.env.PIP_CHROMIUM,
}, async () => {
  const { chromium } = await import(process.env.PIP_DRIVER + '/index.mjs');
  const ui = await build({
    stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { AppProvider, useApp } from '../../../context/AppContext';
      import { snapshotWriter } from '../../../desktop/storage';
      import { startTurn } from '../controller';
      const root = createRoot(document.getElementById('root'));
      function Caller() {
        window.app = useApp();
        return null;
      }
      window.mount = (initial, revision) => {
        window.app = null;
        let disk = { revision, data: initial };
        const writer = snapshotWriter('workspace', revision, {
          load: async () => structuredClone(disk),
          save: async (_, expected, data) => {
            if (expected !== disk.revision) throw Error('Revision mismatch');
            disk = { revision: expected + 1, data: structuredClone(data) };
            return disk.revision;
          },
        });
        window.writer = writer;
        root.render(<AppProvider key={revision} workspace={{ initial, writer, offlineAchievements: true }}>
          <Caller />
        </AppProvider>);
      };
      window.review = input => {
        const revision = String(input.expectedRevision);
        const turn = startTurn({
          scope: () => ({ profile: input.profile, workspaceRevision: revision, epoch: 1, turn: 'turn',
            expiresAt: 100, transport: 'local', retention: 'normal' }),
          signal: new AbortController().signal, now: () => 1,
          permittedSources: () => ({ study: true, notes: true }),
          current: () => ({ prompt: 'Review', mode: 'source', language: 'en',
            selection: { documents: [], preferences: [], live: [{ id: input.topic, subject: input.subject,
              profile: input.profile, revision }] } }),
          page: () => undefined, reviewed: () => false,
        });
        const proposal = window.app.previewPipAction(input, turn, 90);
        window.confirmAction = () => window.app.commitPipAction(input, { turn, token: turn.approve(proposal, 80) });
        return JSON.parse(proposal.diff);
      };
    ` },
    bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
    await page.goto('http://localhost/');
    await page.addScriptTag({ content: ui.outputFiles[0].text });
    async function mount(snapshot) {
      await page.evaluate(({ data, revision }) => window.mount(data, revision), snapshot);
      await page.waitForFunction(() => !!window.app?.previewPipAction);
    }
    await mount({ data: workspace(), revision: 7 });
    for (const [collection, change] of Object.entries(changes)) {
      const input = action(change);
      input.expectedRevision = await page.evaluate(async () => {
        await window.app.saveWorkspace();
        return window.writer.getRevision();
      });
      const diff = await page.evaluate(op => window.review(op), input);
      assert.equal(diff.add[collection].id, diff.receipt.link.itemId);
      const before = await page.evaluate(key => window.app[key], collection);
      assert.deepEqual(before, workspace()[collection]);
      const receipt = await page.evaluate(() => window.confirmAction());
      assert.deepEqual(receipt, diff.receipt);
      assert.deepEqual(await page.evaluate(key => window.app[key][0], collection), diff.add[collection]);
      await mount(await page.evaluate(() => window.writer.inspect()));
      assert.deepEqual(await page.evaluate(key => window.app[key][0], collection), diff.add[collection]);
      assert.deepEqual(await page.evaluate(key => window.app.pipWriteReceipts[key], diff.key), receipt);
    }
  } finally { await browser.close(); }
});

test('a whole study pack has one verified save even if acknowledgement is lost', async () => {
  const data = workspace();
  const change = { kind:'pack', title:'Atoms', note:'Read this chapter',
    cards:[{front:'charge',back:'positive',hint:'sign'}],quiz:{minutes:10, attempts:[],
      questions:[{id:'q',type:'mcq',topic:'ions',prompt:'charge?',correctAnswer:'+',options:['+','-'],explanation:'cation'}]} };
  const input = {...action(change),topic:'chem'};
  const writer=store(data,'after');
  await assert.rejects(commitAction(writer,input,approve(data,input,false),()=>true));
  const grant=approve(data,input);
  const result=await commitAction(writer,input,grant,()=>true);
  assert.equal(result.kind,'committed');
  const bytes=await createSqliteExport(result.snapshot,wasm);
  const {workspace:copy}=await inspectSqliteDatabaseBytes(bytes,'pack.sqlite',{locateWasm:wasm});
  assert.equal(copy.notes[0].id,copy.quizzes[0].sourceNoteId);
  assert.equal(copy.flashcards[0].deckId,copy.decks[0].id);
  assert.equal(copy.decks.length,2);
  assert.equal(Object.keys(copy.pipWriteReceipts).length,1);
  assert.equal((await commitAction(writer,input,grant,()=>true)).kind,'duplicate');
  assert.equal(writer.getRevision(),8);
});

test('a plan rechecks occupied time and preserves completed work', async () => {
  const data=workspace();
  const block={title:'Practice',subjectId:'chem',date:'2099-04-10',startHour:14,durationHours:0.5,status:'upcoming'};
  const input={...action({kind:'blocks',rows:[block,{...block,date:'2099-04-11'}]}),topic:'chem'};
  const approved=approve(data,input);
  const clash={...data,sessions:[...data.sessions,{...block,id:'conflict'}]};
  await assert.rejects(commitAction(store(clash),input,approved,()=>true));
  const saved=await commitAction(store(data),input,approved,()=>true);
  assert.equal(saved.snapshot.sessions.length,3);
  assert.deepEqual(saved.snapshot.sessions[0],data.sessions[0]);
  assert.deepEqual(saved.snapshot.focusHistory,data.focusHistory);
  assert.throws(()=>previewAction(data,{...input,change:{kind:'blocks',rows:[block,block]}},90));
});
