import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { calendar, fixture } from './fixtures.mjs';
import { compare } from './schedule.ts';
import { startTurn } from '../intelligence/controller/index.ts';
import { planBatch } from './batchPlan.ts';

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    contents:
      "export {createTutor} from '../intelligence/practice/adapt';export {previewRecovery} from '../intelligence/recovery';export * from '../intelligence/actions/batch';export {snapshotWriter} from '../../desktop/storage'",
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { createTutor, previewRecovery, previewBatch, commitBatch, snapshotWriter } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);

function scenario(subject = 'Physics', selected = ['P1']) {
  const x = calendar();
  x.revision = '5';
  const now = Date.parse(x.now);
  const state = {
    calendar: x,
    revision: 5,
    profile: 'desktop.synthetic',
    workspace: 'desktop.synthetic',
    conversation: 'one',
    selected,
    mode: 'earliest',
  };
  const scope = {
    profile: state.profile,
    workspaceRevision: x.revision,
    epoch: 3,
    turn: 'one',
    retention: 'normal',
    transport: 'local',
    expiresAt: now + 90000,
  };
  const tasks = x.work.map((w) => ({ id: w.id, title: w.id, subjectId: w.subject, status: 'todo' }));
  const before = {
    tasks,
    subjects: [...new Set(tasks.map((t) => t.subjectId))].map((id) => ({ id, name: id })),
    sessions: [],
    exams: [],
    focusHistory: [{ id: 'earlier', durationMinutes: 20 }],
    preferences: {},
  };
  const disk = { revision: 5, data: structuredClone(before) };
  const open = () =>
    snapshotWriter('synthetic', disk.revision, {
      load: async () => structuredClone(disk),
      save: async (_, rev, data) => {
        assert.equal(rev, disk.revision);
        disk.data = structuredClone(data);
        return ++disk.revision;
      },
    });
  const review = () => {
    const turn = startTurn({
      scope: () => scope,
      signal: new AbortController().signal,
      now: () => now,
      permittedSources: () => ({ study: true }),
      current: () => ({
        prompt: 'Review',
        mode: 'source',
        language: 'en',
        selection: {
          documents: [],
          preferences: [],
          live: [subject, ...selected, ...(state.existing?.map((b) => b.session) ?? [])].map((id) => ({
            id,
            profile: scope.profile,
            subject,
            revision: '5',
          })),
        },
      }),
      page: assert.fail,
      reviewed: assert.fail,
    });
    const { batch, host } = planBatch(
      turn,
      () => ({ ...state, tasks: disk.data.tasks, sessions: disk.data.sessions }),
      () => now,
    );
    const proposal = previewBatch(disk.data, batch, host);
    const token = turn.approve(proposal, proposal.expiresAt);
    return { batch, host, proposal, save: () => commitBatch(open(), batch, host, token, () => true) };
  };
  return { state, disk, before, review };
}
test('X05 live B writer rejects a phone edit, then verifies only the rescheduled P1 and one receipt', async () => {
  const { state, disk, before, review } = scenario();
  const stale = review();
  const x = calendar(fixture.tests[1]);
  x.revision = '5';
  x.previous = compare(state.calendar).earliest.blocks;
  state.calendar = x;
  state.mode = 'repair';
  disk.data.sessions.push({ id: 'phone', date: '2027-01-05', startHour: 14, durationHours: 1 });
  await assert.rejects(stale.save);
  assert.equal(disk.revision, 5);
  const fresh = review();
  assert.equal((await fresh.save()).kind, 'committed');
  assert.equal((await fresh.save()).kind, 'duplicate');
  assert.equal(disk.revision, 6);
  assert.equal(disk.data.sessions.length, 2);
  const phone = disk.data.sessions.find((s) => s.id === 'phone');
  const p1 = disk.data.sessions.find((s) => s.id !== 'phone');
  assert.equal(phone.id, 'phone');
  assert.equal(p1.date, '2027-01-06');
  assert.equal(p1.startHour, 9);
  assert.equal(p1.durationHours, 2);
  assert.equal(p1.status, 'upcoming');
  assert.equal(p1.linkedTaskId, 'P1');
  assert.deepEqual(disk.data.focusHistory, before.focusHistory);
  assert.deepEqual(disk.data.tasks, before.tasks);
});
test('Changing a target, title, scope or time without a revision still voids the reviewed selection', async () => {
  for (const mutate of [
    (f) => (f.disk.data.tasks[2].title = 'Changed'),
    (f) => (f.disk.data.tasks[2].status = 'done'),
    (f) => (f.state.selected = []),
    (f) => (f.state.conversation = 'new'),
    (f) => (f.state.calendar.caps.subjects = 1),
    (f) => (f.state.calendar.protectedHours = [{ subject: 'Physics', start: 840, end: 900 }]),
  ]) {
    const f = scenario();
    const stale = f.review();
    mutate(f);
    await assert.rejects(stale.save);
    assert.equal(f.disk.revision, 5);
  }
});
test('Selected prerequisites are explicit, and no caller may substitute another block', () => {
  const { review } = scenario('Chemistry', ['K1', 'K2', 'R1']);
  const { batch, host } = review();
  assert.deepEqual(
    batch.rows.map((r) => r.requires),
    [[], [batch.rows[0].id], [batch.rows[1].id]],
  );
  const blocks = batch.rows.map((r) => structuredClone(r.change));
  assert.ok(host.calendar(blocks));
  assert.ok(host.calendar(blocks.slice(0, 2)));
  assert.equal(host.calendar(blocks.slice(1)), false);
  assert.equal(host.calendar([blocks[0], blocks[0]]), false);
  blocks[0].title = 'Substituted';
  assert.equal(host.calendar(blocks), false);
  assert.throws(() => scenario('Chemistry', ['K2']).review());
});

