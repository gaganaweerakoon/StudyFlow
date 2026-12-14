import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordNativeCalendarConnected, enableNativeCalendarPublishOptIn,
  enqueueOrdinaryBlockMutation } from '../integrations/googleCalendar/nativeOutbox';

const block = (id: string) => ({
  id, title: 'Synthetic', subjectId: '', linkedTaskId: 'task', date: '2026-12-10',
  dayIndex: 3, startHour: 9, durationHours: 1, status: 'upcoming' as const,
});
const input = { accountSub: 'A', subjects: [], sessions: [block('one')], timeZone: 'Asia/Colombo' };
const calendar = () => enableNativeCalendarPublishOptIn(recordNativeCalendarConnected(undefined, input), input);

// Fixed model of e97693c's preference-only switch. This is a negative control,
// never a recommendation to share a database between signed-in users.
test('SF-M0-001 legacy switch and closed SQLite recovery copy', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'old.sqlite');
  const original = { preferences: { googleAccount: { id: 'A' } }, draft: 'A', calendar: calendar() };
  assert.equal(Object.keys(original.calendar.accounts.A.pendingOps).length, 1);
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE documents(name TEXT PRIMARY KEY,revision INTEGER,data TEXT)');
  db.prepare("INSERT INTO documents VALUES('workspace',1,?)").run(JSON.stringify(original));
  db.close();
  copyFileSync(path, path + '.copy');
  const reopened = new DatabaseSync(path);
  reopened.exec("UPDATE documents SET data=json_set(data,'$.preferences.googleAccount.id','B')");
  const read = (store: DatabaseSync) => JSON.parse(String(store.prepare('SELECT data FROM documents').get()!.data));
  const current = read(reopened);
  reopened.close();
  assert.equal(current.preferences.googleAccount.id, 'B');
  const next = enqueueOrdinaryBlockMutation(current.calendar, {session: block('two'), subjects: []})!;
  assert.throws(() => assert.equal(Object.values(next.accounts.A.pendingOps).some(op => op.sessionId === 'two'), false), assert.AssertionError);
  const recovery = new DatabaseSync(path + '.copy', {readOnly: true});
  assert.equal(recovery.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
  assert.deepEqual(read(recovery), JSON.parse(JSON.stringify(original)));
  recovery.close();
});

import { guardLegacyLogin, Sessions } from './session';
const a = {project:'test', uid:'uidA', device:'pc', workspace:'one', googleSub:'A'};
const b = {...a, uid:'uidB', workspace:'two', googleSub:'B'};
const hooks = {stopJobs:async()=>{}, clearViews:async()=>{}, flush:async()=>{}, close:async()=>{}};
test('legacy account interlock blocks unrelated profile even after disconnect', () => {
  const entries = new Map();
  const store = {getItem:(k:string)=>entries.get(k) ?? null, setItem:(k:string,v:string)=>entries.set(k,v)};
  assert.throws(()=>guardLegacyLogin('B', 'A', store));
  guardLegacyLogin('A', null, store);
  assert.throws(()=>guardLegacyLogin('B', null, store));
  guardLegacyLogin('A', 'A', store);
});
test('session switch invalidates listeners and callbacks, scopes replay and locks on failed save', async () => {
  const sessions = new Sessions();
  const first = sessions.open(a);
  const queue = calendar();
  const effects = new Set<string>();
  const raw = {project:a.project,uid:a.uid,workspace:a.workspace,service:'calendar' as const, subject:'A', expires:Date.now()+60000};
  let grant = sessions.bind(first,raw);
  const replay = (s: typeof first) => {
    sessions.authorize(s, grant, 'calendar');
    for (const op of Object.values(queue.accounts.A.pendingOps)) effects.add(op.eventId);
  };
  const caches = new Set(['draft','pairing','alarm','widget','clipboard','search']);
  const leaving = sessions.leave(first, {...hooks, clearViews: async()=>{caches.clear();}});
  assert.ok(first.signal.aborted);
  assert.throws(()=>sessions.open(b));
  await leaving;
  const second = sessions.open(b);
  assert.equal(caches.size, 0);
  assert.equal(enqueueOrdinaryBlockMutation(undefined,{session:block('two'),subjects:[]}), undefined);
  assert.throws(()=>sessions.check(first));
  assert.throws(()=>replay(second));
  assert.equal(effects.size,0);
  await sessions.leave(second,hooks);
  const returned = sessions.open(a);
  assert.throws(()=>replay(first));
  assert.throws(()=>replay(returned));
  assert.throws(()=>sessions.bind(returned,raw));
  grant = sessions.bind(returned,{...raw});
  replay(returned);
  replay(returned);
  assert.equal(effects.size,1);
  await assert.rejects(sessions.leave(returned,{...hooks,flush:async()=>{throw Error('disk full');}}));
  assert.throws(()=>sessions.open(b));
});
test('native host requires explicit binding even before first consent',()=>{
  const sessions = new Sessions();
  const s = sessions.open(a,true,true);
  assert.throws(()=>sessions.authorize(s,{...s,subject:s.googleSub,expires:Date.now()+60000,service:'calendar'},'calendar'));
});
