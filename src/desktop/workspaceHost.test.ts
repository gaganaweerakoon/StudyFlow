import assert from 'node:assert/strict';
import test from 'node:test';
import { Sessions, ownerKey, type Session } from '../account/session';
import { openDesktopWorkspace, type DesktopBinding } from './workspaceHost';
import type { WorkspaceSnapshot } from '../context/AppContext';
import type { SnapshotStorageOps, StoredSnapshot } from './storage';

function memory<T>(): SnapshotStorageOps<T> {
  let stored: StoredSnapshot<T> | null = null;
  return {
    async load(){ return structuredClone(stored); },
    async save(_,revision,data){
      assert.equal(stored?.revision ?? 0,revision);
      stored={revision:revision+1,data:structuredClone(data)};
      return stored.revision;
    },
  };
}
const identity={uid:'A',workspace:'W',project:'test',device:'pc',googleSub:'sub-a'};
function binding(sessions: Sessions, session: Session, events:string[]): DesktopBinding {
  return {session,sessions,storage:{session,workspace:memory(),assistant_history:memory(),assistant_usage:memory()},
    calendar:{project:identity.project,uid:identity.uid,workspace:identity.workspace,subject:identity.googleSub,service:'calendar',expires:Date.now()+10000},
    async stopJobs(){events.push('stop')},async clearViews(){events.push('clear')},async close(){events.push('close')}};
}
test('desktop hosts separate workspace, usage and Pip across A/B/A and fence retained callbacks',async()=>{
  const sessions=new Sessions();
  const events:string[]=[];
  const a=binding(sessions,sessions.open(identity,true),events);
  a.calendar=sessions.bind(a.session,a.calendar!);
  const host=await openDesktopWorkspace(a);
  const mounted=host.workspace.desktopSession!;
  assert.equal(mounted.newQueue?.ownerKey,ownerKey(identity));
  assert.equal(mounted.publisher?.session,a.session);
  const row={nativeCalendarSync:mounted.newQueue} as WorkspaceSnapshot;
  await host.workspace.writer.save(row);
  await host.desktopHistory.save([{id:'A',title:'private',messages:[]}]);
  await host.desktopUsage.save([{id:'usage-a'}] as Parameters<typeof host.desktopUsage.save>[0]);
  await mounted.leave();
  assert.deepEqual(events,['stop','clear','close']);
  const b=binding(sessions,sessions.open({...identity,uid:'B',googleSub:'sub-b'}),events);
  const other=await openDesktopWorkspace(b);
  assert.equal(other.workspace.initial,undefined);
  assert.equal(other.workspace.desktopSession?.publisher,undefined);
  assert.deepEqual(other.desktopHistory.conversations,[]);
  assert.deepEqual(other.desktopUsage.records,[]);
  await assert.rejects(host.workspace.writer.save(row),/expired/);
  await assert.rejects(host.workspace.writer.inspect!(),/expired/);
  await other.workspace.desktopSession!.leave();
  a.session=sessions.open(identity,false);
  await assert.rejects(openDesktopWorkspace(a),/Inactive storage/);
  a.storage={...a.storage,session:a.session};
  const reopened=await openDesktopWorkspace(a);
  assert.equal(reopened.workspace.desktopSession?.publisher,undefined);
  assert.deepEqual(reopened.workspace.initial,row);
  assert.equal(reopened.desktopHistory.conversations[0].id,'A');
  assert.equal(reopened.desktopUsage.records.length,1);
  await assert.rejects(host.workspace.writer.saveExact!(row),/expired/);
});
test('unbound legacy queue blocks adoption and failed flush holds recovery lock',async()=>{
  const sessions=new Sessions();
  const events:string[]=[];
  const a=binding(sessions,sessions.open(identity,true),events);
  await a.storage.workspace.save('workspace',0,{nativeCalendarSync:{workspaceId:'W'}} as WorkspaceSnapshot);
  await assert.rejects(openDesktopWorkspace(a),/review/);
  a.storage.workspace=memory();
  a.storage.workspace.save=async()=>{throw new Error('disk full')};
  const host=await openDesktopWorkspace(a);
  await assert.rejects(host.workspace.writer.save({} as WorkspaceSnapshot),/disk full/);
  await assert.rejects(host.workspace.desktopSession!.leave(),/recovery/);
  assert.equal(events.includes('close'),false);
  assert.throws(()=>sessions.open(identity),/locked/);
});
test('exact write failure during leave holds lock, late ordinary ACK is suppressed',async()=>{
  for(const exact of [true,false]){
    const sessions=new Sessions();
    const events:string[]=[];
    const a=binding(sessions,sessions.open(identity,true),events);
    let resolve!: (revision:number)=>void, reject!: (reason:Error)=>void;
    const promise=new Promise<number>((yes,no)=>{resolve=yes;reject=no});
    const save={promise,resolve,reject};
    a.storage.workspace.save=()=>save.promise;
    const host=await openDesktopWorkspace(a);
    const writer=host.workspace.writer;
    const data={} as WorkspaceSnapshot;
    const pending=exact?writer.saveExact!(data):writer.save(data);
    const leaving=host.workspace.desktopSession!.leave();
    if(exact){
      save.reject(new Error('disk full'));
      await assert.rejects(pending,/disk full/);
      await assert.rejects(leaving,/recovery/);
      assert.throws(()=>sessions.open(identity),/locked/);
      assert.ok(!events.includes('close'));
    }else{
      save.resolve(1);
      await assert.rejects(pending,/expired/);
      await leaving;
      assert.equal(events.at(-1),'close');
    }
  }
});
