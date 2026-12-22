import test from 'node:test';
import assert from 'node:assert/strict';
import * as desktop from '../../src/desktop/storage';
import * as offline from '../../.studyflow-preview/src/desktop/storage';

for (const [name, api] of Object.entries({desktop,offline})) {
  test(name+' exact writes carry metadata only to native storage',async()=>{
    const calls: {lan?:object;data:object;revision:number}[]=[];
    const prior=Object.getOwnPropertyDescriptor(globalThis,'window');
    Object.defineProperty(globalThis,'window',{configurable:true,value:{__TAURI_INTERNALS__:{
      invoke:async(command:string,args:typeof calls[number])=>{
        assert.equal(command,'save_snapshot');
        calls.push(args);
        return args.revision+1;
      }
    }}});
    try {
      const writer=api.snapshotWriter<object>('workspace',1);
      const data={tasks:[]};
      await writer.saveExact(api.withLanWrite(data,{restore:true}));
      await writer.save(data);
      assert.deepEqual(calls.map(call=>call.lan),[{restore:true},undefined]);
      assert.deepEqual(calls.map(call=>call.data),[data,data]);
      assert.equal(writer.getRevision(),3);
    } finally {
      if(prior)Object.defineProperty(globalThis,'window',prior);
      else Reflect.deleteProperty(globalThis,'window');
    }
  });
}
