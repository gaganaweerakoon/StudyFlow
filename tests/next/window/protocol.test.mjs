import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WindowLink, transcript } from '../../../.studyflow-preview/src/assistant/window/protocol.ts';

const hello = { type:'ready', client:'a', started:1, instance:1 };
test('heartbeats cannot rearm sends, delayed intents cannot cross chats or revisions', () => {
  const link = new WindowLink();
  assert.ok(link.connect(hello));
  const send = { ...hello, type:'send', seq:1, revision:link.revision, session:'physics' };
  assert.ok(!link.accept(send,'chemistry'));
  assert.ok(link.accept(send,'physics'));
  assert.ok(link.connect(hello));
  assert.ok(!link.accept(send,'physics'));
  assert.ok(!link.accept({...send,seq:2},'physics'));
  assert.ok(!link.accept({...send,revision:link.revision},'physics'));
  assert.ok(!link.accept({...send,seq:NaN,revision:link.revision},'physics'));
});
test('reload and close retire the old client and late close cannot kill a reopened window', () => {
  const link = new WindowLink();
  assert.ok(link.connect(hello));
  assert.ok(link.connect({...hello,client:'b',started:2}));
  assert.ok(!link.connect(hello));
  assert.ok(!link.accept({...hello,type:'stop',revision:link.revision,seq:1,session:'a'},'a'));
  assert.ok(link.close(1));
  assert.ok(!link.connect({...hello,started:3}));
  assert.ok(link.connect({...hello,instance:2,client:'c'}));
  assert.ok(!link.close(1));
  assert.equal(link.client,'c');
});
test('projection bounds visible text and excludes hidden material, review payloads and revoked names', () => {
  const row = {id:'a',role:'assistant',text:'visible',sources:['secret'],generatedImage:{base64:'secret'},attachment:'secret'};
  const rows = transcript([row,{...row,hidden:true},{...row,role:'system'},
    {...row,localCommand:true},{...row,text:'secret',edit:{}}],false);
  assert.equal(rows.length,2);
  assert.equal(rows[0].text,'visible');
  assert.doesNotMatch(JSON.stringify(rows),/secret/);
  const many = transcript(Array(500).fill({...row,text:'a'.repeat(20000)}),true);
  assert.equal(many.length,32);
  assert.ok(many.every(r=>r.text.length<12100));
});
