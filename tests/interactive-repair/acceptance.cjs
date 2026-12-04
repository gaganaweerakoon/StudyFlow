const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const origin=process.env.INTERACTIVE_ORIGIN || 'http://127.0.0.1:4750';
const baseline=process.env.CHECK_INTERACTIVE_BASELINE==='1';
const before='The area under the velocity–time graph is the displacement.';
const after='At 8 m/s over 4 s, the triangular area is **16 m**.';
const fallback='I couldn’t generate a working interactive diagram. Use Regenerate reply to try again.';
const outer=(block)=>[before,block,after].join('\n\n');
const broken='\x60\x60\x60pip-interactive\n{"spec": SYNTHETIC_BROKEN_WIDGET}\n\x60\x60\x60';
const unclosed=broken.slice(0,broken.lastIndexOf('\n'));
const raw='<div><svg></svg><input type="range"></div>\n<script>window.fixtureScriptRan=true;</script>';
const spec={
 title:'Velocity–time graph',
 controls:[{id:'v',type:'slider',label:'Final speed',min:0,max:12,step:1,default:8,unit:'m/s'}],
 readouts:[{label:'Displacement',expr:'2*v',unit:'m'}],
 visual:{type:'plot',xLabel:'Time',yLabel:'Velocity',xMin:0,xMax:4,yMin:0,yMax:12,
  curves:[{label:'Velocity',expr:'v*x/4'}]},
};
const valid='\x60\x60\x60pip-interactive\n'+JSON.stringify(spec)+'\n\x60\x60\x60';
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true});
const article=p=>p.locator('article').last();
const assistant=p=>p.getByLabel('Pip',{exact:true});
const phrase=s=>s.replaceAll('**','');
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
 const r=indexedDB.open('studyflow-browser-workspaces');
 r.onerror=()=>reject(r.error);
 r.onsuccess=()=>{
  const db=r.result;const tx=db.transaction('account-workspaces','readonly');
  const row=tx.objectStore('account-workspaces').get('synthetic-weak-practice');
  tx.oncomplete=()=>{db.close();resolve(row.result);};
  tx.onabort=()=>{db.close();reject(tx.error);};
 };
}));
const ndjson=(route,text,truncated=false)=>route.fulfill({contentType:'application/x-ndjson',
 body:[{type:'text',text},{type:'done',truncated}].map(x=>JSON.stringify(x)).join('\n')+'\n'});
