import type { ReactNode } from 'react';
import { House, Timer, NotebookPen, MessagesSquare, Award, BookOpen, CalendarDays, ChartNoAxesCombined, ClipboardCheck, FlaskConical,
  GraduationCap, Layers, ListChecks, Settings, Target } from 'lucide-react';
import { usePhone } from './usePhone';

const artwork = {
  home: House, focus: Timer, notes: NotebookPen, assistant: MessagesSquare,
  tasks: ListChecks, goals: Target, subjects: BookOpen, flashcards: Layers, practice: ClipboardCheck,
  exams: GraduationCap, planner: CalendarDays, settings: Settings, analytics: ChartNoAxesCombined,
  achievements: Award, lab: FlaskConical,
};

// Preserve the existing title and summary semantics at every viewport size.
export function PhoneIntro({ kind, children, className = '' }: {className?: string; kind: keyof typeof artwork; children: ReactNode}) {
  const phone = usePhone();
  const Icon = artwork[kind];
  return <div className={phone ? className+' phone-intro' : className || undefined}>
    {children}
    {phone && <span className="phone-art" aria-hidden="true">
      <svg viewBox="0 0 96 84" fill="none">
        <circle cx="56" cy="45" r="37" fill="white" opacity=".32"/>
        <path fill="currentColor" opacity=".28" d="M7 72Q30 53 55 62T102 46V90H7Z"/>
        <rect x="24" y="17" width="44" height="50" rx="12" fill="currentColor" opacity=".45" transform="rotate(-16 46 42)"/>
        <rect x="34" y="18" width="44" height="50" rx="12" fill="currentColor" transform="rotate(10 56 43)"/>
        <rect x="34" y="14" width="44" height="50" rx="12" fill="#fff" transform="rotate(10 56 39)"/>
        <path d="M15 3Q16 12 24 13Q16 14 15 23Q14 14 6 13Q14 12 15 3" fill="currentColor"/>
        <path d="M81 47Q82 57 91 58Q82 59 81 69Q80 59 71 58Q80 57 81 47" fill="#ffb443"/>
        <circle cx="15" cy="53" r="3" fill="#ffb443"/>
      </svg>
      <Icon strokeWidth={2.2}/>
    </span>}
  </div>;
}
