import {invoke} from '@tauri-apps/api/core';
import type {DesktopPort} from '../sync/desktop';
import {bindSync, type VerifiedSync} from '../sync/runtime';
import type { DesktopBinding } from '../desktop/workspaceHost';
import type { SnapshotDocument, SnapshotStorageOps, StoredSnapshot } from '../desktop/storage';
import type { Grant, Identity, Sessions } from './session';

const nativeReplica: DesktopPort = {
  read: handle => invoke('sync_replica_read', {handle}),
  commit: (handle,expected,operation,value) => invoke('sync_replica_commit', {handle,expected,operation,value}),
};

export interface NativeOpen extends Identity { handle:string; online:boolean; generation:number }
export interface DocumentCommands {
  load<T>(handle:string, document:SnapshotDocument): Promise<StoredSnapshot<T>|null>;
  save<T>(handle:string,document:SnapshotDocument,expected:number,data:T,operation:string):Promise<number>;
  pause(handle:string):Promise<void>;
  close(handle:string):Promise<void>;
}

// Pass only the direct open_enrolled result. The caller controls when to mount.
// E's snapshotWriter admits new work only while session is live. Its previously
// admitted saves can still drain to this handle between pause and close.
export function desktopBinding(sessions:Sessions, opened:NativeOpen, commands:DocumentCommands,
  teardown:Pick<DesktopBinding,'clearViews'|'stopJobs'>, nativeGrant?:Grant, sync?:Omit<VerifiedSync,'port'> & {port?:DesktopPort}):DesktopBinding {
  const {project,uid,workspace,device,googleSub,handle,generation,online}=opened;
  if (!handle?.trim() || !Number.isSafeInteger(generation) || generation<1 || typeof online!=='boolean')
    throw Error('Invalid native workspace receipt');
  const session=sessions.open({project,uid,workspace,device,googleSub},online,true);
  let closed=false;
  function ops<T>(name:SnapshotDocument):SnapshotStorageOps<T>{
    return {
      async load(document){
        sessions.check(session);
        if (document!==name || closed) throw Error('Wrong document');
        const row=await commands.load<T>(handle,name);
        sessions.check(session);
        return row;
      },
      async save(document,expected,data){
        if (document!==name || closed) throw Error('Inactive document');
        const revision=await commands.save(handle,name,expected,data,crypto.randomUUID());
        if (revision!==expected+1) throw Error('Invalid native revision');
        return revision;
      },
    };
  }
  let calendar: Grant|undefined;
  if (nativeGrant && online) {
    try { calendar=sessions.bind(session,nativeGrant); } catch { /* optional consent stays inactive */ }
  }
  return {sessions,session,calendar,
    sync:sync && bindSync(sessions,session,handle,{...sync,port:sync.port ?? nativeReplica}),
    storage:{session,workspace:ops('workspace'),assistant_history:ops('assistant_history'),assistant_usage:ops('assistant_usage')},
    async stopJobs(){await Promise.all([commands.pause(handle),teardown.stopJobs()]);},
    clearViews:()=>teardown.clearViews(),
    async close(){closed=true;await commands.close(handle);},
  };
}
