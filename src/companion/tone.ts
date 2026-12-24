// The paired workspace can only read or change the four reply styles.
import type { Profile } from './progress';
type Tone=NonNullable<Profile['tone']>;
type Control={read:()=>Tone;write:(tone:Tone)=>void};
let active:Control|undefined;
export function registerTone(control:Control){
  active=control;
  return ()=>{if(active===control)active=undefined};
}
export function pairedTone(){return active}
