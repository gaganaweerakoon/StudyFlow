// Run with Node 24, tsx and fake-indexeddb installed in the test environment.
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowserWorkspace} from '../browserWorkspace.ts';
test('IndexedDB browser UID isolation, stale tab and offline reopen', async()=>{
 await assert.rejects(openBrowserWorkspace(''));
 const a=await openBrowserWorkspace('A');
 const stale=await openBrowserWorkspace('A');
 const fixture={notes:[],tasks:[{id:'1',title:'අධ්‍යයනය'}]};
 await a.writer.save(fixture);
 await assert.rejects(stale.writer.save({notes:[]}));
 a.close();stale.close();
 const b=await openBrowserWorkspace('B');
 assert.equal(b.initial,undefined);
 await b.writer.save({notes:[]});b.close();
 const again=await openBrowserWorkspace('A');
 assert.deepEqual(again.initial,fixture);again.close();
});
