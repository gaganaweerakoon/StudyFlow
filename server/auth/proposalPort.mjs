import {sameFocusRequest} from '../../src/assistant/dispatcher.ts'

// Adapt E's port without placing bearer, proof or lease in any durable value.
// commitProposal is a distinct trusted primitive. It MUST enforce the live
// cancellation and deadline check under the same lock as its owner CAS.
export function guardedFocusPort(port, binder, now=Date.now) {
  if (typeof port.commitProposal!=='function' || typeof binder.deliveryFence!=='function')
    throw Error('Fenced proposal storage required')
  return Object.freeze({
    read:handle=>port.read(handle),
    async commit(handle,revision,operation,data) {
      const fence=binder.deliveryFence()
      if (!fence) return port.commit(handle,revision,operation,data)
      const {command,signal,expires}=fence
      const rows=data.reviews.filter(r=>r.request.operationId===command.operationId)
      if (rows.length!==1 || rows[0].state!=='pending' || !sameFocusRequest(rows[0].request,command))
        throw Error('Invalid proposal')
      const check=()=>{
        const at=now()
        if (signal.aborted || !Number.isSafeInteger(at) || at<0 || !Number.isSafeInteger(expires) || expires<=at)
          throw Error('Inactive delivery')
      }
      check()
      return port.commitProposal(handle,revision,operation,data,Object.freeze({check,signal,expires}))
    },
  })
}
