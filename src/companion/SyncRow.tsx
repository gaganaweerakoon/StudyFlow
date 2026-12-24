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
