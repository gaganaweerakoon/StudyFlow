import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useCalendarZone } from '../../../study/calendarZone';
import type { Calendar, Window } from '../../scheduling/calendar';
import type { Lookup, RecoveryResult } from '../actions/reconcile';
import type { BatchRow } from '../actions/batch';
import { bindLocal, type LocalInput } from './binding';
import { proposePreference } from './preferences';
import type { Language, ScopedEntry } from './scoped';
import { group, localSession, type Response } from './route';

type Input = Omit<LocalInput,'zone'|'subject'|'topic'|'session'> & {
  invalidate(): void;
  clearSources(): void;
  reset?: unknown;
};
type Result = Response & { receipt?: RecoveryResult };
type Pending = {lookup:Lookup; conversation:string; profile:string};
export const languages = {en:'English',si:'Sinhala',singlish:'Singlish'};

export function useWorkspaceContext(input:Input) {
  const {zone} = useCalendarZone();
  const {conversation,profile,policy,temporary,review,signal,reset} = input;
  const [subject,setSubject] = useState('');
  const [topic,setTopic] = useState('');
  const [session,setSession] = useState<Language>();
  const [slot,setSlot] = useState<Window>();
  const [calendar,setCalendar] = useState<Calendar>();
  const [open,show] = useState(false);
  const [result,setResult] = useState<Result>();
  const [pending,setPending] = useState<Pending>();
  const [question,setQuestion] = useState('');
  const engine = useMemo(localSession,[conversation,profile,subject,topic,review,signal,reset]);
  const live = useRef<LocalInput>({...input,zone,subject,topic,session});
  live.current = {...input,zone,subject,topic,session};
  const read = () => live.current;
  const generation = useRef(0);
  const revision = input.app.companionRevision?.();
  const key = 'studyflow.pip.pending.'+profile;
  const submitted = useRef<Lookup | undefined>(undefined);
  function retire() {
    generation.current++;
    setResult(undefined);
    setQuestion('');
  }
  useLayoutEffect(()=>{
    retire();
    return () => {engine.clear();engine.tutor.clear();};
  },[engine]);
  // Topic and page changes retire the proposal, but do not erase explicit
  // session choices. Subject, permission and conversation boundaries do.
  useLayoutEffect(()=>{
    setCalendar(undefined);
    setSlot(undefined);
    setSession(undefined);
    if (!policy.study || temporary) {setSubject('');setTopic('');}
  },[subject,signal,policy.study,temporary,reset]);
  useLayoutEffect(()=>{
    show(false);
    setSubject('');
    setTopic('');
    submitted.current=undefined;
  },[conversation,profile,reset]);
  useLayoutEffect(()=>{
    if (!subject || input.app.subjects.some(s=>!s.archived && s.id===subject)) return;
    setSubject('');
    setTopic('');
    if (input.reviewed) input.clearSources();
    else input.invalidate();
  },[input.app.subjects,subject]);
  useEffect(()=>{
    if (!result?.check && !result?.group) return;
    const tick = () => {
      try {
        result.check?.();
        result.group?.host.turn.check();
        if (input.app.companionRevision?.()!==revision) throw Error();
      } catch {
        // A save advances the revision. Its old review can still have a tick
        // queued when a fresh lookup has already published the receipt.
        setResult(current => current === result
          ? {text:'The workspace or selection changed. Review again.'}
          : current);
      }
    };
    const timer = setInterval(tick,500);
    return ()=>clearInterval(timer);
  },[result]);
  function present(value:Result) {setResult(value);show(true);}
  function fail() {present({text:'Check the selection, workspace and available times. Nothing new was approved.'});}
  async function ready() {
    const id=++generation.current;
    if (!temporary && policy.study && input.app.commitPipBatch) await input.app.saveWorkspace();
    return id===generation.current && input.current() && read().epoch===input.epoch;
  }

  async function handle(prompt:string) {
    // Never dispatch a failed local review as an online instruction.
    try {
      if (!await ready()) return true;
      const answer=engine.route(read,prompt,slot,calendar);
      if (!answer) {retire();return false;}
      setQuestion(prompt);
      present(answer);
    } catch { fail(); }
    return true;
  }

  async function edit(kind:ScopedEntry['rule']['kind'], next?: Pick<ScopedEntry,'rule'|'source'|'expiresAt'>) {
    try {
      if (!subject || !policy.memory || temporary || !await ready()) return;
      const binding=bindLocal(read,next?'Save subject preference':'Forget subject preference');
      const previous=binding.preferences.read()?.entries.find(e=>e.profile===profile && e.workspace===profile &&
        e.subject===subject && e.rule.kind===kind);
      const id=previous?.id ?? crypto.randomUUID();
      const replacement=next ? {...next, id, profile,workspace:profile,subject,revision:String(Number(previous?.revision??0)+1)} : null;
      const change=proposePreference(binding.turn,binding.preferences,id,replacement).take();
      present({text:'Review this subject preference.',group:group(binding,subject,[{id:'preference',requires:[],change}])});
    } catch { fail(); }
  }

  function reconcile(lookup:Lookup) {
    if (read().conversation!==conversation || read().profile!==profile || read().temporary) return;
    setPending({lookup,profile,conversation});
  }
  useEffect(()=>{
    if (!pending) return;
    setPending(undefined);
    if (pending.conversation!==conversation || pending.profile!==profile || temporary || !policy.study) return;
    void inspect(pending.lookup);
  },[pending]);
  async function inspect(lookup:Lookup) {
    if (!policy.study || temporary) return;
    try {
      if (!await ready()) return;
      const id=generation.current;
      const binding=bindLocal(read,'Verify saved changes',false,lookup.subject);
      const host={turn:binding.turn,workspace:()=>read().profile,zone:()=>read().zone,now:Date.now};
      const receipt=await read().app.inspectPipBatch?.(lookup,host);
      binding.turn.check();
      if (generation.current!==id) return;
      if (!receipt) throw Error();
      if (receipt.kind==='verified' && !('latest' in lookup)) {
        try {if (localStorage.getItem(key)===JSON.stringify(lookup)) localStorage.removeItem(key);} catch { /* private storage */ }
      }
      setQuestion('');
      present({text:receipt.kind==='verified' ? 'Verified from saved records · '+receipt.receipt.summary : receipt.message,
        receipt,check:binding.turn.check});
    } catch {
      if (input.current()) present({text:'Save unverified. Reopen the workspace and check the records before trying again.'});
    }
  }
  async function undo(row:BatchRow) {
    if (row.change.kind!=='undoBlock') return;
    try {
      if (!await ready()) return;
      const id=row.change.original.subject;
      const binding=bindLocal(read,'Review removal of this block',false,id);
      present({text:'Review removal.',group:group(binding,id,[row])});
    } catch { fail(); }
  }
  function checkSaved() {
    if (temporary || !policy.study) return;
    try {
      const raw=localStorage.getItem(key);
      if (raw) {
        const lookup:Lookup=JSON.parse(raw);
        if (!('latest' in lookup)) {reconcile(lookup);return;}
      }
    } catch { /* fall through to explicit scoped lookup */ }
    if (subject) reconcile({latest:true,subject});
    else present({text:'Choose a subject to check its latest recorded save.'});
  }
  function preferences(prompt:string) {
    if (!subject || temporary || !policy.memory || !policy.study || !input.current()) return;
    return bindLocal(read,prompt).context;
  }
  function close() {show(false);retire();}
  return {
    open,show,close,result,question,subject,topic,slot,session,edit,checkSaved,undo,preferences,handle,read,
    setCalendar,assistance:engine.tutor.assistance,
    clearFollowUp:engine.clear,
    changeSubject(id:string) {
      if (subject===id) return;
      if (input.reviewed) input.clearSources();
      else input.invalidate();
      setSubject(id);setTopic('');
    },
    changeTopic(id:string) {input.invalidate();setTopic(id);},
    changeSession(value?:Language) {input.invalidate();retire();setSession(value);},
    changeSlot(value?:Window) {input.invalidate();retire();setSlot(value);},
    submitted(lookup:Lookup) {
      submitted.current=lookup;
      // Only the exact opaque operation fingerprint survives a crash, never a draft.
      try {localStorage.setItem(key,JSON.stringify(lookup));} catch { /* still inspect this session */ }
    },
    saved() {if(submitted.current) reconcile(submitted.current);},
    reconcile,
  };
}