test('Reopening a saved P1 repairs its time with the same ID and never inserts a second session', async () => {
  const f = scenario();
  const x = calendar(fixture.tests[1]);
  x.revision = '5';
  x.previous = compare(f.state.calendar).earliest.blocks;
  x.retain = ['P1'];
  const prior = x.previous.find((b) => b.id === 'P1');
  f.state.existing = [{ ...prior, session: 'saved' }];
  f.state.calendar = x;
  f.state.mode = 'repair';
  const original = {
    id: 'saved',
    linkedTaskId: 'P1',
    title: 'Replay · P1',
    date: prior.date,
    subjectId: prior.subject,
    dayIndex: 1,
    startHour: 14,
    durationHours: 2,
    status: 'upcoming',
    blockType: 'study',
    countsTowardStudy: true,
  };
  f.disk.data.sessions.push(structuredClone(original), {
    id: 'phone',
    date: prior.date,
    startHour: 14,
    durationHours: 1,
  });
  const stale = f.review();
  f.disk.data.sessions[0].startHour = 13;
  await assert.rejects(stale.save);
  assert.throws(f.review);
  f.disk.data.sessions[0].startHour = 14;
  const fresh = f.review();
  assert.deepEqual(fresh.batch.rows[0].change.move.before, original);
  assert.equal((await fresh.save()).kind, 'committed');
  assert.equal(f.disk.data.sessions.length, 2);
  assert.deepEqual(
    f.disk.data.sessions.find((s) => s.id === 'saved'),
    { ...original, startHour: 9, date: '2027-01-06', dayIndex: 2 },
  );
  assert.deepEqual(f.disk.data.focusHistory, f.before.focusHistory);
});

