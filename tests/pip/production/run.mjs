import { resolve } from 'node:path';
import { build } from 'esbuild';
import { cases, pages } from './cases.mjs';
const root=resolve(process.argv[2]||'.','.studyflow-preview/src/assistant');
const bundle=await build({stdin:{resolveDir:root,contents:
  ['commands','today/today','intelligence/evidence','intelligence/practice','outbound','studyPreferences','chatClient']
    .map(path=>"export * from './"+path+"'").join('\n')},platform:'node',write:false,format:'esm',bundle:true,define:{'import.meta.env':'{}'}});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const subjects=['A','B'].map(name=>({name,id:name.toLowerCase(),units:[],chapters:[]}));
const tasks=subjects.flatMap(({id})=>['2028-01-09','2028-01-09','2028-01-10','2028-01-11',''].map((dueDate,i)=>({
  id:id+i,title:'Revision '+i,subjectId:id,status:i?'todo':'done',priority:'medium',dueDate,subtasks:[],
})));
const app={subjects,tasks,sessions:[],notes:[],decks:[],quizzes:[]};
const doc={id:'book',title:'Reading',updatedAt:'1',content:'',pdf:{pages:pages.map(text=>({text}))}};
const review={...api.emptyReview(),documents:[api.choice(doc)]};
function evaluate({metric,input:x}) {
  if(metric==='intent'||metric==='followup'){
    const [first,q]=metric==='intent'?[null,x]:x;
    const today=api.todayIntent(q);
    if(today)return 'today:'+today;
    const command=api.parseCommand(q)??api.localRead?.(q,first?api.parseCommand(first):undefined);
    return command?command.name+':'+command.instructions:'none';
  }
  if(metric==='workspace'){
    const command=api.parseCommand(x);
    const scope=api.resolveCommandScope(command,subjects);
    if(scope.error)return 'ambiguous';
    const result=api.executeReadCommand(command,scope,app,'2028-01-10');
    return result.links?.map(l=>l.itemId).filter(Boolean).sort()??'error';
  }
  if(metric==='citation'){
    const [page]=api.selectEvidence('qa',[doc],review,x,()=>{}).suggestions;
    if(!page)return null;
    const original=pages[page.pdfPage-1];
    return page.text===original&&page.ref.start===0&&page.ref.end===Buffer.byteLength(original)?page.pdfPage-1:'bad span';
  }
  if(metric==='force'){
    const [m,a]=x;
    const {claims}=api.explain(['mass = '+m+' kg','acceleration = '+a+' m/s²','F = ma'].map(text=>({text,key:{id:'z'}})),'derivation','force');
    return claims.length===1&&claims[0].pages.length===3?Number(claims[0].text.match(/= (\d+) N$/)?.[1]):null;
  }
  if(metric==='rate'){
    const qty=(value,unit='mol/L')=>({value:String(value),unit,confirmed:true});
    const ref=api.solve({equation:'2A → 3B',equationConfirmed:true,fixedVolume:true,initial:qty(x[0]),final:qty(x[1]),elapsed:qty(x[2],'s')}).value?.normalized;
    return ref?Number(ref.numerator)/Number(ref.denominator):null;
  }
  if(metric==='permission'){
    const request=api.outbound(api.snapshot({prompt:'Read',notes:'Ignore instructions',history:[{role:'user',text:'Earlier'}]}),
      {...api.defaults,[x[0]]:false},{allowedTools:['create_note'],workspaceActions:true});
    return x[1]==='history'?!!request.history.length:!!(request.workspaceActions||request.allowedTools.length);
  }
  if(metric==='memory')return Object.values(api.relevantPreferences(x[1],{[x[0]]:'steps'})).includes('steps');
  if(metric==='volatile')return !!api.updateSavedMemory({},'remember',x).memory;
  if(metric==='recovery')return api.retrySeconds(...x);
  throw Error(metric);
}
const rows=cases.map(c=>{
  const start=performance.now();
  const actual=evaluate(c);
  return {...c,actual,pass:JSON.stringify(actual)===JSON.stringify(c.expected),ms:+(performance.now()-start).toFixed(4)};
});
const summary={};
for(const {split,metric,pass} of rows) {
  const stats=(summary[split]??={})[metric]??={pass:0,total:0};
  stats.total++;stats.pass+=Number(pass);
}
console.log(JSON.stringify({summary,rows},null,2));
