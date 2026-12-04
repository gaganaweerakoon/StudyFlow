import test from 'node:test';
import assert from 'node:assert/strict';
import { replyHistory } from './replyHistory';

test('reply history preserves prior facts in order and excludes incomplete assistant messages', () => {
  assert.deepEqual(replyHistory([
    { role: 'user', text: 'My test covers oxidation numbers.' },
    { role: 'assistant', text: 'Let’s do a worked example.', state: 'complete' },
    { role: 'assistant', text: 'An unfinished answer', state: 'stopped' },
    { role: 'assistant', text: 'Provider failure', state: 'error' },
    { role: 'user', text: 'Use the same example.' },
  ]), [
    { role: 'user', text: 'My test covers oxidation numbers.' },
    { role: 'assistant', text: 'Let’s do a worked example.' },
    { role: 'user', text: 'Use the same example.' },
  ]);
});

test('reply history keeps the newest turns within message and total character budgets', () => {
  const shortTurns = Array.from({ length: 20 }, (_, index) => ({ role: 'user' as const, text: String(index) }));
  assert.deepEqual(replyHistory(shortTurns), shortTurns.slice(-16));

  const longTurns = Array.from({ length: 6 }, (_, index) => ({ role: 'user' as const, text: String(index).repeat(10_000) }));
  const history = replyHistory(longTurns);
  assert.equal(history.map(turn => turn.text[0]).join(''), '2345');
  assert.ok(history.every(turn => turn.text.length === 6_000 && turn.text.endsWith('…')));
});

test('explicit memory instructions stay local even when older rows have no command metadata', () => {
  assert.deepEqual(replyHistory([
    {role:'user',text:'Ordinary request about earlier context'},
    {role:'user',text:'  /ReMeMbEr feedback: private local preference'},
    {role:'assistant',text:'Memory updated · Feedback preferences',state:'complete'},
    {role:'user',text:'Rendered local instruction',commandInput:'/forget feedback'},
    {role:'user',text:'/remembering is not a recognized command'},
  ]), [
    {role:'user',text:'Ordinary request about earlier context'},
    {role:'assistant',text:'Memory updated · Feedback preferences'},
    {role:'user',text:'/remembering is not a recognized command'},
  ]);
});

test('recall results and queries stay local without suppressing an ordinary assistant reply', () => {
  assert.deepEqual(replyHistory([
    {role:'user',text:'/recall first local query'},
    {role:'assistant',text:'Legacy recall copied private memory',state:'complete',localCommand:true},
    {role:'user',text:'Rendered query',commandInput:'/recall second local query'},
    {role:'assistant',text:'Identifiable recall copied private memory',state:'complete',recallLinks:[{id:'chat'}]},
    {role:'user',text:'Explain ionic bonds'},
    {role:'assistant',text:'An ordinary explanation',state:'complete'},
  ]), [
    {role:'user',text:'Explain ionic bonds'},
    {role:'assistant',text:'An ordinary explanation'},
  ]);
});
