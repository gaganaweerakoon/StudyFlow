import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceSnapshot } from './context/AppContext';
import { INITIAL_SUBJECTS } from './data/mockData';
import { applyPortableStudyBackup, createPortableStudyBackup, previewPortableStudyBackup, readPortableStudyBackup, undoPortableStudyBackup } from './portableStudyBackup';

const iso = '2028-02-29';
const at = Date.parse(iso + 'T13:00Z');
const title = 'චලිතය — Formula‌‍';
function snapshot(): WorkspaceSnapshot {
  return {
    theme:'dark',accentColor:'#4F46E5',density:'comfortable',dashboardWidgets:[],
    subjects:[{...INITIAL_SUBJECTS[0], id:'subject', name:title, nextExamDate:'',
      units:[{id:'unit',title}],chapters:[{id:'chapter',unitId:'unit',title,topics:[]}]}],
    tasks:[{id:'task',title,subjectId:'subject',dueDate:iso,dueLabel:iso,status:'todo',
      priority:'medium',estimatedMinutes:45,subtasks:[],description:title}],
    sessions:[{id:'session',title,subjectId:'subject',linkedTaskId:'task',date:iso,startHour:12,
      durationHours:1,dayIndex:1,status:'upcoming',blockType:'study'}],
    goals:[{id:'goal',title,subjectId:'subject',category:'tasks',current:0,target:1,unit:'tasks',
      deadline:iso,milestones:[{id:'milestone',taskId:'task',label:title,date:iso,done:false}]}],
    folders:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],challenges:[],notifications:[],xpPoints:0,
    preferences:{name:'Sensitive profile',email:'not-sent@example.invalid',major:'Sensitive preference',
      pomodoroFocusMin:25,pomodoroBreakMin:5,ambientSound:'None',breaksEnabled:true,
      autoStartBreaks:false,desktopNotifications:false,examReminders:false,weeklyDigest:false,
      reducedMotion:false,highContrastText:false,showFocusStreak:false,localBackupAuto:false,
      pipMemory:{general:'Sensitive Pip memory'}},
  };
}

test('versioned portable graph carries exact Unicode, file review rows and stable links but no account/Pip/preferences',async()=>{
  const source = snapshot();
  Object.assign(source.tasks[0], { unknownMetadata:'do not export', apiKey:'never write this' });
  const json = createPortableStudyBackup(source,at);
  const from = await readPortableStudyBackup(new Blob([json]));
  const recipient = { ...snapshot(), tasks:[], sessions:[], goals:[], subjects:[] };
  const result = applyPortableStudyBackup(from.json,recipient);
  assert.equal(from.createdAt,at);
  assert.deepEqual(from.incoming,{subjects:1,tasks:1,sessions:1,goals:1,units:1,chapters:1,subtasks:0,milestones:1});
  assert.deepEqual(from.items.tasks,[{id:'task',label:title,date:iso}]);
  assert.equal(result.preferences,recipient.preferences);
  assert.equal(result.subjects[0].chapters[0].title,title);
  assert.equal(result.sessions[0].linkedTaskId,result.tasks[0].id);
  assert.equal(result.goals[0].milestones[0].taskId,result.tasks[0].id);
  assert.doesNotMatch(json,/Sensitive|never write this|unknownMetadata|preferences|focusClock|previousWorkspace/u);
});

test('malformed, mislabeled and internally broken files cannot produce a preview or merge',async()=>{
  const current = snapshot();
  const baseline = createPortableStudyBackup(current,at);
  function mutated(change: (raw: Record<string, any>) => void) {
    const raw = JSON.parse(baseline);
    change(raw);
    return JSON.stringify(raw);
  }
  const variations = [
    JSON.stringify({subjects:[],tasks:[],preferences:{name:'Raw export'}}),
    mutated(r => {r.version = 2;}),
    mutated(r => {r.createdAt = -1;}),
    mutated(r => {r.data.preferences = {};}),
    mutated(r => {r.data.tasks[0].profile = 'not study';}),
    mutated(r => {r.data.sessions[0].date = '2028-02-30';}),
    mutated(r => {r.data.sessions[0].linkedTaskId = 'old-title-only';}),
    mutated(r => {r.data.goals[0].milestones[0].taskId = 'missing-task';}),
    mutated(r => {r.data.tasks.push(r.data.tasks[0]);}),
    mutated(r => {r.data.subjects[0].chapters[0].unitId = 'wrong-unit';}),
  ];
  for(const json of variations) {
    await assert.rejects(readPortableStudyBackup(new Blob([json])),/not a valid StudyFlow portable/u);
    assert.throws(() => applyPortableStudyBackup(json,current),/not a valid StudyFlow portable/u);
  }
  let bufferCalled = false;
  await assert.rejects(readPortableStudyBackup({
    size:5 * 1024 * 1024 + 1,
    async arrayBuffer() { bufferCalled = true; return new ArrayBuffer(0); },
  }),/up to 5 MB/u);
  assert.equal(bufferCalled,false);
});

test('out-of-scope recurring/legacy and destinations with dependent study data are not silently dropped',()=>{
  const current = snapshot();
  const file = createPortableStudyBackup(current,at);
  assert.throws(() => createPortableStudyBackup({...current,legacyArchive:{recurring_events:[]}},at),/one-off calendar/u);
  const legacyDestination = {...current, sessions:[{...current.sessions[0],recurring:true}]};
  assert.throws(() => applyPortableStudyBackup(file,legacyDestination),/one-off calendar/u);
  const dependent = {...current, focusHistory:[{
    id:'actual-focus',subjectId:'subject',calendarSessionId:'session',taskTitle:'Old focus',mode:'Custom' as const,
    durationMinutes:10,completedAt:iso,qualityRating:4,
  }]};
  assert.throws(() => previewPortableStudyBackup(dependent),/could lose their links/u);
  assert.throws(() => applyPortableStudyBackup(file,dependent),/could lose their links/u);
});


test('portable undo and restore detach coincidentally reused idle Focus IDs without changing clock duration',()=>{
  const old = snapshot();
  old.focusClock = { at, timer:{
    running:false,mode:'Custom',phase:'focus',secondsLeft:900,totalSeconds:900,elapsedSeconds:0,
    subjectId:'subject',calendarSessionId:'session',taskTitle:title,miniVisible:false,
    cycleCount:0,completionModalOpen:false,lastCompletedMinutes:15,
  } };
  const renamed = snapshot();
  renamed.subjects[0].name = 'Different subject label';
  renamed.sessions[0].title = 'Different scheduled lesson';
  const file = createPortableStudyBackup(renamed,at);
  const fromFile = applyPortableStudyBackup(file,old);
  for (const next of [fromFile, undoPortableStudyBackup(renamed,old)]) {
    assert.equal(next.focusClock?.timer.subjectId,'');
    assert.equal(next.focusClock?.timer.calendarSessionId,null);
    assert.equal(next.focusClock?.timer.taskTitle,'');
    assert.equal(next.focusClock?.timer.totalSeconds,900);
  }
  const active = {...old, focusClock:{at,timer:{...old.focusClock.timer,running:true}}};
  assert.throws(() => undoPortableStudyBackup(renamed,active),/Finish or reset/u);
});
