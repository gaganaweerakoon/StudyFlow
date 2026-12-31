import {elapsed, type Timer, type Data} from './model';
import {widgetTimer} from './focusDisplay';
// A changed reply is not eligible until the save queue has committed it
// and a subsequent exchange confirms the same run. Never relay a proposal.
export function relayConfirmed(data: Data, resolved: Timer|null, activeId?: string) {
  dotSession(resolved && resolved===data.timer && resolved.id===activeId ? resolved : null, data.breakMinutes);
}
let next = 0;
let previous = '';
export function dotSession(t: Timer|null, minutes: number) {
  const bridge = (window as unknown as {
    StudyFlowWidget?: {dot?:(phase:string,title:string,elapsed:number,left:number)=>void}
  }).StudyFlowWidget;
  if (!bridge?.dot) return;
  const now = Date.now();
  const phase = t ? widgetTimer(t, minutes, now).phase : 'idle';
  const key = JSON.stringify([phase,t?.id,t?.since,t?.spent,t?.title,t?.target]);
  if (key===previous && (!t || performance.now()<next)) return;
  previous=key;
  next=performance.now()+4500;
  try {
    const spent = t ? elapsed(t, now) : 0;
    bridge.dot(phase,t?.title.slice(0,100) ?? '',Math.floor(spent/1000),
      t && t.target>spent ? Math.ceil((t.target-spent)/1000) : -1);
  } catch { /* Optional local integration. */ }
}
