import assert from 'node:assert/strict';
import test from 'node:test';
import type { PracticeAttempt, PracticeQuiz, QuizQuestion, Subject } from '../types/studyflow';
import { buildOverviewPayloadText, computeWorkspaceDiagnostics } from './workspaceDiagnostics';
import { projectPracticeQuizzes, readOwnedWeakTopics } from './practiceDiagnostics';
import { workspaceContext } from './workspaceContext';

const day='2028-03-01', date=day+'T10:00:00.000Z';
const subject=(id:string,extra:Partial<Subject>={}):Subject=>({id,name:id,code:id,chapters:[],units:[],...extra} as Subject);
const chemistry=subject('chem',{units:[{id:'unit',title:'Physical'},{id:'dead-unit',title:'Archived',archived:true}],chapters:[
  {id:'chapter',title:'Notation',unitId:'unit',topics:[]},
  {id:'other-chapter',title:'Adjacent',unitId:'unit',topics:[]},
  {id:'dead-chapter',title:'Archived',unitId:'dead-unit',topics:[]},
]});
const physics=subject('physics');
const cobalt:QuizQuestion={id:'one',topic:'Chemical notation',prompt:'Cobalt?',correctAnswer:'Co',
  explanation:'Synthetic explanation',type:'mcq',options:['Co','CO']};
const multi:QuizQuestion={id:'two',topic:'Atomic symbols',prompt:'Symbols?',correctAnswer:'Co\nCu',
  explanation:'Synthetic explanation',type:'multi',options:['Co','Cu','CO']};
const short:QuizQuestion={id:'three',topic:'Short rubric',prompt:'First?',correctAnswer:'One',
  explanation:'Synthetic explanation',type:'short',rubric:'Private short rubric'};
const base=(id:string,owner='chem',questions=[cobalt,multi,short],links?:PracticeQuiz['syllabusLinks']):PracticeQuiz=>({
  id,title:id,subjectId:owner,questions,difficulty:'Standard',durationMinutes:10,syllabusLinks:links,
});
const good=():PracticeQuiz=>({...base('target','chem',[cobalt,multi,short],{chapterIds:['chapter']}),lastScore:67,attempts:[{
  id:'attempt',at:date,score:67,review:{objectiveScoring:'exact-v1',questions:[cobalt,multi,short],
    answers:{one:'CO',two:'Cu\nCo',three:'Acceptable alternative'},marks:{three:{correct:true,feedback:'Private marking rationale'}}},
}]});
const patchReview=(patch:Partial<NonNullable<PracticeAttempt['review']>>):PracticeQuiz=>{
  const quiz=good(), previous=quiz.attempts![0];
  return {...quiz,attempts:[{...previous,review:{...previous.review!,...patch}}]};
};
const empty={tasks:[],notes:[],sessions:[],exams:[],goals:[],decks:[],focusHistory:[],flashcards:[]};
const noClock={running:false} as Parameters<typeof workspaceContext>[0]['focusTimer'];

