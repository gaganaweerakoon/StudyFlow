import { Database, ShieldCheck } from 'lucide-react';
import type { Choices, Plan } from './protocol';

const categories: Record<string,string> = {
  subjects:'Subjects', units:'Units', chapters:'Chapters', topics:'Topics',
  tasks:'Tasks', goals:'Goals', notes:'Notes', folders:'Note folders',
  decks:'Flashcard decks', cards:'Flashcards', quizzes:'Practice quizzes',
  exams:'Exams', logs:'Focus logs', reviews:'Reviews',
};

/** Bulk approval may only add records. Reasons identify rows needing individual attention. */
export function firstSyncAdditions(plan: Plan) {
  const choices: Choices = Object.create(null);
  const counts = new Map<string, {windows:number;phone:number}>();
  for (const row of plan.rows) {
    if (!plan.initial || row.kind !== 'add' || row.reason || row.options.length !== 1) continue;
    const [side] = row.options;
    if (!(side === 'pc' && row.pc && !row.phone) && !(side === 'phone' && row.phone && !row.pc)) continue;
    choices[row.id] = side;
    const key = row.key.startsWith('tasks/event:') ? 'Schedule blocks' : categories[row.key.split('/')[0]] ?? 'Other records';
    const count = counts.get(key) ?? {windows:0,phone:0};
    count[side === 'pc' ? 'phone' : 'windows']++;
    counts.set(key, count);
  }
  return { choices, counts };
}

export function FirstSyncSummary({plan,busy,error,defer,details,apply}:{
  plan:Plan;busy?:boolean;error?:string;defer:()=>void;details:()=>void;apply:(choices:Choices)=>void;
}) {
  const {choices,counts}=firstSyncAdditions(plan);
  const additions=Object.keys(choices).length;
  const held=plan.rows.length-additions;
  return <div style={{display:'grid',gap:14}}>
    <header style={{display:'flex',gap:10,alignItems:'center'}}>
      <Database size={20} aria-hidden="true" />
      <div><h2 style={{fontWeight:650}}>Import study data</h2>
        <p>First sync between Windows and this phone</p>
      </div>
    </header>
    <p>Copy new records to the other device. This won’t replace or delete existing records.</p>
    <div style={{overflow:'auto',maxHeight:'36vh'}}>
      <table style={{width:'100%',textAlign:'left',borderCollapse:'collapse'}}>
        <thead><tr><th>New records</th><th>To Windows</th><th>To phone</th></tr></thead>
        <tbody>{[...counts].map(([label,c])=><tr key={label} style={{borderTop:'1px solid var(--border-subtle)'}}>
          <th scope="row" style={{padding:'6px 0'}}>{label}</th><td>{c.windows}</td><td>{c.phone}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p style={{display:'flex',gap:8,alignItems:'center'}}><ShieldCheck size={16} aria-hidden="true" />
      {held ? `${held} item${held===1?' needs':'s need'} separate review and won’t be imported now.` : 'No conflicting records to review.'}
    </p>
    {error&&<p role="alert">{error}</p>}
    <footer style={{display:'flex',gap:12,justifyContent:'flex-end',flexWrap:'wrap'}}>
      <button type="button" disabled={busy} onClick={defer}>Not now</button>
      <button type="button" disabled={busy} onClick={details}>Review details</button>
      <button type="button" className="first-sync-apply" disabled={busy||!additions} onClick={()=>apply(choices)}
        style={{borderRadius:8,padding:'8px 14px',background:'var(--accent)',color:'var(--accent-fg)'}}>
        {busy?'Importing…':`Import ${additions} new record${additions===1?'':'s'}`}
      </button>
    </footer>
  </div>;
}
