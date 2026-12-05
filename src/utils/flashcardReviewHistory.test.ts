import assert from 'node:assert/strict';
import test from 'node:test';
import { applyExactFlashcardReview } from './flashcardReviewHistory.ts';
import type { FlashcardItem } from '../types/studyflow.ts';
import type { ReviewRating } from './studyLogic.ts';
import { localDay } from '../assistant/workspaceContext.ts';

const now = new Date(2028, 1, 29, 10, 30);
const card: FlashcardItem = {
  id:'card-1',deckId:'one',front:'Co',back:'Cobalt',intervalDays:1,easeFactor:2.5,dueToday:true,mastery:'new',
};
const unrelated={...card,id:'decoy',deckId:'two'};
const start={cards:[card,unrelated],history:{'2028-02-28':4}};

test('one accepted grade preserves SRS scheduling and commits its same local-day count together',()=>{
  const updated=applyExactFlashcardReview(start,{...card,dueToday:false},'good',now,true);
  assert.ok(updated);
  assert.deepEqual(updated.history,{'2028-02-28':4,[localDay(now)]:1});
  assert.equal(updated.cards[0].intervalDays,3);
  assert.equal(updated.cards[0].nextReviewDate,'2028-03-03');
  assert.equal(updated.cards[0].reviewCount,1);
  assert.equal(updated.cards[1],unrelated);
  assert.equal(applyExactFlashcardReview(updated,card,'good',now,true),undefined);
  const rereview=applyExactFlashcardReview(updated,updated.cards[0],'again',now,true);
  assert.equal(rereview?.history[localDay(now)],2);
  assert.equal(rereview?.cards[0].lapses,1);
});

test('invalid, missing, duplicate across decks or stale cards cannot add a date row',()=>{
  assert.equal(applyExactFlashcardReview(start,card,'unknown' as ReviewRating,now,true),undefined);
  assert.equal(applyExactFlashcardReview(start,card,'again',new Date(NaN),true),undefined);
  assert.equal(applyExactFlashcardReview(start,{...card,id:'missing'},'again',now,true),undefined);
  assert.equal(applyExactFlashcardReview(start,{...card,front:'CO'},'again',now,true),undefined);
  assert.equal(applyExactFlashcardReview({...start,cards:[card,{...card,deckId:'two'}]},card,'again',now,true),undefined);
  assert.deepEqual(start.history,{'2028-02-28':4});
});

test('demo-style review can update scheduling without manufacturing daily history',()=>{
  const updated=applyExactFlashcardReview(start,card,'easy',now,false);
  assert.equal(updated?.history,start.history);
  assert.equal(updated?.cards[0].reviewCount,1);
  assert.equal(updated?.cards[0].intervalDays,5);
});
