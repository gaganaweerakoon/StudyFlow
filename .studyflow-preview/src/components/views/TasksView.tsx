import { usePhone } from '../shell/usePhone';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Checkbox } from '../ui/checkbox';
import { Badge } from '../ui/badge';
import { Progress } from '../ui/progress';
import { WorkHeader, Modes, Finder, ChoiceSelect, SubjectTag, WorkDialog, tone } from '../work/Controls';
import { SearchX, Pencil, ExternalLink, CornerDownLeft, Flag, ArrowDownWideNarrow, CalendarClock, ListChecks, Undo2, Circle, CircleDashed, CircleDot, CircleCheck } from 'lucide-react';
import { uniqueHistory } from '../../study/history';
import {SharedStudy} from '../../sync/SharedStudy';
import { localDay } from '../../domain/dateTime';
import React, { startTransition, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Check,
  Trash2,
  X,
  List,
  Columns3,
  CalendarDays,
  Clock,
  CheckSquare,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { GoalItem, Priority, StudySession, TaskItem, TaskStatus } from '../../types/studyflow';
import { filterAndSortTasks, OPEN_DUE_SCOPES, type OpenDueScope, type TaskScope } from '../../utils/studyLogic';

type TasksLayout = 'list' | 'kanban' | 'calendar';

type TaskDeletionReview = {
  source: 'bulk' | 'drawer';
  epoch: number;
  ids: string[];
  rows: { task: TaskItem; subject: string; hidden: boolean }[];
  milestones: { goalId: string; goalTitle: string; step: GoalItem['milestones'][number] }[];
  blocks: StudySession[];
};
const staleDeletion = 'Nothing deleted. The selection or its links changed. Open a new review.';

const COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'review', label: 'Review' },
  { id: 'done', label: 'Completed' },
];

const PRIORITY_STYLE: Record<Priority, { label: string; color: string }> = {
  high: { label: 'High', color: '#E11D48' },
  medium: { label: 'Medium', color: '#D97706' },
  low: { label: 'Low', color: '#64748B' },
};

function TaskEditor({task,save,cancel}:{
  task:TaskItem; save:(patch:Partial<TaskItem>)=>void; cancel:()=>void;
}) {
  return <form className="subject-task-edit" onSubmit={e=>{
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const title = String(fields.get('title')).trim();
    const dueDate = String(fields.get('date'));
    if (!title) return;
    save({title, description:String(fields.get('description')), dueDate,
      dueLabel:dueDate===localDay()?'Today':dueDate, estimatedMinutes:Number(fields.get('minutes'))});
  }}>
    <label>Task title<input name="title" required pattern=".*\S.*" defaultValue={task.title} autoFocus/></label>
    <label>Description<textarea name="description" rows={5} defaultValue={task.description}/></label>
    <label>Due date<input name="date" type="date" defaultValue={task.dueDate}/></label>
    <label>Estimate in minutes<input name="minutes" type="number" min="0" defaultValue={task.estimatedMinutes||''}/></label>
    <div className="work-actions"><Button type="submit">Save changes</Button>
      <Button type="button" variant="outline" onClick={cancel}>Cancel</Button></div>
  </form>
}

