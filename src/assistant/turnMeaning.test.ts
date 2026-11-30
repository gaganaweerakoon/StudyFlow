import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretTurn } from './turnMeaning';

const model = { provider: 'gemini' as const, model: 'test' };
const classification = { routingText: 'Explain oxidation step by step', detailed: true, explicitWrite: false, reminder: 'none' };

test('any original language reaches the read-only interpreter without workspace data', async () => {
  for (const message of ['ඔක්සිකරණය පැහැදිලි කරන්න', '酸化を説明してください', 'Explica la oxidación']) {
    const result = await interpretTurn(message, model, async function* (request) {
      assert.equal(request.prompt, message);
      assert.deepEqual(request.allowedTools, []);
      assert.deepEqual(request.history, []);
      assert.equal(request.context, '');
      assert.equal(request.studyGeneration, 'turn_intent');
      yield { type: 'text', text: JSON.stringify(classification) };
      yield { type: 'done' };
    });
    assert.deepEqual(result, classification);
  }
});

test('truncated or malformed classifications authorize no actions', async () => {
  for (const text of ['unstructured', JSON.stringify({ ...classification, explicitWrite: true })]) {
    const result = await interpretTurn('message', model, async function* () {
      yield { type: 'text', text };
      yield { type: 'done', truncated: text.startsWith('{') };
    });
    assert.equal(result.failed, true);
    assert.equal(result.explicitWrite, false);
    assert.equal(result.reminder, 'none');
  }
});

test('multilingual destination text only gets clarification status for an active question', async () => {
  for (const [text, decision] of [['තුන්වැනි ඒකකය', 'destination'], ['Cancel that note request', 'cancel']]) {
    const stream = async function* () {
      yield { type: 'text' as const, text: JSON.stringify({
        ...classification, routingText: 'Unit 3', noteClarification: decision,
      }) };
      yield { type: 'done' as const };
    };
    assert.equal((await interpretTurn(text, model, stream)).noteClarification, undefined);
    assert.equal((await interpretTurn(text, model, stream, '', 'Which unit?')).noteClarification, decision);
  }
});

test('scopeIntent is strictly opt-in, sends zero new workspace/history/attachment data, and preserves legacy inputs', async () => {
  const payload = {
    ...classification,
    detailed: false,
    routingText: 'Clear the subject context',
    scopeIntent: { action: 'clear_all' },
  };

  // Default (Companion, pending clarification, source-note, etc.): allowScopeIntent is false
  let seenPromptDefault = '';
  const defaultResult = await interpretTurn(
    'Clear the subject context',
    model,
    async function* (request) {
      seenPromptDefault = request.clientContext ?? '';
      assert.deepEqual(request.allowedTools, []);
      assert.deepEqual(request.history, []);
      assert.equal(request.context, '');
      assert.equal(request.workspaceActions, false);
      assert.equal(request.documents, undefined);
      assert.equal(request.studyGeneration, 'turn_intent');
      yield { type: 'text', text: JSON.stringify(payload) };
      yield { type: 'done' };
    },
    '2026-11-29 10:00 (Asia/Colombo)',
    'Which unit?',
    '/agenda @සංයුක්ත ගණිතය',
  );
  assert.doesNotMatch(seenPromptDefault, /scopeIntent/);
  assert.match(seenPromptDefault, /2026-11-29 10:00/);
  assert.match(seenPromptDefault, /Which unit\?/);
  assert.match(seenPromptDefault, /\/agenda @සංයුක්ත ගණිතය/);
  assert.equal(defaultResult.scopeIntent, undefined);

  // Opt-in eligible ordinary workspace turn: allowScopeIntent is true, still zero new context/history/files
  let seenPromptOptIn = '';
  const optInResult = await interpretTurn(
    'Clear the subject context',
    model,
    async function* (request) {
      seenPromptOptIn = request.clientContext ?? '';
      assert.deepEqual(request.allowedTools, []);
      assert.deepEqual(request.history, []);
      assert.equal(request.context, '');
      assert.equal(request.workspaceActions, false);
      assert.equal(request.documents, undefined);
      assert.equal(request.studyGeneration, 'turn_intent');
      yield { type: 'text', text: JSON.stringify(payload) };
      yield { type: 'done' };
    },
    '2026-11-29 10:00 (Asia/Colombo)',
    undefined,
    '/agenda @සංයුක්ත ගණිතය',
    { allowScopeIntent: true },
  );
  assert.match(seenPromptOptIn, /scopeIntent/);
  assert.match(seenPromptOptIn, /\/agenda @සංයුක්ත ගණිතය/);
  assert.deepEqual(optInResult.scopeIntent, { action: 'clear_all' });
});

