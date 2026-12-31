// From the prepared root: node --import tsx --test offline/features/context/context.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaults, groups, notesForTurn, outbound, recent, savedPreferences,
  snapshot, splitPrompt, studyProjection } from '../../../src/assistant/outbound.ts';
import { sendChat } from '../../../src/assistant/chatClient.ts';
import { requestClock } from '../../../src/assistant/workspaceContext.ts';
import { buildExcerptPrompt } from '../../../src/utils/noteSelection.ts';
import { repairInteractiveReply } from '../../../src/assistant/interactiveReply.ts';

const markers = { history:'HISTORY_Q21', study:'STUDY_Y95', notes:'NOTE_X26',
  files:'FILE_V84', memory:'MEMORY_M25' };
const never = ['DRIVE_G54', 'ACCOUNT_K48', 'VAULT_B12', 'HIDDEN_C67', 'UNRELATED_Z17', 'RECALL_D37'];
const config = { provider:'gemini', model:'synthetic', maxOutput:300,
  workspaceActions:true, allowedTools:['create_note'], toolResult:never[0], key:never[2] };
const workspace = {
  notes:[{ id:'chosen', title:'Topic', content:markers.notes, driveFileId:never[0], tags:[] },
    { id:'other', title:never[4], content:never[4], tags:[] }],
  preferences:{ pipMemory:{ general:markers.memory }, googleAccount:{ id:never[1] } },
  subjects:[], tasks:[{ id:'task-1', title:markers.study, description:never[4], status:'todo' }],
  sessions:[], goals:[], focusTimer:{running:false}, focusHistory:[], decks:[], flashcards:[],
  quizzes:[], exams:[], selectedNoteId:'chosen',
};
const file = { name:'lesson.txt', sizeBytes:12, document:{ name:'lesson.txt', kind:'text',
  mime:'text/plain', text:markers.files, driveId:never[0] } };
const data = snapshot({
  prompt:'QUESTION_S71',
  study:studyProjection(workspace, 'notes','review my tasks and notes',requestClock(),{}).text,
  notes:notesForTurn(workspace,'chosen'), files:[file],
  history:recent([
    {role:'assistant',state:'complete',text:never[5],recallLinks:[]},
    {role:'user',text:'/remember general: '+never[2]},
    {role:'assistant',state:'complete',text:markers.history,thought:never[3],uid:never[1]},
  ]),
  memory:savedPreferences(workspace,{},'explain'),
});
const wire = [];
// Use the actual Tauri transport entry. Capture serialized ChatRequest, never the key argument.
globalThis.isTauri = true;
globalThis.window = { setTimeout, clearTimeout, __TAURI_INTERNALS__:{
  transformCallback:()=>1,
  async invoke(command,args) {
    if (command === 'cancel_assistant_chat') return;
    assert.equal(command,'assistant_chat');
    assert.equal(args.key, undefined);
    wire.push(JSON.stringify(args.request));
    if (wire.length === 1) args.events.onmessage({type:'error',status:503,retryAfter:'1'});
    else args.events.onmessage({type:'done'});
  },
} };

test('all 32 category selections on serialized requests, including nested exclusions', () => {
  for (let i=0; i<32; i++) {
    const flags = Object.fromEntries(groups.map((g,j)=>[g, !!(i & (1<<j))]));
    const body = JSON.stringify(outbound(data,flags,config));
    assert(body.includes('QUESTION_S71'));
    for (const key of groups) {
      assert.equal(body.includes(markers[key]),key==='history' ? i===31 : flags[key],key);
    }
    for (const value of never) assert(!body.includes(value));
    if (!flags.study || !flags.notes || !flags.files) assert.deepEqual(JSON.parse(body).allowedTools,[]);
  }
  assert.deepEqual(outbound(data, defaults, {...config,allowedTools:[],workspaceActions:false}).allowedTools,[]);
  assert.equal(outbound(data, defaults, config).workspaceActions,true);
  assert(!data.study.includes(markers.notes) && !data.study.includes(markers.memory));
});

