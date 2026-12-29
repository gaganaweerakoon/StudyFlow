import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendar } from './fixtures.mjs';
import { startTurn } from '../intelligence/controller/index.ts';
import { readPlanner } from './chat.ts';

function turn(prompt, language = 'en', allowed = true, retention = 'normal') {
  const scope = {
    profile: 'synthetic',
    workspaceRevision: 'original',
    epoch: 3,
    turn: 'one',
    retention,
    transport: 'local',
    expiresAt: 100,
  };
  const live = allowed
    ? ['Chemistry', 'Physics'].map((subject) => ({
        id: subject,
        subject,
        profile: scope.profile,
        revision: scope.workspaceRevision,
      }))
    : [];
  return startTurn({
    scope: () => scope,
    signal: new AbortController().signal,
    now: () => 1,
    permittedSources: () => ({ study: allowed, history: false, notes: false, files: false, memory: false }),
    current: () => ({
      prompt,
      language,
      mode: 'source',
      selection: { live, preferences: [], documents: [] },
    }),
    page: () => undefined,
    reviewed: () => false,
  });
}
const cases = [
  [
    'limits',
    'How many recordings fit on class days?',
    'පන්ති දවසට පටිගත කිරීම් කීයක් ද?',
    'class dawasata recordings keeyada?',
  ],
  [
    'expiry',
    'Which recording expires soon?',
    'පටිගත කිරීම කල් ඉකුත් වෙන්නේ කවදාද?',
    'recording eka expire wenne kawadada?',
  ],
  [
    'repair',
    'Reschedule my missed lessons',
    'මඟ හැරුණු පාඩම් නැවත සැලසුම් කරන්න',
    'miss una classes ayeth plan karanna',
  ],
  ['pause', 'Plan without practice', 'පුහුණුව නැතුව සැලසුම් කරන්න', 'practice nathuwa plan karanna'],
  [
    'return',
    'When can I rejoin live classes?',
    'සජීවී පන්තියට ආපසු යන්න පුළුවන් කවදාද?',
    'live class ekata aye yanna puluwan kawadada?',
  ],
];
for (const [i, language] of ['en', 'si', 'singlish'].entries()) {
  test('Development prompts only · ' + language, () => {
    for (const row of cases) {
      const result = readPlanner(turn(row[i + 1], language), calendar);
      assert.equal(result.kind, 'plan');
      assert.equal(result.intent, row[0]);
      assert.ok(result.message.length > 10);
      if (row[0] === 'pause') assert.equal(result.plan.minutes, 480);
      if (row[0] === 'return') assert.match(result.message, /2027-01-06/);
    }
  });
}
test('No access before permission, no hidden channel, no unrelated or stale output', () => {
  const fail = () => assert.fail('unauthorized read');
  assert.equal(readPlanner(turn('Plan my backlog', 'en', false), fail).kind, 'denied');
  assert.equal(readPlanner(turn('Plan my backlog', 'en', true, 'temporary'), fail).kind, 'denied');
  assert.equal(readPlanner(turn('Explain the Physics equation'), fail).kind, 'unhandled');
  assert.equal(readPlanner(turn('Plan my backlog'), () => undefined).kind, 'clarify');
  assert.equal(
    readPlanner(turn('Plan my backlog'), () => ({ ...calendar(), revision: 'changed' })).kind,
    'denied',
  );
  assert.equal(
    readPlanner(turn('Plan my backlog'), () => ({ ...calendar(), verifiedSubjects: ['hidden'] })).kind,
    'denied',
  );
  const x = calendar();
  x.work[0].subject = 'unselected';
  assert.equal(readPlanner(turn('Plan my backlog'), () => x).kind, 'denied');
});

test('No leakage from unselected reference rows or revoked reads', () => {
  const x = calendar();
  x.previous = [{ id: 'other', subject: 'other', kind: 'review', date: '2027-01-04', start: 540, end: 570 }];
  assert.equal(readPlanner(turn('Replan my backlog'), () => x).kind, 'denied');
  const t = turn('Replan my backlog');
  assert.equal(
    readPlanner(t, () => {
      t.stop();
      return calendar();
    }).kind,
    'denied',
  );
});

test('Local planner replies use readable current names and avoid leaking internal IDs', () => {
  const x = calendar();
  x.work[0].id = 'task-987654';
  x.work[1].requires = ['task-987654'];
  const label = (kind, id) => {
    if (kind === 'subject') return id === 'Chemistry' ? 'Lab science' : 'Mechanics';
    return id === 'task-987654' ? 'Reaction\nrates' : undefined;
  };
  for (const prompt of ['Plan my backlog', 'Which recording expires soon?', 'When can I rejoin live classes?']) {
    const answer = readPlanner(turn(prompt), () => x, label);
    assert.equal(answer.kind, 'plan');
    assert.match(answer.message, /Reaction rates/);
    assert.doesNotMatch(answer.message, /987654|K2|P1|R1|Chemistry|Physics/);
    if (prompt.includes('live')) assert.match(answer.message, /Lab science/);
  }
  const denied = turn('Plan my backlog', 'en', false);
  assert.equal(readPlanner(denied, assert.fail, assert.fail).kind, 'denied');
  const t = turn('Plan my backlog');
  assert.equal(readPlanner(t, () => x, () => {
    t.stop();
    return 'No longer allowed';
  }).kind, 'denied');
});

test('Projected replay IDs cannot be used for workspace lookups', () => {
  const x = calendar();
  x.work = [{ ...x.work[2], minutes: 30, release: '2027-01-04T10:00' }];
  x.fixed = [
    { id: 'missed', subject: 'Physics', kind: 'live', date: '2027-01-04', start: 540, end: 570,
      replay: { id: 'unrelated-id', available: true, minutes: 30, release: '2027-01-04T10:30' } },
    { id: 'next', subject: 'Physics', kind: 'live', date: '2027-01-06', start: 720, end: 750 },
  ];
  const answer = readPlanner(turn('When can I rejoin live classes?'), () => x, (kind, id) => {
    assert.notEqual(id, 'unrelated-id');
    return kind === 'task' ? 'Forces' : 'Mechanics';
  });
  assert.equal(answer.kind, 'plan');
  assert.match(answer.message, /Replay 1 · Mechanics/);
  assert.doesNotMatch(answer.message, /unrelated-id/);
});
