import type {UIEvent} from 'react';
const timers=new WeakMap<HTMLElement,number>();
export function revealScroll(event:UIEvent<HTMLElement>){
  const el=event.currentTarget;
  el.dataset.scrolling='';
  window.clearTimeout(timers.get(el));
  timers.set(el,window.setTimeout(()=>{
    delete el.dataset.scrolling;
    timers.delete(el);
  },800));
}
