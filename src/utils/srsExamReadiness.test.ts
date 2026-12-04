import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExamItem, FlashcardDeck, FlashcardItem, Subject } from '../types/studyflow';
import {
  analyzeSrsExamReadiness, analyzeSrsRetention, buildForgettingCurveSeries, computeCardStabilityDays,
  estimateDaysSinceReview, planMicroReviewSessions, recallPercentAtElapsed,
} from './srsIntelligence';

const course = (id:string,archived=false) => ({id,name:id,code:id,archived} as Subject);
const deck = (id:string,subjectId:string):FlashcardDeck => ({
  id,subjectId,title:id,description:'',retentionRate:0,lastReviewed:'',
});
const card = (id:string,deckId:string, intervalDays=12, mastery:FlashcardItem['mastery']='mature'):FlashcardItem => ({
  id,deckId,front:id,back:'synthetic answer',mastery,intervalDays,easeFactor:2.2,dueToday:false,
  lastReviewedAt:'2028-02-25T08:00:00Z',
});
const exam = (id:string,subjectId:string,date:string):ExamItem => ({
  id,title:id,subjectId,date,time:'10:00',room:'',weightPercent:50,prepProgress:0,targetGrade:'',
  syllabusTopics:[],mockHistory:[],
});
const subjects=[course('chem'),course('math'),course('archived',true)];
const decks=[deck('chem-long','chem'),deck('chem-quick','chem'),deck('empty-chem','chem'),
  deck('maths','math'),deck('none',''),deck('inactive','archived'),deck('stale','old-subject')];
const cards=[card('one','chem-long'),card('zero','chem-quick',.5,'new'),card('math','maths'),
  card('unassigned','none'),card('orphan','deleted-deck'),card('archived','inactive'),card('stale','stale')];
const today='2028-02-29';
const avg=(values:number[])=>Math.round(values.reduce((sum,value)=>sum+value,0)/values.length);
const unbounded=(c:FlashcardItem,days:number,anchor=today)=>
  Math.round(100*Math.exp(-(estimateDaysSinceReview(c,anchor)+days)/computeCardStabilityDays(c)));

test('readiness uses nearest valid upcoming exam for the exact live subject with a full civil horizon, zero and eligible-only counts',()=>{
  const exams=[exam('later','chem','2028-07-20'),exam('math proof','math','2028-03-02'),
    exam('past','chem','2028-02-28'),exam('date rollover','chem','2028-02-30'),
    exam('not civil','chem','2028-03-01T09:00:00Z'),exam('empty-date','chem',''),
    exam('archive may not match','archived','2028-03-01'),exam('stale may not match','old-subject','2028-03-01'),
    exam('unassigned exam may not match','','2028-03-01'),exam('June chemistry','chem','2028-06-28')];
  const record=analyzeSrsExamReadiness(decks,cards,exams,subjects,today);
  const lookup=(id:string)=>record.decks.find(row=>row.deckId===id)!;
  assert.deepEqual(lookup('chem-long').nextExam,{title:'June chemistry',date:'2028-06-28',daysUntilExam:120});
  assert.equal(lookup('chem-long').avgRetentionAtExam,unbounded(cards[0],120));
  assert.notEqual(lookup('chem-long').avgRetentionAtExam,unbounded(cards[0],30));
  assert.equal(lookup('chem-quick').avgRetentionAtExam,0);
  assert.equal(record.cards.find(row=>row.card.id==='zero')?.retentionAtExam,0);
  assert.equal(lookup('maths').avgRetentionAtExam,unbounded(cards[2],2));
  assert.equal(lookup('empty-chem').avgRetentionAtExam,null);
  assert.equal(lookup('empty-chem').nextExam?.title,'June chemistry');
  for(const id of ['none','inactive','stale']) {
    assert.equal(lookup(id).avgRetentionAtExam,null);
    assert.equal(lookup(id).nextExam,undefined);
  }
  assert.equal(record.cards.find(row=>row.card.id==='orphan')?.retentionAtExam,null);
  assert.deepEqual(record.examCoverage,{eligibleCards:3,totalCards:7});
  assert.equal(record.overallRetentionAtExam,avg([unbounded(cards[0],120),0,unbounded(cards[2],2)]));
});

