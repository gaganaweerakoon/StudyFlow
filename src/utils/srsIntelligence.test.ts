import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSrsRetention,
  buildForgettingCurveSeries,
  classifyRetentionRisk,
  computeCardStabilityDays,
  exportDeckToAnkiTsv,
  parseAnkiTsvCsv,
  planMicroReviewSessions,
  recallPercentAtElapsed,
  validateMicroReviewBatch,
  type ReviewedMicroReview,
} from './srsIntelligence';
import type { ExamItem, FlashcardDeck, FlashcardItem, StudySession, Subject } from '../types/studyflow';

test('computeCardStabilityDays and recallPercentAtElapsed reflect mastery, lapses, and elapsed decay', () => {
  const matureCard: FlashcardItem = {
    id: 'c1',
    deckId: 'd1',
    front: 'Merge sort runtime?',
    back: 'O(n log n)',
    intervalDays: 10,
    easeFactor: 2.6,
    dueToday: false,
    mastery: 'mature',
    lapses: 0,
  };
  const fragileCard: FlashcardItem = {
    id: 'c2',
    deckId: 'd1',
    front: 'Wittig intermediate?',
    back: 'Oxaphosphetane',
    intervalDays: 1,
    easeFactor: 1.6,
    dueToday: true,
    mastery: 'new',
    lapses: 3,
  };

  const sMature = computeCardStabilityDays(matureCard);
  const sFragile = computeCardStabilityDays(fragileCard);
  assert.ok(sMature > sFragile * 5);

  const rDay0 = recallPercentAtElapsed(sFragile, 0);
  const rDay5 = recallPercentAtElapsed(sFragile, 5);
  assert.equal(rDay0, 100);
  assert.ok(rDay5 < 65);
  assert.equal(classifyRetentionRisk(rDay5), 'at_risk');
  assert.equal(classifyRetentionRisk(75), 'watch');
  assert.equal(classifyRetentionRisk(90), 'safe');
});