import { tutorBlock } from './proposal.ts';
test('X06 real practice challenge invalidates a scheduled review, including its B approval', async () => {
  const x = calendar();
  const profile = 'demo',
    subject = 'Chemistry',
    revision = '5',
    now = Date.parse(x.now);
  const q = (value, unit = 'mol/L/s') => ({ value, unit, confirmed: true });
  const problem = {
    equation: '2A → 3B',
    equationConfirmed: true,
    fixedVolume: true,
    initial: q('0.80', 'mol/L'),
    final: q('0.20', 'mol/L'),
    elapsed: q('4', 's'),
  };
  const text = '2A → 3B at fixed volume. [A] falls from 0.80 to 0.20 mol/L in 4 s.';
  const ref = {
    profile,
    id: 'lab',
    revision: 'r2',
    pageIndex: 3,
    printedLabel: '3',
    extraction: '["pdf","v1",null,null]',
    start: 0,
    end: new TextEncoder().encode(text).length,
    origin: 'pin',
  };
  const scope = {
    profile,
    workspaceRevision: revision,
    turn: 'review',
    epoch: 1,
    transport: 'local',
    retention: 'normal',
    expiresAt: now + 60000,
  };
  const turn = startTurn({
    scope: () => scope,
    signal: new AbortController().signal,
    now: () => now,
    permittedSources: () => ({ study: true, notes: true, history: true }),
    current: () => ({
      prompt: 'Draft two cards and a 25-minute practice review',
      mode: 'source',
      language: 'en',
      selection: {
        documents: [ref],
        preferences: [],
        live: [subject, 'topic', 'deck'].map((id) => ({ id, profile, revision, subject })),
      },
    }),
    page: () => text,
    reviewed: () => false,
  });
  const attempt = {
    id: 'held',
    subject,
    assisted: false,
    parents: [],
    places: null,
    problem,
    submission: { disappearance: q('0.15'), normalized: q('0.15') },
  };
  let ledger = previewRecovery(undefined, {
    profile,
    operation: 'first',
    expectedRevision: 4,
    change: { kind: 'record', key: null, attempt },
  }).next;
  const deck = { id: 'deck', subjectId: subject, title: 'Review', syllabusLinks: { topicIds: ['topic'] } };
  const host = {
    turn,
    subject,
    topic: 'topic',
    read: () => ({ ref, text }),
    decks: () => [deck],
    practice: () => ledger,
  };
  const tutor = createTutor();
  const draft = tutor.read(host, { kind: 'cards', count: 2, minutes: 25, deckId: 'deck' });
  assert.equal(draft.kind, 'cards');
  assert.equal(draft.work.evidence, attempt.id);
  x.revision = revision;
  x.work = [draft.work];
  x.noPractice = true;
  const read = () => {
    if (!tutor.valid(host, draft)) throw Error('Expired evidence');
    return {
      calendar: x,
      mode: 'earliest',
      selected: [draft.work.id],
      workspace: profile,
      profile,
      conversation: 'one',
      revision: 5,
    };
  };
  assert.equal(compare(x).earliest.minutes, 0);
  assert.throws(() => tutorBlock(turn, read, 'Rate review'));
  x.noPractice = false;
  const review = tutorBlock(turn, read, 'Rate review');
  const batch = {
    profile,
    workspace: profile,
    expectedRevision: 5,
    operation: 'pair',
    subject,
    expiresAt: scope.expiresAt,
    rows: [...draft.cards, { id: 'review', requires: [], change: review.block }],
    selected: ['rate-card-1', 'review'],
  };
  const writerHost = {
    turn,
    workspace: () => profile,
    zone: () => x.zone,
    now: () => now,
    calendar: review.calendar,
    valid: () => tutor.valid(host, draft),
  };
  const data = {
    subjects: [
      { id: subject, name: subject, chapters: [{ id: 'ch', topics: [{ id: 'topic', title: 'Rates' }] }] },
    ],
    sessions: [
      {
        id: 'complete',
        status: 'completed',
        date: '2027-01-01',
        subjectId: subject,
        startHour: 9,
        durationHours: 1,
      },
    ],
    focusHistory: [{ id: 'past', durationMinutes: 60 }],
    decks: [deck],
    goals: [],
    tasks: [],
    exams: [],
    flashcards: [],
    preferences: {},
    pipRecovery: ledger,
  };
  const before = structuredClone(data);
  const preview = previewBatch(data, batch, writerHost);
  const changes = JSON.parse(preview.diff).changes;
  assert.deepEqual(
    changes.map((c) => c.id),
    batch.selected,
  );
  assert.equal(changes[1].after.durationHours, 25 / 60);
  const token = turn.approve(preview, scope.expiresAt);
  ledger = previewRecovery(ledger, {
    profile,
    operation: 'dispute',
    expectedRevision: 5,
    change: { kind: 'challenge', id: attempt.id },
  }).next;
  assert.equal(tutor.valid(host, draft), false);
  assert.equal(review.calendar([review.block]), false);
  assert.throws(() => previewBatch(data, batch, writerHost));
  let writes = 0;
  const writer = snapshotWriter('workspace', 5, {
    load: async () => ({ revision: 5, data: structuredClone(data) }),
    save: async () => {
      writes++;
      return 6;
    },
  });
  await assert.rejects(commitBatch(writer, batch, writerHost, token, () => true));
  assert.equal(writes, 0);
  assert.deepEqual(data, before);
});

