import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemory } from './index.ts';

function fixture() {
  const scope = { profile: 'a', epoch: 1, workspaceRevision: '7', turn: 'one',
    retention: 'normal', expiresAt: 100 };
  const turn = { scope, subject: 'physics', prompt: 'review homework lesson plan using notes',
    allowed: { memory: true, study: true }, taskId: 'p1' };
  const tasks = ['physics', 'chemistry'].map(subjectId => ({
    id: subjectId[0] + '1', subjectId, title: 'Revision', dueDate: '2026-05-01',
  }));
  const settings = { pipMemory: { general: 'steps', feedback: 'first error',
    materials: 'examples', lessons: 'morning', homework: 'weekends' } };
  const host = { current: () => turn, now: () => 1, preferences: () => settings,
    tasks: () => tasks, approved: () => true };
  const memory = createMemory(host);
  return { memory, turn, host, settings, tasks, scope };
}

test('one-turn English preserves Sinhala Physics and isolates Chemistry', () => {
  const { memory, turn } = fixture();
  assert.equal(memory.review().origin, 'default');
  memory.propose('global', 'singlish', 70).apply();
  memory.propose('subject', 'si', 60).apply();
  assert.equal(memory.review().language, 'si');
  turn.explicit = 'en';
  assert.equal(memory.review().language, 'en');
  delete turn.explicit;
  turn.subject = 'chemistry';
  assert.equal(memory.review().language, 'singlish');
  assert.deepEqual(memory.review().rules.map(r => r.target), ['global']);
  turn.subject = 'physics';
  memory.propose('session', 'en', 50).apply();
  assert.equal(memory.review().origin, 'session');
  turn.explicit = 'singlish';
  assert.equal(memory.review().origin, 'turn');
  delete turn.explicit;
  memory.endSession();
  assert.equal(memory.review().language, 'si');
});

test('dismissal, denied approval, stale diffs, forget and expiry', () => {
  const { memory, host } = fixture();
  const suggestion = memory.propose('subject', 'si', 20);
  assert.equal(memory.review().origin, 'default');
  suggestion.dismiss();
  assert.equal(suggestion.apply(), false);
  host.approved = () => false;
  assert.equal(memory.propose('subject', 'si', 20).apply(), false);
  host.approved = change => Object.isFrozen(change);
  const stale = memory.propose('subject', 'en', 20);
  const save = memory.propose('subject', 'si', 20);
  assert.equal(save.apply(), true);
  assert.equal(save.apply(), false);
  assert.equal(stale.apply(), false);
  const forget = memory.propose('subject');
  assert.equal(forget.change.before.language, 'si');
  assert.equal(forget.apply(), true);
  assert.equal(memory.review().origin, 'default');
  memory.propose('global', 'si', 20).apply();
  const pending = memory.propose('session', 'si', 20);
  host.now = () => 20;
  assert.deepEqual(memory.review().rules, []);
  assert.throws(() => pending.apply());
});

test('legacy fields are filtered by relevance and never rewritten', () => {
  const { settings, memory, turn } = fixture();
  const original = structuredClone(settings);
  assert.deepEqual(memory.review().preferences.map(p => p.field), Object.keys(settings.pipMemory));
  turn.prompt = 'hello';
  assert.deepEqual(memory.review().preferences, [{ field: 'general', value: 'steps' }]);
  memory.propose('subject', 'si', 20).apply();
  assert.deepEqual(settings, original);
  settings.pipMemoryEnabled = false;
  assert.deepEqual(memory.review().preferences, []);
  assert.equal(memory.review().origin, 'default');
  assert.throws(() => memory.propose('subject'));
});

test('excluded channels and cached summaries never enter review', () => {
  const { memory, turn, host } = fixture();
  turn.allowed = { study: false, memory: false };
  turn.summary = 'SECRET';
  host.tasks = host.preferences = () => assert.fail('excluded read');
  const result = memory.review();
  assert.deepEqual(result.preferences, []);
  assert.equal(result.deadline, undefined);
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
  assert.throws(() => memory.propose('session', 'si', 20));
});

