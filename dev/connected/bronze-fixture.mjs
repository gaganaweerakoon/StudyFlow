import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {achievementInput} from './handshake.mjs'

// Optional, loaded from A's separately checked source, never a copied scoring rule.
export async function verifyBronze(study,port){
  const source=resolve(process.env.STUDYFLOW_A_ROOT,'src/achievements')
  const {evaluateFocus}=await import(pathToFileURL(join(source,'deepFocus.ts')))
  const {emptyLedger,settleBronze,readGrant,pipEvent}=await import(pathToFileURL(join(source,'ledger.ts')))
  const {scope,history,review}=await achievementInput(study)
  assert.equal(history.length,1)
  const prior=Array.from({length:7},(_,i)=>{
    const start=Date.UTC(2026,11,i+1,5)
    return {id:'prior'+i,subjectId:'physics',durationMinutes:25,qualityRating:5,source:'pc',
      startedAtMs:start,endedAtMs:start+1500000}
  })
  const evaluate=rows=>evaluateFocus(rows,'Asia/Colombo',Date.UTC(2026,11,14),review)
  const blank=emptyLedger(scope)
  assert.equal(readGrant(settleBronze(blank,scope,evaluate(prior),false),scope),undefined)
  const progress=evaluate([...prior,...history,...history])
  assert.equal(progress.blocks.length,8)
  assert.deepEqual(progress.blocks[7].dailySeconds,{'2026-12-12':600,'2026-12-13':900})
  const before=port.read('grantFixture')
  const ledger=settleBronze(before?.data??blank,scope,progress,false)
  if(!before)port.save('grantFixture',0,crypto.randomUUID(),ledger)
  const saved=port.read('grantFixture')
  assert.equal(saved.revision,1)
  assert.equal(Object.keys(saved.data.grants).length,1)
  assert.deepEqual(saved.data,ledger)
  const grant=readGrant(saved.data,scope)
  assert.equal(grant.reward_id,'medal.deep_focus_craft.t1')
  return pipEvent(grant)
}
