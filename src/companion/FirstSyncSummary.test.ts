import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstSyncAdditions } from './FirstSyncSummary';
import type { Plan, Row } from './protocol';

test('first sync groups one-sided additions, leaving conflicts and exceptional changes untouched', () => {
  const row = (id:string, attrs:Partial<Row> = {}):Row =>
    ({id,key:id,kind:'add',pc:{title:'Item'},phone:null,options:['pc'],source:'pc',...attrs});
  const plan: Plan={id:'initial',pcRev:0,phoneRev:0,initial:true,rows:[
    row('notes/a'),
    row('tasks/b',{pc:null,phone:{title:'Other'},options:['phone'],source:'phone'}),
    row('notes/c',{kind:'conflict',phone:{title:'Other version'},options:['pc','phone']}),
    row('notes/d',{reason:'Review changed attachments or annotations before applying.'}),
    row('notes/e',{kind:'delete',options:['phone','pc']}),
    row('notes/f',{phone:{title:'Unexpected second copy'}}),
  ]};
  const result=firstSyncAdditions(plan);
  assert.deepEqual({...result.choices},{'notes/a':'pc','tasks/b':'phone'});
  assert.deepEqual(result.counts.get('Notes'),{phone:1,windows:0});
  assert.deepEqual(result.counts.get('Tasks'),{phone:0,windows:1});
  assert.equal(Object.keys(firstSyncAdditions({...plan,initial:false}).choices).length,0);
});