test('analyzeSrsRetention, buildForgettingCurveSeries, and planMicroReviewSessions predict exam risk and find open slots', () => {
  const subjects: Subject[] = [
    {
      id: 'cs340',
      code: 'CS 340',
      name: 'Algorithms',
      color: '#4F46E5',
      instructor: 'Prof. Lin',
      icon: 'code',
      totalHours: 24,
      weeklyTargetHours: 8,
      lastStudied: 'Today',
      nextExamDate: '2026-11-30',
      nextExamTitle: 'CS 340 Final',
      currentGrade: 'A-',
      targetGrade: 'A',
      chapters: [],
    },
  ];
  const decks: FlashcardDeck[] = [
    {
      id: 'd-algo',
      title: 'NP-Completeness & Graph Theory',
      subjectId: 'cs340',
      description: 'Reductions and shortest paths',
      lastReviewed: '3 days ago',
      retentionRate: 72,
    },
  ];
  const flashcards: FlashcardItem[] = [
    {
      id: 'f1',
      deckId: 'd-algo',
      front: '3-SAT to CLIQUE reduction?',
      back: 'Connect literals from distinct clauses that are not negations.',
      intervalDays: 1,
      easeFactor: 2.0,
      dueToday: true,
      mastery: 'learning',
      lastReviewedAt: '2026-11-20',
      lapses: 2,
    },
    {
      id: 'f2',
      deckId: 'd-algo',
      front: 'Dijkstra invariant?',
      back: 'Once extracted from min-heap, shortest distance is final for non-negative weights.',
      intervalDays: 6,
      easeFactor: 2.5,
      dueToday: false,
      mastery: 'mature',
      lastReviewedAt: '2026-11-22',
      lapses: 0,
    },
  ];
  const exams: ExamItem[] = [
    {
      id: 'ex-algo',
      title: 'CS 340 Final',
      subjectId: 'cs340',
      date: '2026-11-30',
      time: '09:00',
      room: 'Gates 104',
      weightPercent: 35,
      targetGrade: 'A',
      prepProgress: 60,
      syllabusTopics: ['NP-Completeness', 'Dijkstra'],
      mockHistory: [],
    },
  ];
  const sessions: StudySession[] = [
    {
      id: 's1',
      title: 'Morning Lecture',
      subjectId: 'cs340',
      date: '2026-11-24',
      dayIndex: 1,
      startHour: 9,
      durationHours: 2,
      status: 'upcoming',
      blockType: 'study',
    },
  ];

  const analysis = analyzeSrsRetention(decks, flashcards, exams, subjects, '2026-11-24');
  assert.equal(analysis.decks.length, 1);
  assert.equal(analysis.decks[0].nextExamTitle, 'CS 340 Final');
  assert.equal(analysis.decks[0].daysUntilExam, 6);
  assert.ok(analysis.atRiskTotal >= 1);

  const curve = buildForgettingCurveSeries(flashcards, exams, '2026-11-24', 10);
  assert.equal(curve.length, 11);
  assert.equal(curve[0].dayLabel, 'Today');
  assert.ok(curve[0].avgRetention >= curve[10].avgRetention);
  assert.deepEqual(curve[6].examTitles, ['CS 340 Final']);

  const proposals = planMicroReviewSessions(analysis.decks, sessions, '2026-11-24', 9, 3);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].date, '2026-11-24');
  // Must avoid 9..11 busy slot and schedule at 11:00 or later
  assert.ok(proposals[0].startHour >= 11);

  const deck = { ...analysis.decks[0], nextExamDate: '2026-11-24' };
  const late = planMicroReviewSessions([deck], [], '2026-11-24', 22);
  assert.equal(late[0].startHour, 22);
  const occupied = [{ ...sessions[0], date: '2026-11-24', startHour: 22, durationHours: 2 }];
  assert.deepEqual(planMicroReviewSessions([deck], occupied, '2026-11-24', 22), []);
});