const scenarios={
 repaired:{prompt:'Please draw a velocity graph with displacement controls.',answer:outer(broken),repair:valid,requests:2,widget:true,bounded:true},
 failed:{prompt:'Please draw a second velocity graph with an area readout.',answer:outer(broken),repair:raw,requests:2,fallback:true,bounded:true},
 practice:{prompt:'Review my Practice Tests and illustrate the area #practice.',answer:outer(broken),repair:valid,requests:1,fallback:true,bounded:true},
 raw:{prompt:'Please draw an example using time and motion.',answer:outer(raw),repair:raw,requests:2,fallback:true},
 unclosed:{prompt:'Please draw a chart about the velocity of a car.',answer:outer(unclosed),repair:unclosed,requests:2,fallback:true},
 ambiguous:{prompt:'Show the area under the graph with a diagram.',answer:outer(broken+'\n\n'+broken),repair:broken,requests:2,fallback:true},
 truncated:{prompt:'Please diagram one motion example with a slider.',answer:outer(broken),repair:valid,requests:1,fallback:true,truncated:true},
 healthy:{prompt:'Show a configurable velocity–time chart.',answer:outer(valid),repair:valid,requests:1,widget:true,bounded:true},
};
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const browser=await chromium.launch({args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1400,height:1000},timezoneId:'UTC',serviceWorkers:'block'});
 const calls=[], denied=[], titles=[];
 let selected,holdRepair,releaseRepair;
 try{
  await context.route('**/*',route=>{
   const req=route.request(), url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
   if(url.pathname==='/api/study-assistant/chat'){
    const body=req.postDataJSON();
    if(body.studyGeneration==='turn_intent')return ndjson(route,JSON.stringify({
     routingText:body.prompt,explicitWrite:false,detailed:false,reminder:'none',
    }));
    if(body.prompt.startsWith('Write a crisp 3 to 6 word title')){
     titles.push(body.prompt);
     return ndjson(route,'Synthetic Reply');
    }
    if(body.prompt.startsWith('Generate 2 or 3 concise'))return ndjson(route,'[]');
    const repairing=Boolean(body.clientContext?.includes('Regenerate the requested interactive explanation'));
    calls.push({repairing,body});
    if(repairing&&holdRepair){
     return holdRepair.then(()=>ndjson(route,valid)).catch(()=>{});
    }
    return ndjson(route,repairing?selected.repair:selected.answer,!repairing&&selected.truncated);
   }
   if(url.pathname.startsWith('/api/')){denied.push(url.pathname);return route.abort();}
   return route.fallback();
  });
  const p=await context.newPage();
  p.setDefaultTimeout(10000);
  await p.clock.setFixedTime(new Date('2028-03-01T12:00:00Z'));
  await p.goto(origin+'/tests/weak-practice/fixture.html');
  await p.getByTestId('practice-local').waitFor({state:'attached'});
  await btn(p,'Fixture Pip').click();
  const unchanged=await disk(p);
  for(const [name,row] of Object.entries(scenarios)){
   if(baseline&&!['repaired','failed','practice'].includes(name))continue;
   selected=row;
   await btn(p,'Fixture New Chat').click();
   const mark=calls.length;
   const titleMark=titles.length;
   const box=p.getByRole('textbox',{name:'Message Pip'});
   await box.fill(row.prompt);
   await box.press('Escape');
   await btn(p,'Send message').click();
   if(row.widget){
     const widget=assistant(p).getByRole('region',{name:spec.title,exact:true});
     await widget.waitFor();
     const value=widget.getByText('Displacement',{exact:true}).locator('..').locator('div').last();
     assert.match(await value.textContent(),/^16\s*m$/u);
     await widget.getByRole('slider',{name:'Final speed'}).fill('10');
     await value.getByText(/^20\s*m$/u).waitFor();
   }
   if(row.fallback)await assistant(p).getByText(fallback,{exact:true}).waitFor();
   await btn(p,'Send message').waitFor();
   const sent=calls.slice(mark);
   assert.equal(sent.length,row.requests,name+' non-title provider requests');
   assert.equal(sent[0].repairing,false);
   if(row.requests===2){
    assert.equal(sent[1].repairing,true);
    assert.deepEqual(sent[1].body.allowedTools,[]);
    assert.equal(sent[1].body.workspaceActions,false);
    assert.equal(sent[1].body.prompt,sent[0].body.prompt);
    assert.equal(sent[1].body.context,sent[0].body.context);
    assert.deepEqual(sent[1].body.history,sent[0].body.history);
   }
   if(name==='practice'){
    assert.match(sent[0].body.context,/Synthetic Chemistry assessment/u);
    assert.equal(titles.length,titleMark);
   }else if(row.bounded&&name!=='healthy'){
    for(let i=0;i<50&&titles.length===titleMark;i++)await new Promise(r=>setTimeout(r,20));
    assert.equal(titles.length,titleMark+1,'existing title request still runs');
    assert.doesNotMatch(titles.at(-1),/area under the velocity|triangular area/u,'recovered prose never enlarges automatic title payload');
   }
   const reply=await article(p).innerText();
   const preserve=row.bounded&&!baseline;
   assert.equal(reply.includes(before),Boolean(preserve),name+' opening explanation');
   assert.equal(reply.includes(phrase(after)),Boolean(preserve),name+' closing answer');
   if(preserve){
    const middle=row.widget?spec.title:fallback;
    assert.ok(reply.indexOf(before)<reply.indexOf(middle)&&reply.indexOf(middle)<reply.indexOf(phrase(after)));
   }
   assert.doesNotMatch(reply,/SYNTHETIC_BROKEN_WIDGET|fixtureScriptRan|<svg>/u);
   assert.equal(await p.evaluate(()=>window.fixtureScriptRan),undefined);
   assert.deepEqual(await disk(p),unchanged,'reply does not mutate the study workspace');
   console.log((baseline?'BASELINE':'PASS')+' mounted Pip '+name+': '+sent.length+' request(s), prose '+(preserve?'retained':'absent'));
  }
  if(!baseline){
   selected=scenarios.repaired;
   holdRepair=new Promise(resolve=>{releaseRepair=resolve;});
   await btn(p,'Fixture New Chat').click();
   await p.getByRole('textbox',{name:'Message Pip'}).fill(selected.prompt);
   const mark=calls.length;
   await btn(p,'Send message').click();
   await p.locator('.pip-notice').getByText('Rebuilding interactive diagram…',{exact:true}).waitFor();
   for(let i=0;i<50&&!calls.at(-1)?.repairing;i++)await new Promise(r=>setTimeout(r,20));
   assert.equal(calls.at(-1)?.repairing,true,'synthetic repair was in flight');
   await btn(p,'Stop reply').click();
   releaseRepair();
   await btn(p,'Send message').waitFor();
   assert.equal(await assistant(p).getByRole('region',{name:spec.title,exact:true}).count(),0);
   assert.equal(calls.length,mark+2);
   assert.deepEqual(await disk(p),unchanged);
   console.log('PASS mounted Stop during held generation remains cancelled without rendering the widget or mutating workspace');
  }
  assert.deepEqual(denied,[]);
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