test('native mock receives identical 503 retry and safe read-only diagram repair', async () => {
  const flags = { ...defaults, notes:false, files:false, memory:false };
  const request = outbound(data,flags,config);
  let guards=0;
  const stream = req => sendChat(req,undefined,new AbortController().signal,{
    beforeDispatch(){ guards++; assert.equal(req.workspaceActions,false); },
  });
  const seen = [];
  for await (const e of stream(request)) seen.push(e.type);
  assert.deepEqual(seen,['retry','done']);
  await repairInteractiveReply(request, stream);
  assert.equal(wire.length,3);
  assert.equal(guards,3);
  assert.equal(wire[0],wire[1]);
  for (const body of wire) {
    assert(body.includes(markers.study));
    for (const value of [...never,markers.notes,markers.files,markers.memory,markers.history]) assert(!body.includes(value));
    assert.equal(JSON.parse(body).workspaceActions,false);
  }
});

test('note excerpt and generated source title leave the required prompt', () => {
  const text = buildExcerptPrompt({text:markers.notes,source:'Editor'},'SourceTitle',[],'Explain','raw-note-ref');
  const {prompt,excerpt} = splitPrompt(text);
  assert(excerpt.includes(markers.notes));
  assert(!excerpt.includes('raw-note-ref'));
  const request = outbound(snapshot({prompt,notes:excerpt}), {...defaults,notes:false},config);
  assert.doesNotMatch(JSON.stringify(request),/SourceTitle|NOTE_X26|raw-note-ref/);
  assert(!splitPrompt('Explain "SourceTitle"', 'SourceTitle').prompt.includes('SourceTitle'));
});

test('file labels, snapshots, previous explanations and binary exclusions',()=>{
  const pdf = {name:'paper.pdf',sizeBytes:321,document:{name:'paper.pdf',kind:'pdf',mime:'application/pdf',pdfBase64:'PDF_BYTES'}};
  const image = {name:'chart.jpg',sizeBytes:123,image:{mime:'image/jpeg',base64:'IMAGE_BYTES',detail:'standard'}};
  const snap = snapshot({prompt:'Explain',files:[pdf,image],priorPrompt:'OLD_REQUEST'});
  pdf.document.pdfBase64='MUTATED';
  assert.match(snap.files.join(' '),/paper.pdf.*application\/pdf.*321.*chart.jpg.*image\/jpeg.*123/);
  assert.doesNotMatch(snap.files.join(' '),/BYTES/);
  assert.match(JSON.stringify(outbound(snap,defaults,config)),/PDF_BYTES/);
  assert.doesNotMatch(JSON.stringify(outbound(snap,{...defaults,files:false},config)),/BYTES|paper.pdf|chart.jpg|OLD_REQUEST|MUTATED/);
});

test('redacted material and disabled memory stay out of preview and transport',()=>{
  const snap = snapshot({prompt:'Question apiKey='+never[2]+' <think>'+never[3]+'</think>',
    notes:'https://drive.google.com/file/d/'+never[0],study:'uid: '+never[1]});
  for (const value of never) assert(!JSON.stringify(snap).includes(value));
  assert.equal(savedPreferences({...workspace,preferences:{...workspace.preferences,pipMemoryEnabled:false}}, {}, 'test'),'');
});

test('controller enforces explicit offline context review, tool validation and native transport', () => {
  for (const prefix of ['', '.studyflow-preview/']) {
    const controller = readFileSync(prefix+'src/assistant/AssistantContext.tsx', 'utf8');
    const turn = controller.slice(
      controller.indexOf('  async function runSend('),
      controller.indexOf('  function dismissFailedAttempt('),
    );
    if (prefix) assert.match(turn, /if \(editionCaps\.pipContextReview\)/);
    assert.doesNotMatch(controller, /confirmBeforeSend|confirmOnline|reviewSummary/);
    assert.doesNotMatch(turn, /await review\(/);
    assert.match(turn, /outbound\(reviewedSnap,\s*accepted/);
    assert.match(turn, /allowWorkspaceActions\(/);
    assert.match(turn, /validToolArguments\(/);
    assert.match(turn, /normalizeReviewEdits\(/);
  }
  const native = readFileSync('src-tauri/assistant/src/lib.rs', 'utf8');
  assert.doesNotMatch(native, /functionResponse/);
  assert.match(native, /\.json\(&body\)/);
});
