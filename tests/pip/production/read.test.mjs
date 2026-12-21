import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
const bundle = await build({stdin:{resolveDir:resolve('.studyflow-preview/src/assistant'),
  contents:"export * from './commands'; export * from './today/today'"},
  format:'esm',platform:'node',bundle:true,write:false});
const {localRead,readBlocked,readToday} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
test('local corrections retain IDs and reject new operations',()=>{
  const previous={name:'tasks',refs:['{a}'],instructions:'open'};
  assert.deepEqual(localRead('actually completed',previous),{...previous,instructions:'completed'});
  for (const q of ['Move them tomorrow','do not list my tasks','open and delete tasks','"show tasks"','show tasks\nthen edit'])
    assert.equal(localRead(q,previous),undefined);
  assert.ok(readBlocked('agenda',['calendar']));
  assert.ok(readBlocked('progress',['focus']));
  assert.ok(readBlocked('find',['notes']));
  assert.ok(!readBlocked('due',['notes']));
});
test('Today only recommends current open records and unfinished subtasks',()=>{
  const item={id:'a',subjectId:'s',title:'Review',dueDate:'2026-02-10',status:'todo',
    subtasks:[{title:'Finished',done:true},{title:'Next',done:false}]};
  const today=readToday({subjects:[{id:'s',name:'S'}],tasks:[item,{...item,id:'b',status:'done'},
    {...item,id:'c',dueDate:'2026-02-11'},{...item,id:'d',subjectId:'deleted'}],
    focusHistory:[],readAgendaDateSessions:()=>[]},'Asia/Colombo',new Date('2026-02-10T09:00:00Z'));
  assert.deepEqual(today.due.map(t=>[t.id,t.next]),[['a','Next']]);
});
