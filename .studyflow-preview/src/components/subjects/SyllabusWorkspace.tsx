import {usePhone} from '../shell/usePhone';
import {useEffect,useState,useRef,type ReactNode} from 'react';
import {getCoreRowModel,getExpandedRowModel,useReactTable,type Table as TableModel,type ColumnDef,type ExpandedState,type VisibilityState} from '@tanstack/react-table';
import {AlertDialog,DropdownMenu as Menu} from 'radix-ui';
import {ArrowDown,ArrowUp,ArrowUpDown,BookOpen,Check,ChevronDown,ChevronRight,FoldVertical,UnfoldVertical,Circle,CircleCheck,CircleDashed,Download,FileUp,Funnel,GripVertical,Archive,ArchiveRestore,Copy,FilePlus2,Files,ListPlus,NotebookPen,Pencil,SquarePen,Trash2,Play,CheckSquare,MoreHorizontal,Plus,RotateCcw,Search,SlidersHorizontal,X} from 'lucide-react';
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from '../ui/table';
import {Button} from '../ui/button';
import {Checkbox} from '../ui/checkbox';
import {Progress} from '../ui/progress';
import {Popover,PopoverContent,PopoverTrigger} from '../ui/popover';
import {createPortal} from 'react-dom';
import {SUBJECT_ICONS} from './subjectHelpers';
import {WorkDialog,tone} from '../work/Controls';
import {useApp} from '../../context/AppContext';
import type {Subject,ChapterItem,TopicItem,UnitItem} from '../../types/studyflow';
import {groupedChapters,stripSyllabusNumberPrefix as clean} from '../../utils/syllabusHierarchy';
import {SyllabusDeepImportModal} from '../../notes/SyllabusDeepImportModal';
import {chapterStatus,useBulkConfidence,confidenceLevels} from './ChapterEntry';
import '@fontsource/noto-sans-sinhala/sinhala-400.css';
import '@fontsource/noto-sans-sinhala/sinhala-600.css';
import './syllabus.css';

type LibraryScope={
 subjectOpen:boolean;toggleSubject:()=>void;
 order:Map<string,number>; archived:boolean; filtered:boolean;
 sort:string; descending:boolean; onSort:(key:Sort,desc:boolean)=>void;
 unitOpen:(id:string)=>boolean; toggleUnit:(id:string)=>void;
};
type Props={widthOverride?:number;sub:Subject;library?:LibraryScope;target?:{id:string}|null;clearTarget?:()=>void;
  add:(unit?:string)=>void;open:(id:string)=>void;edit:(ch:ChapterItem)=>void;remove:(ch:ChapterItem)=>void};
type Node={id:string;unit:UnitItem;ch?:ChapterItem;topic?:TopicItem;name:string;number:string;children:Node[];topics:TopicItem[];last?:boolean};
const headings={expand:'',name:'Units & chapters',status:'Status',chapters:'Chapters',topics:'Topics',progress:'Progress',rating:'Confidence',actions:'Actions'};
type Key=keyof typeof headings;
const keys=Object.keys(headings) as Key[];
const widths=[62,310,138,78,76,150,110,74];
const columns:ColumnDef<Node>[]=keys.map((id,i)=>({id,header:headings[id],size:widths[i],minSize:id==='name'?170:widths[i]-6,maxSize:id==='name'?900:widths[i]+110,enableResizing:!['actions','expand'].includes(id)}));
const statuses={'Not started':Circle,'In progress':CircleDashed,Completed:CircleCheck,'Needs revision':RotateCcw};
const levels=['Unrated',...confidenceLevels];
const colors=['var(--quiet)','#e65b61','#ef873d','#d5a326','#16a8a0','#12a877'];
const filterOptions={Status:Object.keys(statuses),Confidence:levels,Completion:['Incomplete','Complete','No topics'],Revision:['Needs revision','No revision needed']};
const empty={Status:'',Confidence:'',Completion:'',Revision:''};
const sorts={order:'Syllabus order',name:'Chapter title',topics:'Topic count',progress:'Progress',rating:'Confidence'};
type Sort=keyof typeof sorts;
function measure(topics:TopicItem[]){
 const total=topics.length, done=topics.filter(t=>t.completed).length;
 const rated=topics.filter(t=>t.confidenceSet!==false && t.confidence>0);
 const rating=rated.length?Math.round(rated.reduce((s,t)=>s+t.confidence,0)/rated.length*10)/10:0;
 const revision=topics.some(t=>!t.completed&&t.revisionStatus==='in_review') || !!(total&&done===total&&rating&&rating<=2);
 return {total,done,rating,revision,progress:total?Math.round(100*done/total):0};
}
function Scale({value,set}:{value:number;set?:(v:number)=>void}){
 const [preview,hover]=useState(0);
 const level=preview||Math.round(value);
 return <div className="sy-scale" aria-label={value?'Confidence '+value+' of 5 · '+levels[Math.round(value)]:'Confidence unrated'} role="group" onMouseLeave={()=>hover(0)} title={value?value+'/5 · '+levels[Math.round(value)]:'Unrated'}>
  {levels.slice(1).map((label,i)=>{
   const segment=<i style={{background:i<level?colors[level]:undefined}}/>;
   return set?<button key={label} aria-label={label+', '+(i+1)+' of 5'} title={label+' · '+(i+1)+'/5'}
    onFocus={()=>hover(i+1)} onBlur={()=>hover(0)} onMouseEnter={()=>hover(i+1)} aria-pressed={Math.round(value)===i+1} onClick={()=>set(i+1)}>{segment}</button>:<span key={label}>{segment}</span>;
  })}
 </div>;
}
function saved(key:string):Record<string,boolean>{
 try{return JSON.parse(sessionStorage.getItem(key)||'{}')||{}}catch{return {}}
}
function ActionMenu({label,children,trigger}:{label:string;children:ReactNode;trigger?:ReactNode}){
 return <Menu.Root modal={false}><Menu.Trigger asChild>{trigger||<Button size="icon-sm" variant="ghost" title={label} aria-label={label}><MoreHorizontal/></Button>}</Menu.Trigger>
 <Menu.Portal><Menu.Content align="end" sideOffset={5} collisionPadding={10} className="sy-menu">{children}</Menu.Content></Menu.Portal></Menu.Root>;
}
function field(label:string,options:string[],value:string,change:(v:string)=>void){
 return <label key={label}>{label}<select aria-label={label} value={value} onChange={e=>change(e.target.value)}><option value="">All</option>{options.map(v=><option key={v}>{v}</option>)}</select></label>;
}

 const visibleColumns=(width:number)=>({status:width>=725,chapters:false,topics:width>=600,rating:width>=885,progress:width>=465});