test(
  'Mounted Study Tools with a synthetic desktop workspace',
  {
    skip: !process.env.PIP_DRIVER || !process.env.PIP_CHROMIUM,
  },
  async (suite) => {
    const { chromium } = await import(process.env.PIP_DRIVER + '/index.mjs');
    const ui = await build({
      stdin: {
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
        contents: `
    import {createRoot} from 'react-dom/client'
    import {AppProvider} from '../../context/AppContext'
    import {snapshotWriter} from '../../desktop/storage'
    import StudyTools from '../learning/StudyTools'
    import {CatchUp} from './CatchUp'
    import {readPlanner} from './chat'
    import {choice, identity, selectEvidence} from '../intelligence/evidence'
    window.setPins=(allowed)=>{
      const profile='desktop.synthetic'
      const materials=['A','B'].map(id=>({id,title:'Notebook '+id,updatedAt:'r1',content:id+': REVOCABLE '+id}))
      const review={
        documents:allowed?materials.map(choice):[],mode:'source',
        pins:allowed?materials.map(({id})=>identity({id,profile,kind:'note',pageIndex:0,revision:'r1'})):[]
      }
      window.mockAssistant={
        learningPolicy:{study:true,memory:true,history:true,notes:true,files:true},
        evidence:{materials,review,reviewPassages:q=>selectEvidence(profile,materials,review,q,()=>{})}
      }
      window.mount()
    }
    import {startTurn} from '../intelligence/controller'
    window.askPlanner=(prompt)=>{
      const x=window.calendar
      const profile='desktop.synthetic',revision=x.revision
      const turn=startTurn({
        scope:()=>({profile,workspaceRevision:revision,epoch:1,retention:'normal',
          turn:'chat',transport:'local',expiresAt:Date.now()+60000}),
        signal:new AbortController().signal,now:Date.now,
        permittedSources:()=>({study:true,history:true,notes:false,memory:false,files:false}),
        current:()=>({prompt,language:'en',mode:'source',selection:{
          live:[{id:'chem',subject:'chem',profile,revision}],preferences:[],documents:[]}}),
        page:()=>undefined,reviewed:()=>false
      })
      try{return readPlanner(turn,()=>x)}finally{turn.stop()}
    }
    const root=createRoot(document.getElementById('root'))
    const disk=window.disk={revision:4,data:{
      subjects:[{id:'chem',name:'Chemistry',chapters:[]}],
      tasks:['First','Second'].map((id,i)=>({id,title:id,subjectId:'chem',status:'todo',estimatedMinutes:30,
        priority:'medium',subtasks:[],description:'',dueDate:'2027-01-04',dueLabel:'Today',prerequisiteIds:i?['First']:[]})),
      sessions:[],focusHistory:[],goals:[],exams:[],preferences:{},notes:[],flashcards:[]
    }}
    window.mount=(chat=false)=>{
      const writer=snapshotWriter('workspace',disk.revision,{
        load:async()=>structuredClone(disk),
        save:async(_,rev,data)=>{
          if(rev!==disk.revision)throw Error('Stale')
          disk.data=structuredClone(data)
          return ++disk.revision
        }
      })
      root.render(<AppProvider key={disk.revision+(chat?'-chat':'-study')} workspace={{initial:structuredClone(disk.data),writer,offlineAchievements:true}}>
        {chat?<CatchUp onCalendar={x=>window.calendar=x}/>:<StudyTools close={()=>root.render(null)}/>}
      </AppProvider>)
    }
    window.mount()
  `,
      },
      bundle: true,
      write: false,
      jsx: 'automatic',
      loader: { '.css': 'empty' },
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}', 'import.meta.url': '"http://localhost/"' },
      plugins: [
        {
          name: 'synthetic-conversation',
          setup(b) {
            b.onResolve({ filter: /^\.\.\/AssistantContext$/ }, (args) =>
              /\/(scheduling|learning)\//.test(args.importer.replaceAll('\\', '/'))
                ? { path: 'conversation', namespace: 'synthetic' }
                : undefined,
            );
            b.onLoad({ filter: /.*/, namespace: 'synthetic' }, () => ({
              contents: `
      export const useAssistant=()=>({active:{id:'study',temporary:!!window.temporary,messages:[]},
        configured:[],usage:[],settings:{},evidence:{reviewPassages:()=>({pins:[]})},learningScope:'desktop.synthetic',
        learningPolicy:{study:true,history:!window.temporary,notes:false,memory:false,files:false},
        ...window.mockAssistant})
    `,
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM });
    try {
      const page = await browser.newPage({ timezoneId: 'Asia/Colombo' });
      page.setDefaultTimeout(10000);
      await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
      await page.goto('http://localhost/');
      await page.clock.setFixedTime(new Date('2027-01-04T08:00:00+05:30'));
      await page.addScriptTag({ content: ui.outputFiles[0].text });
      const button = (name) => page.getByRole('button', { name, exact: true });
      const tools = page.getByRole('dialog', { name: 'Study Tools' });
      await suite.test('Planner narrows a dependency group, cancels and saves once across the writer revision change', async () => {
        const open = async () => {
          await button('Review & plan').press('Enter');
          await page.getByText('Catch up across subjects').press('Enter');
        };
        await open();
        for (const name of ['First', 'Second']) await page.getByLabel(new RegExp('^' + name + ' ·')).check();
        for (const field of await page.getByLabel('Minutes with buffer').all()) await field.fill('30');
        await button('Add window').click();
        await button('Compare schedules').click();
        await button('Fewest moves').click();
        for (const name of ['First', 'Second']) await page.getByLabel(new RegExp('^Add · ' + name)).check();
        await button('Review selected blocks').press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Review changes' });
        await dialog.getByText(/2 selected/).waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.ok(await tools.isVisible(), 'Escape in block review must keep Study Tools open');
        assert.equal(await button('Fewest moves').getAttribute('aria-pressed'), 'true');
        assert.ok(await page.getByLabel(/^Add · Second/).isChecked());
        assert.equal(await page.evaluate(() => window.disk.data.sessions.length), 0);
        await button('Review selected blocks').press('Enter');
        await dialog.getByRole('checkbox').nth(1).uncheck();
        await dialog.getByText(/1 selected/).waitFor();
        await button('Apply selected').press('Enter');
        await page.getByText(/Saved in Planner/).waitFor();
        const saved = await page.evaluate(() => window.disk.data);
        assert.deepEqual(
          saved.sessions.map((s) => [s.linkedTaskId, s.status]),
          [['First', 'upcoming']],
        );
        assert.deepEqual(saved.focusHistory, []);
        assert.equal(Object.keys(saved.pipWriteReceipts).length, 1);
        await page.evaluate(() => window.mount());
        await page.getByText(/Saved in Planner/).waitFor({ state: 'hidden' });
        await open();
        assert.deepEqual(await page.evaluate(() => window.disk.data.sessions), saved.sessions);
        await page.keyboard.press('Escape');
        await tools.waitFor({ state: 'hidden' });
      });
      await suite.test('Temporary review and mock exams leave no saved history, materials or blocks', async () => {
        const saved = await page.evaluate(() => window.disk.data);
        await page.evaluate(() => {
          window.temporary = true;
          const key = 'studyflow.pip.learning.v1.desktop.synthetic';
          localStorage.setItem(key, JSON.stringify({ goal: 'PRIVATE GOAL' }));
          sessionStorage.setItem(key + '.session', JSON.stringify({
            title: 'PRIVATE LESSON', steps: ['A', 'B'].map(term => ({ term, definition: 'definition' })),
          }));
          window.disk.data.quizzes = [{ id: 'quiz', subjectId: 'chem', title: 'PRIVATE ATTEMPT', lastScore: 99 }];
          window.disk.data.decks = [{ id: 'deck', subjectId: 'chem', title: 'Chemistry' }];
          window.disk.data.flashcards = [{ id: 'card', deckId: 'deck', front: 'Ion', back: 'Charge', dueToday: true }];
          window.mount();
        });
        await button('Review & plan').click();
        assert.equal(await page.getByText('Catch up across subjects').count(), 0);
        await button('Flip card').click();
        await button('Preview schedule').click();
        await page.getByText('5 of 5 days selected', { exact: false }).waitFor();
        const blocked = [await button('good').count(), await button('Add selected blocks').count()];
        const historyExposed = await tools.getByText(/PRIVATE ATTEMPT/).count();
        await button('Learn').click();
        assert.equal(await tools.getByText(/PRIVATE LESSON/).count(), 0);
        assert.equal(await page.getByLabel('Learning goal').inputValue(), '');
        assert.equal(await button('Remember preferences').count(), 0);
        await page.getByLabel('Study material', { exact: true }).fill('Cation: Positive ion\nAnion: Negative ion');
        await button('Build offline lesson').click();
        await button('Start exam').click();
        await button('Grade exam').click();
        blocked.push(await button('Save study pack').count(), historyExposed);
        assert.deepEqual(blocked, [0, 0, 0, 0]);
        assert.equal(await page.evaluate(() => window.disk.data.quizzes[0].lastScore), 99);
        assert.deepEqual(await page.evaluate(() => window.disk.data.sessions), saved.sessions);
      });
      await suite.test('Local chat sees current inputs and confirmation changes for a recording backlog', async () => {
        // The same comparison is available to local chat, including confirmed
        // replays. Editing a constraint must retire the entire projection.
        await page.evaluate(() => {
          window.temporary = false;
          window.disk.data.tasks = [{ ...window.disk.data.tasks[0], id: 'Replay', title: 'Replay' }];
          window.disk.data.sessions = [8.5, 11].map((startHour, i) => ({
            id: 'live' + i, title: 'Live class', subjectId: 'chem', date: '2027-01-04',
            dayIndex: 0, startHour, durationHours: 0.5, status: 'upcoming', blockType: 'study',
          }));
          window.mount(true);
        });
        await page.getByText('Catch up across subjects').press('Enter');
        await page.getByLabel(/^Replay ·/).check();
        await page.getByLabel('Activity').selectOption('recording');
        await page.getByLabel('Minutes with buffer').fill('30');
        await page.getByLabel('I confirmed access').check();
        await page.getByLabel('Recordings on class days').fill('2');
        await button('Add window').click();
        await button('Compare schedules').click();
        await button('Estimate live return').waitFor();
        assert.ok(await page.evaluate(() => window.calendar), 'Publish current comparison to chat');
        const ask = () => page.evaluate(() => window.askPlanner('When can I rejoin live classes?'));
        assert.match((await ask()).message, /Return unconfirmed/);
        await page.getByText('Confirmed replays for classes you might miss').press('Enter');
        await page.getByLabel('Replay access confirmed').first().check();
        await page.getByLabel('Replay ID').fill('class-replay');
        await page.getByLabel('Release').fill('2027-01-04T09:30');
        await page.getByLabel('Full minutes').fill('30');
        await button('Estimate live return').click();
        await page.getByText(/Projected return 2027-01-04/).waitFor();
        assert.match((await ask()).message, /Projected live return 2027-01-04/);
        await page.getByLabel('Replay access confirmed').first().uncheck();
        assert.match((await ask()).message, /Return unconfirmed/);
        await page.getByLabel('Minutes with buffer').fill('45');
        assert.equal(await page.evaluate(() => window.calendar), undefined);
      });
      await suite.test('Stopping a lesson drops delayed output and excludes the canceled checkpoint', async () => {
        await page.evaluate(() => {
          const key = 'studyflow.pip.learning.v1.desktop.synthetic';
          localStorage.removeItem(key);
          sessionStorage.removeItem(key + '.session');
          window.mockAssistant = {
            configured: ['gemini'], online: true,
            learningPolicy: { study: true, memory: true, history: true, files: false, notes: false },
            generateLesson: (_prompt, _context, _model, _level, progress) => new Promise((resolve) => {
              const lesson = { steps: ['A', 'B'].map(term => ({ term, definition: 'LATE RESULT' })) };
              progress(JSON.stringify(lesson));
              window.late = () => {
                progress(JSON.stringify(lesson));
                resolve(lesson);
              };
            }),
            stop: () => { window.stopped = true; },
          };
          window.mount();
        });
        await page.getByLabel('Topic', { exact: true }).fill('Ions');
        await page.getByLabel(/Keep completed Gemini steps/).check();
        await button('Preview Gemini request').click();
        await button('Send to Gemini').click();
        const checkpoint = () => page.evaluate(() =>
          sessionStorage.getItem('studyflow.pip.learning.v1.desktop.synthetic.session'),
        );
        assert.match(await checkpoint(), /LATE RESULT/);
        await button('Stop generation').click();
        assert.ok(await page.evaluate(() => window.stopped));
        await page.evaluate(() => window.late());
        await button('Stop generation').waitFor({ state: 'hidden' });
        assert.equal(await tools.getByText(/LATE RESULT/).count(), 0);
        assert.equal(await checkpoint(), null);
        // A subsequent, independently approved request can still complete and
        // reopen a checkpoint under the same source and conversation binding.
        await button('Send to Gemini').click();
        await page.evaluate(() => window.late());
        await button('Save study pack').waitFor();
        assert.match(await checkpoint(), /LATE RESULT/);
        await page.evaluate(() => { window.disk.revision++; window.mount(); });
        await button('Restore steps').click();
        assert.ok(await tools.getByText(/LATE RESULT/).count());
      });
      await suite.test('A removed passage retires its offline lesson and pack preview', async () => {
        await page.evaluate(() => { window.disk.revision++; window.setPins(true); });
        await page.getByText(/2 pinned/).waitFor();
        assert.equal(await button('Restore steps').count(), 0);
        await button('Build offline lesson').click();
        await button('Save study pack').waitFor();
        assert.ok(await tools.getByText(/REVOCABLE/).count());
        await page.evaluate(() => window.setPins(false));
        await page.getByText(/0 pinned/).waitFor({ timeout: 2000 });
        assert.equal(await tools.getByText(/REVOCABLE/).count(), 0);
        assert.equal(await button('Save study pack').count(), 0);
      });
    } finally {
      await browser.close();
    }
  },
);
