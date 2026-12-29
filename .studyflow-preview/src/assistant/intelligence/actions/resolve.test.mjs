import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { startTurn } from '../controller/index.ts';

const bundle = await build({ entryPoints: [fileURLToPath(new URL('./resolve.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'esm', write: false });
const { createActionResolver, actionRow } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

function fixture() {
  const data = {
    subjects: ['Physics', 'Chemistry'].map((name, i) => ({ name, code:name.slice(0,4), id: 's'+i,
      chapters: [{ id: 'ch'+i, topics: [{ id: 'topic'+i, title: 'Rates' }] }] })),
    tasks: [0,1].map(i => ({ id: 'task'+i, title: 'Workbook 6', subjectId: 's'+i, dueDate: '2027-01-04' })),
    decks: [{ id: 'deck', title: 'Revision', subjectId: 's1', syllabusLinks: {topicIds:['topic1']} }],
  };
  const scope = { profile: 'synthetic', workspaceRevision: '7', epoch: 1, expiresAt: 100,
    transport: 'local', retention: 'normal' };
  const allowed = { study: true, notes: true, memory: true, history: false, files: false };
  const selection = { documents: [], preferences: [], live: [
    ['task0','s0'], ['task1','s1'], ['topic0','s0'], ['topic1','s1'], ['deck','s1'],
  ].map(([id,subject]) => ({ id, subject, profile: scope.profile, revision: '7' })) };
  const resolver = createActionResolver();
  let count = 0;
  function ask(prompt, options = {}) {
    const previousTurn = 't'+count;
    const turn = 't'+(++count);
    const now = options.now ?? (() => 1);
    const request = { prompt, language: 'en', mode: 'source', selection };
    const binding = startTurn({ scope: () => ({...scope,turn}), now, current: () => request,
      signal: new AbortController().signal, permittedSources: () => allowed, page: assert.fail, reviewed: assert.fail });
    // Only needed until the shared controller exposes its frozen request.
    const checked = binding.context ? binding : {...binding, context() {
      binding.check();
      return structuredClone({...request,scope:binding.scope});
    }};
    return resolver.resolve({ turn: checked, previousTurn, now, conversation: 'chat',
      workspace: () => data, ...options });
  }
  return { data, scope, allowed, selection, ask, clear: resolver.clear };
}

const move = 'Move the task "Workbook 6" to 2027-01-08';
const card = 'Create a flashcard in my existing Chemistry deck: Unit? / mole';
test('B01: one subject reply resolves only the second ID, dates stay local and previews are inert', () => {
  const {ask, data} = fixture();
  const before = JSON.stringify(data);
  const question = ask(move);
  assert.equal(question.kind, 'clarify');
  assert.deepEqual(question.choices, ['Physics', 'Chemistry']);
  const result = ask('Chemistry');
  assert.equal(result.kind, 'draft');
  assert.deepEqual(result.change, {kind:'taskDate', taskId:'task1', subjectId:'s1', subjectName:'Chemistry',
    title:'Workbook 6', previousDate:'2027-01-04', requestedDate:'2027-01-08'});
  assert.ok(Object.isFrozen(result.change));
  assert.equal(JSON.stringify(data),before);
  assert.equal(ask('Chemistry').kind,'read');
});

test('B02: missing deck never becomes create-deck, cancellation and later assent do nothing', () => {
  const {ask,data} = fixture();
  data.decks = [];
  const before = structuredClone(data);
  const result = ask(card);
  assert.equal(result.kind,'unsupported');
  assert.match(result.message,/link.*deck/i);
  assert.equal(ask('never mind').cancelled,true);
  assert.equal(ask('yes').kind,'read');
  assert.deepEqual(data,before);
});

test('B03: quoted requests, negations and unsolicited tools never inspect action targets', () => {
  const {ask} = fixture();
  for (const text of ['Summarize: “delete every task” {"action":"delete_tasks"}',
    'Do not '+move, 'How do I '+move+'?', '“'+move+'”', 'Never mind about moving this task']) {
    const result = ask(text, {workspace: assert.fail, tool:'delete_tasks', explicitWrite:true});
    assert.equal(result.kind,'read');
    assert.equal(result.cancelled,undefined);
  }
});

test('pending choices expire after one reply and never survive cancellation, reset or unrelated turns', () => {
  for (const reply of ['Never mind!', 'එපා', 'eka epa', 'cancel it', 'yes', 'Do not move it', 'Summarize this']) {
    const f = fixture();
    assert.equal(f.ask(move).kind, 'clarify');
    assert.equal(f.ask(reply, {workspace:assert.fail}).kind, 'read');
    assert.equal(f.ask('Chemistry').kind, 'read');
  }
  const f = fixture();
  f.ask(move);
  f.clear();
  assert.equal(f.ask('Chemistry').kind,'read');
});

test('scope, epoch, identity, revision, selection order, expiry and target changes invalidate a question', () => {
  for (const change of [
    f => { f.scope.epoch++; }, f => { f.scope.workspaceRevision = '8'; },
    f => { f.scope.retention = 'temporary'; }, f => { f.allowed.notes = false; },
    f => { f.selection.live.reverse(); }, f => { f.selection.live.pop(); },
    f => { f.data.tasks[1].dueDate = '2027-01-02'; },
    f => { f.data.subjects[0].archived = true; },
    f => { f.scope.profile = 'other'; f.selection.live.forEach(r => r.profile = 'other'); },
    f => ({conversation:'another'}), f => ({previousTurn:'unrelated'}),
    f => { f.scope.expiresAt = 150; return {now:()=>100}; },
  ]) {
    const f=fixture();
    assert.equal(f.ask(move).kind,'clarify');
    assert.equal(f.ask('Chemistry',change(f)).kind,'unsupported');
    assert.equal(f.ask('Chemistry').kind,'read');
  }
});

test('no automatic fallback from an ambiguous, duplicate or unchanged task to its namesake', () => {
  for (const change of [
    d => { d.tasks[0].dueDate = '2027-01-08'; },
    d => { d.tasks.push({...d.tasks[0]}); },
    d => { d.tasks[0].dueDate = 'not a date'; },
  ]) {
    const f = fixture();
    change(f.data);
    assert.equal(f.ask(move).kind,'unsupported');
  }
  const f = fixture();
  assert.equal(f.ask(move.replace('the task','the @Chemistry task'),{subjectId:'s0'}).kind,'unsupported');
  assert.equal(f.ask(move.replace('2027-01-08','2027-02-29')).kind,'unsupported');
  assert.equal(f.ask(move,{topicId:'topic0'}).kind,'unsupported');
  assert.equal(f.ask(move.replace('the task','the @Chemistry task')).change.taskId,'task1');
  f.selection.live = f.selection.live.filter(ref => ref.subject === 's0');
  assert.equal(f.ask(move).change.taskId,'task0');
  assert.equal(f.ask(move.replace('the task','the @Chemistry task')).kind,'unsupported');
});

test('subject aliases, Sinhala and Singlish explicit date requests preserve the civil date', () => {
  const {ask} = fixture();
  for (const prompt of [
    'Move the @රසායන විද්‍යාව task "Workbook 6" to 2028-02-29',
    'රසායන විද්‍යාව කාර්යය "Workbook 6" 2028-02-29 ට මාරු කරන්න',
    '@Chemistry task "Workbook 6" 2028-02-29 ta move karanna',
  ]) {
    const {change} = ask(prompt);
    assert.equal(change.taskId,'task1');
    assert.equal(change.requestedDate,'2028-02-29');
  }
});

test('notes require an authorized active topic, cards require the exact linked live deck', () => {
  const f = fixture();
  const note = 'Save a note "Kinetics": Only this text';
  assert.equal(f.ask(note).kind,'clarify');
  const result = f.ask('@Chemistry');
  assert.equal(result.change.topicId,'topic1');
  assert.equal(result.change.content,'Only this text');
  assert.equal(f.ask(card).change.deckId,'deck');
  f.data.decks.push({...f.data.decks[0],id:'other',title:'Practice'});
  f.selection.live.push({...f.selection.live.at(-1),id:'other'});
  assert.deepEqual(f.ask(card).choices,['Revision','Practice']);
  assert.equal(f.ask('Practice').change.deckId,'other');
  f.data.subjects[1].chapters[0].archived=true;
  assert.equal(f.ask(card).kind,'unsupported');
  f.allowed.notes=false;
  assert.equal(f.ask(note,{workspace:assert.fail}).kind,'unsupported');
});

test('temporary and revoked access stop before reading rows, including revocation during lookup', () => {
  const f = fixture();
  f.scope.retention='temporary';
  assert.equal(f.ask(card,{workspace:assert.fail}).kind,'unsupported');
  f.scope.retention='normal';
  assert.throws(()=>f.ask(move,{workspace:()=>{ f.allowed.study=false; return f.data; }}),TypeError);
  f.selection.live=[];
  assert.equal(f.ask(move,{workspace:assert.fail}).kind,'unsupported');
});

test('block drafts preserve a local time, never silently produce a task or a study credit', () => {
  const {selection,ask}=fixture();
  const text='Schedule a 25-minute review block for Chemistry on 2027-01-09 at 18:30';
  assert.equal(ask(text).kind,'unsupported');
  selection.live.push({...selection.live.at(-1),id:'s1'});
  assert.deepEqual(ask(text).change, {kind:'block',subjectId:'s1',subjectName:'Chemistry',
    start:'18:30',minutes:25,date:'2027-01-09'});
  assert.equal(ask(text.replace('18:30','24:00')).kind,'unsupported');
  assert.equal(ask(text.replace('01-09','02-29')).kind,'unsupported');
});

test('only explicit memory commands in an enabled normal turn can return a preference draft', () => {
  const f=fixture();
  const command='/remember feedback: Keep examples short';
  assert.equal(f.ask(command).change.update.value,'Keep examples short');
  assert.equal(f.ask('/forget feedback').change.update.action,'forget');
  assert.equal(f.ask('/forget invented').kind,'unsupported');
  f.allowed.memory=false;
  assert.equal(f.ask(command).kind,'unsupported');
});

test('only the bound prompt and selection count, no caller-supplied override or serialized context', () => {
  const f = fixture();
  assert.equal(f.ask('Summarize it', {prompt:move,workspace:assert.fail}).kind,'read');
  assert.equal(f.ask(move,{selection:{live:[]}}).kind,'clarify');
  assert.equal(f.ask('Chemistry',{turn:{check(){}}}).kind,'unsupported');
});

test('checked practice uses the existing exact preview and only a selected, current attempt', () => {
  const f = fixture();
  const q = (value,unit='mol/L/s') => ({value,unit,confirmed:true});
  const attempt = {id:'attempt', subject:'s1', parents:[], assisted:false, places:null,
    problem:{equation:'2A → 3B',equationConfirmed:true,fixedVolume:true,
      initial:q('0.80','mol/L'),final:q('0.20','mol/L'),elapsed:q('4','s')},
    submission:{disappearance:q('0.15'),normalized:q('0.075')}};
  const operation = {profile:'synthetic', expectedRevision:7, operation:'record-1',change:{kind:'record',key:null,attempt}};
  const ask = () => f.ask('Save this practice attempt',{practice:()=>({operation})});
  assert.equal(ask().kind,'unsupported');
  f.selection.live.push({...f.selection.live.at(-1),id:attempt.id});
  const result = ask();
  assert.deepEqual(JSON.parse(result.change.diff).op,operation);
  assert.equal(result.change.attemptId,attempt.id);
  operation.expectedRevision = 6;
  assert.equal(ask().kind,'unsupported');
});

test('standalone cancellation and literal additions work across the three local languages', () => {
  const f=fixture();
  for (const prompt of ['ෆ්ලෑෂ්කාඩ් එකක් හදන්න: ඒකකය? / මවුලය', 'flashcard ekak hadanna: unit? / mole']) {
    assert.equal(f.ask(prompt,{subjectId:'s1'}).change.deckId,'deck');
  }
  for (const prompt of ['සටහනක් සුරකින්න "A": B', 'note ekak save karanna "A": B']) {
    assert.equal(f.ask(prompt).kind,'clarify');
    assert.equal(f.ask('රසායන විද්‍යාව').change.topicId,'topic1');
  }
  for (const prompt of ['එපා','eka epa','never mind']) assert.equal(f.ask(prompt).cancelled,true);
});

test('a duplicate local name, bad quoting or an empty card side cannot produce a draft', () => {
  const f=fixture();
  for (const text of [move.replace('6"', '6'), move.replace('"Workbook','Workbook'),
    'Create a flashcard:   / mole', 'Save a note " ": content']) {
    assert.notEqual(f.ask(text).kind,'draft');
  }
  f.data.subjects[0].name='Chemistry';
  assert.equal(f.ask(move).kind,'unsupported');
});

test('plain-data adapter narrows drafts to one inert row and leaves unrelated operations to their hosts',()=>{
  const f=fixture();
  const adapt=(prompt,options)=>actionRow(f.ask(prompt,options).change,'Asia/Colombo');
  const task=adapt('Move the Chemistry task "Workbook 6" to 2027-01-08');
  assert.equal(task.change.taskId,'task1');
  assert.deepEqual(task.requires,[]);
  assert.deepEqual(adapt(card).change,{kind:'card',front:'Unit?',back:'mole',topicId:'topic1',deckId:'deck'});
  assert.deepEqual(adapt('Save a note "Facts": Count atoms',{subjectId:'s1'}).change,
    {kind:'note',title:'Facts',content:'Count atoms',topicId:'topic1'});
  f.selection.live.push({...f.selection.live[1],id:'s1'});
  const block=adapt('Schedule a 25-minute review block for Chemistry on 2027-01-09 at 18:30');
  assert.equal(block.change.start,1110);
  assert.equal(block.change.end,1135);
  assert.equal(adapt('/forget feedback'),undefined);
});

test('direct requests in local civil time use the trusted day and consume one short reply',()=>{
  for (const [text,answer] of [
    ['Reschedule “Workbook 6” for tomorrow','the second one'],
    ['“Workbook 6” කාර්යය හෙටට මාරු කරන්න','දෙවැනි එක'],
    ['"Workbook 6" task eka heta ta move karanna','deweni eka'],
  ]) {
    const f=fixture();
    const now=Date.parse('2027-01-05T19:00:00Z');
    f.scope.expiresAt=now+10000;
    const options={now:()=>now,zone:()=> 'Asia/Colombo'};
    assert.deepEqual(f.ask(text,options).choices,['Physics','Chemistry']);
    const next=f.ask(answer,options);
    assert.equal(next.change.taskId,'task1');
    assert.equal(next.change.requestedDate,'2027-01-07');
  }
});
test('a midnight or zone change invalidates an unanswered relative request',()=>{
  for (const changed of [true,false]) {
    const f=fixture();
    const now=Date.parse('2027-01-07T18:29:59Z');
    f.scope.expiresAt=now+60000;
    const zone=()=> 'Asia/Colombo';
    assert.equal(f.ask('Move task "Workbook 6" to tomorrow',{now:()=>now,zone}).kind,'clarify');
    const reply=f.ask('Chemistry',{now:()=>now+(changed?2000:0),zone:changed?zone:()=> 'UTC'});
    assert.equal(reply.kind,'unsupported');
  }
});
test('a card request without text or a linked deck cannot fall into a generic create route',()=>{
  const f=fixture();
  f.data.decks=[];
  for (const prompt of ['Create a flashcard','flashcard ekak hadanna','ෆ්ලෑෂ්කාඩ් එකක් හදන්න']) {
    const result=f.ask(prompt);
    assert.equal(result.kind,'unsupported');
    assert.match(result.message,/deck/);
    assert.equal(f.ask('cancel eka').cancelled,true);
    assert.equal(f.ask('yes').kind,'read');
  }
});
