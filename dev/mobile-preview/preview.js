// Synthetic browser demo. Add records once, preserving existing work.
const now=new Date(), hour=now.getHours()+now.getMinutes()/60;
function date(offset){
 const d=new Date(now); d.setDate(d.getDate()+offset);
 return d.toLocaleDateString('sv-SE');
}
const courses=[
 ['Chemistry','CHEM','#079878','flask','Reaction kinetics','Energetics',[
 ['What does a catalyst lower?','Activation energy','Enthalpy change','Temperature','An alternative pathway lowers the energy barrier.'],
 ['What is the unit of a first-order rate constant?','s⁻¹','mol','K','A first-order rate constant has units of inverse time.'],
 ['How much remains after two half-lives?','25%','50%','75%','Halve the initial amount twice.'],
 ['What is the sign of ΔH for an exothermic reaction?','Negative','Positive','Zero','The system releases heat.']]],
 ['Physics','PHY','#2874cf','atom','Forces and motion','Energy and work',[
 ['What is the force on a 3 kg mass accelerating at 4 m/s²?','12 N','7 N','1.33 N','Multiply mass by acceleration.'],
 ['What does the slope of a velocity–time graph give?','Acceleration','Displacement','Force','Slope measures change in velocity per second.'],
 ['What is the SI unit of work?','Joule','Newton','Watt','One joule equals one newton metre.'],
 ['Doubling speed multiplies kinetic energy by what factor?','4','2','8','Kinetic energy is proportional to speed squared.']]],
 ['Mathematics','MATH','#8054d2','calculator','Differentiation','Integration',[
 ['Differentiate x³.','3x²','x²','3x','Multiply by the power and subtract one from the exponent.'],
 ['Differentiate sin x in radians.','cos x','−cos x','tan x','The gradient of sine follows cosine.'],
 ['Integrate 2x with respect to x.','x² + C','2 + C','x³ + C','Check by differentiating the answer.'],
 ['Evaluate the integral of x from 0 to 2.','2','1','4','The antiderivative is x²/2.']]],
 ['Biology','BIO','#db6652','book','Cell transport','Genetics',[
 ['Which organelle is the main site of aerobic respiration?','Mitochondrion','Nucleus','Ribosome','The inner membrane supports oxidative phosphorylation.'],
 ['Which process moves water across a partially permeable membrane?','Osmosis','Transcription','Translation','Water moves down a water potential gradient.'],
 ['Which DNA base pairs with adenine?','Thymine','Cytosine','Guanine','A pairs with T in DNA.'],
 ['Where does translation occur?','Ribosomes','Nucleolus','Golgi apparatus','Ribosomes read mRNA to assemble proteins.']]]
];
const seed={subjects:[],tasks:[],sessions:[],notes:[],folders:[],decks:[],flashcards:[],quizzes:[],goals:[],exams:[],focusHistory:[]};
const assignments=[
 ['Plot the iodine clock results','Calculate rate constants','Finish kinetics lab report','Check enthalpy diagrams'],
 ['Sketch free-body diagrams','Resolve forces on an incline','Finish mechanics problem set','Correct the energy mock paper'],
 ['Check tangent line solutions','Practice the chain rule','Complete integration worksheet','Mark the calculus past paper'],
 ['Label the cell membrane','Compare diffusion and osmosis','Write up the potato experiment','Draw a genetic cross']
];
courses.forEach(([name,code,color,icon,topic,second,items],i)=>{
 const id='week-'+code, examDate=date([4,8,12,16][i]);
 const units=[topic,second].map((title,j)=>({id:id+'u'+j,title,number:j+1}));
 const chapters=units.map(({id:unitId,title},j)=>({id:id+'c'+j,unitId,title,topics:items.slice(j*2,j*2+2).map(([title],k)=>({id:id+j+'t'+k,title,completed:j*2+k<[3,2,1,2][i],confidence:3,difficulty:'medium',revisionStatus:j?'not_started':'learning'}))}));
 seed.subjects.push({id,code,name,color,icon,units,chapters,targetGrade:'A',currentGrade:['B+','B','A−','B+'][i],weeklyTargetHours:5,weeklyGoalHours:5,nextExamDate:examDate,nextExamTitle:topic+' test',totalHours:12+i,instructor:'',lastStudied:date(-1)});
 seed.folders.push({id,name});
 const questions=items.map(([prompt,correctAnswer,b,c,explanation],j)=>{
 const options=[correctAnswer,b,c]; options.unshift(...options.splice(3-j%3));
 seed.flashcards.push({id:id+'card'+j,deckId:id,front:prompt,back:correctAnswer+'. '+explanation,mastery:'learning',nextReviewDate:date(j-2),dueToday:j<=2,intervalDays:3,reviewCount:2,lapses:0,easeFactor:2.5,lastReviewedAt:new Date(Date.now()-86400000*(5-j)).toISOString()});
 return {id:id+'q'+j,type:'mcq',prompt,correctAnswer,options,explanation,topic:j<2?topic:second};
 });
 seed.notes.push(...[topic,second].map((title,j)=>({id:id+'note'+j,subjectId:id,folderId:id,title:title+' • revision notes',content:items.slice(j*2,j*2+2).map(([q,a,,,e])=>q+'\n'+a+'. '+e).join('\n\n')+'\n\nNext session\n'+assignments[i][2+j]+'.',tags:['revision',code],updatedAt:'Today',pinned:!j&&i<2,attachments:[],linkedResources:[],pdfHighlights:[]})));
 seed.decks.push({id,subjectId:id,title:topic,description:second+' and key concepts',retentionRate:75,lastReviewed:'Yesterday'});
 seed.quizzes.push({id,subjectId:id,title:topic+' • Quick check',questions,difficulty:'Exam Level',durationMinutes:8,lastScore:[75,50,100,75][i],attempts:[50,[75,50,100,75][i]].map((score,j)=>({id:id+'try'+j,score,at:new Date(Date.now()-(8+i-6*j)*86400000).toISOString()}))});
 seed.exams.push({id,subjectId:id,title:topic+' test',date:examDate,time:'09:00',room:'Hall '+(i+1),targetGrade:'A',weightPercent:20,prepProgress:[75,50,25,50][i],mockHistory:[],syllabusTopics:[]});
 const milestones=assignments[i].map((title,j)=>{
 const done=j<[2,1,1,2][i],taskId=id+'task'+j,dueDate=date(done?-4+j:2*j+i-3);
 seed.tasks.push({id:taskId,title,subjectId:id,description:'Use the '+topic.toLowerCase()+' revision notes. Mark errors before the next session.',status:done?'done':j===1?'in_progress':'todo',priority:['high','medium','low'][i%3],estimatedMinutes:30+j*10,dueDate,dueLabel:dueDate,subtasks:['Review notes','Check answers'].map((title,k)=>({id:taskId+k,title,done:done||j===1&&!k}))});
 return {id:taskId+'m',taskId,date:dueDate,label:title,done};
 });
 seed.goals.push({id,subjectId:id,title:'Prepare for '+topic.toLowerCase(),category:'subject',target:4,current:milestones.filter(m=>m.done).length,unit:'tasks',milestones,deadline:examDate});
});
for(let d=-20;d<=14;d++){
 const starts=d?[8,15,19]:[...new Set([8,14,19,Math.floor(hour)])].sort((a,b)=>a-b);
 starts.forEach((startHour,j)=>{
 const i=(d+24+j)%4,subjectId=seed.subjects[i].id,title=assignments[i][(j+2)%4],durationMinutes=[45,50,35,40][j],durationHours=durationMinutes/60;
 const done=d<0||d===0&&startHour+durationHours<hour,id='week-block-'+d+'-'+j;
 seed.sessions.push({id,title,subjectId,startHour,durationHours,date:date(d),dayIndex:(now.getDay()+d+27)%7,status:done?'completed':'upcoming',blockType:'study',countsTowardStudy:true,location:j?'Study desk':'Library'});
 if(done){
 const startedAtMs=new Date(date(d)+'T00:00:00').setHours(startHour);
 seed.focusHistory.push({id:id+'log',calendarSessionId:id,subjectId,taskTitle:title,mode:'Custom',durationMinutes,completedAt:date(d),startedAtMs,endedAtMs:startedAtMs+durationMinutes*60000,qualityRating:3+(i+j)%3,source:'pc'});
 }
 });
}
const previous=JSON.parse(localStorage.workspace||'null');
if(!localStorage.weekDemoV1){
 const data=previous?.data||{};
 const prior=data.subjects?.find(s=>s.id==='chem' && s.name==='Chemistry');
 if(prior){
   const chemistry=seed.subjects.shift();
   if(!prior.chapters?.length && !prior.units?.length){prior.chapters=chemistry.chapters;prior.units=chemistry.units;}
   for(const rows of Object.values(seed)) for(const row of rows) if(row.subjectId===chemistry.id) row.subjectId=prior.id;
 }
 for(const [key,rows] of Object.entries(seed)){
 const old=data[key]||[];
 data[key]=[...rows.filter(row=>!old.some(x=>x.id===row.id)),...old];
 }
 data.preferences={...data.preferences,name:!data.preferences?.name||data.preferences.name==='Student'?'Alex':data.preferences.name,major:data.preferences?.major||'A/L Science · 2027',email:data.preferences?.email||'',localBackupAuto:false,pomodoroFocusMin:data.preferences?.pomodoroFocusMin??25,reducedMotion:data.preferences?.reducedMotion??true};
 localStorage.workspace=JSON.stringify({revision:(previous?.revision||0)+1,data});
 localStorage.weekDemoV1='1';
}
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        unregisterCallback: () => {},
        invoke: async (cmd, args = {}) => {
          const key = args.document;
          if (cmd === 'load_snapshot') {
            const snapshot = JSON.parse(localStorage[key] || 'null');
            // The browser demo has no desktop backup folder, including on returning visits.
            if (key === 'workspace' && snapshot?.data) {
              snapshot.data.preferences = {...snapshot.data.preferences, localBackupAuto: false};
            }
            return snapshot;
          }
          if (cmd === 'save_snapshot') {
            if (sessionStorage.fail && key === 'workspace') throw Error('Disk full');
            if ((JSON.parse(localStorage[key] || 'null')?.revision ?? 0) !== args.revision)
              throw Error('CAS conflict');
            const revision = args.revision + 1;
            localStorage[key] = JSON.stringify({ revision, data: args.data });
            return revision;
          }

          if (cmd === 'assistant_saved_providers') return [];
          if (cmd === 'check_for_app_update') return {available:false};
          if (cmd === 'plugin:event|listen') return 1;
          if (cmd === 'backup_info') return null;
          if (/credential|assistant_chat|backup|restore|offline_copy/.test(cmd)) throw Error('Desktop only. This preview has local study tools.');
          return null;
        }
      };
const launch = setInterval(()=>{
 const btn=document.querySelector('.sf-phone-nav [data-route="assistant"]') ?? [...document.querySelectorAll('button')].find(el=>el.textContent.trim().startsWith('AI Assistant') || el.getAttribute('aria-label')==='AI Assistant');
 if(btn){clearInterval(launch);btn.click();}
},100);
setTimeout(()=>clearInterval(launch),9000);
