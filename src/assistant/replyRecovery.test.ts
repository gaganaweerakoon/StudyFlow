import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partialProse, continuationSnapshot } from './replyRecovery.ts';
import { sendChat } from './chatClient.ts';
import type { ChatMessage } from './AssistantContext';
import { CHAT_LIMITS } from './protocol.ts';

const question: ChatMessage = { id: 'q', role: 'user', text: 'Explain momentum' };
const answer: ChatMessage = { id: 'a', role: 'assistant', text: 'Impulse changes momentum.',
  state: 'stopped', partialReply: 'interrupted' };

test('unfinished visual blocks preserve readable text and strip unfinished markup', () => {
  assert.equal(partialProse('Part 1\n```svg\n<svg>'), 'Part 1');
  assert.equal(partialProse('Part 1\n```pip-interactive\n{"controls":'), 'Part 1');
  assert.equal(partialProse('Part 1\n```pip-edit\n{"action":"create_task"'), 'Part 1');
  assert.equal(partialProse('{"action":"create_task"}'), '');
  const complete = 'Diagram\n```svg\n<svg></svg>\n```';
  assert.equal(partialProse(complete), complete);
});

test('continue uses only the latest question and final 6000 characters of the stopped answer', () => {
  const result = continuationSnapshot([{ ...question, id:'early',text:'PRIVATE' }, question,
    { ...answer, text: 'BEGIN' + 'x'.repeat(6000) + 'END' }], answer.id)!;
  assert.equal(result.history.length,2);
  assert.equal(result.history[0].text,question.text);
  assert.equal(result.history[1].text.length,6000);
  assert.ok(result.history[1].text.endsWith('END'));
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.deepEqual(result.files,[]);
  assert.equal(result.study,'');
});

test('stale continuations, file turns, workspace actions and pending writes stay isolated', () => {
  for (const messages of [
    [question,answer,question], [question,{ ...answer,state:'complete' as const }],
    [{...question,attachment:'private.pdf'},answer], [question,{...answer,savePending:true}],
    [question,{...answer,appliedActions:['changed']}], [question,{...answer,localCommand:true}],
    [{...question,commandInput:'/tasks'},answer], [question,{...answer,pdfNoteQuestionId:'pending'}],
  ]) assert.equal(continuationSnapshot(messages,answer.id),undefined);
  assert.equal(continuationSnapshot([question,answer],'stale'),undefined);
});

test('extended reply settings fit the native ceiling and image generation stops before dispatch', async () => {
  assert.deepEqual(CHAT_LIMITS.response.slice(-2),[32768,65536]);
  const request = { provider:'gemini' as const, model:'gemini-3.5-flash-lite', maxOutput:65536 as const,
    prompt:'test', context:'', history:[], generateImage:true };
  const stream = sendChat(request, undefined, new AbortController().signal,
    {beforeDispatch: () => assert.fail('unexpected provider dispatch')}, () => assert.fail('unexpected activity'));
  const first = await stream.next();
  assert.ok(!first.done && first.value.type === 'error');
  assert.equal((await stream.next()).done,true);
});
