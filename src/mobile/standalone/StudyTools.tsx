import { BookOpen, ChevronRight, MessagesSquare } from 'lucide-react';
import { today } from './model';
import { Link, usePhone } from './shared';

export type StudyTool = 'Notes' | 'Flashcards' | 'Practice' | 'Lab';

// Decorative stationery, separate from action icons and their touch targets.
export function StudyArt({ tool }: { tool: StudyTool }) {
  return (
    <svg className="study-art" data-tool={tool} viewBox="0 0 100 80" aria-hidden="true"
      fill="none" strokeLinejoin="round" strokeLinecap="round">
      <ellipse cx="51" cy="70" rx="33" ry="5" fill="currentColor" opacity=".14" />
      <circle cx="50" cy="39" r="34" fill="currentColor" opacity=".09" />
      <path d="M13 22h8m-4-4v8M82 50h7m-3.5-3.5v7" stroke="currentColor" strokeWidth="2.4" />
      <circle cx="79" cy="12" r="3" fill="#f2ae47"/>
      {tool === 'Notes' && <>
        <g transform="rotate(-10 46 40)">
          <rect x="25" y="13" width="43" height="54" rx="6" fill="currentColor"/>
          <rect x="29" y="15" width="37" height="48" rx="4" fill="white"/>
          <path d="M39 26h16m-16 8h20m-20 8h12m-12 8h9" stroke="currentColor" opacity=".52" strokeWidth="2.5"/>
          <path d="M23 23h9m-9 10h9m-9 10h9m-9 10h9" stroke="#39345e" strokeWidth="3"/>
        </g>
        <g transform="rotate(34 66 45)">
          <path d="M61 25h10v32l-5 10-5-10z" fill="#ffbf51"/>
          <path d="M61 26q0-6 5-6t5 6v4H61z" fill="#fb818e"/>
          <path d="M61 30h10" stroke="white" strokeWidth="3"/>
          <path d="M63 61h6l-3 6z" fill="#3c3659"/>
        </g>
      </>}
      {tool === 'Flashcards' && <>
        <rect x="21" y="15" width="53" height="39" rx="6" transform="rotate(-15 48 35)" fill="#66cfc5"/>
        <rect x="22" y="21" width="55" height="40" rx="6" fill="currentColor"/>
        <g transform="rotate(10 51 46)">
          <rect x="25" y="27" width="55" height="39" rx="6" fill="white" stroke="currentColor" strokeWidth="2.5"/>
          <path d="m45 32-9 15h7l-2 11 11-17h-8l4-9Z" fill="#ffb533"/>
          <path d="M56 41h15m-15 8h11" stroke="currentColor" strokeWidth="3"/>
        </g>
      </>}
      {tool === 'Practice' && <>
        <g transform="rotate(-8 48 40)">
          <rect x="25" y="12" width="45" height="56" rx="6" fill="currentColor"/>
          <rect x="29" y="16" width="37" height="47" rx="3" fill="white"/>
          <rect x="37" y="9" width="21" height="11" rx="4" fill="#35456b"/>
          <path d="m34 30 3 3 5-6m-8 14 3 3 5-6m-8 14 3 3 5-6" stroke="currentColor" strokeWidth="2.4"/>
          <path d="M48 30h12m-12 11h12m-12 11h7" stroke="#afbcd6" strokeWidth="2.8"/>
        </g>
        <circle cx="69" cy="55" r="12" fill="#ffb946" stroke="white" strokeWidth="2"/>
        <path d="m64 55 3 3 7-7" stroke="white" strokeWidth="3"/>
      </>}
      {tool === 'Lab' && <g transform="rotate(9 49 40)">
        <rect x="26" y="10" width="45" height="59" rx="8" fill="#384065"/>
        <rect x="26" y="8" width="45" height="57" rx="8" fill="currentColor"/>
        <rect x="32" y="14" width="33" height="15" rx="3" fill="white"/>
        <path d="M38 24h6l3-6 4 8 3-5h5" stroke="#384065" strokeWidth="2"/>
        {[34,44,54].map(y => <path key={y} d={`M35 ${y}h5m6 0h5`} stroke="white" strokeWidth="5"/>)}
        <path d="M59 34h4" stroke="white" strokeWidth="5"/>
        <rect x="57" y="41" width="8" height="16" rx="3" fill="#ffda85"/>
      </g>}
    </svg>
  );
}

export function StudyTools() {
  const { data, go } = usePhone();
  const day = today();
  const due = data.cards.filter(c => !c.nextReviewDate || c.nextReviewDate <= day).length;
  const tools = [
    ['Notes', 'Notes', data.draft ? 'Resume your draft' : 'Read, write and annotate'],
    ['Flashcards', 'Flashcards', due ? due + (due === 1 ? ' card due' : ' cards due') : 'Browse your decks'],
    ['Practice', 'Practice tests', data.quizzes.some(q => q.answers.some(a => a.trim())) ? 'Resume a test' : 'Take a test or review results'],
    ['Lab', 'Study lab', 'Math, code and whiteboard'],
  ] as const;
  return <>
    <div className="study-tools">
      {tools.map(([route, label, hint]) => (
        <button key={route} data-tool={route} onClick={() => go(route === 'Notes' && data.draft ? 'Note' : route)}>
          <StudyArt tool={route} />
          <ChevronRight />
          <strong>{label}</strong>
          <small>{hint}</small>
        </button>
      ))}
    </div>
    <div className="study-related">
      <Link to="Subjects" icon={BookOpen} hint="Syllabus and progress" />
      <Link to="Pip" icon={MessagesSquare} />
    </div>
  </>;
}
