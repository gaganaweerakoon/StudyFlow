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
