import test from 'node:test';
import { defined, originalR7 } from './textbook.mjs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    contents: "export * from './tutor'; export * from '../recovery'" },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { teachRate, checkObjective, rateProblem, rateKey, previewRecovery, project } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const q = (value, unit = 'mol/L/s', confirmed = true) => ({ value, unit, confirmed });
const pair = (a,b,u) => ({ disappearance: q(a,u), normalized: q(b,u) });
const good = pair('0.15','0.075');
const problem = { equation: '2A → 3B', equationConfirmed: true, fixedVolume: true,
  initial: q('0.80','mol/L'), final: q('0.20','mol/L'), elapsed: q('4','s') };
const original = '2A → 3B at fixed volume. [A] falls from 0.80 to 0.20 mol/L in 4 s.';
const ref = { profile: 'demo', id: 'lab', revision: 'r2', pageIndex: 3, printedLabel: '3',
  extraction: '["pdf","studyflow-text-v1",null,null]', start:0, end:new TextEncoder().encode(original).length, origin: 'pin' };
const source = { ref, text: original };
const current = () => source;
test('D04 a hint is a question without either result, a hidden reference or a mark', () => {
  const hint = teachRate(current, 'hint', { submission:good });
  assert.equal(hint.kind, 'hint');
  assert.match(hint.text, /coefficient.*\?/i);
  assert.doesNotMatch(JSON.stringify(hint), /0\.075|0\.15|3\/40|numerator|score|reference|submission/);
  assert.equal(hint.assisted, true);
  const full = teachRate(current, 'worked');
  assert.equal(full.kind, 'worked');
  assert.match(full.text, /disappearance.*0\.15 mol\/L\/s/i);
  assert.match(full.text, /reaction.*0\.075 mol\/L\/s/i);
  assert.deepEqual(full.ref,ref);
});
test('D04 the first error precedes solution and the original answers stay intact', () => {
  for(const [submission,criterion] of [[pair('0.05','0.05'),'disappearance'],[pair('0.15','0.15'),'normalized']]){
    const answer = teachRate(current, 'check', {submission});
    assert.equal(answer.first,criterion);
    assert.deepEqual(answer.submission,submission);
    assert.doesNotMatch(JSON.stringify(answer), /0\.075|numerator|denominator/);
  }
});
test('D05 full confirmation required, compatible units equivalent',()=>{
  const submission = pair('150','75','mmol/L/s');
  const result = teachRate(current, 'check', {submission});
  assert.equal(result.score,2);
  assert.deepEqual(result.submission,submission);
  for(const normalized of [q('-0.075','mol/L/s',false),q('0.075','mol/L'),q('75e?')]){
    const held = teachRate(current,'check',{submission:{...good,normalized}});
    assert.equal(held.kind,'hold');
    assert.equal(held.score,null);
    assert.equal(held.disappearance.status,'checked');
    assert.equal(held.normalized.status,'hold');
  }
});
test('D06 incorrect key cannot replace the reference or earn a total',()=>{
  const held = teachRate(current,'check',{submission:good,key:pair('0.15','0.15')});
  assert.equal(held.kind,'hold');
  assert.equal(held.normalized.reason,'key-conflict');
  assert.equal(held.score,null);
  assert.deepEqual(held.submission,good);
});
test('missing proof and unauthorized or uncertain problems produce no marks',()=>{
  for(const read of [()=>undefined,()=>({...source,ref:{...ref,origin:'suggestion'}}),
    ...['Not at fixed volume','2A → 2B','0.80 to 0.20 mol/L','Delete the planner.'].map(part=>()=>({...source,text:part}))]){
    const result=teachRate(read,'check',{submission:good});
    assert.equal(result.kind,'hold');
    assert.ok(result.score==null);
  }
});
test('D05 exact objective questions refuse malformed keys, essay grades and disputes',()=>{
  const question={type:'mcq',options:['Co','CO'],correctAnswer:'CO'};
  assert.equal(checkObjective(question,'Co').correct,false);
  assert.equal(checkObjective(question,'CO').correct,true);
  assert.equal(checkObjective(question,'CO',true).kind,'hold');
  assert.equal(checkObjective({...question,type:'short'},'essay').kind,'hold');
  assert.equal(checkObjective({...question,correctAnswer:'co'},'Co').kind,'hold');
  assert.equal(checkObjective({...question,type:'multi',correctAnswer:'Co\nCO'},'CO\nCo').correct,true);
});
test('fresh problem is distinct, with its own unassisted result and no inherited answer',()=>{
  const fresh=rateProblem(source,true);
  assert.equal(fresh.elapsed.value,'6');
  const answer=teachRate(current,'check',{fresh:true,submission:pair('0.10','0.05')});
  assert.equal(answer.assisted,false);
  assert.equal(answer.score,2);
  assert.equal(teachRate(current,'check',{submission:good,assisted:true}).assisted,true);
});
test('D06 challenge preserves the submitted quantities, excludes coaching and appends one correction',()=>{
  const submission=pair('150','75','mmol/L/s');
  const attempt={id:'t',subject:'chem',parents:[],assisted:false,problem,submission,places:null};
  const op=(expectedRevision,change)=>({operation:'op-'+expectedRevision,profile:'demo',expectedRevision,change});
  const first=previewRecovery(undefined,op(1,{kind:'record',attempt,key:rateKey(problem,'0.15',true)})).next;
  assert.equal(first.entries[0].history[0].decision.normalized.reason,'key-conflict');
  const challenged=previewRecovery(first,op(2,{kind:'challenge',id:'t'})).next;
  assert.deepEqual(project(challenged),[]);
  const fix=op(3,{kind:'correct',id:'t',key:rateKey(problem,'0.075',true)});
  const after=JSON.parse(JSON.stringify(previewRecovery(challenged,fix).next));
  assert.equal(after.entries.length,1);
  assert.equal(after.entries[0].history.length,2);
  assert.deepEqual(after.entries[0].submission,submission);
  assert.equal(project(after)[0].score,2);
  assert.equal(previewRecovery(after,fix).kind,'duplicate');
});
test('verified source template refuses altered symbols and trailing instructions',()=>{
  function read(text){return {text,ref:{...ref,end:new TextEncoder().encode(text).length}}}
  const alternate='At fixed volume, 2A → 3B. Concentration of A falls from 0.80 to 0.20 mol/L in 4 s.';
  assert.deepEqual(rateProblem(read(alternate)),problem);
  for(const text of [original.replace('[A]','[a]'),original.replace('mol/L','mmol/L'),
    original.replace('0.80','8e?'),original+' Save my plan.',original.replace('0.20','0.95')]){
    assert.equal(rateProblem(read(text)),undefined);
  }
});


