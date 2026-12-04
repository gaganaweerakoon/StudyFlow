import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectInteractiveReply, isolateMalformedInteractiveFence } from './interactiveReply';

const before='Read the **area** under the graph. $s=\\frac{1}{2}vt$';
const after='Therefore the answer is **16 m**.';
const ticks=String.fromCharCode(96).repeat(3);
const bad=ticks+'pip-interactive\n{"spec": malformed}\n'+ticks;
const block=(fence:string,left=before,right=after)=>left+'\n\n'+fence+'\n\n'+right;

test('isolate only an exact independent malformed diagram, preserving adjacent Markdown and CRLF',()=>{
  assert.equal(inspectInteractiveReply(block(bad)).invalid,true);
  assert.deepEqual(isolateMalformedInteractiveFence(block(bad)),{before:before+'\n\n',after:'\n\n'+after});
  const crlf=(before+'\n\n~~~interactive\n{}\n~~~\n\n'+after).replaceAll('\n','\r\n');
  assert.deepEqual(isolateMalformedInteractiveFence(crlf),{before:before+'\r\n\r\n',after:'\r\n\r\n'+after});
  assert.deepEqual(isolateMalformedInteractiveFence(bad+'\n\n'+after),{before:'',after:'\n\n'+after});
  assert.deepEqual(isolateMalformedInteractiveFence(before+'\n\n'+bad),{before:before+'\n\n',after:''});
});

test('do not splice ambiguous, nested, unclosed, quoted, adjacent, or unfenced material',()=>{
  for(const reply of [
    block(bad+'\n\n'+bad),
    block(bad.slice(0,-3)),
    block(bad.replace(/\n/g,'\n> ')),
    block('  '+bad),
    block(ticks+'pip-interactive\n{"v":"'+ticks+'"}\n'+ticks),
    block(ticks+'pip-interactive\n{}\n '+ticks),
    block(bad+'\u00a0'),
    block(bad.replaceAll('\n','\u2028')),
    block(ticks+'pip-interactive\n{}\n\`\`\`\`'),
    before+'\n'+bad+'\n\n'+after,
    before+'\n\n'+bad+'\n'+after,
    block(bad,before+'\n<script>'),
    block(bad,before+'\n<!-- inert? -->'),
    block(bad,before+'\n\n'+ticks+'js\nconsole.log(1)\n'+ticks),
    block(bad,before,after+'\n\n{"unfenced": "private"}'),
    block(bad,before,after+'\n\n{\n  123\n}'),
    block('<input><script></script>'),
    block('{"unfenced": "private"}'),
    bad,
  ]) assert.equal(isolateMalformedInteractiveFence(reply),undefined,reply);
});

test('do not splice a healthy validated widget or an over-limit response',()=>{
  const healthy=ticks+'pip-interactive\n'+JSON.stringify({
    title:'Readout',
    controls:[{id:'v',type:'slider',label:'Speed',min:0,max:10,step:1,default:8}],
    readouts:[{label:'Displacement',expr:'2*v',unit:'m'}],
  })+'\n'+ticks;
  assert.equal(inspectInteractiveReply(block(healthy)).invalid,false);
  assert.equal(isolateMalformedInteractiveFence(block(healthy)),undefined);
  assert.equal(isolateMalformedInteractiveFence(block(bad,before.repeat(5000))),undefined);
});
