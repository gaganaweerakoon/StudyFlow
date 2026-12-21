import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../AssistantContext';
import { startTurn } from '../intelligence/controller';
import type { Batch } from '../intelligence/actions/batches';

// Never fall back to separate optimistic writes on the offline desktop.
export function useStudyBatch() {
  const app = useApp();
  const pip = useAssistant();
  const profile = pip.learningScope;
  const { study, notes } = pip.learningPolicy;
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState('');
  const pending = useRef(false);
  const owner = useRef(new AbortController());
  const temporary = pip.active.temporary;
  const desktop = profile.startsWith('desktop.');
  useLayoutEffect(()=>{
    const controller = new AbortController();
    owner.current=controller;
    return ()=>controller.abort();
  },[profile,pip.active.id,temporary,study,notes]);
  async function save(subject:string,change:Batch) {
    if (pending.current) return;
    const signal = owner.current.signal;
    pending.current=true;
    setSaving(true);
    setMessage('');
    try {
      const revision=app.readPipPractice?.().revision;
      const epoch=app.getTaskWorkspaceEpoch();
      if (!study || temporary || epoch===undefined || revision===undefined || !app.previewPipAction || !app.commitPipAction)
        throw Error('Unavailable');
      const expiresAt=Date.now()+120000;
      const scope={profile,workspaceRevision:String(revision),turn:crypto.randomUUID(),epoch,expiresAt,
        transport:'local',retention:'normal'} as const;
      const turn=startTurn({scope:()=>scope,signal,now:Date.now,
        permittedSources:()=>({study,notes,files:false,history:false,memory:false}),
        current:()=>({prompt:'Review '+change.kind,language:'en',mode:'source',
          selection:{documents:[],preferences:[],live:[{profile,id:subject,subject,revision:String(revision)}]}}),
        page:()=>undefined,reviewed:()=>false});
      const op={subject,topic:subject,profile,expectedRevision:revision,operation:scope.turn,change};
      const proposal=app.previewPipAction(op,turn,expiresAt);
      const target=app.subjects.find(s=>s.id===subject);
      if (!target || !window.confirm('Confirm additions to '+target.name+'?\n'+JSON.stringify(JSON.parse(proposal.diff).add.batch,null,2))) return;
      const receipt=await app.commitPipAction(op,{turn,token:turn.approve(proposal,expiresAt)});
      if (!signal.aborted) setMessage(receipt.summary+' · Receipt '+receipt.link?.itemId);
      return receipt.link?.itemId;
    } catch {
      if (!signal.aborted) setMessage('Save not verified. Check the workspace before trying again.');
    } finally {
      pending.current=false;
      if (!signal.aborted) setSaving(false);
    }
  }
  return {desktop,save,saving,message,notes,allowed:study && !temporary};
}
