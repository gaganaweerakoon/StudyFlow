import test from 'node:test';
import assert from 'node:assert/strict';
import { pipScope, pipProjection, permittedSources, blockedNoteRequest } from './pipBoundary';
import { buildCompanionContext } from './companion';
import { normalizeReviewEdits } from './reviewPolicy';
import type { Workspace } from './workspaceEdit';
import { makeCalendarMoveEdit, resolveCalendarMove } from './calendarMoveProposal';
import { readFileSync } from 'node:fs';

test('browser accounts, demo, local profile and two desktop workspaces cannot adopt each other’s keys',()=>{
  const scopes=[pipScope('a'),pipScope('b'),pipScope('a','synthetic-demo'),
    pipScope(undefined,undefined,{owner:'a',workspace:'w1'}),
    pipScope(undefined,undefined,{owner:'a',workspace:'w2'}),
    pipScope(undefined,undefined,{owner:'b',workspace:'w1'})];
  assert.equal(new Set(scopes).size,6);
  assert.equal(pipScope('a'), scopes[0]);
  assert.equal(pipScope(), undefined);
  assert.ok(scopes.every(x=>x && x!=='demo' && x!=='desktop'));
});
test('blocked notes, memory and related history are unavailable before topic matching',()=>{
  const input={preferences:{pipMemory:{general:'PRIVATE'}},notes:[{title:'SECRET',content:'Physics'}],
    subjects:[],sessions:[],tasks:[],focusHistory:[]} as unknown as Workspace;
  const policy=permittedSources({notes:false,memory:false} as any,true);
  assert.equal(policy.history,false);
  const safe=pipProjection(input,policy);
  assert.equal(safe.preferences.pipMemory,undefined);
  assert.deepEqual(safe.notes,[]);
  assert.equal(blockedNoteRequest('Explain my private Physics note',policy.notes),true);
  assert.equal(blockedNoteRequest('Explain motion',policy.notes),false);
  assert.doesNotMatch(buildCompanionContext(safe,[],'Physics',{date:'2026-12-18',time:'14:25',label:'fixture'}),/SECRET|PRIVATE/);
  assert.deepEqual(pipProjection(input,permittedSources(undefined,false)).notes,[]);
  assert.equal(permittedSources(undefined,true,['notes']).history,false);
  assert.equal(input.notes.length,1);
});
test('a single proposed completion requires explicit approval',()=>{
  const [edit]=normalizeReviewEdits([{action:'complete_tasks',title:'Synthetic',confirmation:false,apply:()=>true}]);
  assert.ok(edit.confirmation);
});
test('two Physics classes need an exact binding and an intervening edit cancels execution',()=>{
  const row={id:'heat',date:'2026-12-19',dayIndex:5,title:'Heat',startHour:13,durationHours:2,status:'upcoming' as const,subjectId:'p'};
  const ws={sessions:[row,{...row,title:'Mechanics',id:'mech',startHour:8}],subjects:[{id:'p',name:'Physics'}]} as unknown as Workspace;
  const resolve=(text:string)=>resolveCalendarMove(text,'@Physics','p',ws);
  assert.equal(resolve('Move tomorrow’s Physics class to 16:00'),undefined);
  const prompt='@Physics Move the calendar event "Heat" on 2026-12-19 at 13:00 to 16:00.';
  const edit=makeCalendarMoveEdit({...resolve(prompt)!,epoch:0,stillAuthorized:()=>true});
  ws.sessions[0]={...row,startHour:14};
  assert.equal(edit.apply(ws),false);
  ws.sessions[0]={...row,status:'completed'};
  assert.equal(resolve(prompt),undefined);
});
test('no provider starter, automatic title, generic cache or outbound notification text',()=>{
  const src=readFileSync(new URL('./AssistantContext.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(src,/draftOutreachWithGemini|generateAiChatTitle|buildStarterPrompt|scopedOverviewKey|detail: firstBubble.text/);
});
