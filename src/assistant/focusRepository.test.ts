import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Sessions} from '../account/session';
import {dailyMinutes} from '../study/intervals';
import {digest, submit, type Journal, type Operation} from '../sync/protocol';
import fixture from '../../docs/parallel/E/a10.json' with {type:'json'};
import type {PastFocus} from './dispatcher';
import {recordApprovedFocus,type FocusSnapshot,type OwnerStore} from './focusRepository';

test('A10 reopened SQLite, study reducer, lost sync acknowledgement and private fields',async t=>{
  const path=mkdtempSync(join(tmpdir(),'a10-'));
  const file=join(path,'owner.db');
  let db=new DatabaseSync(file);
  t.after(()=>{db.close();rmSync(path,{recursive:true,force:true})});
  const c=fixture.request as PastFocus;
  const {project,uid,workspace}=c;
  const sessions=new Sessions();
  const session=sessions.open({project,uid,workspace,device:'pc',googleSub:'sub-a'});
  const expires=fixture.now+100;
  const initial:FocusSnapshot={
    grants:[{...c,expires,revoked:false}],reviews:[{request:c,expires,state:'approved'}],
    effects:[],outbox:[],study:{project,ownerUid:uid,workspaceId:workspace,revision:4,
      subjects:[c.subjectId],tasks:[],blocks:[],goals:[],history:[],receipts:[]}
  };
  db.exec('CREATE TABLE snapshot(body TEXT)');
  db.prepare('INSERT INTO snapshot VALUES(?)').run(JSON.stringify(initial));
  function read():FocusSnapshot {
    return JSON.parse(String(db.prepare('SELECT body FROM snapshot').get()!.body));
  }
  let interrupt=true;
  const store:OwnerStore={
    async read(s){sessions.check(s);return read()},
    async update(s,change){
      db.exec('BEGIN IMMEDIATE');
      try {
        const draft=read();
        change(draft);
        sessions.check(s);
        db.prepare('UPDATE snapshot SET body=?').run(JSON.stringify(draft));
        if(interrupt) throw new Error('Interrupted');
        db.exec('COMMIT');
      } catch(e){db.exec('ROLLBACK');throw e}
    }
  };
  const run=()=>recordApprovedFocus(sessions,session,store,c,'outbox',()=>fixture.now);
  await assert.rejects(run(),/Interrupted/);
  assert.deepEqual(read(),initial);
  interrupt=false;
  assert.deepEqual(await run(),fixture.receipt);
  db.close();
  db=new DatabaseSync(file);
  assert.deepEqual(await run(),fixture.receipt);
  const {study,outbox,effects}=read();
  assert.equal(study.revision,5);
  assert.equal(study.history.length,1);
  assert.deepEqual(Object.values(dailyMinutes(study.history,c.zone)),[30]);
  assert.equal(study.blocks.length,0);
  assert.equal(effects.length,1);
  assert.equal(outbox.length,1);
  assert.doesNotMatch(JSON.stringify(outbox),/principal|grant|review|receipt|pip-1/);
  const journal:Journal={ownerUid:uid,workspaceId:workspace,changes:[]};
  const actor={uid,workspaceId:workspace,deviceId:session.device};
  const subject:Operation={...outbox[0],operationId:'op-0',entityId:c.subjectId,entityType:'subject',
    changedFields:{title:'Physics'}};
  subject.payloadDigest=await digest(subject);
  const deliver=(op:Operation)=>submit(journal,actor,op,fixture.now);
  assert.equal((await deliver(subject)).status,'accepted');
  const accepted=await deliver(outbox[0]);
  assert.equal(accepted.status,'accepted');
  assert.deepEqual(await deliver(outbox[0]),accepted);
  assert.equal(journal.changes.length,2);
});
