import type { Row, Choice } from './protocol';

const kinds={add:'New',edit:'Edited',move:'Moved',delete:'Deletion',conflict:'Conflict',unsupported:'Unavailable'};
const categories:Record<string,string>={tasks:'Task',goals:'Goal',logs:'Focus session',subjects:'Subject',notes:'Note',folders:'Folder',cards:'Flashcard',decks:'Deck',quizzes:'Quiz',exams:'Exam',reviews:'Review'};
function name(value:object|null){
  if(!value)return 'Deleted';
  const v=value as Record<string,unknown>;
  return String(v.title||v.name||v.front||v.date||'Saved record');
}
export function rowTitle(row:Row,choice?:Choice){
  if(choice==='both'&&row.pc&&row.phone&&name(row.pc)!==name(row.phone))return name(row.pc)+' / '+name(row.phone);
  return name(choice==='phone'&&row.phone?row.phone:row.pc??row.phone);
}
export function SyncRow({row}:{row:Row}){
  const kind=row.key.split('/')[0];
  const different=row.pc&&row.phone&&name(row.pc)!==name(row.phone);
  const compare=row.kind!=='add'&&(!row.pc||!row.phone||different);
  return <>
    <div className="sf-row-tag"><span data-kind={row.kind}>{kinds[row.kind]}</span>
      {row.key.startsWith('tasks/event:')?'Planner block':categories[kind]||kind}
    </div>
    <h3>{different?'Which version should sync?':rowTitle(row)}</h3>
    {row.kind==='add'&&<p>{row.pc?'Windows → Phone':'Phone → Windows'}</p>}
    {row.reason&&<p>{row.reason}</p>}
    {compare&&<div className="sf-sides">
      {(['pc','phone'] as const).map(side=><div key={side}>
        <small>{side==='pc'?'Windows':'Phone'}</small>
        <span>{!row[side]&&row.kind==='add'?'Not added':name(row[side])}</span>
      </div>)}
    </div>}
  </>;
}

import { Check, Copy, GitMerge, Laptop, Smartphone, Trash2 } from 'lucide-react';
const options={pc:['Keep Windows',Laptop],phone:['Keep phone',Smartphone],both:['Keep both',Copy],merge:['Merge fields',GitMerge]} as const;
export function DecisionButtons({row,value,busy,choose}:{
  row:Row;value?:Choice;busy:boolean;choose:(v?:Choice)=>void;
}){
  return <div data-decision="" role="group" aria-label={'Decision for '+row.key}>
    {row.options.map(side=>{
      const remove=(side==='pc'||side==='phone')&&!row[side];
      const [label,Icon]=options[side];
      const Symbol=value===side?Check:remove?Trash2:Icon;
      return <button type="button" key={side} data-side={side} data-delete={remove}
        aria-pressed={value===side} disabled={busy||row.kind==='unsupported'}
        onClick={()=>choose(value===side?undefined:side)}>
        <Symbol aria-hidden size={16}/>
        {remove?(side==='pc'?'Delete on phone':'Delete on Windows'):label}
      </button>;
    })}
  </div>;
}
