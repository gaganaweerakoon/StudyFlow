import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_SUBJECTS } from '../data/mockData';
import type { GoalItem,TaskItem } from '../types/studyflow';
import { goalTaskLinkMatches, looksLikeGoalTaskLink, resolveGoalTaskLink } from './goalTaskLinkProposal';

const task: TaskItem={id:'task',subjectId:'phys',title:'Read Motion',dueDate:'2028-03-01',dueLabel:'Tomorrow',
  status:'done',priority:'medium',estimatedMinutes:15,description:'',subtasks:[]};
const goal: GoalItem={id:'goal',subjectId:'phys',title:'Mechanics review',current:0,target:2,unit:'tasks',
  deadline:'2028-03-15',category:'tasks',milestones:[{id:'keep',label:'Keep this',date:'2028-03-05',done:false}]};
const subject={...INITIAL_SUBJECTS[0],id:'phys',name:'Physics',archived:false};
const initial={subjects:[subject,{...subject,id:'math',name:'Maths'}],
  tasks:[task,{...task,id:'task-decoy',subjectId:'math'}],
  goals:[goal,{...goal,id:'goal-decoy',subjectId:'math'}]};
const prompt='@Physics Link my existing task "Read Motion" to my existing goal "Mechanics review".';
const resolve=(rows=initial,text=prompt)=>resolveGoalTaskLink(text,'@Physics','phys',rows,'2028-02-29T09:00:00Z',()=> 'fixture-link');

test('binds one exact same-subject task and goal and predicts their actual milestone progress',()=>{
  const result=resolve();
  assert.equal(result.kind,'ready');
  if (result.kind!=='ready') return;
  const {binding}=result;
  assert.equal(binding.before.id,'goal');
  assert.deepEqual(binding.milestone,{id:'fixture-link',taskId:'task',label:'Read Motion',date:'2028-03-01',done:true});
  assert.deepEqual(binding.after.milestones[0],goal.milestones[0]);
  assert.equal(binding.after.current,1);
  assert.equal(goalTaskLinkMatches(initial,binding,false),true);
  assert.equal(goalTaskLinkMatches(initial,binding,true),false);
  assert.equal(goalTaskLinkMatches({...initial,goals:[binding.after,initial.goals[1]]},binding,true),true);
});

test('refuses ambiguity, missing or archived subject, partial names, and duplicates',()=>{
  assert.equal(looksLikeGoalTaskLink(prompt,'@Physics'),true);
  assert.equal(looksLikeGoalTaskLink('@Unknown Link the task "A" to goal "B"'),true);
  assert.equal(looksLikeGoalTaskLink('Explain how task links work'),false);
  assert.equal(resolve({...initial,tasks:[...initial.tasks,{...task,id:'collision'}]}).kind,'invalid');
  assert.equal(resolve({...initial,goals:[...initial.goals,{...goal,id:'collision'}]}).kind,'invalid');
  assert.equal(resolve({...initial,subjects:[{...subject,archived:true}]}).kind,'invalid');
  assert.equal(resolve(initial,prompt.replace('"Read Motion"','"Motion"')).kind,'invalid');
  assert.equal(resolve(initial,prompt+' and create a task.').kind,'invalid');
  const ready=resolve();
  if (ready.kind!=='ready') assert.fail('expected bound task');
  assert.equal(resolve({...initial,goals:[ready.binding.after]}).kind,'duplicate');
  const changed={...initial, tasks:[...initial.tasks,{...task,id:'later-duplicate'}]};
  assert.equal(goalTaskLinkMatches(changed,ready.binding,false),false);
  assert.equal(goalTaskLinkMatches({...initial,goals:[{...goal,current:1}]},ready.binding,false),false);
});

test('literal #channel tokens and repeated spaces inside names select the exact records',()=>{
  const tasks=[{...task,id:'literal',title:'Read #tasks  Motion'},{...task,id:'collapsed',title:'Read Motion'}];
  const goals=[{...goal,id:'literal-goal',title:'Mechanics #goals  review'},{...goal,id:'collapsed-goal'}];
  const request='@Physics Link task “Read #tasks  Motion” to goal “Mechanics #goals  review”.';
  const found=resolve({...initial,tasks,goals},request);
  assert.equal(found.kind,'ready');
  if(found.kind!=='ready') return;
  assert.equal(found.binding.task.id,'literal');
  assert.equal(found.binding.before.id,'literal-goal');
});