export const TasksView: React.FC<{subjectScope?:string}> = ({subjectScope}) => {
  const {
    tasks:allTasks, focusHistory,
    desktopSession,
    taskDueView,
    setTaskDueView,
    subjects,
    goals,
    savedSessions,
    getTaskWorkspaceEpoch,
    legacyCalendar,
    toggleTaskStatus,
    toggleSubtask,
    updateTask,
    deleteTasks,
    setActiveModal,
    pushToast,
  } = useApp();
  const [editing,setEditing] = useState(false);
  const tasks = useMemo(()=>subjectScope ? allTasks.filter(t=>t.subjectId===subjectScope) : allTasks,[allTasks,subjectScope]);
  const logged = React.useMemo(()=>{
    const totals = new Map<string,number>();
    for(const row of uniqueHistory(focusHistory)) if(row.taskId)
      totals.set(row.taskId,(totals.get(row.taskId) ?? 0)+row.durationMinutes);
    return totals;
  },[focusHistory]);

  const phone = usePhone();
  const [filtersOpen,setFiltersOpen] = useState(false);
  const [layout, setLayout] = useState<TasksLayout>('list');
  const [scope, setScope] = useState<TaskScope>(() => subjectScope ? 'all' : taskDueView?.scope ?? 'all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<Priority | 'all'>('all');
  const [sortBy, setSortBy] = useState<'openFirst' | 'dueDate' | 'priority' | 'title'>('openFirst');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drawerTaskId, setDrawerTaskId] = useState<string | null>(null);
  const [newSubtaskText, setNewSubtaskText] = useState('');
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [deletion, setDeletion] = useState<TaskDeletionReview | null>(null);
  const [queuedDeletion, setQueuedDeletion] = useState<TaskDeletionReview | null>(null);
  const [confirmingDeletion, setConfirmingDeletion] = useState(false);
  const [deletionNotice, setDeletionNotice] = useState('');
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const cancelDeleteButton = useRef<HTMLButtonElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const approval = useRef<TaskDeletionReview | null>(null);
  const approvalTimer = useRef<number | undefined>(undefined);
  const deletionHeading = useId(), deletionDescription = useId();

  useLayoutEffect(() => {
    if (!deletion || !deleteDialog.current || deleteDialog.current.open) return;
    deleteDialog.current.showModal();
    cancelDeleteButton.current?.focus();
  }, [deletion]);
  useLayoutEffect(() => () => {
    window.clearTimeout(approvalTimer.current);
    approval.current = null;
  }, []);

  useEffect(() => {
    if (subjectScope || !taskDueView) return;
    setScope(taskDueView.scope);
    setLayout('list');
    setQuery('');
    setSubjectFilter(taskDueView.subjectId ?? 'all');
    setDrawerTaskId(taskDueView.taskId ?? null);
    setPriorityFilter('all');
    setTaskDueView(null);
  }, [taskDueView, setTaskDueView, subjectScope]);

  const today = localDay();
  const calendarDates = Array.from({ length: 5 }, (_, index) => {
    const day = new Date(today + 'T12:00:00');
    day.setDate(day.getDate() + index - 1);
    return localDay(day);
  });
  const visibleTasks = useMemo(
    () => {
      const sorted = filterAndSortTasks(tasks, {
        query,
        subjectId: subjectFilter,
        scope,
        priority: priorityFilter,
        sortBy:sortBy==='openFirst'?'dueDate':sortBy,
        todayIso: today,
      });
      return sortBy==='openFirst' ? sorted.sort((a,b)=>Number(a.status==='done')-Number(b.status==='done')) : sorted;
    },
    [tasks, query, subjectFilter, scope, priorityFilter, sortBy, today]
  );

  const drawerTask = tasks.find((t) => t.id === drawerTaskId) ?? null;

  const toggleBulkSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const [completion,setCompletion]=useState<{rows:TaskItem[],bulk:boolean}|null>(null);
  const confirmDialog=useRef<HTMLDialogElement>(null);
  const confirmButton=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    if(!completion)return;
    const dialog=confirmDialog.current!;
    dialog.showModal();
    confirmButton.current?.focus({preventScroll:true});
    return ()=>dialog.close();
  },[completion]);

  function requestCompletion(rows:TaskItem[],bulk=false){
    const open=rows.filter(t=>t.status!=='done');
    if(open.length)setCompletion({rows:open,bulk});
  }
  function confirmCompletion(){
    if(!completion||!confirmDialog.current?.open)return;
    const {rows,bulk}=completion;
    confirmDialog.current.close();
    setCompletion(null);
    if(rows.some(row=>!tasks.some(t=>t.id===row.id && t.title===row.title && t.status===row.status))){
      pushToast('Tasks changed. Review them again before completing.');
      return;
    }
    rows.forEach(row=>updateTask(row.id,{status:'done'}));
    if(bulk)setSelectedIds([]);
    pushToast(rows.length===1?'Task completed':rows.length+' tasks completed');
  }
  const selectedOpen=tasks.filter(t=>selectedIds.includes(t.id)&&t.status!=='done');
  const completeAction=(task:TaskItem)=>task.status==='done'?
    <Button className="tk-finish" variant="ghost" size="sm" title={'Reopen '+task.title}
      onClick={()=>toggleTaskStatus(task.id)}><Undo2/>Reopen</Button>:
    <Button className="tk-finish" variant="outline" size="sm" aria-haspopup="dialog" title={'Complete '+task.title}
      onClick={()=>requestCompletion([task])}><Check/>Complete task</Button>;

  function captureDeletion(source: TaskDeletionReview['source']): TaskDeletionReview | undefined {
    const epoch = getTaskWorkspaceEpoch();
    const ids = source === 'bulk' ? [...selectedIds] : drawerTaskId ? [drawerTaskId] : [];
    const selected = new Set(ids);
    if (epoch === undefined || !ids.length || selected.size !== ids.length) return;
    const visible = new Set(visibleTasks.map(task => task.id));
    const rows: TaskDeletionReview['rows'] = [];
    for (const id of ids) {
      const targets = tasks.filter(task => task.id === id);
      if (targets.length !== 1) return;
      const task = targets[0];
      const owners = task.subjectId ? subjects.filter(subject => subject.id === task.subjectId) : [];
      if (owners.length > 1) return;
      rows.push({ task, subject: owners[0]?.name ?? (task.subjectId ? 'Subject unavailable' : 'No subject'),
        hidden: !visible.has(id) });
    }
    return { source, epoch, ids, rows,
      milestones: goals.flatMap(goal => goal.milestones
        .filter(step => step.taskId && selected.has(step.taskId))
        .map(step => ({ goalId: goal.id, goalTitle: goal.title, step }))),
      blocks: savedSessions.filter(block => block.linkedTaskId && selected.has(block.linkedTaskId)),
    };
  }

  function openDeletion(source: TaskDeletionReview['source'], trigger: HTMLButtonElement) {
    if (deletion || approval.current) return;
    const review = captureDeletion(source);
    setDeletionNotice(review ? '' : staleDeletion);
    if (!review) return;
    deleteTrigger.current = trigger;
    setDeletion(review);
  }

  function closeDeletion(refocus = true) {
    window.clearTimeout(approvalTimer.current);
    approval.current = null;
    setQueuedDeletion(null);
    setConfirmingDeletion(false);
    deleteDialog.current?.close();
    setDeletion(null);
    if (refocus) deleteTrigger.current?.focus();
    deleteTrigger.current = null;
  }

  function confirmDeletion() {
    if (!deletion || approval.current) return;
    approval.current = deletion;
    setConfirmingDeletion(true);
    // Admit on a committed view, after earlier Task/Goal/Planner intents
    // queued by the same browser event and its microtasks.
    approvalTimer.current = window.setTimeout(() => {
      if (approval.current === deletion) startTransition(() => setQueuedDeletion(deletion));
    }, 0);
  }

  useLayoutEffect(() => {
    if (!queuedDeletion || approval.current !== queuedDeletion) return;
    const current = captureDeletion(queuedDeletion.source);
    if (!current || JSON.stringify(queuedDeletion) !== JSON.stringify(current)) {
      closeDeletion();
      setDeletionNotice(staleDeletion);
      return;
    }
    closeDeletion(false);
    deleteTasks(current.ids);
    if (current.source === 'bulk') setSelectedIds([]);
    else {
      setDrawerTaskId(null);
      setSelectedIds(previous => previous.filter(id => !current.ids.includes(id)));
    }
  }, [queuedDeletion, tasks, subjects, goals, savedSessions, visibleTasks, selectedIds, drawerTaskId, getTaskWorkspaceEpoch, deleteTasks]);

  const handleAddSubtask = (task: TaskItem) => {
    if (!newSubtaskText.trim()) return;
    updateTask(task.id, {
      subtasks: [...task.subtasks, { id: `st-${Date.now()}`, title: newSubtaskText.trim(), done: false }],
    });
    setNewSubtaskText('');
  };

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-subtle)',
  };

  const completed=tasks.filter(t=>t.status==='done').length;
  const scopes = ['all','open','today','upcoming','completed','undated'] as const;
  const counts = useMemo(()=>scopes.map(scope=>filterAndSortTasks(tasks,{
    query,scope,subjectId:subjectFilter,priority:priorityFilter,todayIso:today
  }).length),[tasks,query,subjectFilter,priorityFilter,today]);
  const filtered=scope!=='all'||query||subjectFilter!=='all'||priorityFilter!=='all';
  const allSelected=visibleTasks.length>0 && visibleTasks.every(t=>selectedIds.includes(t.id));
  function toggleVisible(){
    const visible=new Set(visibleTasks.map(t=>t.id));
    setSelectedIds(prev=>allSelected ? prev.filter(id=>!visible.has(id)) : [...new Set([...prev,...visible])]);
  }
  function clearFilters(){
    setScope('all');setSubjectFilter('all');setPriorityFilter('all');setQuery('');
  }
  const resetDrawer=()=>{setEditing(false);setDrawerTaskId(null);setNewSubtaskText('')};
  const subjectFor=(task:TaskItem)=>subjects.find(s=>s.id===task.subjectId);
  function due(task:TaskItem){
    const day = task.dueDate;
    const date = new Date(day+'T12:00:00');
    const label=day===today?'Today':day===calendarDates[2]?'Tomorrow':day===calendarDates[0]?'Yesterday':
      Number.isNaN(date.valueOf())?task.dueLabel||'No date':
      date.toLocaleDateString('en-US',{month:'short',day:'numeric',year:day.slice(0,4)!==today.slice(0,4)?'numeric':undefined});
    return <span className="tk-due" data-when={task.status==='done'||!day?'':day<today?'late':day===today?'today':''}
      title={day||'No due date'}><CalendarDays/>{label}</span>;
  }
  function priority(task:TaskItem){
    const p=PRIORITY_STYLE[task.priority];
    return <span className="tk-priority" style={tone(p.color)}><Flag/>{p.label}</span>;
  }
  function details(task:TaskItem){
    return <span className="tk-meta">{subjectScope
      ? <span><CircleDot/>{COLUMNS.find(c=>c.id===task.status)?.label}</span>
      : <SubjectTag subject={subjectFor(task)}/>}
      {task.subtasks.length>0 && <span><ListChecks/>{task.subtasks.filter(st=>st.done).length}/{task.subtasks.length} subtasks</span>}
      {task.estimatedMinutes>0&&<span><Clock/>{task.estimatedMinutes}m</span>}
      {logged.has(task.id)&&<span>{Number(logged.get(task.id)!.toFixed(2))}m logged</span>}
      {!subjectScope && task.status!=='todo' && task.status!=='done'&&<span>{COLUMNS.find(c=>c.id===task.status)?.label}</span>}
    </span>;
  }
  const icons={todo:Circle,in_progress:CircleDot,review:CircleDashed,done:CircleCheck};
  const drawerDone=drawerTask?.subtasks.filter(s=>s.done).length||0;

  return (
    <div className="work work-tasks">
      {!subjectScope && desktopSession?.sync && <SharedStudy client={desktopSession.sync.study}/>}
      {deletionNotice && <p role="status">{deletionNotice}</p>}
      <WorkHeader kind="tasks" title="Tasks" action="New task" onCreate={()=>setActiveModal('create_task')}
        summary={<><b>{tasks.length-completed}</b> open <span>·</span> <b>{completed}</b> completed</>}>
        <Modes label="Task view mode" value={layout} onChange={v=>setLayout(v as TasksLayout)}
          choices={[['list','List',List],['kanban','Board',Columns3],['calendar','Calendar',CalendarDays]]}/>
      </WorkHeader>

      {phone && <Button className="phone-filter" variant="outline" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
        {filtersOpen?'Hide filters':filtered?'Edit active filters':'Search and filter'} · {visibleTasks.length} {visibleTasks.length===1?'task':'tasks'}
      </Button>}
      {(!phone || filtersOpen) && <div className="work-filter">
        <div className="work-scope">
          <div role="group" aria-label="Filter tasks by status">
            {scopes.map((key,i)=><Button key={key} variant="ghost" aria-pressed={scope===key}
              onClick={()=>setScope(key)}>{key[0].toUpperCase()+key.slice(1)}<span>{counts[i]}</span></Button>)}
          </div>
          {!subjectScope && <ChoiceSelect label="Open task deadlines" icon={CalendarClock} className="work-deadline"
            value={Object.hasOwn(OPEN_DUE_SCOPES,scope)?scope:''} onChange={v=>setScope((v as OpenDueScope)||'all')}>
            <option value="">Open task deadlines</option>
            {Object.entries(OPEN_DUE_SCOPES).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </ChoiceSelect>}
        </div>
        <div className="work-controls">
          <Finder label="Filter tasks" placeholder="Search tasks…" value={query} onChange={setQuery}/>
          {!subjectScope && <ChoiceSelect label="Filter by subject" value={subjectFilter} onChange={setSubjectFilter}>
            <option value="all">All subjects</option>
            {subjects.map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </ChoiceSelect>}
          <ChoiceSelect label="Filter by priority" value={priorityFilter} onChange={v=>setPriorityFilter(v as Priority|'all')}>
            <option value="all">All priorities</option>
            <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </ChoiceSelect>
          <ChoiceSelect label="Sort tasks" icon={ArrowDownWideNarrow} className="work-sort" value={sortBy}
            onChange={v=>setSortBy(v as typeof sortBy)}>
            <option value="openFirst">Open first</option><option value="dueDate">Due date</option>
            <option value="priority">Priority</option><option value="title">Title</option>
          </ChoiceSelect>
          {filtered && (layout!=='list'||visibleTasks.length>0) && <Button size="sm" variant="ghost" onClick={clearFilters}><X/>Clear filters</Button>}
        </div>
      </div>}

      {selectedIds.length>0 && <div className="tk-bulk">
        <strong>{selectedIds.length} task{selectedIds.length>1?'s':''} selected</strong>
        <Button size="sm" disabled={!selectedOpen.length} onClick={()=>requestCompletion(selectedOpen,true)}><Check/>{selectedOpen.length>1?"Complete tasks":"Complete task"}</Button>
        <Button size="sm" variant="ghost" className="work-danger" onClick={e=>openDeletion('bulk',e.currentTarget)}><Trash2/>Delete</Button>
        <Button size="sm" variant="ghost" onClick={()=>setSelectedIds([])}>Clear</Button>
      </div>}

      {layout==='list' && <Card className="tk-list">
        {!visibleTasks.length?<div className="work-empty task-blank">
          <span>{filtered?<SearchX/>:<CheckSquare/>}</span>
          <strong>{filtered?'No matching tasks':'No tasks yet'}</strong>
          <p>{filtered?'Try another search or clear your filters.':subjectScope?'Add a task for this subject.':'Add your first study task.'}</p>
          {filtered?<Button variant="outline" onClick={clearFilters}>Clear filters</Button>:
            <Button onClick={()=>setActiveModal('create_task')}><Plus/>New task</Button>}</div>:
          <>
            <div className="tk-row tk-head">
              <Checkbox aria-label="Select all visible tasks" checked={allSelected?true:visibleTasks.some(t=>selectedIds.includes(t.id))?'indeterminate':false}
                onCheckedChange={toggleVisible}/>
              <div className="tk-body"><span>Task</span><span>Priority</span><span>Due date</span></div><span className="tk-action-label">Action</span>
            </div>
            {visibleTasks.map(task=>{
              const selected=selectedIds.includes(task.id),done=task.status==='done';
              return <div key={task.id} className="tk-row" data-selected={selected} data-done={done}>
                <Checkbox checked={selected} onCheckedChange={()=>toggleBulkSelect(task.id)} aria-label={'Select '+task.title}/>
                <button className="tk-body" onClick={()=>setDrawerTaskId(task.id)}>
                  <span className="tk-name"><strong title={task.title}>{task.title}</strong>{details(task)}</span>
                  {priority(task)}{due(task)}
                </button>
                {subjectScope ? <div className="subject-task-actions">
                  <Button variant="ghost" size="icon-sm" aria-label={'Edit '+task.title} title="Edit task"
                    onClick={()=>{setDrawerTaskId(task.id);setEditing(true)}}><Pencil/></Button>
                  {completeAction(task)}
                </div> : completeAction(task)}
              </div>;
            })}
          </>}
      </Card>}

      {layout==='kanban' && <div className="tk-columns">
        {COLUMNS.map(col=>{
          const group=visibleTasks.filter(t=>t.status===col.id),Icon=icons[col.id];
          return <section key={col.id} data-status={col.id} onDragOver={e=>e.preventDefault()}
            onDrop={e=>{e.preventDefault();if(draggedTaskId){if(col.id==='done') requestCompletion(tasks.filter(t=>t.id===draggedTaskId));
              else updateTask(draggedTaskId,{status:col.id});
              setDraggedTaskId(null)}}}>
            <h2><Icon/>{col.label}<Badge>{group.length}</Badge></h2>
            <div tabIndex={0} role="region" aria-label={col.label+' tasks'}>
              {!group.length&&<p>{draggedTaskId?'Drop task here':'No tasks'}</p>}
              {group.map(task=><button key={task.id} draggable onDragStart={e=>{setDraggedTaskId(task.id);e.dataTransfer.setData('text/plain',task.id)}}
                onDragEnd={()=>setDraggedTaskId(null)} onClick={()=>setDrawerTaskId(task.id)} className="tk-tile">
                <span><SubjectTag subject={subjectFor(task)}/>{priority(task)}</span>
                <strong>{task.title}</strong>
                <span>{due(task)}{task.subtasks.length>0?<span>{task.subtasks.filter(s=>s.done).length}/{task.subtasks.length} steps</span>:<span>{task.estimatedMinutes?task.estimatedMinutes+'m':'—'}</span>}</span>
              </button>)}
            </div>
          </section>;
        })}
      </div>}

      {layout==='calendar' && <Card className="tk-columns tk-days">
        {calendarDates.map(iso=>{
          const group=visibleTasks.filter(t=>t.dueDate===iso);
          const date=new Date(iso+'T12:00:00');
          return <section key={iso} data-today={iso===today}>
            <h2><span>{iso===today?'Today':date.toLocaleDateString('en-US',{weekday:'short'})}</span>
              {date.toLocaleDateString('en-US',{month:'short',day:'numeric'})}<Badge>{group.length}</Badge></h2>
            <div role="region" aria-label={'Tasks due '+iso} tabIndex={0}>
              {!group.length&&<p>No tasks due</p>}
              {group.map(task=><button key={task.id} onClick={()=>setDrawerTaskId(task.id)} className="tk-tile" title={task.title} style={tone(subjectFor(task)?.color)}>
                <span><SubjectTag subject={subjectFor(task)}/>{task.status==='done'&&<CircleCheck size={15} aria-label="Completed"/>}</span>
                <strong>{task.title}</strong>
                <span>{priority(task)}<span>{task.estimatedMinutes?task.estimatedMinutes+'m':'—'}</span></span>
              </button>)}
            </div>
          </section>;
        })}
      </Card>}

      {drawerTask && <WorkDialog sheet label="Task details" onDismiss={resetDrawer}>
        <div>
          <header><h2>Task details</h2><Button variant="ghost" size="icon-sm" onClick={resetDrawer} aria-label="Close task drawer"><X/></Button></header>
          <div className="tk-info">
            <SubjectTag subject={subjectFor(drawerTask)}/>
            {subjectScope && editing ? <TaskEditor task={drawerTask} cancel={()=>setEditing(false)}
              save={patch=>{updateTask(drawerTask.id,patch);setEditing(false)}}/> : <>
            {subjectScope && <Button variant="outline" size="sm" className="ml-2" onClick={()=>setEditing(true)}><Pencil/>Edit task</Button>}
            <h2>{drawerTask.title}</h2>
            {drawerTask.description&&<p>{drawerTask.description}</p>}
            {drawerTask.resourceUrl&&/^https?:\/\//i.test(drawerTask.resourceUrl)&&
              <Button asChild variant="outline" size="sm"><a href={drawerTask.resourceUrl} title={drawerTask.resourceUrl} target="_blank" rel="noopener noreferrer"><ExternalLink/>Open link</a></Button>}
            <div className="grid grid-cols-2 gap-3">
              <label>Status<ChoiceSelect label="Status" value={drawerTask.status} onChange={v=>v==='done'?requestCompletion([drawerTask]):updateTask(drawerTask.id,{status:v as TaskStatus})}>
                {COLUMNS.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
              </ChoiceSelect></label>
              <label>Priority<ChoiceSelect label="Priority" value={drawerTask.priority} onChange={v=>updateTask(drawerTask.id,{priority:v as Priority})}>
                <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
              </ChoiceSelect></label>
            </div>
            <div className="tk-meta"><span><Clock/>{drawerTask.estimatedMinutes?'Est. '+drawerTask.estimatedMinutes+' min':'No estimate'}</span><span><CalendarDays/>Due {drawerTask.dueLabel||'No date'}</span></div>
            <div className="tk-steps">
              <h3>Subtasks <b>{drawerDone}/{drawerTask.subtasks.length}</b></h3>
              {drawerTask.subtasks.length>0 && <Progress value={100*drawerDone/drawerTask.subtasks.length} aria-label="Subtask completion"/>}
              {drawerTask.subtasks.map(step=><label key={step.id}>
                <Checkbox checked={step.done} onCheckedChange={()=>toggleSubtask(drawerTask.id,step.id)}/>
                <span className={step.done?'line-through':''}>{step.title}</span>
              </label>)}
              <form onSubmit={e=>{e.preventDefault();handleAddSubtask(drawerTask)}} className="flex gap-2">
                <input aria-label="Add a subtask" value={newSubtaskText} onChange={e=>setNewSubtaskText(e.target.value)} placeholder="Add a subtask…"/>
                <Button type="submit" disabled={!newSubtaskText.trim()}><Plus/>Add</Button>
              </form>
            </div>
            </>}
          </div>
          {!editing && <footer><Button variant="ghost" className="work-danger" onClick={e=>openDeletion('drawer',e.currentTarget)}><Trash2/>Delete task</Button>
            {completeAction(drawerTask)}<Button onClick={resetDrawer}>Close</Button></footer>}
        </div>
      </WorkDialog>}
      {completion && <dialog ref={confirmDialog} className="work-modal tk-confirm" aria-labelledby="tk-confirm-title"
        aria-describedby="tk-confirm-items" onCancel={()=>setCompletion(null)}
        onClick={e=>{if(e.currentTarget===e.target)setCompletion(null)}}>
        <div>
          <h2 id="tk-confirm-title">{completion.rows.length===1?'Complete task?':'Complete '+completion.rows.length+' tasks?'}</h2>
          <ul id="tk-confirm-items">{completion.rows.map(row=><li key={row.id}>{row.title}</li>)}</ul>
          <footer>
            <Button variant="outline" onClick={()=>setCompletion(null)}>Cancel</Button>
            <Button ref={confirmButton} onClick={confirmCompletion} aria-keyshortcuts="Enter">
              Confirm <CornerDownLeft aria-hidden="true" className="size-3.5 opacity-65" />
            </Button>
          </footer>
        </div>
      </dialog>}
      {deletion && (
        <dialog
          ref={deleteDialog}
          aria-labelledby={deletionHeading}
          aria-describedby={deletionDescription}
          aria-modal="true"
          onCancel={event => { event.preventDefault(); closeDeletion(); }}
          className="w-11/12 max-w-lg max-h-[85dvh] overflow-hidden rounded-xl p-5 m-auto text-[var(--text-primary)] backdrop:bg-black/45"
          style={surfaceStyle}
        >
          <h2 id={deletionHeading} className="font-display text-[16px] font-semibold">Review task deletion</h2>
          <p id={deletionDescription} className="mt-1 text-[12.5px] text-[var(--text-muted)]">
            {deletion.rows.length} {deletion.rows.length === 1 ? 'task' : 'tasks'} to delete
            {' · '}{deletion.rows.filter(row => row.hidden).length} outside the current filters. Review every task below.
          </p>
          <div className="max-h-[55dvh] overflow-y-auto pr-1">
            <ul aria-label="Tasks to delete" className="my-3 divide-y divide-[var(--border-subtle)]">
              {deletion.rows.map(({ task, subject, hidden }) => (
                <li key={task.id} className="py-2 text-[13px] break-words">
                  <strong>{task.title}</strong>
                  <div className="text-[12px] text-[var(--text-muted)]">
                    {subject} · {task.dueDate || 'No due date'}{hidden ? ' · Hidden by current filters' : ''}
                  </div>
                </li>
              ))}
            </ul>
            <div className="space-y-2 text-[12px]">
              <div>
                <p className="font-medium">Goal milestones removed: {deletion.milestones.length}</p>
                <ul aria-label="Goal milestones to remove" className="text-[var(--text-muted)]">
                  {deletion.milestones.map(({ goalId, goalTitle, step }, index) => (
                    <li key={goalId + '/' + step.id + '/' + index}>{goalTitle} · {step.label}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-medium">Planner blocks kept and unlinked: {deletion.blocks.length}</p>
                <ul aria-label="Planner blocks to keep" className="text-[var(--text-muted)]">
                  {deletion.blocks.map((block, index) => <li key={block.id + '/' + index}>{block.title} · {block.date}</li>)}
                </ul>
              </div>
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2 text-[12px]">
            <button ref={cancelDeleteButton} type="button" onClick={() => closeDeletion()}
              className="px-3 py-2 rounded-lg hover:bg-[var(--bg-surface-hover)]">Cancel</button>
            <button type="button" disabled={confirmingDeletion} onClick={confirmDeletion}
              className="px-3 py-2 rounded-lg font-semibold text-white bg-rose-700 disabled:opacity-60">
              Confirm deletion
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
};
