import { validSeriesEnd, endHint } from '../../study/seriesEnd';
import {ExamSubjects,Topics,examFields} from '../views/ExamFields';
import {GoalTaskPicker} from './GoalTaskPicker';
import {TaskDate} from './TaskDate';
import { showModal } from '../../motion/showModal';
import { WorkDialog } from '../work/Controls';
import { Checkbox } from '../ui/checkbox';
import { Button } from '../ui/button';
import { readSessionTimeFields, SessionTimeFields } from './SessionTimeFields';
import React, { useState } from 'react';
import { X, Star, CheckCircle2, Link2, ListPlus } from 'lucide-react';
import { localDay } from '../../domain/dateTime';
import { useApp } from '../../context/AppContext';
import { pairedFocus } from '../../../../src/companion/pairedFocus';
import { autoLogPomodoro, finishedPomodoro, formatFocusElapsedSeconds, pendingFocusElapsedSeconds } from '../../utils/focusTimerLogic';
import { isGoalDeadlineInput } from '../../utils/goalFilters';
import { computeInitialGoalProgress } from '../../utils/goalProgress';
import type { Priority, GoalItem, GoalMilestone } from '../../types/studyflow';

import { CalendarBlockFields, readCalendarBlockFields, RepeatWeekdays, RepeatEnd } from './CalendarBlockFields';

const SUBJECT_SWATCHES = ['#4F46E5', '#0D9488', '#D97706', '#E11D48', '#7C3AED', '#2563EB', '#059669'];

