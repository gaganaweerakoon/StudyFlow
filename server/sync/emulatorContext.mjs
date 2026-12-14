import {verifySync, requireCurrent} from '../auth/sync.mjs'
import {checkTarget, demo} from '../../src/sync/environment.ts'
import {emulatorQuota} from './quota.mjs'

export function emulatorContext(app, auth, db, quota = emulatorQuota) {
  checkTarget(app.options.projectId, db.databaseId, 'emulator')
  if (auth.app !== app || db.projectId !== demo ||
      process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') throw Error('emulator required')

  function charge(amounts) {
    if (!quota.charge(db.databaseId, amounts)) throw Error('quota')
  }

  return {
    chargeSnapshot: () => quota.charge(db.databaseId,{reads:1,updates:1}),
    diagnostic: () => ({environment:'emulator', database:'A', protocolVersion:1, quota:quota.diagnostic()}),
    async authorized(bearer, workspaceId, signal, work) {
      try {
        if (signal?.aborted) throw Error('denied')
        if (quota.diagnostic().level === 'exhausted') throw Error('quota')
        const actor = await verifySync(auth, demo, bearer, workspaceId)
        requireCurrent(actor, signal)
        const root = db.doc('users/'+actor.uid+'/workspaces/'+actor.workspaceId)
        const result = await db.runTransaction(async tx => {
          requireCurrent(actor, signal)
          return await work(actor, root, tx, charge)
        }, {maxAttempts:3})
        requireCurrent(actor, signal)
        return result
      } catch (error) {
        if (signal?.aborted || error?.message === 'denied' || [7,16].includes(error?.code))
          return {status:'denied'}
        if (error?.code === 8) quota.pause()
        if (error?.code === 8 || error?.message === 'quota') return {status:'quota'}
        return {status:'unavailable'}
      }
    },
  }
}
