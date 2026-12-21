import { PhoneIntro } from '../shell/PhoneIntro';
import {Popover,PopoverContent,PopoverTrigger} from '../ui/popover';
import {Ellipsis,X} from 'lucide-react';
import {ExamSubjects,Topics,examFields,linked,labelFor} from './ExamFields';
import { ResourceSubjects } from '../syllabus/SyllabusResourceBrowser';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import './assessments.css';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Progress } from '../ui/progress';
import { WorkDialog, SubjectTag, tone } from '../work/Controls';
import '../learning.css';
import { examWeekdays } from '../../utils/presentationLabels';
import React, { useState } from 'react';
import { Plus, Calendar, MapPin, Target, Pencil, Trash2, Sparkles, ClipboardCheck, FileText } from 'lucide-react';
import { useAssistant } from '../../assistant/AssistantContext';
import { planMention, resolveCommandScope } from '../../assistant/commands';
import { useApp } from '../../context/AppContext';
import { SyllabusDeepImportModal } from '../../notes/SyllabusDeepImportModal';

export const ExamsView: React.FC = () => {
  const { exams, subjects, setActiveModal, setRoute, updateExam, deleteExam, pushToast } = useApp();
  const { askPip } = useAssistant();
  const [selectedExamId, setSelectedExamId] = useState<string>(exams[0]?.id ?? '');
  const [syllabusOpen, setSyllabusOpen] = useState(false);

  const [actionsOpen,setActionsOpen]=useState(false);
  const [editingId, setEditingId] = useState<string>();

  const [filter,setFilter]=useState('');
  const [query,setQuery]=useState('');
  const [offset,setOffset]=useState(0);
  const visible=exams.filter(e=>(!filter||linked(e,subjects).some(s=>s.id===filter)||(filter==='__unassigned'&&!linked(e,subjects).length))&&
    [e.title,e.room,e.date,...linked(e,subjects).map(s=>s.name),...e.syllabusTopics]
      .some(v=>v?.toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  const selectedExam=visible.find(e=>e.id===selectedExamId)??visible[0];
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [now,setNow]=useState(()=>new Date());
  React.useEffect(()=>{const t=setInterval(()=>setNow(new Date()),1000);return ()=>clearInterval(t);},[]);
  const start=new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset);
  const end=new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset+27);
  const shortDate=(date:Date)=>date.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
  function locate(date:string){
    const days=Math.round((+new Date(date+'T12:00:00')-+new Date(now.getFullYear(),now.getMonth(),now.getDate(),12))/86400000);
    if(Number.isFinite(days))setOffset(Math.floor(days/28)*28);
  }
  const chosen=selectedExam?linked(selectedExam,subjects):[];
  const names=labelFor(chosen,subjects);
  const active=chosen.filter(s=>!s.archived);
  const hasSubject=active.length>0;
  const selectedDate=new Date(selectedExam?.date+'T00:00:00');
  const outside=selectedDate<start||selectedDate>end;
  const weekday = now.getDay();
  const headings = React.useMemo(() => examWeekdays(now), [weekday]);
  function countdown(date:string,time:string) {
    const timed=/^\d{2}:\d{2}$/.test(time);
    const target=new Date(date+'T'+(timed?time:'00:00')+':00');
    if(!Number.isFinite(+target)) return 'Date unavailable';
    const total=Math.round((+new Date(date+'T12:00:00') - +new Date(now.getFullYear(),now.getMonth(),now.getDate(),12))/86400000);
    if(!timed) return total<0?'Past exam':total===0?'Today':total===1?'Tomorrow':total+' days left';
    if(total<0)return 'Past exam';
    if(+target<=+now)return 'Exam started';
    if(total>1)return total+' days left';
    const minutes=Math.ceil((+target-+now)/60000);
    return Math.floor(minutes/60)+'h '+minutes%60+'m left';
  }

  return (
    <div className="work learning fc-library exam-library pb-6">
      <header className="work-header">
        <PhoneIntro kind="exams">
          <h1>Exams</h1>
          <p><b>{visible.length}</b> {visible.length===1?'exam':'exams'} · Schedule and preparation</p>
        </PhoneIntro>
        <div className="work-actions">
          <Button variant="outline" onClick={() => setSyllabusOpen(true)}><FileText />Import syllabus</Button>
          <Button variant="outline" onClick={() => setRoute('practice')}><ClipboardCheck />Practice Tests</Button>
          <Button onClick={() => setActiveModal('create_exam')}><Plus />New exam</Button>
        </div>
      </header>
      <ResourceSubjects subjects={subjects} resources={exams} subjectId={filter} handleSelectSubject={setFilter}
        query={query} setQuery={setQuery} label="exams">
        {(query||filter)&&!!visible.length&&<Button variant="outline" onClick={()=>{setFilter('');setQuery('')}}>Clear filters</Button>}
      </ResourceSubjects>
      {!!exams.length&&!visible.length&&<Card className="work-empty"><Calendar/><h2>No matching exams</h2>
        <Button variant="outline" onClick={()=>{setFilter('');setQuery('')}}>Clear filters</Button></Card>}
      {!exams.length && (
        <Card className="exam-panel text-center">
          <h2>No exams scheduled</h2>
          <p>Add an exam or import your syllabus to see dates and preparation progress.</p>
        </Card>
      )}

      {/* Upcoming Exam Countdown Cards */}
      <div className="exam-agenda">
        {visible.map((ex) => {

          const days = countdown(ex.date,ex.time);
          const active = selectedExam?.id === ex.id;

          return (
            <button
              key={ex.id}
              type="button"
              onClick={() => {setSelectedExamId(ex.id);locate(ex.date)}}
              aria-pressed={active}
              className="exam-countdown"
              style={tone(linked(ex,subjects).length===1?linked(ex,subjects)[0]?.color:undefined)}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span role="timer" className="font-mono-num">{days}</span>
              </div>
              <div title={ex.title} className="text-base font-semibold line-clamp-2">
                {ex.title}
              </div>

              <div className="exam-readiness">
                <div className="flex justify-between text-[13px] mb-1">
                  <span className="text-[var(--text-secondary)]">Preparation</span>
                  <span className="font-mono-num font-medium text-[var(--text-primary)]">{ex.prepProgress}%</span>
                </div>
                <Progress aria-label={`Preparation for ${ex.title}`} value={ex.prepProgress} />
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Exam Detail + Mini Exam Calendar */}
      {selectedExam && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="exam-panel lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">
                  {chosen.length===1&&subjects.length>1?<><SubjectTag subject={chosen[0]}/> {names}</>:names}
                </div>
                <h2 className="font-display text-[17px] font-semibold text-[var(--text-primary)] mt-0.5">
                  {selectedExam.title}
                </h2>
              </div>
              <div className="text-right">
                <div className="text-[12px] text-[var(--text-muted)]">Target grade</div>
                <div className="font-mono-num text-[14px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1">
                  <Target className="w-3.5 h-3.5 text-[var(--accent)]" /> {selectedExam.targetGrade || '—'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[13px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                {shortDate(selectedDate)}{selectedExam.time && ` · ${selectedExam.time}`}
              </span>
              {selectedExam.weightPercent>0&&<span>{selectedExam.weightPercent}% of grade</span>}
              {selectedExam.room && <span className="inline-flex items-center gap-1.5 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                {selectedExam.room}
              </span>}
            </div>

            <div className="exam-actions flex flex-wrap items-center gap-2 text-[13px]">
              <Button size="sm"
                type="button"
                onClick={() => {
                  if(!hasSubject){
                    setEditingId(selectedExam.id);
                    requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>('.exam-edit #learning-exSubject')?.focus());
                    return
                  }
                  const subject = active.length?planMention(active.map(s=>s.id)):'';
                  const target = subject
                    ? resolveCommandScope({ name: 'plan', refs: [subject.slice(1)], instructions: '' }, subjects)
                    : undefined;
                  if (!target || target.error!==undefined) {
                    pushToast('Choose an active subject for this exam before building a prep plan.');
                    return;
                  }
                  const topics = selectedExam.syllabusTopics.length
                    ? selectedExam.syllabusTopics.join(', ')
                    : 'the mapped subject syllabus';
                  // Use the real reviewed plan command, not a natural-language calendar write.
                  askPip(
                    `/plan ${subject} Build a focused prep plan for my exam "${selectedExam.title}" (${active.map(s=>s.name).join(', ')}, ${selectedExam.date}, ${selectedExam.weightPercent}% weight, currently ${selectedExam.prepProgress}% ready). Prioritize weak or incomplete syllabus topics across ${topics}, and schedule concrete study sessions into my open calendar slots. ${active.length>1?'Cover every planSubjects entry. Set subjectId on each event to the matching ID from planSubjects.':''}`,
                    { openFloating: true },
                  );
                }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                {hasSubject?"Prep plan":"Link subject"}
              </Button>
              <Button variant="outline" size="sm"
                type="button"
                onClick={() => {
                  const topics = selectedExam.syllabusTopics.length
                    ? selectedExam.syllabusTopics.join(', ')
                    : 'its core syllabus topics';
                  askPip(
                    `Create a 6-question exam-style mock practice test for "${selectedExam.title}" (${chosen.map(s=>s.name).join(', ')||'Unassigned'}) covering ${topics}, with worked explanations, and save it to StudyFlow Practice Tests.`,
                    { openFloating: true },
                  );
                }}
              >
                <ClipboardCheck className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                Mock test
              </Button>
              <Button variant="outline" size="sm" onClick={() => setEditingId(selectedExam.id)}>
                <Pencil />Edit exam
              </Button>
              <Popover open={actionsOpen} onOpenChange={setActionsOpen}>
                <PopoverTrigger asChild data-slot="button"><Button variant="ghost" size="icon-sm" aria-label="More exam actions"><Ellipsis/></Button></PopoverTrigger>
                <PopoverContent align="end" className="work fc-menu exam-more">
                  <Button variant="ghost" className="work-danger" onClick={()=>{setActionsOpen(false);setConfirmDelete(true)}}><Trash2/>Delete exam</Button>
                </PopoverContent>
              </Popover>
            </div>
            {confirmDelete && (
              <WorkDialog label="Delete exam" onDismiss={() => setConfirmDelete(false)}>
                <div className="p-5 space-y-4">
                  <h2>Delete exam?</h2>
                  <p>Delete “{selectedExam.title}” and its mock exam history?</p>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</Button>
                    <Button variant="destructive" onClick={() => {
                      deleteExam(selectedExam.id);
                      setEditingId(undefined);
                      setConfirmDelete(false);
                    }}>Delete</Button>
                  </div>
                </div>
              </WorkDialog>
            )}
            {editingId === selectedExam.id && (
              <WorkDialog label="Edit exam" onDismiss={()=>setEditingId(undefined)}>
              <div className="exam-editor">
              <header className="flex items-center justify-between px-5 py-3 border-b border-[var(--border-subtle)]"><h2 className="font-semibold text-base">Edit exam</h2>
                <Button variant="ghost" size="icon-sm" aria-label="Close exam editor" onClick={()=>setEditingId(undefined)}><X/></Button>
              </header>
              <form key={selectedExam.id} className="exam-edit grid gap-3 sm:grid-cols-2 p-5"
                onKeyDown={event => { if (event.key === 'Escape') setEditingId(undefined); }}
                onSubmit={event => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                const title = String(values.get('title')).trim();
                if (!title) return;
                locate(String(values.get('date')));
                if(filter && !values.getAll('subjects').includes(filter))setFilter('');
                updateExam(selectedExam.id, {
                  title,
                  ...examFields(values),
                  date: String(values.get('date')),
                  time: String(values.get('time')),
                  room: String(values.get('room')).trim(),
                  targetGrade: String(values.get('grade')).trim(),
                  weightPercent: Number(values.get('weight')),
                });
                setEditingId(undefined);
              }}>
                <label>Title <input name="title" defaultValue={selectedExam.title} required autoFocus /></label>
                <ExamSubjects subjects={subjects} initial={linked(selectedExam,subjects).map(s=>s.id)}/>
                <label>Date <input name="date" type="date" defaultValue={selectedExam.date} required /></label>
                <label>Time <input name="time" type="time" defaultValue={selectedExam.time} /></label>
                <label>Room <input name="room" defaultValue={selectedExam.room} /></label>
                <label>Target grade <input name="grade" defaultValue={selectedExam.targetGrade} /></label>

                <label>Grade weight (%) <input name="weight" type="number" min="0" max="100" step="any" defaultValue={selectedExam.weightPercent} required /></label>
                <Topics topics={selectedExam.syllabusTopics}/>
                <div className="flex items-end justify-end gap-2 sm:col-span-2">
                  <Button variant="ghost" type="button" onClick={() => setEditingId(undefined)}>Cancel</Button>
                  <Button type="submit">Save exam</Button>
                </div>
              </form></div></WorkDialog>
            )}

            {/* Syllabus Coverage */}
            {editingId!==selectedExam.id && <div className="pt-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <div className="text-[13px] font-semibold text-[var(--text-primary)] mb-2">
                Syllabus topics
                <Button type="button" className="ml-2" size="sm" variant="ghost" onClick={()=>{
                  setEditingId(selectedExam.id);
                  requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.exam-edit textarea')?.focus())
                }}>{selectedExam.syllabusTopics.length?'Edit topics':'Add topics'}</Button>
              </div>
              {!selectedExam.syllabusTopics.length && <p className="text-sm text-[var(--text-muted)]">No topics added yet</p>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {selectedExam.syllabusTopics.map((topic, idx) => (
                  <div
                    key={idx+'-'+topic}
                    className="min-w-0 gap-2 [overflow-wrap:anywhere] px-3 py-2 rounded-lg flex items-center justify-between text-[13px]"
                    style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
                  >
                    <span className="text-[var(--text-primary)]">{topic}</span>
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                      {String(idx+1).padStart(2,'0')}
                    </span>
                  </div>
                ))}
              </div>
            </div>}

            {/* Mock exam history */}
            <div className="pt-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <div className="text-[13px] font-semibold text-[var(--text-primary)] mb-2">
                Mock exam history
              </div>
              {selectedExam.mockHistory.length === 0 ? (
                <div className="text-[13px] text-[var(--text-muted)]">No timed mock attempts logged yet.</div>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {selectedExam.mockHistory.map((m) => (
                    <div key={m.label} className="py-2 flex items-center justify-between text-[13px]">
                      <div>
                        <span className="font-medium text-[var(--text-primary)]">{m.label}</span>
                        <span className="text-[var(--text-muted)] ml-2">· {shortDate(new Date(m.date+'T12:00:00'))}</span>
                      </div>
                      <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                        {m.score}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* Exam Schedule Calendar Strip */}
          <Card className="exam-panel exam-dates lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <h2>Calendar</h2>
              <div className="flex gap-1">
                <Button size="icon-sm" variant="ghost" aria-label="Previous four weeks" onClick={()=>setOffset(offset-28)}><ChevronLeft/></Button>
                <Button size="sm" variant="outline" onClick={()=>setOffset(0)}>Today</Button>
                <Button size="icon-sm" variant="ghost" aria-label="Next four weeks" onClick={()=>setOffset(offset+28)}><ChevronRight/></Button>
              </div>
            </div>
            <p aria-live="polite">{shortDate(start)} – {shortDate(end)}</p>
            {outside&&<div className="flex flex-wrap gap-2 items-center justify-between text-sm text-[var(--text-secondary)]">
              Exam outside this range
              <Button variant="outline" size="sm" onClick={()=>locate(selectedExam.date)}>Show selected exam</Button>
            </div>}
            <div className="exam-calendar grid grid-cols-7 gap-1.5 text-center text-[12px]">
              {headings.map(d => (
                <div key={d.full} title={d.full} className="text-[var(--text-muted)] font-medium py-1">
                  {d.short}
                </div>
              ))}
              {Array.from({ length: 28 }, (_, i) => {
                const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset + i);
                const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
                const events=visible.filter(e=>e.date===iso);
                const examOnDay=events.find(e=>e.id===selectedExam.id)??events[0];
                const sub = examOnDay ? subjects.find((s) => s.id === examOnDay.subjectId) : null;
                const isToday = offset+i === 0;

                return (
                  <button
                    key={iso}
                    aria-label={examOnDay ? `${iso}, ${examOnDay.title}` : iso}
                    aria-current={isToday ? 'date' : undefined}
                    disabled={!examOnDay}
                    type="button"
                    onClick={() => examOnDay && setSelectedExamId(events[(events.indexOf(selectedExam)+1)%events.length].id)}
                    aria-pressed={examOnDay ? examOnDay.id === selectedExam.id : undefined}
                    title={examOnDay ? [sub?.code, examOnDay.title].filter(Boolean).join(' · ') : iso}
                    className="h-9 rounded-lg flex flex-col items-center justify-center font-mono-num transition-colors"
                    style={{
                      backgroundColor: examOnDay
                        ? `color-mix(in srgb, ${sub?.color ?? 'var(--accent)'} 14%, var(--bg-surface))`
                        : isToday
                          ? 'var(--accent-soft)'
                          : 'var(--bg-surface-subtle)',
                      border: examOnDay
                        ? `1px solid ${sub?.color ?? 'var(--accent)'}`
                        : '1px solid transparent',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <span>{dt.getDate()}</span>
                    {examOnDay && (
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: sub?.color ?? 'var(--accent)' }} />
                    )}
                  </button>
                );
              })}
            </div>
            <div className="pt-2 text-[11.5px] text-[var(--text-muted)]">
              {!outside&&<Button variant="ghost" size="sm" onClick={()=>locate(selectedExam.date)}><Calendar/>Show selected exam</Button>}
            </div>
          </Card>
        </div>
      )}

      <SyllabusDeepImportModal
        open={syllabusOpen}
        onClose={() => setSyllabusOpen(false)}
        defaultSubjectId={selectedExam?.subjectId}
      />
    </div>
  );
};