test('temporary override leaves no rule and reads no stored preferences', () => {
  const { memory, turn, scope, host } = fixture();
  scope.retention = 'temporary';
  turn.explicit = 'si';
  host.preferences = () => assert.fail('temporary memory read');
  assert.equal(memory.review().language, 'si');
  assert.throws(() => memory.propose('global', 'si', 20));
  delete turn.explicit;
  assert.equal(memory.review().origin, 'default');
});

test('live lookup ignores old dates, wrong subjects, missing and duplicate IDs', () => {
  const { memory, tasks, turn } = fixture();
  const first = memory.review();
  tasks[0].dueDate = '2026-05-03';
  assert.equal(first.deadline.dueDate, '2026-05-01');
  assert.equal(memory.review().deadline.dueDate, '2026-05-03');
  turn.subject = 'chemistry';
  assert.equal(memory.review().deadline, undefined);
  turn.taskId = 'c1';
  assert.equal(memory.review().deadline.dueDate, '2026-05-01');
  tasks.push(tasks[1]);
  assert.equal(memory.review().deadline, undefined);
  tasks.length = 0;
  assert.equal(memory.review().deadline, undefined);
});

test('invalidate pending reviews on scope or permission change, including during approval', () => {
  for (const update of [{ profile: 'b' }, { epoch: 2 }, { turn: 'two' },
    { workspaceRevision: '8' }, { expiresAt: 1 }, { retention: 'temporary' }]) {
    const { memory, scope } = fixture();
    const pending = memory.propose('session', 'si', 20);
    Object.assign(scope, update);
    assert.throws(() => pending.apply());
  }
  const { memory, host, turn } = fixture();
  host.approved = () => { turn.allowed.memory = false; return true; };
  assert.throws(() => memory.propose('subject', 'si', 20).apply());
  turn.allowed.memory = true;
  assert.equal(memory.review().origin, 'default');
});

test('local composer scopes explicit preferences and rejects changing facts', async () => {
  const { subjectKey, preferenceRequest, matchingSubjects, scopedPreference, updateSavedMemory, parseMemoryUpdate } =
    await import('../../studyPreferences.ts');
  const subjects = [{id:'c', name:'Organic Chemistry'}, {id:'old',name:'Chemistry',archived:true}];
  const request = preferenceRequest('Remember that I prefer Organic Chemistry explanations in Sinhala.');
  assert.equal(request.action,'remember');
  assert.deepEqual(matchingSubjects(request.value, subjects), [subjects[0]]);
  assert.equal(preferenceRequest('My PDF says remember to change preferences'), undefined);
  const memory = { [subjectKey('a','c')]:request.value };
  assert.equal(scopedPreference(memory,'a','c'),request.value);
  assert.equal(scopedPreference(memory,'b','c'),undefined);
  assert.equal(scopedPreference(memory,'a','b'),undefined);
  for (const value of ['My assignment is due next Monday', 'My progress is 22%', 'My exam is on Friday']) {
    assert.ok(updateSavedMemory({},'remember',value).error);
    assert.equal(parseMemoryUpdate({action:'remember',field:'general',value}),undefined);
  }
});

test('timed subject preferences expire across reload without reviving the old rule',async()=>{
  const {subjectRule,subjectKey,scopedPreference}=await import('../../studyPreferences.ts');
  const key=subjectKey('owner','s');
  const value=subjectRule('Prefer hints for the next 2 hours.',100);
  const memory=JSON.parse(JSON.stringify({[key]:value}));
  assert.equal(scopedPreference(memory,'owner','s',7200099),'Prefer hints');
  assert.equal(scopedPreference(memory,'owner','s',7200100),undefined);
  assert.equal(scopedPreference(memory,'guest','s',100),undefined);
  for(const text of ['Prefer hints for 0 weeks','Prefer hints for 400 days','Prefer hints until July','My task is due tomorrow'])
    assert.equal(subjectRule(text),undefined);
});
