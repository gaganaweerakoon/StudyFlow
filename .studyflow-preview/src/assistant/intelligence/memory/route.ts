import { localClock, validDay } from '../../../study/intervals';
import { readPlanner } from '../../scheduling/chat';
import { day, type Calendar, type Window } from '../../scheduling/calendar';
import { readCalendar } from '../../scheduling/workspace';
import { tutorBlock } from '../../scheduling/proposal';
import { withProtectedHours } from '../../scheduling/protections';
import { actionRow, createActionResolver } from '../actions/resolve';
import type { Batch, BatchHost, BatchRow } from '../actions/batch';
import { createTutor, type TutorHost } from '../practice/adapt';
import { tutorReply } from '../practice/chat';
import { explain } from '../evidence';
import { createTaskReader, type TaskQuery } from './context';
import { bindLocal, pages, type LocalInput } from './binding';

type Binding = ReturnType<typeof bindLocal>;
export type ReviewGroup = { batch: Batch; host: BatchHost };
export type Response = {
  text: string;
  citation?: string;
  choices?: readonly string[];
  planner?: boolean;
  group?: ReviewGroup;
  dismiss?: () => void;
  check?: () => void;
};

export function group(binding: Binding, subject: string, rows: BatchRow[], guards: Partial<BatchHost> = {}): ReviewGroup {
  const {turn,current,preferences} = binding;
  const {profile,expiresAt} = turn.scope;
  const revision = current().app.companionRevision();
  if (!turn.allowed.study || !subject || turn.scope.retention !== 'normal' || revision === undefined ||
      String(revision) !== binding.revision || !current().app.commitPipBatch) throw Error('Open a saved, regular desktop chat to review changes.');
  return {batch:{operation:crypto.randomUUID(),profile,workspace:profile,subject,expectedRevision:revision,
    expiresAt,rows,selected:rows.map(r=>r.id)},
    host:{turn,workspace:()=>current().profile,now:Date.now,zone:()=>current().zone,
      permits:(source,index)=>preferences.state().permits(source,index), ...guards}};
}

// Use only a user-entered window. Recreate occupancy and protected intervals
// for that same window before approval. The writer also checks the saved rows.
function placement(binding: Binding, slot: Window, work: Calendar['work'][number], title: string, valid: () => boolean) {
  const {turn,current,preferences,revision} = binding;
  return tutorBlock(turn, () => {
    const {app,zone,profile,conversation} = current();
    if (!valid() || String(app.companionRevision()) !== revision) throw Error('Review changed.');
    const now = Date.now();
    const days = 1 + (day(slot.date) - day(localClock(zone)(now).slice(0,10))) / 1440;
    const calendar = readCalendar({
      ...app, focusHistory:turn.allowed.history ? app.focusHistory : undefined,
    },zone,now,days,[slot],[],false,{subjects:2,classDay:1,otherDay:2});
    calendar.revision = revision;
    calendar.work = [work];
    return {profile,conversation,workspace:profile,revision:Number(revision),selected:[work.id],mode:'earliest',
      calendar:withProtectedHours(turn,calendar,profile,[preferences])};
  },title);
}

function deadline(value: string, zone:string) {
  if (!value || !validDay(value)) return 'No deadline';
  const delta = day(value)-day(localClock(zone)(Date.now()).slice(0,10));
  return value+(delta===1440 ? ' · tomorrow' : delta===0 ? ' · today' : '');
}

// Treat a subject prefix as a qualifier only if an exact live task agrees.
// A collision with a literal title must still go through disambiguation.
function matchesTitle(title:string, row:{subjectName:string;title:string}) {
  const key=(text:string)=>text.normalize('NFC').trim().toLowerCase();
  return key(title)===key(row.title) || key(title)===key(row.subjectName+' '+row.title);
}

