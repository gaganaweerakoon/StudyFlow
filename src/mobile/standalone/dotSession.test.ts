import {test} from 'node:test';
import assert from 'node:assert/strict';
import {desktopFocus, onDesktop, onPhone, phoneFocus, focusMessage, chooseFocus, type Command} from '../../companion/liveFocus';
import {empty,change} from './model';
import {dotSession,relayConfirmed} from './dotSession';
import type {FocusTimerState} from '../../domain/workspaceTypes';

for(const origin of ['Windows','Android']){
  test(origin+' timer follows a confirmed exchange, rejects unsaved changes and clears on close', t=>{
    const calls:unknown[][]=[];
    const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
    Object.defineProperty(globalThis,'window',{configurable:true,value:{
      StudyFlowWidget:{dot:(...args:unknown[])=>calls.push(args)}}});
    t.after(()=>{if(previous)Object.defineProperty(globalThis,'window',previous);else Reflect.deleteProperty(globalThis,'window');});
    const data=empty();
    const start=Date.now()-3000;
    const command:Command={id:'shared-'+origin,start,since:start,spent:0,target:900000,
      mode:'focus',title:origin+' Physics',version:0,task:'privateTask',subject:'privateSubject'};
    let pc=origin==='Windows'?onDesktop({} as FocusTimerState,command,start):{} as FocusTimerState;
    if(origin==='Android')data.timer=command;
    const exchange=()=>{
      const sent=phoneFocus(data);
      const active=chooseFocus(desktopFocus(pc),sent.active,new Set(sent.closed));
      pc=onDesktop(pc,active,Date.now());
      const reply=focusMessage.parse({active:desktopFocus(pc),closed:sent.closed});
      const resolved=onPhone(data,reply);
      relayConfirmed(data,resolved,reply.active?.id);
      data.timer=resolved;
    };
    exchange();
    if(origin==='Windows')assert.ok(!calls.some(x=>x[0]==='focus'));
    exchange();
    assert.equal(calls.at(-1)?.[0],'focus');
    assert.equal(calls.at(-1)?.[1],command.title);
    assert.ok(Number(calls.at(-1)?.[2])>=3);
    assert.equal(calls.at(-1)?.length,4);
    const count=calls.length;exchange();assert.equal(calls.length,count);
    for(const phase of ['paused','focus','break'] as const){
      const next=change(data.timer!,phase,Date.now());
      if(origin==='Android')data.timer=next;
      else pc=onDesktop(pc,{...next,version:(pc.liveVersion??0)+1},Date.now());
      exchange();exchange();
      assert.equal(calls.at(-1)?.[0],phase);
    }
    const stopped=onPhone(data,{active:null,closed:[command.id]});
    assert.equal(stopped,null);
    relayConfirmed(data,stopped);
    assert.deepEqual(calls.at(-1),['idle','',0,-1]);
    assert.ok(!JSON.stringify(calls).includes('private'));
    dotSession(null,5);
  });
}
