import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from '../study/parity.json' with { type:'json' };
import type {Past} from '../study/intervals';
import {focusCredits,projectHistory} from './focusCredits';
import {studyChart} from './workspaceMetrics';

test('A09 chart across midnight and year boundary retains exact credit after reopen',()=>{
  const past=fixture.past as Past;
  const item=projectHistory({id:'F1',versions:[past]},'Review')!;
  const log=JSON.parse(JSON.stringify(item));
  assert.deepEqual(log.interval.breaks,past.breaks);
  assert.equal(log.durationMinutes,25);
  const daily=(date:string)=>studyChart('daily',[],[log],{date:new Date(date+'T12:00:00')})[0].actual;
  const seconds=(day:string)=>focusCredits(log).filter(p=>p.day===day).reduce((sum,p)=>sum+p.seconds,0);
  assert.equal(seconds('2026-12-31'),600);
  assert.equal(seconds('2027-01-01'),900);
  assert.equal(daily('2026-12-31'),0.17);
  assert.equal(daily('2027-01-01'),0.25);
  assert.equal(projectHistory({id:'F1',versions:[past,null]},'Review'),undefined);
  assert.deepEqual(focusCredits({...item,interval:undefined}),[{day:'2027-01-01',seconds:1500}]);
});