export function localSession() {
  const actions = createActionResolver();
  const tasks = createTaskReader();
  const tutor = createTutor();
  let previous: string | undefined;
  let lastTask: string | undefined;
  let choices: {rows:readonly {id:string;subjectName:string}[]; check:()=>void; revision:string} | undefined;
  let fresh = false;
  function clear() {
    tasks.clear();
    actions.clear();
    lastTask = previous = choices = undefined;
    fresh = false;
  }
  function route(read: () => LocalInput, prompt: string, slot?: Window, calendar?: Calendar): Response | undefined {
    const input = read();
    const {app,subject,topic,profile,conversation,epoch,zone} = input;
    const prior = previous;
    const options = choices;
    const taskTurn = lastTask;
    lastTask = previous = choices = undefined;
    const title = /^(?:when (?:is|are)|what(?:'s| is) the (?:due date|deadline) (?:of|for)) (?:the )?(?:task )?["“]?(.+?)["”]?(?: due)?[?!.]*$/iu.exec(prompt)?.[1];
    const follow = /^(?:when is (?:it|that) due|(?:what about )?(?:its |the )?(?:deadline|due date|status)|is it done)[?!.]*$/iu.test(prompt);
    const pick = options?.rows.filter((row,i)=>row.subjectName.toLowerCase()===prompt.toLowerCase() || String(i+1)===prompt);
    if (follow || (title && /\bdue\b|deadline/i.test(prompt)) || pick?.length===1) {
      actions.clear();
      if (!input.policy.study) return {text:'Enable study data to look up tasks.'};
      if (follow && !taskTurn) return {text:'Which task? Give its exact title.'};
      const {turn} = bindLocal(read,prompt,true);
      if (pick?.length===1) {
        options?.check();
        if (!turn.allowed.history || options?.revision!==turn.scope.workspaceRevision) {
          return {text:'Ask again using the current task title and subject.'};
        }
      }
      const rows=app.tasks.flatMap(t=> {
        const s = app.subjects.find(row=>!row.archived && row.id===t.subjectId);
        return s && (!subject || s.id===subject) ? [{...t,profile,revision:turn.scope.workspaceRevision,subjectName:s.name}] : [];
      });
      const matches = title && !follow ? rows.filter(row=>matchesTitle(title,row)) : [];
      const chosen = pick?.length===1 ? pick[0] : matches.length===1 ? matches[0] : undefined;
      if (matches.length>1 && new Set(matches.map(row=>row.title)).size>1)
        return {text:'Choose the subject in Context, then ask for the exact task title.'};
      const query:TaskQuery = {subjectId:subject || undefined,...(chosen ? {selectedId:chosen.id} : follow ? {} : {title:matches[0]?.title??title})};
      const result = tasks.read(turn, {workspace:profile,conversation,topicEpoch:epoch},query,()=>rows,Date.now(),taskTurn);
      if (result.kind==='clarify') {
        if (turn.allowed.history) choices = {rows:result.choices,check:turn.check,revision:turn.scope.workspaceRevision};
        return {check:turn.check,text:turn.allowed.history ? 'Which task? Reply with its number or subject.' : 'Select the subject in Context and ask again.',choices:result.choices.map((c,i)=>
          (i+1)+' · '+c.subjectName+' · '+result.choices[i].title+' · '+deadline(c.dueDate,zone))};
      }
      if (result.kind !== 'resolved') return {text:'Check the current task title and subject before asking again.'};
      if(turn.allowed.history) lastTask = turn.scope.turn;
      const row = result.fact;
      return {text:row.title+' · '+row.subjectName+' · '+deadline(row.dueDate,zone)+' · '+row.status,check:turn.check};
    }
    tasks.clear();
    const binding = bindLocal(read,prompt);
    const {turn,current} = binding;
    const action = actions.resolve({turn,conversation,previousTurn:prior,now:Date.now,zone:()=>zone,
      workspace:()=>input.policy.study ? current().app : {subjects:[],tasks:[],decks:[]},
      subjectId:subject || undefined,topicId:/flashcard|note|කාඩ්|සටහන/iu.test(prompt) ? topic || undefined : undefined});
    if (action.kind==='read' && action.cancelled) { clear(); return {text:'Cancelled. No changes requested.'}; }
    if (action.kind==='clarify') {
      if (!turn.allowed.history) {
        actions.clear();
        return {text:'Choose the exact destination in Context and ask again.'};
      }
      previous = turn.scope.turn;
      return {text:action.message,choices:action.choices,check:turn.check};
    }
    if (action.kind==='draft' && 'subjectId' in action.change && action.change.kind!=='practice') {
      const id = action.change.subjectId;
      const row = actionRow(action.change,zone);
      if (!row) return {text:'Choose a supported destination.'};
      const selected = subject===id ? binding : bindLocal(read,prompt,false,id);
      const change = row.change;
      if (change.kind==='block') {
        const block = placement(selected,change,{id:'review',subject:id,kind:'review',minutes:change.end-change.start,
          requires:[],available:true},change.title,()=>true);
        return {text:'Review the proposed time.',group:group(selected,id,[row],{calendar:block.calendar})};
      }
      const review = group(selected,id,[row]);
      review.batch.expiresAt = Math.min(action.expiresAt,review.batch.expiresAt);
      return {text:'Review the destination and changes.',group:review};
    }
    if (action.kind==='unsupported' && /^(?:please )?(?:move|reschedule).*\btask\b|^(?:please )?(?:add|create|make) (?:a |one )?flashcard\b|^(?:save|create|add) (?:a )?note.*["“]|^schedule .*minute .*block/iu.test(prompt))
      return {text:action.message};

    const plan = readPlanner(turn,()=>calendar && Math.ceil(Date.parse(calendar.now)/60000)===Math.ceil(Date.now()/60000) ? calendar : undefined,
      (kind,id)=>kind==='subject' ? app.subjects.find(s=>!s.archived && s.id===id)?.name : app.tasks.find(t=>t.id===id)?.title);
    if (plan.kind!=='unhandled') return {planner:true,check:turn.check,
      text:plan.kind==='denied' ? 'Check study access and reopen Catch up in a regular chat.' : plan.message};

    const selected = () => pages(current(),prompt);
    const pins = selected().pins;
    const explicit = /\b(?:quote|source only|selected page|printed page|essay|(?:cancel|draft|make|create) .*cards?|practice for|(?:grade|mark|score) (?:my|this)|mol\s*\/\s*l)\b|උපුට/iu.test(prompt);
    if (!pins.length && !explicit && !input.reviewed) return;
    const host:TutorHost = {turn,subject,topic,fresh,
      read:()=>{const live=selected().pins;return live.length===1 ? {text:live[0].text,ref:live[0].ref} : undefined;},
      decks:()=>turn.allowed.study ? current().app.decks : [],
      practice:()=>turn.allowed.history && turn.scope.retention==='normal' ? current().app.readPipPractice?.().ledger : undefined};
    const answer = tutorReply(tutor,host);
    const cite = (page:typeof pins[number]) => selected().label(page.key)+' · revision '+page.ref.revision+
      ' · bytes ['+page.ref.start+', '+page.ref.end+')';
    if (!answer) {
      if (/\b(?:grade|mark|score) (?:my|this)\b/iu.test(prompt))
        return {text:'I can’t verify a grade from this message. Open a supported exercise in Study Tools to check your answer.'};
      if (!input.reviewed || !/\b(?:explain|derive|calculate|according to|force|source)\b/iu.test(prompt)) return;
      const result = explain(pins,input.review.mode,prompt);
      return {text:[...result.claims.map(c=>c.text+'\n'+c.pages.map(cite).join('\n')),...result.gaps].join('\n'),check:turn.check};
    }
    if (answer.kind==='fresh') fresh=true;
    const response:Response={text:answer.text,check:turn.check,
      citation:'ref' in answer && pins.length===1 ? cite(pins[0]) : undefined};
    if (answer.kind==='coach' && answer.suggestion) {
      const suggestion=answer.suggestion;
      response.dismiss=()=>tutor.dismiss(suggestion);
    }
    if (answer.kind==='cards' || answer.kind==='time') {
      const rows = answer.kind==='cards' ? [...answer.cards] : [];
      const valid=()=>tutor.valid(host,answer);
      const guards:Partial<BatchHost>={valid};
      if (answer.work) {
        if (!slot || calendar?.noPractice) return {text:answer.text+' Choose an available review window in Context and enable practice, then ask again.'};
        const block=placement(binding,slot,answer.work,'Rate practice',valid);
        rows.push({id:'review',requires:[],change:block.block});
        guards.calendar=block.calendar;
      }
      response.group=group(binding,subject,rows,guards);
    }
    return response;
  }
  return {route,clear,tutor};
}