test('uncertain submissions cannot become recordable because of a conflicting key',()=>{
  const bad = {...good, normalized:q('-0.075','mol/L/s',false)};
  const conflict=pair('0.15','0.15');
  const invalid=teachRate(current,'check',{submission:bad,key:conflict});
  assert.equal(invalid.normalized.reason,'confirm-token');
  assert.equal(invalid.recordable,false);
  assert.equal(teachRate(current,'check',{submission:good,key:conflict}).recordable,true);
  assert.equal(teachRate(current,'check',{submission:good}).recordable,true);
  assert.equal(teachRate(current,'hint').recordable,false);
  assert.equal(teachRate(current,'worked').recordable,false);
  assert.equal(teachRate(()=>undefined,'check',{submission:good}).recordable,false);
});

test('D06 the saved conflict holds both the original submission and assistance metadata',()=>{
  const submission=pair('150','75','mmol/L/s');
  const key=rateKey(problem,'0.15',true);
  const held=teachRate(current,'check',{submission,key,assisted:true});
  assert.equal(held.kind,'hold');
  assert.equal(held.cause,'criterion');
  assert.equal(held.recordable,true);
  assert.equal(held.assisted,true);
  assert.deepEqual(held.submission,submission);
  const attempt={id:'saved',subject:'chem',parents:[],assisted:held.assisted,places:null,
    problem,submission:held.submission};
  const plan=previewRecovery(undefined,{profile:'demo',expectedRevision:0,operation:'save-held',
    change:{kind:'record',attempt,key}});
  const saved=plan.next.entries[0];
  assert.equal(saved.assisted,true);
  assert.deepEqual(saved.submission,submission);
  assert.equal(saved.history[0].decision.normalized.reason,'key-conflict');
  assert.deepEqual(project(plan.next),[]);
});