function useTableWidth(override?:number){
 const [width,resize]=useState(1000);
 const wrap=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!wrap.current)return;
  const obs=new ResizeObserver(([e])=>resize(e.contentRect.width));
  obs.observe(wrap.current);
  return ()=>obs.disconnect();
 },[]);
 return {width:override??width,wrap};
}

function TableFrame({table,width,sort,desc,sortBy,library,children}:{
 table:TableModel<Node>;width:number;sort:string;desc:boolean;sortBy:(next:Sort,desc?:boolean)=>void;library?:boolean;children:ReactNode;
}){
 const sizing=table.getState().columnSizing;
 const cols=table.getVisibleLeafColumns();
 const secondary=cols.filter(c=>c.id!=='name').reduce((sum,c)=>sum+c.getSize(),0);
 function header(k:Key){
  const sortable=k in sorts;
  const Icon=sort===k?desc?ArrowDown:ArrowUp:ArrowUpDown;
  return sortable?<button className="sy-sort" data-active={sort===k} title="Sort chapters within units"
    onClick={()=>sort===k&&desc?sortBy('order'):sortBy(k as Sort,k===sort)}>{headings[k]}<Icon/></button>:headings[k];
 }
 return <div className="sy-frame" style={{overflowX:secondary+(sizing.name||205)>width?'auto':undefined}}><Table className="sy-table" style={{minWidth:secondary+Math.min(width<465?130:190,width/2),width:sizing.name?secondary+sizing.name:'100%'}}>
  <colgroup>{cols.map(c=><col key={c.id} style={{width:c.id==='name'?undefined:c.getSize()}}/>)}</colgroup>
  <TableHeader><TableRow>{table.getFlatHeaders().map(h=><TableHead key={h.id} data-col={h.id}
    aria-sort={sort===h.id?desc?'descending':'ascending':undefined}>
    {header(h.id as Key)}
    {h.column.getCanResize()&&<span className="sy-resize" title="Drag to resize, double click to reset" onMouseDown={h.getResizeHandler()} onTouchStart={h.getResizeHandler()} onDoubleClick={()=>h.column.resetSize()}/>}
  </TableHead>)}</TableRow></TableHeader>
  {children}
 </Table></div>;
}

// One column model and one sticky header for every subject in the library.
export function ChapterLibraryTable({courses}:{courses:(Props & {library:LibraryScope})[]}){
 const {width,wrap}=useTableWidth();
 const table=useReactTable({data:[],columns,getCoreRowModel:getCoreRowModel(),columnResizeMode:'onChange',
  state:{columnVisibility:visibleColumns(width)}});
 const scope=courses[0].library;
 return <div ref={wrap} className="sy-work">
  <TableFrame library table={table} width={width} sort={scope.sort} desc={scope.descending} sortBy={(key,down)=>scope.onSort(key,!!down)}>
   {courses.map(course=><SyllabusWorkspace {...course} key={course.sub.id} widthOverride={width}/>)}
  </TableFrame>
 </div>;
}

