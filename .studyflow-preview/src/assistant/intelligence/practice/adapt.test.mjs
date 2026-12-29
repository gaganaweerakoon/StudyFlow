import assert from 'node:assert/strict';
import test from 'node:test';
import { defined, originalR7 } from './textbook.mjs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)), contents: `
    export { createTutor } from './adapt';
    export { tutorReply } from './chat';
    export { startTurn } from '../controller';
    export { previewRecovery } from '../recovery';
    export { previewBatch, commitBatch } from '../actions/batch';
    export { compare } from '../../scheduling/schedule';
    export { snapshotWriter } from '../../../desktop/storage';
  ` },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const {createTutor, tutorReply, startTurn, previewRecovery, previewBatch, commitBatch, compare, snapshotWriter} =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const q = (value, unit='mol/L/s')=>({value,unit,confirmed:true});
const problem={equation:'2A → 3B',equationConfirmed:true,fixedVolume:true,initial:q('0.80','mol/L'),final:q('0.20','mol/L'),elapsed:q('4','s')};
const fresh={...problem,initial:q('0.90','mol/L'),final:q('0.30','mol/L'),elapsed:q('6','s')};
const pair=(loss,key)=>({disappearance:q(loss),normalized:q(key)});
const sourceText='2A → 3B at fixed volume. [A] falls from 0.80 to 0.20 mol/L in 4 s.';
const ref={profile:'demo',id:'lab',revision:'r2',pageIndex:3,printedLabel:'3',extraction:'["pdf","v1",null,null]',
  start:0,end:new TextEncoder().encode(sourceText).length,origin:'pin'};
function scenario(passage=sourceText,pin=ref){
 let revision=0,ledger;
 function change(change){
   ledger=previewRecovery(ledger,{profile:'demo',expectedRevision:revision,operation:'op-'+revision,change}).next;
   revision++;
 }
 function record(id,submission,options={}){
   change({kind:'record',key:null,attempt:{id,subject:'chem',assisted:false,parents:[],places:null,problem,submission,...options}});
 }
 const tutor=createTutor();
 let reads=0,active=true;
 function host({prompt='Review rates',temporary=false,subject='chem',deck=true,now=1}={}){
   const scope={profile:'demo',workspaceRevision:String(revision),turn:'t'+revision,epoch:1,transport:'local',
     retention:temporary?'temporary':'normal',expiresAt:now+100};
   const turn=startTurn({scope:()=>({...scope,workspaceRevision:String(revision)}),signal:new AbortController().signal,
     now:()=>now,permittedSources:()=>({study:true,notes:active,memory:false,files:false,history:true}),
     current:()=>({prompt,language:'en',mode:'source',selection:{preferences:[],documents:active?[pin]:[],
       live:['chem','topic','deck'].map(id=>({id,profile:'demo',subject:'chem',revision:String(revision)}))}}),
     page:()=>active?passage:undefined,reviewed:()=>false});
   return {turn,subject,topic:'topic',read:()=>active?{ref:pin,text:passage}:undefined,
     practice:()=>{reads++;return ledger},decks:()=>deck?[{id:'deck',subjectId:'chem',syllabusLinks:{topicIds:['topic']}}]:[]};
 }
 return {host,record,change,tutor,reads:()=>reads,exclude:()=>{active=false},
   reboot:()=>{ledger=JSON.parse(JSON.stringify(ledger));return createTutor()}};
}
test('D07 only independent undisputed misses on one criterion form a repeated pattern',()=>{
 const s=scenario();const read=()=>s.tutor.read(s.host(),{kind:'coach'});
 s.record('hint',pair('0.15','0.15'),{assisted:true});
 s.record('child',pair('0.15','0.15'),{parents:['hint']});
 assert.equal(read().suggestion,null);
 s.record('one',pair('0.15','0.15'));
 assert.equal(read().suggestion.kind,'retry');
 assert.equal(read().suggestion.count,1);
 s.record('two',pair('0.10','0.10'),{problem:fresh});
 const repeated=read().suggestion;
 assert.equal(repeated.kind,'recurring');
 assert.equal(repeated.count,2);
 assert.equal(repeated.criterion,'normalized');
 assert.equal(repeated.attempt,'two');
 assert.ok(repeated.practiceRevision);
 s.tutor.dismiss(repeated);
 assert.equal(read().suggestion,null);
 s.change({kind:'challenge',id:'one'});
 assert.equal(read().suggestion.kind,'retry');
});
test('D07 one error on each of two criteria is not a recurring weakness',()=>{
 const s=scenario();
 s.record('one',pair('0.15','0.15'));
 s.record('two',pair('0.05','0.05'),{problem:fresh});
 const out=s.tutor.read(s.host(),{kind:'coach'});
 assert.equal(out.suggestion.kind,'retry');
 assert.equal(out.suggestion.count,1);
});
test('D08 unsupported essay and revoked drafts never leak an excerpt',()=>{
 const s=scenario(), host=s.host();
 assert.equal(s.tutor.read(host,{kind:'essay'}).kind,'hold');
 const request={kind:'cards',deckId:'deck',count:2};
 assert.equal(s.tutor.read(s.host({deck:false}),request).kind,'clarify');
 const draft=s.tutor.read(host,request);
 assert.equal(draft.cards.length,2);
 assert.deepEqual(draft.ref,ref);
 assert.ok(s.tutor.valid(host,draft));
 s.exclude();
 assert.equal(s.tutor.valid(host,draft),false);
 const out=s.tutor.read(s.host(),request);
 assert.equal(out.kind,'hold');
 assert.doesNotMatch(JSON.stringify(out),/fixed volume|0\.80|0\.20/);
});
test('X07 offline hint then two inert cards and optional review, no hinted mastery',()=>{
 const s=scenario();s.record('hint',pair('0.15','0.075'),{assisted:true});
 const h=s.host(), ask=req=>s.tutor.read(h,req);
 assert.equal(ask({kind:'hint'}).kind,'hint');
 assert.equal(ask({kind:'coach'}).suggestion,null);
 const draft=ask({kind:'cards',deckId:'deck',count:2});
 assert.equal(draft.cards.length,2);
 const plan=ask({kind:'time',minutes:15});
 assert.equal(plan.work.minutes,15);
 assert.equal(plan.work.kind,'review');
 assert.equal(plan.work.available,true);
 assert.equal(plan.work.evidence,undefined);
 assert.equal(h.turn.scope.transport,'local');
});
test('X08 erasure and restart invalidate stale review and retain only the eligible miss',()=>{
 const s=scenario();
 s.record('one',pair('0.15','0.15'));
 s.record('two',pair('0.10','0.10'),{problem:fresh});
 const host=s.host(),old=s.tutor.read(host,{kind:'time',minutes:15});
 assert.equal(old.work.evidence,'two');
 s.change({kind:'erase',id:'two'});
 const next=s.reboot();
 assert.equal(next.valid(s.host(),old),false);
 const now=next.read(s.host(),{kind:'coach'});
 assert.equal(now.suggestion.attempt,'one');
 assert.equal(now.suggestion.count,1);
});
test('temporary chat and a mismatched subject do not read saved practice',()=>{
 const s=scenario();
 for(const h of [s.host({temporary:true}),s.host({subject:'physics'})]){
   assert.equal(s.tutor.read(h,{kind:'coach'}).kind,'hold');
   assert.equal(s.tutor.read(h,{kind:'cards',deckId:'deck',count:2}).kind,'hold');
 }
 assert.equal(s.reads(),0);
});

test('mixed practice histories preserve consecutive independent evidence across reloads',()=>{
 const combinations=['hit','loss','norm','assisted','held','other'];
 let count=0;
 for(const first of combinations)for(const second of combinations)for(const last of combinations){
   const s=scenario();let criterion=null,misses=0;
   [first,second,last].forEach((kind,index)=>{
     const answers=kind==='hit'?pair('0.15','0.075'):kind==='loss'?pair('0.07','0.075'):pair('0.15','0.15');
     if(kind==='held')answers.normalized.confirmed=false;
     s.record(String(index),answers,{assisted:kind==='assisted',subject:kind==='other'?'biology':'chem'});
     if(kind==='hit'){criterion=null;misses=0}
     if(kind==='loss'||kind==='norm'){
       const next=kind==='loss'?'disappearance':'normalized';
       misses=next===criterion?misses+1:1;criterion=next;
     }
   });
   const read=s.reboot().read(s.host(),{kind:'coach'});
   if(misses){
     assert.equal(read.suggestion.criterion,criterion);
     assert.equal(read.suggestion.count,misses);
     assert.equal(read.suggestion.kind,misses>1?'recurring':'retry');
   }else assert.equal(read.suggestion,null);
   count++;
 }
 assert.equal(count,216);
});
test('a held key correction recomputes eligibility, replaces the old explanation and revokes drafts',()=>{
 const s=scenario();s.record('one',pair('0.15','0.15'));
 s.change({kind:'record',key:pair('0.15','0.15'),attempt:{id:'valid',subject:'chem',assisted:false,parents:[],places:null,problem,submission:pair('0.15','0.075')}});
 s.change({kind:'challenge',id:'valid'});
 const before=s.tutor.read(s.host(),{kind:'time',minutes:15});
 assert.equal(before.work.evidence,'one');
 s.change({kind:'correct',id:'valid',key:pair('0.15','0.075')});
 const next=s.reboot();
 assert.equal(next.valid(s.host(),before),false);
 const after=next.read(s.host(),{kind:'coach'});
 assert.equal(after.suggestion,null);
 assert.equal(after.independent,2);
 assert.equal(after.last,'valid');
});


function labWorkspace() {
 return {subjects:[{id:'chem',name:'Chemistry',chapters:[{id:'chapter',topics:[{id:'topic',title:'Rates'}]}]}],
   decks:[{id:'deck',title:'Lab',subjectId:'chem',syllabusLinks:{topicIds:['topic']}}],flashcards:[],sessions:[{id:'finished'}]};
}
test('D08 and X07 source-bound cards through B2 preview and selected review',async()=>{
 const s=scenario();
 const host={turn:s.host().turn,workspace:()=>'desk',now:()=>1};
 const data=labWorkspace();
 const rows=s.tutor.read({...s.host(),turn:host.turn},{kind:'cards',count:2,deckId:'deck'}).cards;
 const input={operation:'deck-update',profile:'demo',workspace:'desk',subject:'chem',expectedRevision:0,expiresAt:75,rows,selected:rows.map(r=>r.id)};
 const p=previewBatch(data,input,host);
 assert.equal(JSON.parse(p.diff).changes.length,2);
 assert.equal(data.flashcards.length,0);
 assert.throws(()=>previewBatch({...data,decks:[]},input,host));
 const partial=previewBatch(data,{...input,selected:[rows[1].id]},host);
 assert.equal(JSON.parse(partial.diff).changes.length,1);
 const grant=host.turn.approve(p,75);
 s.exclude();
 assert.throws(()=>previewBatch(data,input,host));
 let writes=0;
 const writer=snapshotWriter('workspace',0,{async load(){return {revision:0,data}},async save(){writes++;return 1}});
 await assert.rejects(commitBatch(writer,input,host,grant,()=>true));
 assert.equal(writes,0);
 assert.deepEqual(data.sessions,[{id:'finished'}]);
});


test('X07 and X08: planner independently filters disputed, disabled or completed reviews',()=>{
  const s=scenario();s.record('miss',pair('0.15','0.15'));
  const h=s.host();
  const request=s.tutor.read(h,{kind:'time',minutes:15});
  const work=request.work;
  const calendar={now:"2027-01-05T08:00:00+05:30",zone:"Asia/Colombo",horizon:"2027-01-05",revision:"7",
    windows:[{date:"2027-01-05",start:510,end:540}],fixed:[],caps:{subjects:2,classDay:1,otherDay:2},work:[work]};
  const first=compare(calendar).earliest;
  assert.equal(first.minutes,15);
  assert.equal(first.verifiedMinutesAdded,0);
  assert.equal(compare({...calendar,disputed:[work.evidence]}).earliest.minutes,0);
  assert.equal(compare({...calendar,noPractice:true}).earliest.minutes,0);
  assert.equal(compare({...calendar,history:[{id:work.id}]}).earliest.minutes,0);
  s.change({kind:'erase',id:'miss'});
  assert.equal(s.tutor.valid(s.host(),request),false);
});


test('the checked prompt alone controls the mode and preserves assistance',()=>{
  const s=scenario();
  const ask=(prompt,extra={})=>tutorReply(s.tutor,{...s.host({prompt}),...extra});
  for(const prompt of ['Hint please','ඉඟියක් දෙන්න','Hint ekak denna']){
    const hint=ask(prompt);
    assert.equal(hint.kind,'hint');
    assert.doesNotMatch(JSON.stringify(hint),/0\.075|0\.15/);
  }
  const submission=pair('0.15','0.075');
  assert.equal(ask('Check both rates',{submission}).assisted,true);
  assert.equal(ask('Another question').kind,'fresh');
  const independent=ask('Check these rates',{fresh:true,submission:pair('0.10','0.05')});
  assert.equal(independent.assisted,false);
  assert.equal(independent.score,2);
  assert.equal(ask('Grade my essay').kind,'hold');
  assert.equal(ask('Quote the selected page').text,sourceText);
  assert.equal(ask('Show worked example').kind,'worked');
  assert.equal(ask('Check these rates').kind,'hold');
  assert.equal(ask('Challenge the key').kind,'challenge');
  assert.equal(ask('Check my rates',{submission}).kind,'hold');
  assert.equal(ask('Show practice history').kind,'hold');
  assert.equal(ask('What is due Monday?'),undefined);
});
test('changed source during the second read suppresses a result, and copied or mutated drafts expire',()=>{
  const s=scenario();
  const request={kind:'cards',count:2,deckId:'deck'};
  const host=s.host();
  const draft=s.tutor.read(host,request);
  assert.equal(s.tutor.valid(host,{...draft}),false);
  draft.cards[1].change.back='stale';
  assert.equal(s.tutor.valid(host,draft),false);
  const next=s.tutor.read(host,request);
  s.tutor.clear();
  assert.equal(s.tutor.valid(host,next),false);
  let count=0;
  const stale=s.tutor.read({...host,read:()=>++count===1?host.read():undefined},request);
  assert.equal(stale.kind,'hold');
  assert.equal(stale.cards,undefined);
});


test('X07 two cards and 25 minutes remain inert until exact partial review through B2',async()=>{
  const s=scenario();
  const now=Date.parse('2027-01-05T08:00:00+05:30');
  const host=s.host({now,prompt:'Draft two cards and a 25-minute practice review'});
  const draft=tutorReply(s.tutor,host);
  assert.equal(draft.cards.length,2);
  assert.equal(draft.work.minutes,25);
  const calendar={now:new Date(now).toISOString(),zone:'Asia/Colombo',horizon:'2027-01-05',revision:'0',
    windows:[{date:'2027-01-05',start:540,end:600}],fixed:[],caps:{subjects:2,classDay:1,otherDay:2},work:[draft.work]};
  const [block]=compare(calendar).earliest.blocks;
  assert.equal(block.end-block.start,25);
  const bHost={turn:host.turn,workspace:()=>'desk',now:()=>now,zone:()=>calendar.zone,
    calendar:blocks=>blocks.length===1 && blocks[0].start===block.start && blocks[0].end===block.end};
  const rows=[...draft.cards,{id:'review',requires:[],change:{kind:'block',title:'Rate practice',date:block.date,
    zone:calendar.zone,start:block.start,end:block.end}}];
  const input={operation:'review-set',profile:'demo',workspace:'desk',subject:'chem',expectedRevision:0,
    expiresAt:now+80,rows,selected:['rate-card-1','review']};
  let disk={revision:0,data:labWorkspace()},writes=0;
  const writer=snapshotWriter('workspace',0,{async load(){return structuredClone(disk)},
    async save(_,revision,data){writes++;disk={revision:revision+1,data:structuredClone(data)};return disk.revision}});
  assert.ok(s.tutor.valid(host,draft));
  const proposal=previewBatch(disk.data,input,bHost);
  assert.deepEqual(JSON.parse(proposal.diff).changes.map(c=>c.id),input.selected);
  assert.equal(writes,0);
  const token=host.turn.approve(proposal,proposal.expiresAt);
  const result=await commitBatch(writer,input,bHost,token,()=>s.tutor.valid(host,draft));
  assert.equal(result.kind,'committed');
  assert.equal(writes,1);
  assert.equal(disk.data.flashcards.length,1);
  assert.equal(disk.data.flashcards[0].front,draft.cards[1].change.front);
  assert.equal(disk.data.sessions.length,2);
  assert.equal(disk.data.sessions.find(s=>s.id===result.receipt.batch.items.find(row=>row.row==='review').itemId).durationHours,25/60);
  assert.deepEqual(disk.data.sessions.find(s=>s.id==='finished'),{id:'finished'});
});

test('cancelling a card request retires the pending draft without reading practice or losing assistance',()=>{
  const s=scenario();
  const host=s.host({prompt:'Draft 2 cards'});
  const draft=tutorReply(s.tutor,host);
  assert.ok(s.tutor.valid(host,draft));
  tutorReply(s.tutor,s.host({prompt:'Hint please'}));
  const reads=s.reads();
  for(const prompt of ['Cancel the 2 cards','Do not make two cards','Please stop drafting 1 flashcard']){
    const out=tutorReply(s.tutor,s.host({prompt}));
    assert.equal(out.kind,'hold',prompt);
    assert.equal(out.cards,undefined);
  }
  assert.equal(s.reads(),reads);
  assert.equal(s.tutor.valid(host,draft),false);
  assert.equal(tutorReply(s.tutor,{...s.host({prompt:'Check both rates'}),submission:pair('0.15','0.075')}).assisted,true);
});

for(const prompt of ['Quote the 2 cards on this page','Please quote the selected page on mol/L/s',
  'Source only: show the worked example','Quote the hint and challenge the key']){
  test('only the current passage is returned for '+prompt,()=>{
    const s=scenario();
    const out=tutorReply(s.tutor,{...s.host({prompt}),submission:pair('0.15','0.075')});
    assert.deepEqual(out,{kind:'quote',ref,text:sourceText});
    assert.equal(s.reads(),0);
    s.exclude();
    assert.equal(tutorReply(s.tutor,s.host({prompt})).kind,'hold');
  });
}

test('compound practice duration is kept in full',()=>{
  const s=scenario();
  const ask=prompt=>tutorReply(s.tutor,s.host({prompt}));
  assert.equal(ask('Practice for 1 hour 10 minutes').work.minutes,70);
  assert.equal(ask('Draft 1 card and a 2-minute review').cards.length,1);
  assert.equal(ask('Draft 2 cards and practice for 1 hour and 10 minutes').work.minutes,70);
  assert.equal(ask('Draft two cards from the selected page').cards.length,2);
  assert.equal(ask('cards dekak hadanna').cards.length,2);
  assert.equal(ask('කාඩ්පත් දෙකක් හදන්න').cards.length,2);
});

test('page labels, ranges, negatives and unsupported counts are never silently used as draft quantities',()=>{
  const s=scenario();
  for(const prompt of ['Draft cards from page 2','Draft cards and schedule 2 minutes','Draft 1 or 2 cards',
    'Make 1–2 cards','Draft 3 cards on page 1','Draft 1.2 cards','Make -2 cards','Practice for 1.5 hours 10 minutes',
    'Practice for 10 to 20 minutes','Practice for -5 minutes','Practice for 1 hour or 10 minutes',
    'Practice for 2 hours 10 minutes','Draft two cards and a 5.5-minute review']){
    assert.equal(tutorReply(s.tutor,s.host({prompt}))?.kind,'hold',prompt);
  }
  assert.equal(s.reads(),0);
});

test('D03/D04 bare r7 rate questions stay local and never grade an unconfirmed number',()=>{
  const s=scenario(originalR7,{...ref,revision:'r7',end:231});
  const ask=prompt=>tutorReply(s.tutor,s.host({prompt}));
  for (const prompt of ['Is 0.15 the rate?', 'ප්‍රතික්‍රියා ශීඝ්‍රතාව 0.15 ද?', 'Rate eka 0.15 neda?',
    'Is 0.37 the reaction rate?']) {
    const reply=ask(prompt);
    assert.equal(reply?.kind,'hold',prompt);
    assert.match(reply.text,/units|ඒකක/i);
    assert.doesNotMatch(reply.text,/0\.075|0\.15/);
    assert.equal(reply.score,undefined);
    assert.deepEqual(tutorReply(s.tutor,{...s.host({prompt}),submission:pair('0.15','0.075')}),reply);
  }
  assert.equal(ask('Is 0.15 the rate? Hint only').kind,'hint');
  assert.equal(ask('ප්‍රතික්‍රියා ශීඝ්‍රතාව 0.15 ද? සම්පූර්ණ පිළිතුර දෙන්න').kind,'worked');
  assert.equal(ask('Is 0.15 the exchange rate?'),undefined);
  assert.equal(s.reads(),0);
});

test('X07 full textbook page remains attributable through quote, hint and mixed draft',()=>{
  const pin={...ref,revision:'r7',end:231};
  const s=scenario(defined,pin);
  const ask=prompt=>tutorReply(s.tutor,s.host({prompt}));
  assert.deepEqual(ask('Quote printed page 3'),{kind:'quote',ref:pin,text:defined});
  assert.equal(ask('Hint please').kind,'hint');
  assert.equal(ask('Draft two cards from printed page 4').kind,'hold');
  const host=s.host({prompt:'Draft two cards and a 25-minute review'});
  const draft=tutorReply(s.tutor,host);
  assert.equal(draft.kind,'cards');
  assert.deepEqual(draft.ref,pin);
  assert.equal(draft.cards.length,2);
  assert.equal(draft.work.minutes,25);
  assert.ok(s.tutor.valid(host,draft));
  s.exclude();
  assert.equal(s.tutor.valid(host,draft),false);
});

test('chat and Study Tools share assistance only for this exact passage and exercise',()=>{
  const s=scenario();
  const ask=prompt=>tutorReply(s.tutor,s.host({prompt}));
  ask('Hint please');
  const a=s.tutor.assistance;
  assert.ok(a.wasAssisted(ref,false));
  assert.equal(a.wasAssisted({...ref,revision:'r3'},false),false);
  assert.equal(a.wasAssisted(ref,true),false);
  a.markAssisted(ref,true);
  const checked=tutorReply(s.tutor,{...s.host({prompt:'Check both rates'}),fresh:true,submission:pair('0.10','0.05')});
  assert.equal(checked.assisted,true);
  s.tutor.clear();
  assert.equal(a.wasAssisted(ref,true),false);
});

test('read-only intent keeps quoted quantities out of drafts and grading',()=>{
  const s=scenario();
  for(const prompt of ['Show the 2 cards on this page', 'Read the selected page on mol/L/s',
    'What does printed page 3 say about reaction rate in mmol/L/s?']){
    assert.equal(tutorReply(s.tutor,s.host({prompt})).kind,'quote',prompt);
  }
  for(const prompt of ['Check my deadlines','Check my next appointment','Review my homework']){
    assert.equal(tutorReply(s.tutor,s.host({prompt})),undefined,prompt);
  }
  assert.equal(s.reads(),0);
});

test('quote validation detects a reused reader object changed in place',()=>{
  const s=scenario(), host=s.host({prompt:'Quote the selected page'});
  const page=host.read();
  let reads=0;
  const result=tutorReply(s.tutor,{...host,read:()=>{
    if(++reads===2) page.text=page.text.replace('0.80','0.90');
    return page;
  }});
  assert.equal(result.kind,'hold');
  assert.doesNotMatch(result.text,/0\.90/);
});
