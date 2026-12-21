import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Award, BookOpen, CalendarDays, ChartNoAxesCombined, ClipboardCheck, Ellipsis,
  FileText, FlaskConical, GraduationCap, House, Layers, ListChecks, Search, Settings, Target, Timer, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import type { NavRoute } from '../../types/studyflow';
import './phone.css';

const query = '(max-width: 600px)';
function subscribe(onChange: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
export const usePhone = () => useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);

export function PhoneSheet({title, close, children}:{ title:string; close:()=>void; children:ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  },[]);
  return <dialog ref={dialog} aria-label={title} className="sf-sheet" onCancel={close}
    onClick={e=>{ if (e.target===e.currentTarget && e.clientY<e.currentTarget.getBoundingClientRect().top) close(); }}>
    <header><h2>{title}</h2><button type="button" aria-label="Close menu" onClick={close}><X/></button></header>
    {children}
  </dialog>;
}

export function PipMark() {
  return <svg aria-hidden="true" viewBox="0 0 32 32" fill="currentColor">
    <path d="M4 10C0 3 6 0 12 5Q16 4 20 5C26 0 32 3 28 10C34 26 25 28 16 28S-2 26 4 10Z"/>
    <g fill="white"><ellipse cx="10" cy="15" rx="1.8" ry="2.4"/><ellipse cx="22" cy="15" rx="1.8" ry="2.4"/></g>
    <ellipse fill="#ffcb74" cx="16" cy="21" rx="3.5" ry="2"/>
  </svg>;
}

const primary = [
  ['dashboard','Home',House], ['tasks','Tasks',ListChecks], ['assistant','Pip',PipMark], ['focus','Focus',Timer],
] as const;
const secondary = [
  ['planner','Planner',CalendarDays], ['notes','Notes',FileText], ['subjects','Subjects',BookOpen],
  ['flashcards','Flashcards',Layers], ['practice','Practice tests',ClipboardCheck], ['exams','Exams',GraduationCap],
  ['goals','Goals',Target], ['analytics','Analytics',ChartNoAxesCombined], ['lab','Study lab',FlaskConical],
  ['achievements','Achievements',Award], ['settings','Settings',Settings],
] as const;

export function PhoneNavigation({gallery}:{gallery:boolean}) {
  const {route,setRoute,setSelectedSubjectId,mobileNavOpen,setMobileNavOpen,setCommandPaletteOpen,focusTimer}=useApp();
  const {companionUnreadCount}=useAssistant();
  const visit=(id:NavRoute)=>{
    setMobileNavOpen(false);
    if(id!=='subjects') setSelectedSubjectId(null);
    setRoute(id);
  };
  return <>
    <nav className="sf-phone-nav" aria-label="StudyFlow">
      {primary.map(([id,label,Icon])=><button key={id} type="button" data-route={id}
        aria-current={id===route?'page':undefined} onClick={()=>visit(id)}>
        <span><Icon/>{(id==='assistant' && companionUnreadCount>0 || id==='focus' && focusTimer.running) && <i/>}</span>{label}
      </button>)}
      <button type="button" aria-label="Open navigation menu" aria-haspopup="dialog" aria-expanded={mobileNavOpen}
        aria-current={primary.some(([id])=>id===route)?undefined:'page'} onClick={()=>setMobileNavOpen(true)}>
        <span><Ellipsis/></span>More
      </button>
    </nav>
    {mobileNavOpen && <PhoneSheet title="More in StudyFlow" close={()=>setMobileNavOpen(false)}>
      <div className="sf-sheet-grid">
        <button type="button" onClick={()=>{setMobileNavOpen(false);setCommandPaletteOpen(true)}}><Search/>Search workspace</button>
        {secondary.map(([id,label,Icon])=>id==='achievements'&&!gallery?null:
          <button key={id} type="button" aria-current={id===route?'page':undefined} onClick={()=>visit(id)}><Icon/>{label}</button>)}
      </div>
    </PhoneSheet>}
  </>;
}
