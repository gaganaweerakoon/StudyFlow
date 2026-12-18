import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync,readFileSync,copyFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStudy} from './study.mjs'
import {sqlitePort} from './store.mjs'
import {acceptCheckpoint,recordDelivery} from './handshake.mjs'

test('D barrier accepts only verified, same-owner readable backups with durable pending work',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'study-barrier-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const key=randomBytes(32)
  const source=join(dir,'pc.db'),copy=join(dir,'backup.db')
  const study=openStudy('windows',sqlitePort(source,key))
  await study.replica.setMode({kind:'peer',peerId:'phone1',pairId:'fixture'})
  await study.capture('2026-12-12')
  const row=await study.store.read()
  const pending=row.data.routes[0].pending.length
  assert.equal(pending,3)
  await study.close()
  const digest=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
  const fence={frozen:true,flushed:true,ownerKey:'studentC/journey1',epoch:1,revision:row.revision,
    pending,pendingDurable:true,schema:1,digest:digest(source)}
  for(let i=0;i<2;i++){
    copyFileSync(source,copy)
    const restored=openStudy('windows',sqlitePort(copy,key))
    assert.deepEqual(await restored.store.read(),row)
    await restored.close()
    const receipt={...fence,verified:true,readableByTarget:true,restoredDigest:digest(copy)}
    assert.equal(acceptCheckpoint(fence,receipt),true)
    for(const stale of [{epoch:2},{revision:99},{ownerKey:'other'},{schema:2},{verified:false},
      {restoredDigest:'bad'},{readableByTarget:false},{pending:0}])
      assert.throws(()=>acceptCheckpoint(fence,{...receipt,...stale}))
    for(const drift of [{frozen:false},{pendingDurable:false},{flushed:false}])
      assert.throws(()=>acceptCheckpoint({...fence,...drift},receipt))
  }
})

test('B delivery excludes other scopes, historical events, late sessions and duplicate presentations',async()=>{
  const study=openStudy('windows',sqlitePort(':memory:',randomBytes(32)))
  const event={schema_version:1,owner:'studentC',workspace:'journey1',achievement_id:'demo',tier:1,
    grant_key:JSON.stringify(['studentC','journey1','demo',1,'once']),historical:false}
  for(const change of [{owner:'other'},{workspace:'other'},{grant_key:'[]'},{historical:true}])
    await assert.rejects(recordDelivery(study,{...event,...change},'presented'))
  assert.equal(await recordDelivery(study,event,'presented'),true)
  assert.equal(await recordDelivery(study,event,'dismissed'),true)
  assert.equal(await recordDelivery(study,event,'presented'),false)
  await study.close()
  await assert.rejects(recordDelivery(study,event,'presented'))
})
