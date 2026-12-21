import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useApp } from '../../../context/AppContext';
import { useAssistant } from '../../AssistantContext';
import { startTurn } from '../controller';
import { previewRecovery, type Operation } from '../recovery';
import { evaluate, type Problem, type Quantity } from './index';

type RecordChange = Extract<Operation['change'], { kind:'record' }>;
const concentration = ['mol/L','mmol/L','mol/m³'];
const rates = ['mol/L/s','mmol/L/s','mol/L/min'];
function amount(name:string, label:string, units:string[], initial = '') {
  return <div className="st-grid">
    <label>{label}<input required name={name} maxLength={48} defaultValue={initial}/></label>
    <label>{label} unit<select name={name+'Unit'}>{units.map(unit=><option key={unit}>{unit}</option>)}</select></label>
  </div>;
}

export default function RatePractice({subject}:{subject:string}) {
  const app = useApp();
  const pip = useAssistant();
  const profile = pip.learningScope;
  const [hint,setHint] = useState(false);
  const [attempt,setAttempt] = useState<RecordChange>();
  const [message,setMessage] = useState('');
  const [saving,setSaving] = useState(false);
  const busy = useRef(false);
  const assisted = useRef(false);
  const owner = useRef(new AbortController());
  const enabled = pip.learningPolicy.study && pip.learningPolicy.history && !pip.active.temporary &&
    profile.startsWith('desktop.') && !!app.commitPipPractice;
  useLayoutEffect(()=>{
    const current = new AbortController();
    owner.current=current;
    return ()=>current.abort();
  },[enabled,profile,subject,pip.active.id]);
  const destination = app.subjects.find(s=>s.id===subject && !s.archived);
  const ledger = enabled && destination ? app.readPipPractice?.().ledger : undefined;
  const previous = ledger?.profile===profile ? ledger.entries.filter(e=>e.subject===subject) : [];
  function check(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const data = new FormData(event.currentTarget);
    const read = (name:string):Quantity=>({value:String(data.get(name)).trim(),
      unit:String(data.get(name+'Unit')),confirmed:data.has('confirmed')});
    const problem:Problem={equation:'2A → 3B',equationConfirmed:true,fixedVolume:true,
      initial:read('initial'),final:read('final'),elapsed:read('elapsed')};
    const submission={disappearance:read('loss'),normalized:read('rate')};
    const result=evaluate(problem,submission);
    if (result.status==='hold' || !('reference' in result)) {
      setMessage('No score. Check decimal numbers, units, positive time and decreasing concentration. Use 0.5 or 5e-1.');
      return;
    }
    const fraction=(r:typeof result.reference.normalized)=>r.numerator+'/'+r.denominator;
    const feedback=!result.disappearance.value ? 'Check the sign and units first. Divide initial minus final concentration by elapsed seconds.'
      : !result.normalized.value ? 'The disappearance rate is right. Divide it by the coefficient of A, which is 2.'
      : 'Both rates agree with the calculation.';
    setMessage(result.score+'/2 · '+feedback+' Disappearance = '+fraction(result.reference.disappearance)+
      ' mol/L/s. Reaction = '+fraction(result.reference.normalized)+' mol/L/s.');
    setAttempt({kind:'record',key:null,attempt:{id:crypto.randomUUID(),subject,assisted:assisted.current,
      parents:[],problem,submission,places:null}});
    assisted.current=true;
  }
  async function commit(change:Operation['change']) {
    if (!enabled || !destination || busy.current || !app.commitPipPractice) return;
    const signal=owner.current.signal;
    busy.current=true;
    setSaving(true);
    try {
      const state=app.readPipPractice?.();
      const epoch=app.getTaskWorkspaceEpoch();
      if (!state || epoch===undefined) throw Error();
      const operation=crypto.randomUUID();
      const op={profile,operation,expectedRevision:state.revision,change};
      const plan=previewRecovery(state.ledger,op,state.rollback);
      if (plan.kind!=='preview' || plan.subject!==subject) throw Error();
      const expiresAt=Date.now()+120000;
      const revision=String(state.revision);
      const target={id:plan.target,profile,revision};
      const scope={profile,epoch,turn:operation,workspaceRevision:revision,expiresAt,transport:'local',retention:'normal'} as const;
      const turn=startTurn({signal,scope:()=>scope,now:Date.now,
        permittedSources:()=>({study:true,history:true,files:false,memory:false,notes:false}),
        current:()=>({prompt:'Review practice',language:'en',mode:'derivation',
          selection:{live:[{...target,subject}],documents:[],preferences:[]}}),
        page:()=>undefined,reviewed:()=>false});
      const proposal={operation,subject,target,expiresAt,diff:plan.diff};
      const details=JSON.parse(plan.diff);
      const summary=change.kind==='record' ? 'Save these practice values and result?' :
        change.kind==='challenge' ? 'Dispute this result and exclude it from feedback?' :
        'Erase these attempts and dependent results? An opaque receipt remains. Independent backups are unchanged.';
      if (!window.confirm([summary,destination.name,JSON.stringify(change),details.affected.join(', '),
        'Removed from rollback · '+details.removedFromRollback.length].join('\n'))) return;
      const saved=await app.commitPipPractice(op,{turn,token:turn.approve(proposal,expiresAt)});
      if (!signal.aborted) {
        setAttempt(undefined);
        setMessage('Practice updated · revision '+saved);
      }
    } catch {
      if (!signal.aborted) setMessage('Save unverified. Reopen the workspace and check practice history.');
    } finally {
      busy.current=false;
      if (!signal.aborted) setSaving(false);
    }
  }
  return <details>
    <summary>Check reaction rates · 2A → 3B</summary>
    <form className="st-stack" onSubmit={check} onChange={()=>{setAttempt(undefined);setMessage('');}}>
      <p>Fixed volume. Find the average disappearance rate of A and the reaction rate. Enter exact decimals or scientific notation. Practice only.</p>
      {amount('initial','Initial A',concentration,'0.80')}
      {amount('final','Final A',concentration,'0.20')}
      {amount('elapsed','Elapsed time',['s','min','ms'],'4')}
      {amount('loss','Disappearance of A',rates)}
      {amount('rate','Reaction rate',rates)}
      <label><input type="checkbox" required name="confirmed"/>I checked the equation, signs, exponents and units.</label>
      <div className="st-line">
        <button type="button" onClick={()=>{assisted.current=true;setHint(true);}}>Show rate hint</button>
        <button disabled={saving}>Check rates</button>
      </div>
      {hint && <p>Convert both concentrations to mol/L and time to seconds. How many moles of A disappear per mole of reaction?</p>}
    </form>
    <p role="status" style={{overflowWrap:'anywhere'}}>{message}</p>
    {enabled && attempt && <button disabled={saving} onClick={()=>commit(attempt)}>Save {attempt.attempt.assisted?'assisted':'independent'} attempt</button>}
    {previous.slice().reverse().map((e,i)=><div className="st-line" key={e.id}>
      <span>Attempt {previous.length-i} · {e.assisted?'assisted':'independent'} · {e.disputed?'disputed':'reviewed'}</span>
      {!e.disputed && <button disabled={saving} onClick={()=>commit({kind:'challenge',id:e.id})}>Dispute result</button>}
      <button disabled={saving} onClick={()=>commit({kind:'erase',id:e.id})}>Erase attempt</button>
    </div>)}
  </details>;
}