export function SyllabusWorkspace({sub,widthOverride,library,target,clearTarget,add,open,edit,remove}:Props){
 const app=useApp();
 const phone=usePhone() && !library;
 const [localArchived,archive]=useState(false);
 const archived=library?.archived??localArchived;
 const [query,search]=useState('');
 const [filters,filter]=useState(empty);
 const [localSort,setSort]=useState<Sort>('order');
 const [localDesc,reverse]=useState(false);
 const sort=library?.sort??localSort, desc=library?.descending??localDesc;
 const [dense,density]=useState(false);
 const [visible,visibility]=useState<VisibilityState>({});
 const [importing,showImport]=useState(false);
 const [draft,setDraft]=useState<{kind:'topic'|'unit'|'rename'|'card';node?:Node}|null>(null);
 const {apply,undo}=useBulkConfidence(sub);
 const [batch,setBatch]=useState<{ch:ChapterItem;value:number}|null>(null);
 const [danger,confirm]=useState<Node|null>(null);
 const [selected,select]=useState<string[]>([]);
 const [drag,dragging]=useState<Node|null>(null);
 const {width,wrap}=useTableWidth(widthOverride);
 const [sizing,setSizing]=useState<Record<string,number>>({});
 const key=(library?'library.topics.':'syllabus.expansion.')+sub.id;
 const [expanded,expand]=useState<ExpandedState>(()=>saved(key));
 const [filteredOpen,setFilteredOpen]=useState<ExpandedState>({});
 const groups=groupedChapters(sub);
 const counts=[0,0];
 const count=Object.values(filters).filter(Boolean).length;
 const q=query.trim().toLocaleLowerCase();
 const searching=!!(q||count||library?.filtered);
 const tree:Node[]=[];
 for(const {unit,chapters,number} of groups){
  const children:Node[]=[];
  chapters.forEach((ch,i)=>{
   const hidden=!!(unit.archived||ch.archived);
   counts[Number(hidden)]++;
   const num=number+'.'+(i+1);
   if(library ? !library.order.has(ch.id) : hidden!==archived || (q&&![unit.title,ch.title,num,sub.name,sub.code,...ch.topics.map(t=>t.title)].some(v=>v.toLocaleLowerCase().includes(q))))return;
   const m=measure(ch.topics);
   if(filters.Status&&chapterStatus(ch)!==filters.Status)return;
   if(filters.Confidence&&levels[Math.round(m.rating)]!==filters.Confidence)return;
   if(filters.Completion&&(!m.total?'No topics':m.done===m.total?'Complete':'Incomplete')!==filters.Completion)return;
   if(filters.Revision&&(m.revision?'Needs revision':'No revision needed')!==filters.Revision)return;
   children.push({unit,ch,id:'c'+ch.id,name:clean(ch.title),number:num,topics:ch.topics,
    children:ch.topics.map((topic,j)=>({id:'t'+topic.id,unit,ch,topic,name:topic.title,number:num+'.'+(j+1),children:[],topics:[topic],last:j===ch.topics.length-1}))});
  });
  if(!children.length && (library||searching||!!unit.archived!==archived))continue;
  if(library)children.sort((a,b)=>library.order.get(a.ch!.id)!-library.order.get(b.ch!.id)!);
  else if(sort!=='order'){
   const score=(n:Node)=>sort==='topics'?n.topics.length:sort==='rating'?measure(n.topics).rating:measure(n.topics).progress;
   children.sort((a,b)=>(desc?-1:1)*(sort==='name'?a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}):score(a)-score(b)));
  }
  if(children.length)children[children.length-1].last=true;
  tree.push({unit,id:'u'+unit.id,name:clean(unit.title),number:String(number).padStart(2,'0'),children,topics:children.flatMap(c=>c.topics)});
 }
 const all=tree.flatMap(n=>n.children);
 const chosen=all.filter(n=>selected.includes(n.id));
 const unitsOpen=Object.fromEntries(tree.map(n=>[n.id,true]));
 // The library controls units across subjects and both layouts. Chapter disclosure stays local.
 const state:ExpandedState=library?{
  ...(expanded===true?{}:expanded),
  ...Object.fromEntries(tree.map(n=>[n.id,library.unitOpen(n.unit.id)]))
 }:searching?filteredOpen:expanded;
 const change=searching&&!library?setFilteredOpen:expand;
 const isOpen=(n:Node)=>state===true||!!state[n.id];
 const collapsed=!tree.some(isOpen);
 const toggle=(n:Node)=>library
  ? n.ch ? expand(old=>({...old===true?{}:old,[n.id]:!isOpen(n)})) : library.toggleUnit(n.unit.id)
  : change({...state===true?unitsOpen:state,[n.id]:!isOpen(n)});
 const reveal=()=>{if(collapsed)change(old=>({...old===true?{}:old,...unitsOpen}))};
 function sortBy(next:Sort,down=false){if(library)return library.onSort(next,down);setSort(next);reverse(down);if(next!=='order')reveal()}
 function clear(){filter(empty);search('')}
 useEffect(()=>{try{sessionStorage.setItem(key,JSON.stringify(expanded))}catch{}},[expanded,key]);
 useEffect(()=>{setFilteredOpen(Object.fromEntries(groups.map(g=>['u'+g.unit.id,true])));select([])},[query,filters,archived]);
 useEffect(()=>{if(target){archive(false);clear();expand(old=>({...old===true?{}:old,['u'+target.id]:true}));clearTarget?.()}},[target]);
 const auto=visibleColumns(width);
 const table=useReactTable({data:tree,columns,getRowId:n=>n.id,getSubRows:n=>n.children,getCoreRowModel:getCoreRowModel(),
  getExpandedRowModel:getExpandedRowModel(),autoResetPageIndex:false,autoResetExpanded:false,columnResizeMode:'onChange',
  state:{expanded:state,columnVisibility:{...auto,...visible},columnSizing:sizing},onColumnSizingChange:setSizing,onExpandedChange:change});
 const cols=table.getVisibleLeafColumns();
 function updateTopics(n:Node,fn:(topics:TopicItem[])=>TopicItem[]){
  app.editSyllabus(sub.id,s=>({...s,chapters:s.chapters.map(c=>c.id===n.ch?.id?{...c,topics:fn(c.topics)}:c)}));
 }
 function rename(n:Node,title:string){
  if(n.topic)updateTopics(n,ts=>ts.map(t=>t.id===n.topic?.id?{...t,title}:t));
  else if(n.ch)app.updateChapter(sub.id,n.ch.id,title);
  else app.updateUnit(sub.id,n.unit.id,{title});
 }
 function move(a:Node,b:Node){
  if(a.id===b.id||a.unit.id!==b.unit.id&&a.ch||!!a.ch!==!!b.ch||!!a.topic!==!!b.topic||a.topic&&a.ch?.id!==b.ch?.id)return;
  function reorder<T extends {id:string}>(items:T[],from:string,to:string){
   const copy=items.slice(),i=copy.findIndex(x=>x.id===from),j=copy.findIndex(x=>x.id===to);
   if(i>=0&&j>=0)copy.splice(j,0,...copy.splice(i,1));
   return copy;
  }
  if(a.topic)updateTopics(a,ts=>reorder(ts,a.topic!.id,b.topic!.id));
  else app.editSyllabus(sub.id,s=>a.ch?{...s,chapters:reorder(s.chapters,a.ch.id,b.ch!.id)}:{...s,units:reorder(s.units||[],a.unit.id,b.unit.id)});
 }
 function duplicate(n:Node){
  if(n.topic){const copy={...n.topic,id:crypto.randomUUID(),title:n.topic.title+' (copy)'};updateTopics(n,ts=>[...ts,copy])}
  else if(n.ch){const copy={...n.ch,id:crypto.randomUUID(),title:n.name+' (copy)',topics:n.topics.map(t=>({...t,id:crypto.randomUUID()}))};
   app.editSyllabus(sub.id,s=>({...s,chapters:[...s.chapters,copy]}))}
 }
 function topicTask(n:Node){
  app.setTopicDraft({title:n.name,subjectId:sub.id,topicId:n.topic!.id});
  app.setActiveModal('create_task');
 }
 function note(n:Node){
  app.createNote(sub.id,'fld-all',{title:n.name,syllabusLinks:n.topic?{topicIds:[n.topic.id]}:n.ch?{chapterIds:[n.ch.id]}:{unitIds:[n.unit.id]}});
  app.setNotesSyllabusScope({subjectId:sub.id,unitId:n.unit.id,chapterId:n.ch?.id});app.setRoute('notes');
 }
 function exportFile(){
  const url=URL.createObjectURL(new Blob([JSON.stringify({name:sub.name,units:groups},null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=sub.code+'-syllabus.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function actions(n:Node){
  const {unit,ch,topic}=n;
  const title=topic?'Topic':ch?'Chapter':'Unit';
  const icons:Record<string,typeof Pencil>={
    'Review chapter':RotateCcw,'Study chapter':Play,'Create task':ListPlus,'View unit notes':BookOpen,
    'Create note':NotebookPen,'Create flashcard':FilePlus2,Rename:Pencil,'Edit or move chapter':SquarePen,
    Duplicate:Copy,'Move up':ArrowUp,'Move down':ArrowDown,Restore:ArchiveRestore,Archive,Delete:Trash2
  };
  const item=(label:string,run:()=>void,disabled=false)=>{
   const Icon=icons[label];
   return <Menu.Item onSelect={run} disabled={disabled} data-danger={label==='Delete'}><Icon/>{label}</Menu.Item>
  };
  const siblings=topic?all.find(c=>c.ch?.id===ch?.id)?.children:ch?tree.find(u=>u.unit.id===unit.id)?.children:tree;
  const index=siblings?.indexOf(n)??-1;
  const before=siblings?.[index-1],after=siblings?.[index+1];
  return <div className="sy-actions">
   {!topic&&!archived&&<Button size="icon-xs" variant="ghost" title={ch?'Add topic':'Add chapter'} aria-label={(ch?'Add topic to ':'Add chapter to ')+n.name}
    onClick={()=>ch?startTopic(n):add(unit.id)}><Plus/></Button>}
   <ActionMenu label={title+' actions for '+n.name}>
    {ch&&!topic&&item(measure(n.topics).progress===100?'Review chapter':'Study chapter',()=>open(ch.id))}
    {topic&&item('Create task',()=>topicTask(n))}
    {!ch&&item('View unit notes',()=>{app.setNotesSyllabusScope({subjectId:sub.id,unitId:unit.id});app.setRoute('notes')})}
    {item('Create note',()=>note(n))}
    {topic&&item('Create flashcard',()=>setDraft({kind:'card',node:n}))}
    <Menu.Separator/>
    {item('Rename',()=>setDraft({kind:'rename',node:n}))}
    {ch&&!topic&&item('Edit or move chapter',()=>edit(ch))}
    {ch&&item('Duplicate',()=>duplicate(n))}
    {item('Move up',()=>before&&move(n,before),!before||sort!=='order'||searching)}
    {item('Move down',()=>after&&move(n,after),!after||sort!=='order'||searching)}
    {!topic&&item((ch?ch.archived:unit.archived)?'Restore':'Archive',()=>ch?app.toggleArchiveChapter(sub.id,ch.id):app.updateUnit(sub.id,unit.id,{archived:!unit.archived}),!!library&&!!sub.archived||!!ch&&!!unit.archived)}
    {ch&&item('Delete',()=>topic?confirm(n):remove(ch))}
   </ActionMenu>
  </div>
 }
 function startTopic(n:Node){
  if(!isOpen(n))toggle(n);
  setDraft({kind:'topic',node:n});
 }
 function entryForm(){
  if(!draft)return null;
  const n=draft.node;
  const label=draft.kind==='rename'?'Rename':draft.kind==='unit'?'Unit title':'New topic title';
  return <form className="sy-entry" onSubmit={e=>{
   e.preventDefault();const title=String(new FormData(e.currentTarget).get('title')).trim();
   if(!title)return;
   if(draft.kind==='unit'){app.addUnit(sub.id,title);archive(false);clear()}
   else if(draft.kind==='topic')app.addTopic(sub.id,n!.ch!.id,title);
   else if(n)rename(n,title);
   setDraft(null);
  }} onKeyDown={e=>{if(e.key==='Escape')setDraft(null)}}>
   <input autoFocus name="title" required aria-label={label} placeholder={label} defaultValue={draft.kind==='rename'?n?.name:''}/>
   <Button size="sm" type="submit">{draft.kind==='rename'?'Save':'Add'}</Button>
   <Button variant="ghost" type="button" size="icon-xs" aria-label="Cancel" onClick={()=>setDraft(null)}><X/></Button>
  </form>
 }
 function cell(n:Node,k:Key){
  const {ch,topic,topics}=n;
  const m=measure(topics);
  const status=ch&&!topic?chapterStatus(ch):m.total&&m.done===m.total?'Completed':m.done?'In progress':m.revision?'Needs revision':'Not started';
  const Icon=statuses[status];
  const editing=draft?.node?.id===n.id;
  switch(k){
   case 'expand':return !topic&&<div className="sy-row-controls">
    {ch&&<Checkbox className="sy-select" title="Select chapter" checked={selected.includes(n.id)} aria-label={'Select '+n.name}
      onCheckedChange={checked=>select(old=>checked?[...old,n.id]:old.filter(id=>id!==n.id))}/>}
    <button className="sy-chevron" aria-expanded={isOpen(n)} aria-label={(isOpen(n)?'Collapse ':'Expand ')+n.name} onClick={()=>toggle(n)}><ChevronRight/></button></div>;
   case 'name':return <div className="sy-name" data-last={n.last}>
    {topic?<><span className="sy-topic-number">{n.number}</span><Checkbox checked={topic.completed} aria-label={'Toggle completion for '+n.name} onCheckedChange={()=>app.toggleTopicCompletion(sub.id,ch!.id,topic.id)}/></>:
     ch?<span className="sy-number">{n.number}</span>:<b>{n.number}</b>}
    <div className="sy-text">
     {editing&&draft.kind==='rename'?entryForm():topic?<span className="sy-topic-title" data-done={topic.completed}>{n.name}</span>:
      ch?<button className="sy-title" aria-haspopup={phone?'dialog':undefined} aria-expanded={phone?undefined:isOpen(n)} onClick={()=>phone?open(ch.id):toggle(n)}><strong>{n.name}</strong></button>:
      <button aria-expanded={isOpen(n)} onClick={()=>toggle(n)}>{n.name}</button>}
     {width<885&&!topic&&<details className="sy-extra"><summary>{m.done}/{m.total} topics · {m.total?m.progress+'%':'No progress'}</summary>
       {cell(n,'status')} · {m.rating?m.rating+'/5':'Unrated'}{cell(n,'rating')}</details>}
     {!topic&&isOpen(n)&&!n.children.length&&!editing&&<small>{ch?'No topics yet':'No chapters yet'}</small>}
     {editing&&draft.kind==='topic'&&entryForm()}
    </div>

   </div>;
   case 'status':return topic?null:<span className="sy-state" data-state={status} title={status+(status==='Completed'&&m.revision?' · Low confidence, review suggested':'')} aria-label={status}>
    <Icon/>{status}</span>;
   case 'chapters':return !ch?n.children.length:null;
   case 'topics':return topic?null:<span className="sy-count">{m.done}/{m.total}</span>;
   case 'progress':return topic?null:!m.total?'—':<div className="sy-meter" title={m.done+' of '+m.total+' topics completed · '+(m.total-m.done)+' remaining'} data-complete={m.progress===100}>
    <Progress value={m.progress} aria-label={n.name+' completion'}/><span>{m.progress}%</span></div>;
   case 'rating':return m.total?<div role="group" aria-label={topic?'Topic confidence':`Average confidence ${m.rating}/5`}>
    <Scale value={m.rating} set={ch?v=>topic?updateTopics(n,ts=>ts.map(t=>t.id===topic.id?{...t,confidence:v,confidenceSet:true}:t)):setBatch({ch,value:v}):undefined}/>
   </div>:<small>Unrated</small>;
   case 'actions':return actions(n);
  }
 }
 function rowProps(n:Node){
  return {
   'data-kind':n.topic?'topic':n.ch?'chapter':'unit',
   'data-open':isOpen(n),
   onDragOver:(e:React.DragEvent)=>{if(drag)e.preventDefault()},
   onDrop:(e:React.DragEvent)=>{e.preventDefault();if(drag)move(drag,n);dragging(null)},
   onClick:(e:React.MouseEvent)=>{
    if(!e.currentTarget.contains(e.target as Element)||(e.target as Element).closest('button,input,form,summary,details,[role=menuitem],label'))return;
    if(!n.topic)toggle(n);
   }
  };
 }
 function handle(n:Node){
  return !searching&&sort==='order'&&<span className="sy-drag" title="Drag to reorder within this group" draggable onDragStart={e=>{e.dataTransfer.setData('text/plain',n.name);dragging(n)}} onDragEnd={()=>dragging(null)}><GripVertical/></span>;
 }
 const rows=table.getRowModel().rows;
 const units: (typeof rows)[]=[];
 for(const row of rows){
  if(!row.depth)units.push([]);
  units[units.length-1].push(row);
 }
 const bodies=units.map(group=><TableBody style={tone(sub.color)} data-selecting={!!chosen.length} key={group[0].id}>{group.map(r=>{
   const n=r.original;
   return <TableRow key={n.id} {...rowProps(n)} onKeyDown={e=>{
     if(e.target!==e.currentTarget)return;
     if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      const current=e.currentTarget;
      const next=current.closest('table')?.rows[current.rowIndex+(e.key==='ArrowDown'?1:-1)];
      if(next instanceof HTMLElement)next.focus();
     }else if(!n.topic&&(['Enter',' '].includes(e.key)||e.key===(isOpen(n)?'ArrowLeft':'ArrowRight'))){
      e.preventDefault();toggle(n);
     }
    }} tabIndex={0} className={!n.ch?'sy-unit':n.topic?'sy-topic':'sy-chapter'}>
    {r.getVisibleCells().map(c=><TableCell key={c.id} data-col={c.column.id}>
      {c.column.id==='name'&&n.topic&&!r.getParentRow()?.original.last&&<span className="sy-trunk" aria-hidden/>}
      {c.column.id==='expand'&&handle(n)}{cell(n,c.column.id as Key)}
    </TableCell>)}
   </TableRow>
  })}</TableBody>);
 const list=<TableFrame table={table} width={width} sort={sort} desc={desc} sortBy={sortBy}>{bodies}</TableFrame>;
 const options=<ActionMenu label="View options" trigger={<Button aria-label="View options" variant="outline" size="sm"><SlidersHorizontal/>{!phone && <>View<ChevronDown/></>}</Button>}>
  <Menu.Label>Sort chapters within units</Menu.Label>
  <Menu.RadioGroup value={sort} onValueChange={v=>sortBy(v as Sort)}>
   {Object.entries(sorts).map(([id,label])=><Menu.RadioItem value={id} key={id}>{label}<Menu.ItemIndicator><Check/></Menu.ItemIndicator></Menu.RadioItem>)}
  </Menu.RadioGroup>
  <Menu.CheckboxItem disabled={sort==='order'} checked={desc} onCheckedChange={reverse}>Descending<Menu.ItemIndicator><Check/></Menu.ItemIndicator></Menu.CheckboxItem>
  <Menu.Separator/><Menu.Label>Appearance</Menu.Label>
  <Menu.CheckboxItem checked={dense} onCheckedChange={density}>Compact rows<Menu.ItemIndicator><Check/></Menu.ItemIndicator></Menu.CheckboxItem>
  {<><Menu.Label>Visible columns</Menu.Label>
   {keys.slice(2,-1).map(k=><Menu.CheckboxItem key={k} checked={table.getColumn(k)?.getIsVisible()} onSelect={e=>e.preventDefault()}
    onCheckedChange={v=>visibility(old=>({...old,[k]:v}))}>{headings[k]}<Menu.ItemIndicator><Check/></Menu.ItemIndicator></Menu.CheckboxItem>)}
   <Menu.Item onSelect={()=>{visibility({});setSizing({})}}>Reset columns</Menu.Item></>}
 </ActionMenu>;
 const bulk=!!chosen.length&&<div className="sy-info">{chosen.length} selected
   <button onClick={()=>{chosen.forEach(n=>{if(!n.unit.archived)app.toggleArchiveChapter(sub.id,n.ch!.id)});select([])}} disabled={!!library&&!!sub.archived||chosen.some(n=>n.unit.archived)}>{archived?'Restore':'Archive'} selected</button>
   <button onClick={()=>select([])}>Clear selection</button>
  </div>;
 const dialogs=<>
  {batch&&<WorkDialog label="Set chapter confidence" onDismiss={()=>setBatch(null)}>
   <div className="p-5 space-y-4">
    <h2>Set all {batch.ch.topics.length} topics to {levels[batch.value]} ({batch.value}/5)?</h2>
    <p>This replaces individual confidence ratings in “{batch.ch.title}”. Completion stays unchanged.</p>
    <div className="flex justify-end gap-2">
      <Button variant="outline" autoFocus onClick={()=>setBatch(null)}>Cancel</Button>
      <Button onClick={()=>{apply(batch.ch,batch.value);setBatch(null)}}>Set all {batch.ch.topics.length} topics</Button>
    </div>
   </div>
  </WorkDialog>}
  {undo&&createPortal(<div className="work sy-undo">{undo}</div>,document.body)}
  {draft?.kind==='card'&&draft.node&&<WorkDialog label="Create flashcard" onDismiss={()=>setDraft(null)}>
    <form className="sy-cardform" onSubmit={e=>{
     e.preventDefault();const data=new FormData(e.currentTarget),n=draft.node!;
     const front=String(data.get('front')).trim(),back=String(data.get('back')).trim();
     if(!front||!back)return;
     const deck=app.decks.find(d=>d.subjectId===sub.id&&d.syllabusLinks?.topicIds?.includes(n.topic!.id))?.id??
      app.addDeck({title:n.name,description:'',subjectId:sub.id,syllabusLinks:{topicIds:[n.topic!.id]}});
     app.addFlashcard({deckId:deck,front,back});setDraft(null);
    }}><h2>Create flashcard</h2><label>Question<input required name="front" defaultValue={draft.node.name}/></label>
     <label>Answer<textarea required name="back"/></label><Button type="submit">Create flashcard</Button><Button type="button" variant="ghost" onClick={()=>setDraft(null)}>Cancel</Button></form>
  </WorkDialog>}
  {danger&&<AlertDialog.Root open onOpenChange={v=>{if(!v)confirm(null)}}><AlertDialog.Portal>
   <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/40"/>
   <AlertDialog.Content className="work sy-delete">
    <AlertDialog.Title>Delete topic?</AlertDialog.Title><AlertDialog.Description>{danger.name} will be permanently removed.</AlertDialog.Description>
    <AlertDialog.Cancel asChild><Button variant="outline">Cancel</Button></AlertDialog.Cancel>
    <AlertDialog.Action asChild><Button variant="destructive" onClick={()=>app.deleteTopic(sub.id,danger.ch!.id,danger.topic!.id)}>Delete</Button></AlertDialog.Action>
   </AlertDialog.Content></AlertDialog.Portal></AlertDialog.Root>}
 </>;
 if(library){
  const Icon=SUBJECT_ICONS[sub.icon]??BookOpen;
  const topics=tree.flatMap(u=>u.topics);
  const m=measure(topics);
  const status=m.total&&m.done===m.total?'Completed':m.done?'In progress':m.revision?'Needs revision':'Not started';
  const StateIcon=statuses[status];
  const label=(library.subjectOpen?'Collapse ':'Expand ')+sub.name;
  return <>
   <TableBody className="sy-subject" style={tone(sub.color)}>
    <TableRow data-open={library.subjectOpen} onClick={library.toggleSubject}>
     {cols.map(col=><TableCell key={col.id} data-col={col.id}>
      {col.id==='expand'&&<div className="sy-row-controls"><button className="sy-chevron" aria-label={label} aria-expanded={library.subjectOpen}><ChevronRight/></button></div>}
      {col.id==='name'&&<div className="sy-subject-name"><span className="syllabus-icon"><Icon/></span>
       <div><strong>{sub.name}</strong><small>{tree.length} {tree.length===1?'unit':'units'} · {all.length} {all.length===1?'chapter':'chapters'}{width<465?' · '+m.progress+'%':''}</small></div>
      </div>}
      {col.id==='status'&&<span className="sy-state" data-state={status}><StateIcon/>{status}</span>}
      {col.id==='chapters'&&all.length}
      {col.id==='topics'&&<span className="sy-count">{m.done}/{m.total}</span>}
      {col.id==='progress'&&<div className="sy-meter" data-complete={m.progress===100}><Progress value={m.progress} aria-label={sub.name+' completion'}/><span>{m.progress}%</span></div>}
      {col.id==='rating'&&<Scale value={m.rating}/>}
      {col.id==='actions'&&!archived&&<Button variant="ghost" size="icon-sm" aria-label={'New chapter in '+sub.name} title="Add chapter" onClick={e=>{e.stopPropagation();add()}}><Plus/></Button>}
     </TableCell>)}
    </TableRow>
    {library.subjectOpen&&bulk&&<TableRow><TableCell colSpan={cols.length}>{bulk}</TableCell></TableRow>}
   </TableBody>
   {library.subjectOpen&&bodies}
   {(danger||batch||undo||draft?.kind==='card')&&createPortal(dialogs,document.body)}
  </>;
 }
 return <div ref={wrap} className="sy-work" data-dense={dense} data-selecting={!!chosen.length}>
  {!library&&<div className="sy-bar">
    <label className="sy-search"><Search/><input type="search" aria-label="Search chapters" placeholder="Search syllabus" value={query} onChange={e=>search(e.target.value)}/></label>
    <Popover><PopoverTrigger asChild><Button aria-label="Filters" variant="outline" size="sm"><Funnel/>Filters{count>0&&<b>{count}</b>}</Button></PopoverTrigger>
     <PopoverContent className="sy-filter" align="start">
       <strong>Filter chapters</strong>
       {Object.entries(filterOptions).map(([name,options])=>field(name,options,filters[name as keyof typeof filters],v=>filter({...filters,[name]:v})))}
       <Button variant="outline" onClick={()=>filter(empty)}>Clear filters</Button>
     </PopoverContent>
    </Popover>
    <div className="sy-segment">{[false,true].map((v,i)=><button key={i} aria-pressed={v===archived} onClick={()=>archive(v)}>{v?'Archived':'Active'} <span>{counts[i]}</span></button>)}</div>
    <Button variant="outline" size="sm" className="sy-expand" disabled={!tree.length} aria-label={collapsed?'Expand all':'Collapse all'} title={collapsed?'Expand all':'Collapse all'} onClick={()=>change(collapsed?unitsOpen:{})}>{collapsed?<UnfoldVertical/>:<FoldVertical/>}<span>{collapsed?'Expand all':'Collapse all'}</span></Button>
    {options}
    <div className="sy-split">
     <Button size="sm" onClick={()=>groups.some(g=>!g.unit.archived)?add():setDraft({kind:'unit'})}><Plus/>{groups.some(g=>!g.unit.archived)?'New chapter':'New unit'}</Button>
     <ActionMenu label="More creation options" trigger={<Button size="sm" aria-label="More creation options"><ChevronDown/></Button>}>
      <Menu.Item onSelect={()=>setDraft({kind:'unit'})}><Plus/>New unit</Menu.Item>
      <Menu.Item disabled={!groups.some(g=>!g.unit.archived)} onSelect={()=>add()}><Files/>New chapter</Menu.Item>
     </ActionMenu>
    </div>
    <ActionMenu label="Syllabus actions">
      <Menu.Item onSelect={()=>showImport(true)}><FileUp/>Import Syllabus</Menu.Item>
      <Menu.Item onSelect={exportFile}><Download/>Export syllabus JSON</Menu.Item>
      <Menu.Item onSelect={()=>select(all.map(n=>n.id))} disabled={!all.length}><CheckSquare/>Select all chapters</Menu.Item>
    </ActionMenu>
  </div>}
  {!library&&searching&&<div className="sy-info">{all.length} chapters
   {searching&&<button onClick={clear}>Clear search and filters <X/></button>}
  </div>}
  {bulk}
  {draft?.kind==='unit'&&entryForm()}
  {!tree.length?<div className="sy-empty"><BookOpen/><strong>{searching?'No chapters match':archived?'No archived units or chapters':'No units yet'}</strong>
    {searching?<Button variant="outline" onClick={clear}>Clear filters</Button>:!archived&&<Button onClick={()=>setDraft({kind:'unit'})}>Create first unit</Button>}</div>:list}
  {dialogs}
  {!library&&<SyllabusDeepImportModal open={importing} onClose={()=>showImport(false)} defaultSubjectId={sub.id}/>}
 </div>
}