test('parseAnkiTsvCsv and exportDeckToAnkiTsv round-trip cleanly with TSV and quoted CSV', () => {
  const tsvInput = '#separator:tab\nFront\tBack\tHint\nBig-O of Heap Sort\tO(n log n)\tIn-place\nSN2 stereochemistry\tWalden inversion\tBackside attack\n';
  const parsedTsv = parseAnkiTsvCsv(tsvInput);
  assert.equal(parsedTsv.length, 2);
  assert.equal(parsedTsv[0].front, 'Big-O of Heap Sort');
  assert.equal(parsedTsv[0].hint, 'In-place');

  const csvInput = '"Front","Back"\n"What is a gradient?","Vector of partial derivatives, pointing steepest ascent"';
  const parsedCsv = parseAnkiTsvCsv(csvInput);
  assert.equal(parsedCsv.length, 1);
  assert.equal(parsedCsv[0].back, 'Vector of partial derivatives, pointing steepest ascent');

  const exported = exportDeckToAnkiTsv([
    {
      id: 'x1',
      deckId: 'd1',
      front: 'Eigenvalue equation',
      back: 'A v = lambda v',
      hint: 'Linear algebra',
      intervalDays: 1,
      easeFactor: 2.5,
      dueToday: true,
      mastery: 'new',
    },
  ]);
  assert.match(exported, /^#separator:tab/);
  assert.match(exported, /Eigenvalue equation\tA v = lambda v\tLinear algebra/);
});


const approvalDeck = {id:'approval-deck',title:'Approvals',subjectId:'approval-subject',description:'',
  lastReviewed:'',retentionRate:0} satisfies FlashcardDeck;
const approvalSubject: Subject = {
  id:'approval-subject',name:'Physics',code:'PHY',color:'#4f46e5',weeklyTargetHours:0,icon:'brain',
  totalHours:0,lastStudied:'',nextExamDate:'',nextExamTitle:'',instructor:'',currentGrade:'',targetGrade:'',chapters:[],
};
const approvalRow: ReviewedMicroReview = {id:'review-one',deckId:approvalDeck.id,deckTitle:approvalDeck.title,subjectId:approvalSubject.id,
  title:'Micro-Review: Approvals',date:'2026-12-05',startHour:20.75,durationHours:.25};
const approvalBlock: StudySession = {id:'protected',title:'Protected nonstudy',subjectId:'',date:approvalRow.date,
  dayIndex:5,startHour:21,durationHours:.5,status:'upcoming',blockType:'sleep',countsTowardStudy:false};
const checkBatch = (reviewed: ReviewedMicroReview[], calendar: StudySession[],
  now:Date=new Date(2026,11,5,20,44), decks:FlashcardDeck[]=[approvalDeck], subjects:Subject[]=[approvalSubject]) =>
  validateMicroReviewBatch(reviewed,decks,subjects,calendar,now);

test('exact micro-review approval is all-or-none and allows half-open adjacency', () => {
  const second = {...approvalRow,id:'review-two',startHour:21};
  assert.deepEqual(checkBatch([approvalRow],[approvalBlock])?.map(row=>[row.startHour,row.durationHours,row.subjectId]),
    [[20.75,.25,approvalSubject.id]]);
  assert.equal(checkBatch([approvalRow,second],[approvalBlock]),undefined);
  assert.equal(checkBatch([approvalRow,{...second,startHour:20.875}],[]),undefined);
  assert.equal(checkBatch([approvalRow,approvalRow],[]),undefined);
  assert.equal(checkBatch([second],[{...approvalBlock,status:'missed'}])?.[0].startHour,21);
});

test('exact micro-review approval denies elapsed, invalid and out-of-day proposals', () => {
  assert.equal(checkBatch([approvalRow],[],new Date(2026,11,5,20,45,0,1)),undefined);
  assert.equal(checkBatch([approvalRow],[],new Date(2026,11,6,0,0)),undefined);
  assert.equal(checkBatch([{...approvalRow,date:'2026-02-30'}],[],new Date(2026,0,1)),undefined);
  assert.equal(checkBatch([{...approvalRow,startHour:23.75,durationHours:.5}],[]),undefined);
  assert.equal(checkBatch([{...approvalRow,durationHours:0}],[]),undefined);
});

test('exact micro-review approval refuses stale target and retains existing unassigned decks', () => {
  const now=new Date(2026,11,5,20,44);
  assert.equal(checkBatch([approvalRow],[],now,[]),undefined);
  assert.equal(checkBatch([approvalRow],[],now,[approvalDeck,approvalDeck]),undefined);
  assert.equal(checkBatch([approvalRow],[],now,[{...approvalDeck,title:'New deck name'}]),undefined);
  assert.equal(checkBatch([approvalRow],[],now,[{...approvalDeck,subjectId:''}]),undefined);
  assert.equal(checkBatch([approvalRow],[],now,[approvalDeck],[{...approvalSubject,archived:true}]),undefined);
  assert.equal(checkBatch([{...approvalRow,title:'Unreviewed title'}],[]),undefined);
  assert.equal(checkBatch([{...approvalRow,subjectId:''}],[],now,[{...approvalDeck,subjectId:''}],[])?.[0].subjectId,'');
});

test('projected recurring overnight blocks protect the new calendar day', () => {
  const overnight = {...approvalBlock,date:'2026-12-04',dayIndex:4,startHour:23.5,durationHours:1,recurring:true};
  const morning = {...approvalRow,startHour:.25};
  const after = {...approvalRow,startHour:.5};
  assert.equal(checkBatch([morning],[overnight],new Date(2026,11,5,0)),undefined);
  assert.equal(checkBatch([after],[overnight],new Date(2026,11,5,0))?.[0].startHour,.5);
});