test('weak topics replay exact objective, unordered multi, and supported short rubric without raw material',()=>{
  const quiz=good();
  assert.deepEqual(readOwnedWeakTopics(quiz),['Chemical notation']);
  assert.deepEqual(readOwnedWeakTopics({...quiz,questions:[{...cobalt,explanation:'Clarified explanation diagram'},multi,short]}),['Chemical notation']);
  const partial=patchReview({answers:{one:'Co',two:'Cu',three:'not One'},marks:{three:{correct:false,feedback:'Private feedback'}}});
  partial.lastScore=33;partial.attempts![0].score=33;
  assert.deepEqual(readOwnedWeakTopics(partial),['Atomic symbols','Short rubric']);
  const legacy={...base('legacy','chem',[cobalt,multi]),lastScore:50,attempts:[{
    at:'2028-02-28',score:50,review:{questions:[cobalt,multi],answers:{one:'CO',two:'Co'},marks:{}}
  }]};
  assert.deepEqual(readOwnedWeakTopics(legacy),['Atomic symbols'],'legacy case folded objective grading is not retroactively changed');
});
test('skip missing, changed, duplicated, malformed, ambiguous or contradictory historical review',()=>{
  const quiz=good(), attempt=quiz.attempts![0];
  const unsupported=patchReview({objectiveScoring:'future' as unknown as 'exact-v1'});
  for (const bad of [
    {...quiz,attempts:undefined},
    {...quiz,attempts:[{...attempt,review:undefined}]},
    {...quiz,attempts:[attempt,{...attempt,id:'tied',at:'2028-03-01T10:00:00Z'}]},
    {...quiz,attempts:[attempt,{...attempt,id:'unparseable',at:'2028-02-30'}]},
    {...quiz,attempts:[attempt,{...attempt,at:'2028-02-29'}]},
    {...quiz,attempts:[attempt,{...attempt,id:'newer-no-review',at:'2028-03-02',review:undefined}]},
    {...quiz,questions:[{...cobalt,prompt:'Changed exact question'},multi,short]},
    {...quiz,lastScore:100}, {...quiz,questions:[cobalt,cobalt,short]},
    patchReview({questions:[cobalt,cobalt,short]}),
    patchReview({answers:{one:'CO',two:'INVALID',three:'One'}}),
    patchReview({answers:{} as Record<string,string>}), unsupported,
    patchReview({answers:{one:'CO',two:'Cu\nCo',three:'One',foreign:'Unknown'}}),
    patchReview({marks:{one:{correct:true,feedback:'Contradictory'},three:{correct:true,feedback:'private'}}}),
  ]) assert.deepEqual(readOwnedWeakTopics(bad),[]);
});
test('visible Practice projection binds exact subject, unit, chapter, selected ID and globally unique ownership',()=>{
  const target=good(), unitDirect=base('unit direct','chem',[cobalt],{unitIds:['unit']});
  const adjacent=base('adjacent','chem',[cobalt],{chapterIds:['other-chapter']});
  const hidden=base('hidden','chem',[cobalt],{chapterIds:['dead-chapter']});
  const maths=base('foreign','physics',[cobalt]);
  const quizzes=[target,unitDirect,adjacent,hidden,maths,base('unassigned','')];
  const show=(scope:Parameters<typeof projectPracticeQuizzes>[2])=>projectPracticeQuizzes(quizzes,[chemistry,physics],scope,6).map(q=>q.id);
  assert.deepEqual(show({subjectId:'chem',unitId:'unit'}),['target','unit direct','adjacent']);
  assert.deepEqual(show({subjectId:'chem',chapterId:'chapter'}),['target']);
  assert.deepEqual(show({quizId:'target'}),['target']);
  for (const invalid of [
    {subjectId:'bogus'}, {unitId:'unit'}, {subjectId:'chem',unitId:'absent'},
    {subjectId:'chem',unitId:'dead-unit'},{subjectId:'chem',chapterId:'dead-chapter'},
    {subjectId:'physics',chapterId:'chapter'},{subjectId:'chem',quizId:'foreign'},{quizId:'deleted'},
  ]) assert.deepEqual(show(invalid),[]);
  assert.deepEqual(projectPracticeQuizzes([...quizzes,base('target','physics')],[chemistry,physics],{subjectId:'chem',quizId:'target'},6),[]);
});
test('Dashboard and scoped Practice metadata/weak labels use only their same bounded visible quiz list',()=>{
  const target=good();
  const outside={...target,id:'late-quiz',questions:[{...cobalt,topic:'OUTSIDE_BOUND'},multi,short],
    attempts:[{...target.attempts![0],review:{...target.attempts![0].review!,questions:[{...cobalt,topic:'OUTSIDE_BOUND'},multi,short]}}]};
  const shelf=Array.from({length:8},(_,i)=>base('plain-'+i));
  const data={...empty,subjects:[chemistry,physics],quizzes:[target,...shelf,outside]};
  const dashboard=buildOverviewPayloadText(computeWorkspaceDiagnostics(data,day));
  assert.match(dashboard,/Chemical notation/);
  assert.doesNotMatch(dashboard,/OUTSIDE_BOUND|late-quiz|plain-7|Private marking|Acceptable alternative/);
  const app:Parameters<typeof workspaceContext>[0]={
    ...data,selectedNoteId:'',preferences:{} as Parameters<typeof workspaceContext>[0]['preferences'],focusTimer:noClock,
  };
  const projected=workspaceContext(app,'assistant','Review my practice test weak topics #practice',{date:day,time:'10:00',label:'clock'},
    {practiceScope:{quizId:'target'}});
  assert.match(projected.text,/Chemical notation/);
  assert.doesNotMatch(projected.text,/plain-|OUTSIDE_BOUND|Acceptable alternative|Private marking rationale|CorrectAnswer|answers/);
  const denied=workspaceContext(app,'assistant','Review my practice test weak topics #practice',{date:day,time:'10:00',label:'clock'},
    {practiceScope:false});
  assert.doesNotMatch(denied.text,/Chemical notation|plain-|OUTSIDE_BOUND/);
});

test('Practice wire metadata accepts only live owned syllabus link fields and a valid numeric score',()=>{
  const quiz=good();
  const unsafeLinks={
    unitIds:['dead-unit','unit','FOREIGN_UNIT','unit'],
    chapterIds:['chapter','other-chapter','FOREIGN_CHAPTER','dead-chapter','chapter'],
    answers:{private:'PRIVATE_NESTED_QUIZ'},
  };
  const rows=[
    {...quiz,syllabusLinks:unsafeLinks},
    {...base('ungraded'),lastScore:{private:'PRIVATE_BAD_SCORE'} as unknown as number},
  ];
  const app:Parameters<typeof workspaceContext>[0]={
    ...empty,subjects:[chemistry,physics],quizzes:rows,selectedNoteId:'',
    preferences:{} as Parameters<typeof workspaceContext>[0]['preferences'],focusTimer:noClock,
  };
  const wire=(scope:{subjectId:string;chapterId?:string})=>
    workspaceContext(app,'assistant','Review my practice tests #practice',{date:day,time:'10:00',label:'clock'},
      {practiceScope:scope}).text;
  assert.match(wire({subjectId:'chem',chapterId:'chapter'}),
    /"syllabusLinks":\{"unitIds":\["unit"\],"chapterIds":\["chapter"\]\},"lastScore":67/u);
  assert.match(wire({subjectId:'chem'}),/"chapterIds":\["chapter","other-chapter"\]/u);
  for(const text of [wire({subjectId:'chem'}),buildOverviewPayloadText(computeWorkspaceDiagnostics(app,day))]){
    assert.doesNotMatch(text,/PRIVATE_NESTED_QUIZ|PRIVATE_BAD_SCORE|FOREIGN_UNIT|FOREIGN_CHAPTER|dead-chapter/u);
  }
});