test('no exam, no active exact subject or no cards has no estimate; same-day and dates across DST stay civil',()=>{
  const noMatch=analyzeSrsExamReadiness([decks[0]], [cards[0]], [exam('foreign','math','2028-03-02')],subjects,today);
  assert.equal(noMatch.overallRetentionAtExam,null);
  assert.deepEqual(noMatch.examCoverage,{eligibleCards:0,totalCards:1});
  const empty=analyzeSrsExamReadiness([decks[0]], [],[exam('real test','chem',today)],subjects,today);
  assert.equal(empty.overallRetentionAtExam,null);
  assert.deepEqual(empty.examCoverage,{eligibleCards:0,totalCards:0});
  const sameDay=analyzeSrsExamReadiness([decks[0]], [cards[0]],[exam('zero horizon','chem',today)],subjects,today);
  assert.equal(sameDay.decks[0].nextExam?.daysUntilExam,0);
  assert.equal(sameDay.overallRetentionAtExam,sameDay.overallRetentionToday);
  const dst=analyzeSrsExamReadiness([decks[0]], [cards[0]],[exam('DST step','chem','2028-03-13')],subjects,'2028-03-12');
  assert.equal(dst.decks[0].nextExam?.daysUntilExam,1);
  const ambiguous=analyzeSrsExamReadiness([decks[0]], [cards[0]],[exam('ambiguous','chem','2028-03-13')],
    [...subjects,course('chem')],'2028-03-12');
  assert.equal(ambiguous.overallRetentionAtExam,null);
});

test('forecast zero/eligibility do not change today, seven-day risk, 14-day curve points or micro-review policy inputs',()=>{
  const exams=[exam('distant','chem','2028-06-28')];
  const display=analyzeSrsExamReadiness(decks,cards,exams,subjects,today);
  const noExam=analyzeSrsExamReadiness(decks,cards,[],subjects,today);
  const curve=buildForgettingCurveSeries(cards,exams,today,14);
  for(const horizon of [0,7,14]) {
    assert.equal(curve[horizon].avgRetention,avg(cards.map(c=>
      recallPercentAtElapsed(computeCardStabilityDays(c),estimateDaysSinceReview(c,today)+horizon))));
  }
  assert.equal(display.overallRetentionToday,curve[0].avgRetention);
  assert.equal(display.atRisk7Day,curve[7].atRiskCount);
  assert.equal(display.atRisk7Day,noExam.atRisk7Day);
  assert.deepEqual(display.cards.map(row=>[row.card.id,row.retentionAfter7Days,row.risk7Day]),
    noExam.cards.map(row=>[row.card.id,row.retentionAfter7Days,row.risk7Day]));
  assert.equal(recallPercentAtElapsed(computeCardStabilityDays(cards[1]),124),1);
  const scheduler=analyzeSrsRetention(decks,cards,exams,subjects,today);
  const legacyChem=scheduler.decks.find(row=>row.deckId==='chem-long')!;
  assert.equal(legacyChem.avgRetentionAtExam,unbounded(cards[0],30));
  assert.ok(planMicroReviewSessions([legacyChem],[],today).length);
});


test('subject display filtering cannot manufacture a unique exam owner for a globally duplicate deck ID',()=>{
  const chemDuplicate=deck('shared','chem');
  const mathsDuplicate=deck('shared','math');
  const universe=[chemDuplicate,mathsDuplicate,decks[0],decks[3]];
  const examSlots=[exam('chem final','chem','2028-06-28'),exam('math final','math','2028-03-02')];
  const shared=card('shared card','shared');
  const expected=[{eligibleCards:2,totalCards:3},{eligibleCards:1,totalCards:2},{eligibleCards:1,totalCards:2}];
  for(const [idx, scope] of [universe,[chemDuplicate,decks[0]],[mathsDuplicate,decks[3]]].entries()){
    const scopedCards=[shared,...[cards[0],cards[2]].filter(entry=>scope.some(d=>d.id===entry.deckId))];
    const result=analyzeSrsExamReadiness(scope,scopedCards,examSlots,subjects,today,universe);
    assert.deepEqual(result.examCoverage,expected[idx]);
    assert.equal(result.cards.find(row=>row.card===shared)?.retentionAtExam,null);
    assert.ok(result.decks.filter(row=>row.deckId==='shared').every(row=>row.nextExam===undefined&&row.avgRetentionAtExam===null));
  }
});
