import {getSqlRuntime} from '../../lab/playgroundRunners';
import {backup,restore} from './storage';
import {type Data} from './model';

// A phone backup has its own document name. The desktop store must never
// mistake a phone payload for a complete desktop workspace.
export async function exportSqlite(data:Data){
 const SQL=await getSqlRuntime();
 const db=new SQL.Database();
 try{
   const raw=await backup({...data,chats:[],timer:null,draft:null,preferences:undefined});
   db.run('CREATE TABLE documents(name TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL) STRICT');
   db.run('INSERT INTO documents VALUES (?,?,?)',['phone-v1',1,raw]);
   db.run('PRAGMA user_version=1');
   return db.export();
 }finally{db.close()}
}
export async function readSqlite(file:Blob,current:Data){
 const SQL=await getSqlRuntime();
 const db=new SQL.Database(new Uint8Array(await file.arrayBuffer()));
 try{
   db.run('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
   if(db.exec("SELECT type FROM sqlite_master WHERE name='documents'")[0]?.values[0]?.[0]!=='table')throw Error();
   const payload=db.exec("SELECT data FROM documents WHERE name='phone-v1' AND revision=1")[0]?.values[0]?.[0];
   if(typeof payload!=='string')throw Error();
   return {...restore(payload),chats:current.chats,preferences:current.preferences,theme:current.theme,scale:current.scale,breakMinutes:current.breakMinutes};
 }finally{db.close()}
}
