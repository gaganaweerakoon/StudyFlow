// Synthetic in-process costs of the active desktop selectors. No inference.
import { resolve } from 'node:path';
import { build } from 'esbuild';
const root=resolve(process.argv[2]||'.','.studyflow-preview/src/assistant');
const bundle=await build({stdin:{resolveDir:root,contents:
  ['commands','intelligence/evidence','replyHistory'].map(path=>"export * from './"+path+"'").join('\n')},
  platform:'node',write:false,format:'esm',bundle:true});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const book={id:'book',title:'Synthetic',updatedAt:'1',content:'',pdf:{pages:Array.from({length:400},(_,i)=>({
  text:'The exercise demonstrates a principle in material science. '.repeat(32)+(i===399?' piezoelectricity':'')
}))}};
const review={...api.emptyReview(),documents:[api.choice(book)]};
const messages=Array.from({length:2000},(_,i)=>({role:i%2?'user':'assistant',state:'complete',text:'Study '.repeat(230)}));
const tasks=Array.from({length:10000},(_,i)=>({id:String(i),title:'Exercise '+i,subjectId:'s',priority:'medium',status:i%4?'todo':'done',dueDate:'2026-10-02'}));
function bench(label,fn){
  const cpu=process.cpuUsage();
  const samples=Array.from({length:30},()=>{
    const t=performance.now();fn();return +(performance.now()-t).toFixed(3);
  });
  const sorted=samples.toSorted((a,b)=>a-b);
  console.log(JSON.stringify({label,p50:sorted[14],p95:sorted[28],samples,unit:'ms',cpuMicroseconds:process.cpuUsage(cpu),rssBytes:process.memoryUsage().rss}));
}
bench('400 extracted pages',()=>{
  if(api.selectEvidence('qa',[book],review,'piezoelectricity',()=>{}).suggestions[0]?.pdfPage!==400) throw Error('wrong page');
});
bench('10000 tasks',()=>api.executeReadCommand(api.parseCommand('/due overdue'),{scope:{subjectId:''}},
  {tasks,subjects:[],sessions:[],notes:[],decks:[],quizzes:[]},'2026-10-03'));
bench('2000 messages',()=>api.replyHistory(messages));