test('standalone scopeIntent takes priority over bare echo workspaceRead.followUp while genuine follow-ups and competing reads/writes stay safe', async () => {
  const mkStream = (obj: Record<string, unknown>) =>
    async function* () {
      yield { type: 'text' as const, text: JSON.stringify(obj) };
      yield { type: 'done' as const };
    };

  // 1. Exact #49 after /agenda: spurious bare echo workspaceRead.followUp must not hijack drop_subject
  const optOutWithBareEcho = await interpretTurn(
    'I am not asking about com maths anymore',
    model,
    mkStream({
      routingText: 'I am not asking about com maths anymore',
      detailed: false,
      explicitWrite: false,
      reminder: 'none',
      workspaceRead: { command: 'agenda', followUp: true },
      scopeIntent: { action: 'drop_subject', subject: 'com maths' },
    }),
    '2026-11-29 10:00',
    undefined,
    '/agenda @සංයුක්ත ගණිතය',
    { allowScopeIntent: true },
  );
  assert.deepEqual(optOutWithBareEcho.scopeIntent, { action: 'drop_subject', subject: 'com maths' });
  assert.equal(optOutWithBareEcho.workspaceRead, undefined);

  // 2. Third-language subject drop preserves both original subject and concise subjectEnglish
  const thirdLangDrop = await interpretTurn(
    'Ya no pregunto sobre matemáticas combinadas',
    model,
    mkStream({
      routingText: 'I am no longer asking about Combined Mathematics',
      detailed: false,
      explicitWrite: false,
      reminder: 'none',
      scopeIntent: {
        action: 'drop_subject',
        subject: 'matemáticas combinadas',
        subjectEnglish: 'Combined Mathematics',
      },
    }),
    '',
    undefined,
    undefined,
    { allowScopeIntent: true },
  );
  assert.deepEqual(thirdLangDrop.scopeIntent, {
    action: 'drop_subject',
    subject: 'matemáticas combinadas',
    subjectEnglish: 'Combined Mathematics',
  });

  // 3. Genuine natural follow-up read without scopeIntent continues to work identically (no drift)
  const genuineFollowUp = await interpretTurn(
    'What about tomorrow?',
    model,
    mkStream({
      routingText: 'What about tomorrow?',
      detailed: false,
      explicitWrite: false,
      reminder: 'none',
      workspaceRead: { command: 'agenda', filter: 'tomorrow', followUp: true },
    }),
    '2026-11-29 10:00',
    undefined,
    '/agenda @සංයුක්ත ගණිතය',
    { allowScopeIntent: true },
  );
  assert.equal(genuineFollowUp.scopeIntent, undefined);
  assert.deepEqual(genuineFollowUp.workspaceRead, {
    command: 'agenda',
    filter: 'tomorrow',
    subject: undefined,
    chapter: undefined,
    followUp: true,
  });

  // 4. Competing actual read (non-follow-up OR refining follow-up with filter/new subject) strips scopeIntent
  const competingNewRead = await interpretTurn(
    'I am not asking about com maths anymore, show Physics tasks',
    model,
    mkStream({
      routingText: 'Not com maths, show Physics tasks',
      detailed: false,
      explicitWrite: false,
      reminder: 'none',
      workspaceRead: { command: 'tasks', subject: 'Physics', followUp: false },
      scopeIntent: { action: 'drop_subject', subject: 'com maths' },
    }),
    '',
    undefined,
    '/agenda @සංයුක්ත ගණිතය',
    { allowScopeIntent: true },
  );
  assert.equal(competingNewRead.scopeIntent, undefined);
  assert.equal(competingNewRead.workspaceRead?.command, 'tasks');

  const competingRefiningFollowUp = await interpretTurn(
    'Not com maths, show tomorrow Physics agenda',
    model,
    mkStream({
      routingText: 'Not com maths, show tomorrow Physics agenda',
      detailed: false,
      explicitWrite: false,
      reminder: 'none',
      workspaceRead: { command: 'agenda', filter: 'tomorrow', subject: 'Physics', followUp: true },
      scopeIntent: { action: 'drop_subject', subject: 'com maths' },
    }),
    '',
    undefined,
    '/agenda @සංයුක්ත ගණිතය',
    { allowScopeIntent: true },
  );
  assert.equal(competingRefiningFollowUp.scopeIntent, undefined);
  assert.equal(competingRefiningFollowUp.workspaceRead?.filter, 'tomorrow');

  // 5. Hard competing intents (write, memory, detailed, reminder, clarification) and invalid shapes fail closed
  const competingCases: Record<string, unknown>[] = [
    { routingText: 'Clear notes', explicitWrite: true, tool: 'create_note', detailed: false, reminder: 'none', scopeIntent: { action: 'clear_all' } },
    { routingText: 'Remember preference', explicitWrite: false, detailed: false, reminder: 'none', memoryUpdate: { action: 'remember', field: 'general', value: 'brief' }, scopeIntent: { action: 'clear_all' } },
    { routingText: 'Explain matrices', explicitWrite: false, detailed: true, reminder: 'none', scopeIntent: { action: 'clear_all' } },
    { routingText: 'Remind me', explicitWrite: false, detailed: false, reminder: 'request', scopeIntent: { action: 'clear_all' } },
    { routingText: 'Invalid action', explicitWrite: false, detailed: false, reminder: 'none', scopeIntent: { action: 'delete_subject', subject: 'Physics' } },
    { routingText: 'Empty drop subject', explicitWrite: false, detailed: false, reminder: 'none', scopeIntent: { action: 'drop_subject', subject: '   ' } },
  ];
  for (const raw of competingCases) {
    const res = await interpretTurn('test', model, mkStream(raw), '', undefined, undefined, { allowScopeIntent: true });
    assert.equal(res.scopeIntent, undefined, `Expected scopeIntent stripped for ${JSON.stringify(raw)}`);
  }
});
