import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';

const bundle=await build({stdin:{contents:`
  export * from './outbound';
  export * from './pipBoundary';
`,resolveDir:fileURLToPath(new URL('../../',import.meta.url)), loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',
  define:{'import.meta.env':'{}',__STUDYFLOW_EDITION__:'"offline"'}});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const app = {subjects:[],sessions:[],tasks:[],goals:[],exams:[],decks:[],quizzes:[],flashcards:[],focusHistory:[],
  notes:[{id:'n',tags:[],title:'Synthetic',content:'SYN_PAGE_734',subjectId:'s'}],selectedNoteId:'n',focusTimer:{running:false},
  preferences:{pipMemoryEnabled:true,pipMemory:{general:'SYN_PREF_261'},pipScopedMemory:{entries:['PRIVATE_CUE']}}};
const prompt='Explain inertia from my notes';
const clock={date:'2027-01-02',time:'09:00',timeZone:'Asia/Colombo'};

test('A06 temporary and disabled memory exclude rules, settings and history before projection',()=>{
  for(const temporary of [true,false]){
    const policy=api.permittedSources({memory:temporary},true,[],temporary);
    const ws=api.pipProjection(app,policy);
    assert.equal(policy.history,false);
    assert.equal(policy.memory,false);
    assert.doesNotMatch(JSON.stringify(ws.preferences),/SYN_PREF|PRIVATE_CUE/);
    assert.equal(api.savedPreferences(ws,{language:'test'},prompt),'');
  }
  assert.equal(api.pipProjection(app,api.defaults).preferences.pipScopedMemory,undefined);
});
test('X02 excluded notes, preferences and history stay out of every study snapshot',()=>{
  const ws=api.pipProjection(app,api.defaults);
  const data=api.snapshot({prompt,study:api.studyProjection(ws,'notes',prompt,clock,{}).text,
    notes:api.notesForTurn(ws,'n'),memory:api.savedPreferences(ws,{},prompt),
    history:[{role:'user',text:'SYN_HISTORY_122'}]});
  assert.doesNotMatch(data.study,/SYN_|PRIVATE_CUE/);
  for (const memory of [true,false]) for(const notes of [true,false]){
    const payload=JSON.stringify(api.outbound(data,{...api.defaults,memory,notes},{provider:'gemini',model:'mock',maxOutput:100}));
    assert.equal(payload.includes('SYN_PREF_261'),memory);
    assert.equal(payload.includes('SYN_PAGE_734'),notes);
    assert.equal(payload.includes('SYN_HISTORY_122'),memory&&notes);
  }
});
test('A07 dispatch review includes only bounded user categories and strips credentials',()=>{
  const summary=api.reviewSummary({prompt,context:'Study data SYN_42',history:[],clientContext:'HIDDEN',
    key:'PRIVATE',allowedTools:['INTERNAL'],documents:[{name:'file',text:'UNIT secret=VALUE'}]});
  assert.match(summary,/SYN_42/);
  assert.match(summary,/bytes/);
  assert.doesNotMatch(summary,/HIDDEN|PRIVATE|INTERNAL|VALUE/);
});
test('A05 and X02 prior replies derived from a private source cannot be recalled by Study Tools',()=>{
  const rows=[{role:'user',text:'ordinary question'}, {role:'assistant',state:'complete',text:'PRIVATE', privateContext:true}];
  assert.deepEqual(api.recent(rows),[rows[0]]);
  assert.deepEqual(api.recent(JSON.parse(JSON.stringify(rows))),[rows[0]]);
});

test('X02 explicit page review never falls back to the whole note after unpinning',()=>{
  const ws={...app,notes:[{...app.notes[0],pdf:{pages:[{text:'KEEP'},{text:'DROP'}]}}]};
  assert.doesNotMatch(api.notesForTurn(ws,'n',undefined,[{title:'page 1',text:'KEEP'}]),/SYN_PAGE|DROP/);
  assert.match(api.notesForTurn(ws,'n',undefined,[{title:'page 1',text:'KEEP'}]),/KEEP/);
  assert.equal(api.notesForTurn(ws,'n',[{title:'Note',text:'DROP'}],[]),'');
});
