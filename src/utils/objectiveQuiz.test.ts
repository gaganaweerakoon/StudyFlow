import test from 'node:test';
import assert from 'node:assert/strict';
import type { QuizQuestion } from '../types/studyflow';
import { readGeneratedQuestions } from '../notes/generatedStudyItems';
import { readGeneratedObjectiveKey } from './objectiveQuiz';
import { gradePracticeTest } from './studyLogic';

const options = ['CO','Co','O₂','NaCl'];
const question = (type: 'mcq' | 'multi' | 'short', answer: unknown, choices: unknown = options) => ({
  type, options: choices, answer, prompt: 'Fixture question', explanation: 'Fixture evidence',
});

test('generated MCQ chooses exact case and prefers semantic letter options to positional fallback', () => {
  assert.deepEqual(readGeneratedObjectiveKey('mcq', options, 'Co'), { options, correctAnswer:'Co' });
  assert.equal(readGeneratedObjectiveKey('mcq', options, 'CO')?.correctAnswer,'CO');
  assert.equal(readGeneratedObjectiveKey('mcq', options, 'B')?.correctAnswer,'Co');
  assert.equal(readGeneratedObjectiveKey('mcq', ['B','Co','CO'], 'B')?.correctAnswer,'B');
  for (const answer of ['co','B. an answer','B blah','B.','b','F',9,[],['Co','CO'],['Co','Co']]) {
    assert.equal(readGeneratedObjectiveKey('mcq', options, answer),undefined,JSON.stringify(answer));
  }
  assert.equal(readGeneratedObjectiveKey('mcq', ['b','Co','CO'], 'B'),undefined);
  assert.equal(readGeneratedObjectiveKey('mcq', options, ['Co'])?.correctAnswer,'Co');
});

test('a multi key accepts complete exact answers in existing encodings but no partial or ambiguous repair', () => {
  for (const answer of [['O₂','Co'],'O₂\nCo','Co\r\nO₂','Co; O₂']) {
    assert.equal(readGeneratedObjectiveKey('multi', options, answer)?.correctAnswer,'Co\nO₂');
  }
  assert.equal(readGeneratedObjectiveKey('multi', options, ['CO','Co'])?.correctAnswer,'CO\nCo');
  for (const answer of [['Co','Unknown'],['Co',42],['Co',''],['Co','Co'],['Co','B'], 'Co\n',
    'Co; ;O₂','Co\rO₂','Co\nco','Co\nB. Fake','Co\nCo','',[]]) {
    assert.equal(readGeneratedObjectiveKey('multi', options, answer),undefined,JSON.stringify(answer));
  }
  assert.equal(readGeneratedObjectiveKey('multi', ['Co','Co ','O₂'], ['Co','O₂']),undefined);
  assert.equal(readGeneratedObjectiveKey('multi', ['Co','O₂','','NaCl'], ['Co','O₂']),undefined);
  assert.equal(readGeneratedObjectiveKey('multi', ['Co','O₂',3], ['Co','O₂']),undefined);
  assert.equal(readGeneratedObjectiveKey('multi', ['Co\nO₂','O₂'], ['Co\nO₂','O₂']),undefined);
  assert.equal(readGeneratedObjectiveKey('multi', ['Co;O₂','Co','O₂','NaCl'], 'Co;O₂'),undefined);
  assert.equal(readGeneratedObjectiveKey('multi', ['Co;O₂','Co','O₂','NaCl'], 'Co;O₂;NaCl'),undefined);
  assert.equal(readGeneratedObjectiveKey('multi', ['Co;O₂','Co','O₂','NaCl'], 'Co;O₂\nNaCl')?.correctAnswer,
    'Co;O₂\nNaCl');
  assert.equal(readGeneratedObjectiveKey('multi', ['Co;O₂','NaCl'], 'Co;O₂')?.correctAnswer, 'Co;O₂');
});

test('an invalid objective item prevents the entire result, including beyond the requested result count', () => {
  const good = question('mcq','Co');
  assert.throws(()=>readGeneratedQuestions([good,question('multi',['Co','Unknown'])],'Elements',1),/answer key/);
  assert.throws(()=>readGeneratedQuestions([good,{...question('multi',['Co']), explanation:''}],'Elements'),/incomplete/);
  assert.throws(()=>readGeneratedQuestions([good,question('mcq',['Co','CO'])],'Elements'),/answer key/);
  const short = {...question('short',[' Cobalt ',null,' Element ']),rubric:' Give both terms '};
  const parsed = readGeneratedQuestions([short],'Elements')[0];
  assert.equal(parsed.correctAnswer,'Cobalt; Element');
  assert.equal(parsed.rubric,'Give both terms');
});

const mcq: QuizQuestion = { id:'mcq', type:'mcq', topic:'Elements', prompt:'Which is cobalt?', options,
  explanation:'Cobalt is Co.',correctAnswer:'Co' };
const multi: QuizQuestion = { ...mcq,id:'multi',type:'multi', correctAnswer:'Co\nO₂' };
const short: QuizQuestion = { ...mcq,id:'short',type:'short',correctAnswer:'Cobalt',rubric:'Names the element' };

test('current grading is case-sensitive, multi grades an exact unordered set, old review and rubric unchanged', () => {
  assert.equal(gradePracticeTest([mcq,multi],{mcq:'Co',multi:'O₂\nCo'}).scorePercent,100);
  assert.equal(gradePracticeTest([mcq,multi],{mcq:'CO',multi:'O₂\r\nCo'}).scorePercent,50);
  for (const selected of ['co\nO₂','Co','Co\nCo\nO₂','Co\nO₂\nCO','Co\nO₂\nUnknown','Co\nO₂\n','Co;O₂']) {
    assert.equal(gradePracticeTest([multi],{multi:selected}).scorePercent,0,selected);
  }
  assert.equal(gradePracticeTest([mcq],{mcq:'B'}).scorePercent,0,'student answer is not a provider ordinal');
  assert.equal(gradePracticeTest([mcq],{mcq:'CO'},{},'legacy-review').scorePercent,100);
  assert.equal(gradePracticeTest([multi],{multi:'O₂\nCo'},{},'legacy-review').scorePercent,0);
  assert.equal(gradePracticeTest([short],{short:' COBALT '}).scorePercent,100);
  assert.equal(gradePracticeTest([short],{short:'names cobalt'},{short:true}).scorePercent,100);
  assert.equal(gradePracticeTest([short],{short:'Cobalt'},{short:false}).scorePercent,0);
  assert.equal(gradePracticeTest([short],{short:' '},{short:true}).scorePercent,0);
});