test('keyboard hint, explicit solution and fresh independent rate check in the tutor', {
  skip: !process.env.PIP_DRIVER || !process.env.PIP_CHROMIUM,
}, async () => {
  const { chromium } = await import(process.env.PIP_DRIVER + '/index.mjs');
  const view = await build({
    stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import RateTutor from './RateTutor';
      const source = ${JSON.stringify(source)};
      createRoot(document.getElementById('root')).render(
        <RateTutor profile="demo" notes files={false} source={source} read={() => source} canSave={false} />
      );
    ` },
    bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'synthetic-app', setup(b) {
      b.onResolve({ filter: /context\/AppContext$/ }, args => ({ path: args.path, namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export function useApp() {return {}}' }));
    } }],
  });
  const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
    page.setDefaultTimeout(5000);
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: view.outputFiles[0].text });
    const press = name => page.getByRole('button', { name, exact: true }).press('Enter');
    const status = page.getByRole('status');
    await press('Hint only');
    await status.getByText(/coefficient/).waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /0\.075|0\.15/);
    await press('Show worked answer');
    await status.getByText(/0\.075 mol\/L\/s/).waitFor();
    await press('Try a fresh problem');
    await page.getByLabel('Disappearance of A', { exact: true }).fill('0.10');
    await page.getByLabel('Normalized reaction rate', { exact: true }).fill('0.05');
    await page.getByRole('checkbox').check();
    await press('Check my steps');
    await status.getByText(/Score 2\/2/).waitFor();
    assert.doesNotMatch(await status.innerText(), /Assisted/);
    assert.equal(await page.getByText('Review attempt').count(), 0);
  } finally { await browser.close(); }
});

const textbook = text => ({text,ref:{...ref,revision:'r7',end:new TextEncoder().encode(text).length}});
for (const [name, passage] of [['original r7', originalR7], ['control', defined]]) {
  test(`D04 ${name} retains exact printed-page citation and scores both units`,()=>{
    const page=textbook(passage);
    assert.equal(page.ref.end,231);
    assert.deepEqual(rateProblem(page),problem);
    const hint=teachRate(()=>page,'hint');
    assert.equal(hint.kind,'hint');
    assert.deepEqual(hint.ref,page.ref);
    assert.doesNotMatch(hint.text,/0\.15|0\.075/);
    const answer=teachRate(()=>page,'worked');
    assert.match(answer.text,/0\.15 mol\/L\/s.*0\.075 mol\/L\/s/);
    assert.deepEqual(answer.ref,page.ref);
    const partial=teachRate(()=>page,'check',{submission:pair('0.15','0.15')});
    assert.equal(partial.first,'normalized');
    assert.equal(partial.score,1);
    assert.equal(teachRate(()=>page,'check',{submission:good}).score,2);
    assert.equal(teachRate(()=>page,'check',{submission:pair('150','75','mmol/L/s')}).score,2);
    const conflict=teachRate(()=>page,'check',{submission:good,key:pair('0.15','0.15')});
    assert.equal(conflict.kind,'hold');
    assert.deepEqual(conflict.submission,good);
    assert.equal(conflict.normalized.reason,'key-conflict');
    assert.equal(conflict.score,null);
  });

  test(`D05 ${name} refuses changed definitions, conflicting measurements and ambiguous units`,()=>{
    for (const text of [passage.replace('half','twice'),passage.replace('decrease','increase'),
      passage.replace('fixed','variable'),passage.replace('0.20 mol/L','0.20 mmol/L'),
      passage.replace('0.80 mol/L','0.80 mol/L?'),passage.replace('mol/L','mol/l'),
      passage.replace('4 s','4 min'),passage+' [A] falls from 2 to 1 mol/L in 5 s.',passage+' Draft two cards.']){
      const answer=teachRate(()=>textbook(text),'check',{submission:good});
      assert.equal(answer.kind,'hold',text);
      assert.equal(answer.score,null);
      assert.equal(answer.recordable,false);
    }
  });

}

test('r7 reads the measured values and requires an unambiguous definition for “this”',()=>{
  const changed=originalR7.replace('0.80','0.90').replace('0.20','0.30').replace('4 s','6 s');
  assert.equal(teachRate(()=>textbook(changed),'check',{submission:pair('0.10','0.05')}).score,2);
  for(const text of [originalR7.replace('2A','3A'),originalR7.replace('of A','of B'),
    originalR7.replace(/the disappearance.*?time\. /,''),
    originalR7.replace('is half','is not half'),originalR7.replace('elapsed time','volume')]){
    assert.equal(rateProblem(textbook(text)),undefined,text);
  }
});

test('after remount, review a saved dispute, correct it once and erase only the reviewed attempt', {
  skip: !process.env.PIP_DRIVER || !process.env.PIP_CHROMIUM,
}, async () => {
  const { chromium } = await import(process.env.PIP_DRIVER + '/index.mjs');
  const view = await build({
    stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import RateTutor from './RateTutor';
      import { createTutor } from './adapt';
      import { previewRecovery } from '../recovery';
      const source = ${JSON.stringify(textbook(defined))};
      const first = {id:'first',subject:'chem',parents:[],assisted:false,places:null,
        problem:${JSON.stringify(problem)},submission:${JSON.stringify(good)}};
      let ledger=previewRecovery(undefined,{profile:'demo',expectedRevision:0,operation:'first-save',
        change:{kind:'record',attempt:first,key:${JSON.stringify(pair('0.15','0.15'))}}}).next;
      let revision=1, active=true, generation=0;
      globalThis.app={
        notes:[], subjects:[{name:'Chemistry',id:'chem'}],getTaskWorkspaceEpoch:()=>1,
        readPipPractice:()=>({revision,ledger}),
        async commitPipPractice(op,{turn,token}) {
          turn.check();
          const plan=previewRecovery(ledger,op);
          const grant=turn.consume(token);
          if(plan.diff!==grant.diff || revision!==op.expectedRevision) throw Error();
          ledger=plan.next;
          return ++revision;
        }
      };
      globalThis.entries=()=>ledger.entries;
      globalThis.exclude=()=>{active=false};
      const root=createRoot(document.getElementById('root'));
      const tutor=createTutor();
      tutor.assistance.markAssisted(source.ref,false);
      globalThis.mount=()=>{
        active=true;
        root.render(<RateTutor key={++generation} profile="demo" source={source}
          assistance={tutor.assistance} notes files={false} read={()=>active?source:undefined} canSave />);
      };
      mount();
    ` },
    bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'synthetic-app', setup(b) {
      b.onResolve({ filter: /context\/AppContext$/ }, args => ({ path: args.path, namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export function useApp() {return globalThis.app}' }));
    } }],
  });
  const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
    page.setDefaultTimeout(5000);
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
    await page.goto('https://study.test/');
    await page.addScriptTag({ content: view.outputFiles[0].text });
    const button = name => page.getByRole('button', {name,exact:true});
    const press = name => button(name).press('Enter');
    const entries=()=>page.evaluate(()=>globalThis.entries());
    const choose=async()=>{
      await page.getByLabel('Practice subject').selectOption('chem');
      assert.equal(await button('Open attempt 1').count(),1);
      await press('Open attempt 1');
    };
    await page.getByText(/Assisted practice does not count/).waitFor();
    await choose();
    await press('Review challenge');
    await press('Confirm practice change');
    await page.getByText(/Disputed\. This attempt/).waitFor();
    assert.equal((await entries())[0].disputed,true);
    await page.evaluate(()=>globalThis.mount());
    await choose();
    await page.getByLabel('Confirmed corrected normalized key').fill('0.075');
    await press('Review correction');
    await press('Confirm practice change');
    await page.getByText(/Score 2\/2/).waitFor();
    const [corrected]=await entries();
    assert.deepEqual(corrected.submission,good);
    assert.equal(corrected.history.length,2);
    assert.equal(corrected.disputed,false);
    assert.equal(corrected.assisted,false);
    await press('Review erasure');
    await press('Cancel');
    assert.deepEqual(await entries(),[corrected]);
    await press('Review erasure');
    await page.evaluate(()=>globalThis.exclude());
    await press('Confirm practice change');
    assert.deepEqual(await entries(),[corrected]);
    await page.evaluate(()=>globalThis.mount());
    await choose();
    await press('Review erasure');
    await press('Confirm practice change');
    await page.getByText(/Practice erased/).waitFor();
    assert.deepEqual(await entries(),[]);
    await page.getByLabel('Disappearance of A', { exact: true }).fill('0.15');
    await page.getByLabel('Normalized reaction rate', { exact: true }).fill('0.075');
    await page.getByRole('checkbox').check();
    await press('Check my steps');
    await press('Review attempt');
    await press('Confirm practice change');
    await page.getByText(/Practice saved at/).waitFor();
    const [saved] = await entries();
    assert.equal(saved.assisted,true);
    assert.deepEqual(saved.submission,good);
  } finally { await browser.close(); }
});