export const QuickModals: React.FC = () => {
  const {
    activeModal,
    topicDraft,setTopicDraft,
    cardDraftDeck,setCardDraftDeck,examDraftSubject: exSubject, setExamDraftSubject: setExSubject,
    setActiveModal,
    legacyCalendar,
    subjects, route, selectedSubjectId,
    tasks,
    decks,
    addTask,
    addSubject,
    addSession,
    addGoal,
    addFlashcard,
    addExam,
    focusTimer,
    preferences,
    submitFocusCompletion,
    dismissFocusCompletion,
    resetFocusTimer,
    toasts,
  } = useApp();

  const completionSeconds = pendingFocusElapsedSeconds(focusTimer);

  // Task form
  const [taskTitle, setTaskTitle] = useState('');
  const [taskSubject, setTaskSubject] = useState('');
  const [taskPriority, setTaskPriority] = useState<Priority>('medium');
  const [taskDue, setTaskDue] = useState(() => localDay());
  const [taskMinutes, setTaskMinutes] = useState('');
  const [link,setLink]=useState<string|null>(null);
  const [steps,setSteps]=useState<{id:string,title:string}[]>([]);
  function addStep(){
    setSteps(prev=>[...prev,{id:crypto.randomUUID(),title:''}]);
  }
  React.useEffect(()=>{
    if(activeModal!=='create_task'){
      setTopicDraft(null);
      setTaskSubject('');setTaskMinutes('');setLink(null);setSteps([]);
      setTaskTitle('');setTaskDesc('');setTaskDue(localDay());
    }
    else if(topicDraft){setTaskSubject(topicDraft.subjectId);setTaskTitle(topicDraft.title)}
    else if (route==='subjects' && selectedSubjectId) setTaskSubject(selectedSubjectId);
  },[activeModal,route,selectedSubjectId,topicDraft,setTopicDraft]);
  const [taskDesc, setTaskDesc] = useState('');

  // Subject form
  const [subCode, setSubCode] = useState('');
  const [subName, setSubName] = useState('');
  const [subInstructor, setSubInstructor] = useState('');
  const [subColor, setSubColor] = useState(SUBJECT_SWATCHES[0]);

  // Session form
  const [sesTitle, setSesTitle] = useState('');
  const [sesRepeat, setSesRepeat] = useState<'once' | 'daily' | 'weekly'>('once');

  // Goal form
  const [goalTitle, setGoalTitle] = useState('');
  const [goalCategory, setGoalCategory] = useState<GoalItem['category']>('weekly');
  const [goalSubject, setGoalSubject] = useState('');
  const [goalTarget, setGoalTarget] = useState(10);
  const [goalUnit, setGoalUnit] = useState('hrs');
  const [goalDeadline, setGoalDeadline] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return localDay(d);
  });
  const [goalDraftMilestones, setGoalDraftMilestones] = useState<
    (GoalMilestone & { createAsTask?: boolean; dueIso?: string })[]
  >([]);
  const [goalMsLabel, setGoalMsLabel] = useState('');
  const [goalMsDate, setGoalMsDate] = useState(() => localDay());
  const [goalMsCreateTask, setGoalMsCreateTask] = useState(false);

  // Flashcard form
  const [fcDeck, setFcDeck] = useState(decks[0]?.id ?? '');
  React.useEffect(()=>{
    if(activeModal!=='create_flashcard')return;
    if(cardDraftDeck){setFcDeck(cardDraftDeck);setCardDraftDeck('')}
    else if(!decks.some(d=>d.id===fcDeck))setFcDeck(decks[0]?.id??'');
  },[activeModal,decks,fcDeck,cardDraftDeck]);
  const [fcFront, setFcFront] = useState('');
  const [fcBack, setFcBack] = useState('');
  const [fcHint, setFcHint] = useState('');

  // Exam form
  const [exTitle, setExTitle] = useState('');
  const [exTime,setExTime]=useState('');
  const [exDate, setExDate] = useState(localDay());
  const [exRoom, setExRoom] = useState('Science Hall 201');
  const [exTarget, setExTarget] = useState('');

  // Focus quality rating
  const [focusRating, setFocusRating] = useState(4);
  const [formError, setFormError] = useState('');

  const closeModal = () => {
    setExSubject('');
    setFormError('');
    setActiveModal(null);
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface-subtle)',
    border: '1px solid var(--border-subtle)',
    color: 'var(--text-primary)',
  };

  const handleTaskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) {
      setFormError('Please enter a task title.');
      return;
    }
    let resourceUrl;
    if(link?.trim()){
      try {
        const url=new URL(link.trim());
        if(!['http:','https:'].includes(url.protocol)) throw Error();
        resourceUrl=url.href;
      } catch {setFormError('Enter a valid http:// or https:// link.');return}
    }
    addTask({
      resourceUrl,
      title: taskTitle.trim(),
      subjectId: taskSubject,
      topicId:topicDraft?.subjectId===taskSubject ? topicDraft.topicId : undefined,
      dueDate: taskDue,
      dueLabel: taskDue === localDay() ? 'Today' : taskDue,
      priority: taskPriority,
      status: 'todo',
      estimatedMinutes: Number(taskMinutes),
      description: taskDesc.trim(),
      subtasks: steps.filter(step=>step.title.trim()).map(step=>({...step,title:step.title.trim(),done:false})),
    });
    setTaskTitle('');
    setTaskDesc('');
    closeModal();
  };

  const handleSubjectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subCode.trim() || !subName.trim()) {
      setFormError('Please provide both course code and subject title.');
      return;
    }
    addSubject({
      code: subCode.trim().toUpperCase(),
      name: subName.trim(),
      instructor: subInstructor.trim(),
      color: subColor,
      icon: 'code',
      totalHours: 0,
      weeklyTargetHours: 0,
      lastStudied: 'Just added',
      nextExamDate: '',
      nextExamTitle: '',
      currentGrade: '—',
      targetGrade: '',
    });
    setSubCode('');
    setSubName('');
    setSubInstructor('');
    closeModal();
  };

  const handleSessionSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!sesTitle.trim()) {
      setFormError('Please enter a study session title.');
      return;
    }
    const data = new FormData(e.currentTarget);
    const sessionDate = String(data.get('date'));
    const dayIndex = (new Date(sessionDate + 'T12:00:00').getDay() + 6) % 7;
    const weekdays = sesRepeat === 'daily'
      ? [0, 1, 2, 3, 4, 5, 6]
      : sesRepeat === 'weekly' ? data.getAll('repeat-day').map(Number) : [];
    if (sesRepeat === 'weekly' && !weekdays.length) {
      setFormError('Choose at least one weekday.');
      return;
    }
    const endDate = String(data.get('repeat-end') ?? '');
    if (!validSeriesEnd(sessionDate, weekdays, endDate)) { setFormError(endHint); return; }
    const fields = readCalendarBlockFields(data);
    addSession({
      ...fields,
      title: sesTitle.trim(),
      subjectId: (fields.blockType === 'study' || fields.blockType === 'class') ? String(data.get('subject') ?? '') : '',
      dayIndex,
      date: sessionDate,
      ...readSessionTimeFields(data),
      status: 'upcoming',
      location: fields.blockType === 'study' ? 'Study Workspace' : undefined,
    }, weekdays, false, endDate);
    setSesRepeat('once');
    setSesTitle('');
    closeModal();
  };

  const formatShortMilestoneDate = (iso: string) => {
    if (!iso) return 'No date';
    const d = new Date(`${iso}T12:00:00`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  const handleAddDraftMilestone = () => {
    const label = goalMsLabel.trim();
    if (!label) return;
    setGoalDraftMilestones((prev) => [
      ...prev,
      {
        id: `ms-${crypto.randomUUID()}`,
        label,
        done: false,
        date: formatShortMilestoneDate(goalMsDate),
        dueIso: goalMsDate,
        createAsTask: goalMsCreateTask,
      },
    ]);
    setGoalMsLabel('');
    setGoalMsCreateTask(false);
  };

  const handleLinkDraftTask = (taskId: string) => {
    if (!taskId) return;
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (goalDraftMilestones.some((m) => m.taskId === task.id)) return;
    setGoalDraftMilestones((prev) => [
      ...prev,
      {
        id: `ms-${crypto.randomUUID()}`,
        label: task.title,
        done: task.status === 'done',
        date: task.dueLabel || formatShortMilestoneDate(task.dueDate),
        taskId: task.id,
      },
    ]);
  };

  const handleGoalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim() || goalTarget <= 0) {
      setFormError('Please enter a goal title and positive target.');
      return;
    }

    if (!isGoalDeadlineInput(goalDeadline)) {
      setFormError('Choose a valid goal deadline or leave it blank.');
      return;
    }

    const pendingDrafts = [...goalDraftMilestones];
    if (goalMsLabel.trim()) {
      pendingDrafts.push({
        id: `ms-${crypto.randomUUID()}`,
        label: goalMsLabel.trim(),
        done: false,
        date: formatShortMilestoneDate(goalMsDate),
        dueIso: goalMsDate,
        createAsTask: goalMsCreateTask,
      });
    }

    const resolvedMilestones: GoalMilestone[] = pendingDrafts.map((item) => {
      if (item.createAsTask && !item.taskId) {
        const dueIso = item.dueIso || goalDeadline;
        const createdTaskId = addTask({
          title: item.label,
          subjectId: goalSubject || subjects[0]?.id || '',
          dueDate: dueIso,
          dueLabel: formatShortMilestoneDate(dueIso),
          priority: 'medium',
          status: 'todo',
          estimatedMinutes: 45,
          description: `Created from goal: ${goalTitle.trim()}`,
          subtasks: [],
        });
        return {
          id: item.id,
          label: item.label,
          done: false,
          date: item.date,
          taskId: createdTaskId,
        };
      }
      return {
        id: item.id,
        label: item.label,
        done: item.done,
        date: item.date,
        ...(item.taskId ? { taskId: item.taskId } : {}),
      };
    });

    const cleanUnit = goalUnit.trim() || 'units';
    const initialCurrent = computeInitialGoalProgress(
      goalTarget,
      cleanUnit,
      goalCategory,
      resolvedMilestones,
    );

    addGoal({
      title: goalTitle.trim(),
      category: goalCategory,
      ...(goalSubject ? { subjectId: goalSubject } : {}),
      current: initialCurrent,
      target: goalTarget,
      unit: cleanUnit,
      deadline: goalDeadline,
      milestones: resolvedMilestones,
    });
    setGoalTitle('');
    setGoalSubject('');
    setGoalDraftMilestones([]);
    setGoalMsLabel('');
    setGoalMsCreateTask(false);
    closeModal();
  };

  const handleFlashcardSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if(!decks.some(d=>d.id===fcDeck)){
      setFormError('Choose an existing deck or create one from the Flashcards library.');
      return;
    }
    if (!fcFront.trim() || !fcBack.trim()) {
      setFormError('Both question (front) and answer (back) are required.');
      return;
    }
    addFlashcard({
      deckId: fcDeck,
      front: fcFront.trim(),
      back: fcBack.trim(),
      hint: fcHint.trim() || undefined,
    });
    setFcFront('');
    setFcBack('');
    setFcHint('');
    closeModal();
  };

  const handleExamSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!exTitle.trim()) {
      setFormError('Please provide an exam title.');
      return;
    }
    addExam({
      title: exTitle.trim(),
      ...examFields(new FormData(e.currentTarget)),
      date: exDate,
      time: exTime,
      room: exRoom.trim(),
      weightPercent: 0,
      prepProgress: 0,
      targetGrade: exTarget,

    });
    setExTitle('');setExTime('');
    closeModal();
  };

  return (
    <>
      {/* Main Create Modals */}
      {activeModal && (
        <CreateWindow kind={activeModal} closeModal={closeModal}>
            <div
              className="flex items-center justify-between px-5 py-3.5"
              style={{ borderBottom: '1px solid var(--border-subtle)' }}
            >
              <h2 className="font-display font-semibold text-[15px] text-[var(--text-primary)]">
                {activeModal === 'create_task' && 'New task'}
                {activeModal === 'create_subject' && 'New subject'}
                {activeModal === 'create_session' && 'Schedule Study Session'}
                {activeModal === 'create_goal' && 'New goal'}
                {activeModal === 'create_flashcard' && 'Add card'}
                {activeModal === 'create_exam' && 'New exam'}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close modal"
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mx-5 mt-3 px-3 py-2 rounded-lg text-[12px] text-rose-600 dark:text-rose-400 bg-rose-500/10">
                {formError}
              </div>
            )}

            {activeModal === 'create_task' && (
              <form onSubmit={handleTaskSubmit} className="p-5 space-y-3.5">
                <div>
                  <label htmlFor="work-taskTitle" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Task title
                  </label>
                  <input
                    type="text"
                    id="work-taskTitle" value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="e.g., Derive Gauss Divergence Theorem examples"
                    className="w-full px-3 py-2 rounded-lg text-[13px]"
                    style={inputStyle}
                    autoFocus
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="work-taskSubject" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Subject
                    </label>
                    <select
                      id="work-taskSubject" value={taskSubject}
                      onChange={(e) => setTaskSubject(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    >
                      <option value="">Select subject</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="work-taskPriority" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Priority
                    </label>
                    <select
                      id="work-taskPriority" value={taskPriority}
                      onChange={(e) => setTaskPriority(e.target.value as Priority)}
                      className="w-full px-2.5 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    >
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="work-taskDue" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Due Date
                    </label>
                    <TaskDate value={taskDue} onChange={setTaskDue}/>
                  </div>
                  <div>
                    <label htmlFor="work-taskMinutes" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Est. Minutes
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={600}
                      id="work-taskMinutes" value={taskMinutes}
                      onChange={(e) => setTaskMinutes(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg text-[13px] font-mono-num"
                      style={inputStyle}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="work-taskDesc" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    id="work-taskDesc" value={taskDesc}
                    onChange={(e) => setTaskDesc(e.target.value)}
                    placeholder="Optional details or problem numbers..."
                    className="w-full px-3 py-2 rounded-lg text-[13px] resize-none"
                    style={inputStyle}
                  />
                </div>
                <div className="space-y-2">
                  {link!==null&&<div className="flex items-center gap-2">
                    <Link2 size={16}/>
                    <input autoFocus type="url" aria-label="Task link" placeholder="https://…" className="flex-1 px-3" style={inputStyle} value={link} onChange={e=>setLink(e.target.value)}/>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove link" onClick={()=>setLink(null)}><X/></Button>
                  </div>}
                  {steps.map(({id,title},index)=><div className="flex items-center gap-2" key={id}>
                    <span className="text-xs tabular-nums">{index+1}.</span>
                    <input autoFocus aria-label={'Subtask '+(index+1)} className="flex-1 px-3" style={inputStyle} value={title} placeholder="Subtask title"
                      onChange={e=>setSteps(steps.map(step=>step.id===id?{id,title:e.target.value}:step))}
                      onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();if(title.trim())addStep()}}}/>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={'Remove subtask '+(index+1)} onClick={()=>setSteps(steps.filter(step=>step.id!==id))}><X/></Button>
                  </div>)}
                  <div className="flex gap-2">
                    {link===null&&<Button type="button" variant="outline" size="sm" onClick={()=>setLink('')}><Link2/>Add link</Button>}
                    <Button type="button" variant="outline" size="sm" onClick={addStep}><ListPlus/>Add subtask</Button>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    Cancel
                  </button>
                  <Button type="submit"
                    className="px-4 py-1.5 rounded-lg text-[13px] font-medium"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    New task
                  </Button>
                </div>
              </form>
            )}

            {activeModal === 'create_subject' && (
              <form onSubmit={handleSubjectSubmit} className="p-5 space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="learning-subCode" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Code
                    </label>
                    <input id="learning-subCode"
                      type="text"
                      value={subCode}
                      onChange={(e) => setSubCode(e.target.value)}
                      placeholder="PHYS 212"
                      className="w-full px-3 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                      autoFocus
                    />
                  </div>
                  <div>
                    <label htmlFor="learning-subInstructor" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Instructor
                    </label>
                    <input id="learning-subInstructor"
                      type="text"
                      value={subInstructor}
                      onChange={(e) => setSubInstructor(e.target.value)}
                      placeholder="Prof. A. Alvarez"
                      className="w-full px-3 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>
                  <div className="col-span-2">
                    <label htmlFor="learning-subName" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Subject title
                    </label>
                    <input id="learning-subName"
                      type="text"
                      value={subName}
                      onChange={(e) => setSubName(e.target.value)}
                      placeholder="Quantum Mechanics I"
                      className="w-full px-3 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div><p className="self-center text-[12px] text-[var(--text-muted)]">Study targets follow your calendar plan.</p>
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                    Subject color
                  </label>
                  <div className="flex items-center gap-2">
                    {SUBJECT_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setSubColor(c)}
                        aria-label={`Color ${c}`} aria-pressed={subColor === c}
                        className="w-6 h-6 rounded-full transition-opacity hover:opacity-80"
                        style={{
                          backgroundColor: c,
                          outline: subColor === c ? '2px solid var(--text-primary)' : 'none',
                          outlineOffset: 2,
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]">
                    Cancel
                  </button>
                  <button type="submit" className="px-4 py-1.5 rounded-lg text-[13px] font-medium" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
                    New subject
                  </button>
                </div>
              </form>
            )}

            {activeModal === 'create_session' && (
              <form onSubmit={handleSessionSubmit} className="p-5 space-y-3.5">
                <div>
                  <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Session Focus
                  </label>
                  <input
                    type="text"
                    value={sesTitle}
                    onChange={(e) => setSesTitle(e.target.value)}
                    placeholder="e.g., Timed Vector Calculus Practice Set"
                    className="w-full px-3 py-2 rounded-lg text-[13px]"
                    style={inputStyle}
                    autoFocus
                  />
                </div>
                <label className="grid gap-1 text-xs">
                  Date
                  <input type="date" name="date" required defaultValue={localDay()}
                    className="w-full rounded-lg px-2.5 py-1.5 text-[13px]" style={inputStyle} />
                </label>
                <SessionTimeFields />
                <CalendarBlockFields subjects={subjects} />
                <label className="flex flex-wrap items-center gap-2 text-xs">
                  Repeat
                  <select value={sesRepeat} onChange={event => setSesRepeat(event.target.value as typeof sesRepeat)}
                    className="rounded-lg px-2.5 py-1.5" style={inputStyle}>
                    <option value="once">Does not repeat</option>
                    <option value="daily">Every day</option>
                    <option value="weekly">Selected weekdays</option>
                  </select>
                </label>
                {sesRepeat === 'weekly' && <RepeatWeekdays />}
                {sesRepeat !== 'once' && <RepeatEnd />}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]">
                    Cancel
                  </button>
                  <button type="submit" className="px-4 py-1.5 rounded-lg text-[13px] font-medium" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
                    Schedule Session
                  </button>
                </div>
              </form>
            )}

            {activeModal === 'create_goal' && (
              <form onSubmit={handleGoalSubmit} className="p-5 space-y-3.5 max-h-[80dvh] overflow-y-auto">
                <div>
                  <label htmlFor="work-goalTitle" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Goal title
                  </label>
                  <input
                    type="text"
                    id="work-goalTitle" value={goalTitle}
                    onChange={(e) => setGoalTitle(e.target.value)}
                    placeholder="e.g., Complete the next practice set"
                    className="w-full px-3 py-2 rounded-lg text-[13px]"
                    style={inputStyle}
                    autoFocus
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="work-goalCategory" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Category
                    </label>
                    <select
                      id="work-goalCategory" value={goalCategory}
                      onChange={(e) => setGoalCategory(e.target.value as GoalItem['category'])}
                      className="w-full px-2.5 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    >
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="subject">Subject</option>
                      <option value="syllabus">Syllabus</option>
                      <option value="revision">Revision</option>
                      <option value="tasks">Tasks</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="work-goalSubject" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Subject (optional)
                    </label>
                    <select
                      id="work-goalSubject" value={goalSubject}
                      onChange={(e) => setGoalSubject(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    >
                      <option value="">Unassigned</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} · {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="work-goalTarget" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Target
                    </label>
                    <input
                      type="number"
                      min={1}
                      id="work-goalTarget" value={goalTarget}
                      onChange={(e) => setGoalTarget(Number(e.target.value))}
                      className="w-full px-2.5 py-2 rounded-lg text-[13px] font-mono-num"
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label htmlFor="work-goalUnit" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Unit
                    </label>
                    <input
                      type="text"
                      id="work-goalUnit" value={goalUnit}
                      onChange={(e) => setGoalUnit(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label htmlFor="work-goalDeadline" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Deadline
                    </label>
                    <input
                      type="date"
                      aria-label="Goal deadline"
                      id="work-goalDeadline" value={goalDeadline}
                      onChange={(e) => setGoalDeadline(e.target.value)}
                      className="w-full px-2 py-2 rounded-lg text-[12.5px]"
                      style={inputStyle}
                    />
                  </div>
                </div>

                {/* Optional Milestones & Linked Tasks */}
                <div
                  className="pt-3 space-y-2.5"
                  style={{ borderTop: '1px solid var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Milestones & Tasks (optional)
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] font-mono-num">
                      {goalDraftMilestones.length} added
                    </span>
                  </div>

                  {goalDraftMilestones.length > 0 && (
                    <div className="space-y-1.5">
                      {goalDraftMilestones.map((ms) => (
                        <div
                          key={ms.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px]"
                          style={{
                            backgroundColor: 'var(--bg-surface-subtle)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[var(--text-primary)]">{ms.label}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {ms.taskId
                                ? 'Linked task'
                                : ms.createAsTask
                                  ? 'New task'
                                  : 'Milestone'}{' '}
                              · {ms.date}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setGoalDraftMilestones((prev) => prev.filter((item) => item.id !== ms.id))
                            }
                            aria-label={`Remove ${ms.label}`}
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-12 gap-2">
                    <input
                      type="text"
                      aria-label="Milestone title" value={goalMsLabel}
                      onChange={(e) => setGoalMsLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddDraftMilestone();
                        }
                      }}
                      placeholder="Add milestone or new task..."
                      className="col-span-7 px-2.5 py-1.5 rounded-lg text-[12.5px]"
                      style={inputStyle}
                    />
                    <input
                      type="date"
                      aria-label="Milestone date" value={goalMsDate}
                      onChange={(e) => setGoalMsDate(e.target.value)}
                      className="col-span-5 px-2 py-1.5 rounded-lg text-[12px]"
                      style={inputStyle}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
                      <Checkbox checked={goalMsCreateTask} onCheckedChange={v=>setGoalMsCreateTask(v===true)}/>
                      Also create as a Task
                    </label>
                    <button
                      type="button"
                      onClick={handleAddDraftMilestone}
                      disabled={!goalMsLabel.trim()}
                      className="px-2.5 py-1 rounded-lg text-[12px] font-medium disabled:opacity-40 hover:bg-[var(--bg-surface-hover)]"
                      style={{ border: '1px solid var(--border-subtle)', color: 'var(--text-primary)' }}
                    >
                      + Add item
                    </button>
                  </div>

                  <GoalTaskPicker excluded={goalDraftMilestones.map(m=>m.taskId)} link={handleLinkDraftTask}/>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    Cancel
                  </button>
                  <Button type="submit"
                    className="px-4 py-1.5 rounded-lg text-[13px] font-medium"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Save goal
                  </Button>
                </div>
              </form>
            )}

            {activeModal === 'create_flashcard' && (
              <form onSubmit={handleFlashcardSubmit} className="p-5 space-y-3.5">
                <div>
                  <label htmlFor="learning-fcDeck" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Deck
                  </label>
                  <select id="learning-fcDeck" value={fcDeck} onChange={(e) => setFcDeck(e.target.value)} className="w-full px-2.5 py-2 rounded-lg text-[13px]" style={inputStyle}>
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>{d.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="learning-fcFront" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Front (question)
                  </label>
                  <textarea data-initial-focus id="learning-fcFront" rows={2} value={fcFront} onChange={(e) => setFcFront(e.target.value)} placeholder="State the key question or formula..." className="w-full px-3 py-2 rounded-lg text-[13px] resize-none" style={inputStyle} autoFocus />
                </div>
                <div>
                  <label htmlFor="learning-fcBack" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Back (answer)
                  </label>
                  <textarea id="learning-fcBack" rows={3} value={fcBack} onChange={(e) => setFcBack(e.target.value)} placeholder="Concise recall answer..." className="w-full px-3 py-2 rounded-lg text-[13px] resize-none" style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="learning-fcHint" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Hint (optional)
                  </label>
                  <input id="learning-fcHint" type="text" value={fcHint} onChange={(e) => setFcHint(e.target.value)} placeholder="Memory cue" className="w-full px-3 py-2 rounded-lg text-[13px]" style={inputStyle} />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]">
                    Cancel
                  </button>
                  <button type="submit" className="px-4 py-1.5 rounded-lg text-[13px] font-medium" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
                    Add card
                  </button>
                </div>
              </form>
            )}

            {activeModal === 'create_exam' && (
              <form onSubmit={handleExamSubmit} className="p-5 space-y-3.5">
                <div>
                  <label htmlFor="learning-exTitle" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                    Exam title
                  </label>
                  <input id="learning-exTitle" type="text" value={exTitle} onChange={(e) => setExTitle(e.target.value)} placeholder="e.g., Econometrics Comprehensive Final" className="w-full px-3 py-2 rounded-lg text-[13px]" style={inputStyle} autoFocus />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <ExamSubjects subjects={subjects} initial={[exSubject]}/>
                  </div>
                  <div>
                    <label htmlFor="learning-exDate" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Exam date
                    </label>
                    <input id="learning-exDate" required type="date" value={exDate} onChange={(e) => setExDate(e.target.value)} className="w-full px-2.5 py-2 rounded-lg text-[13px]" style={inputStyle} />
                  </div>
                </div>
                <label className="grid gap-1">Start time (optional) <input className="px-3" type="time" value={exTime} onChange={e=>setExTime(e.target.value)}/></label>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="learning-exRoom" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Room / hall
                    </label>
                    <input id="learning-exRoom" type="text" value={exRoom} onChange={(e) => setExRoom(e.target.value)} className="w-full px-3 py-2 rounded-lg text-[13px]" style={inputStyle} />
                  </div>
                  <div>
                    <label htmlFor="learning-exTarget" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1">
                      Target grade
                    </label>
                    <input id="learning-exTarget" type="text" value={exTarget} onChange={(e) => setExTarget(e.target.value)} className="w-full px-3 py-2 rounded-lg text-[13px]" style={inputStyle} />
                  </div>
                </div>
                <Topics/>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={closeModal} className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]">
                    Cancel
                  </button>
                  <button type="submit" className="px-4 py-1.5 rounded-lg text-[13px] font-medium" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
                    New exam
                  </button>
                </div>
              </form>
            )}
        </CreateWindow>
      )}

      {/* Focus Session Completion Summary Modal */}
      {completionSeconds !== undefined && !pairedFocus() && !autoLogPomodoro(focusTimer, preferences) && (
        <dialog
          ref={showModal}
          className="sf-summary"
          aria-label="Focus Session Summary"
          onCancel={event => { event.preventDefault(); dismissFocusCompletion(); }}
          onClick={event => {
            if (event.target === event.currentTarget) dismissFocusCompletion();
          }}
        >
          <div
            className="relative w-full max-w-sm rounded-2xl p-6 text-center space-y-4"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              boxShadow: 'var(--shadow-floating)',
            }}
          >
            <div
              className="w-11 h-11 rounded-full mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-[17px] font-semibold text-[var(--text-primary)]">
                Session Complete
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)] mt-1">
                {formatFocusElapsedSeconds(completionSeconds)} focused on{' '}
                <span className="font-medium text-[var(--text-primary)]">{focusTimer.taskTitle}</span>
              </p>
            </div>

            <div className="py-2">
              <div className="text-[12px] text-[var(--text-muted)] mb-2">
                Rate your focus quality
              </div>
              <div className="flex items-center justify-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setFocusRating(star)}
                    aria-label={`Rate focus ${star} out of 5`}
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-hover)] transition-colors"
                  >
                    <Star
                      className="w-5 h-5"
                      fill={star <= focusRating ? '#F59E0B' : 'none'}
                      stroke={star <= focusRating ? '#F59E0B' : 'var(--text-muted)'}
                    />
                  </button>
                ))}
              </div>
            </div>

            {preferences.localDesktop && focusTimer.totalSeconds>(pendingFocusElapsedSeconds(focusTimer)??Infinity) &&
              <button className="p-3" onClick={()=>submitFocusCompletion(focusRating,true)}>Save elapsed time and send the remainder to Android on next sync</button>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={finishedPomodoro(focusTimer) ? resetFocusTimer : dismissFocusCompletion}
                className="flex-1 py-2 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                style={{ border: '1px solid var(--border-subtle)' }}
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => submitFocusCompletion(focusRating)}
                className="flex-1 py-2 rounded-lg text-[13px] font-medium"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {preferences.breaksEnabled !== false ? 'Save & Start Break' : 'Log Focus Session'}
              </button>
            </div>
          </div>
        </dialog>
      )}

      {/* Subtle Non-Intrusive Toast Stack */}
      {toasts.length > 0 && (
        <div
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-1.5 pointer-events-none max-w-[calc(100vw-2rem)]"
          aria-live="polite"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className="sf-feedback px-3 py-1.5 rounded-lg text-[12px] font-medium flex items-center gap-2 tabular-nums max-w-full"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
                boxShadow: 'var(--shadow-floating)',
              }}
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span className="truncate">{t.text}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
};

function CreateWindow({kind,children,closeModal}:{kind:string,children:React.ReactNode,closeModal:()=>void}){
  const labels: Record<string, string> = {
    create_subject: 'New subject',
    create_flashcard: 'Add card',
    create_exam: 'New exam',
    create_task: 'New task',
    create_goal: 'New goal',
  };
  if (labels[kind]) return <WorkDialog label={labels[kind]} onDismiss={closeModal}>
    <div>{children}</div>
  </WorkDialog>
  return (
    <dialog
      ref={showModal}
      className="sf-schedule"
      aria-label="Schedule Study Session"
      onCancel={event => { event.preventDefault(); closeModal(); }}
      onClick={event => {
        if (event.target === event.currentTarget) closeModal();
      }}
    >
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
        {children}
      </div>
    </dialog>
  );
}
