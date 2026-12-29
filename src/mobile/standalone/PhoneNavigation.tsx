import { Button } from '../../components/ui/button';
import { ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef, type ComponentType } from 'react';
import {
  Award,
  Calculator,
  Search,
  BarChart3,
  BookOpen,
  CalendarDays,
  ClipboardList,
  Ellipsis,
  FileCheck2,
  GraduationCap,
  History,
  House,
  Layers,
  NotebookPen,
  Settings,
  Target,
  Timer,
  X,
} from 'lucide-react';
import { PipMark } from './PipMark';
import { type Route } from './shared';

type Icon = ComponentType;
const items: Array<[Route, string, Icon]> = [
  ['Today', 'Home', House],
  ['Tasks', 'Tasks', ClipboardList],
  ['Pip', 'Pip', PipMark],
  ['Focus', 'Focus', Timer],
];
const destinations: Array<[Route, string, Icon]> = [
  ['Find', 'Search workspace', Search],
  ['Plan', 'Planner', CalendarDays],
  ['Notes', 'Notes', NotebookPen],
  ['Subjects', 'Subjects', BookOpen],
  ['Flashcards', 'Flashcards', Layers],
  ['Practice', 'Practice tests', FileCheck2],
  ['Exams', 'Exams', GraduationCap],
  ['Goals', 'Goals', Target],
  ['Analytics', 'Analytics', BarChart3],
  ['Lab', 'Study lab', Calculator],
  ['History', 'Focus history', History],
  ['Achievements', 'Achievements', Award],
  ['Settings', 'Settings', Settings],
];
const parents: Partial<Record<Route, Route>> = {
  Chat: 'Pip',
  Task: 'Tasks',
  Record: 'History',
  Goal: 'Goals',
  Subject: 'Subjects',
  Exam: 'Exams',
  Read: 'Notes',
  Note: 'Notes',
  Deck: 'Flashcards',
  Review: 'Flashcards',
  Card: 'Flashcards',
  Take: 'Practice',
  Test: 'Practice',
  Result: 'Practice',
  Updates: 'Settings',
};

export function pageIcon(page: Route) {
  const route = parents[page] ?? page;
  if (route === 'Study') return GraduationCap;
  return [...items, ...destinations].find(([key]) => key === route)?.[2] ?? Ellipsis;
}

export function PhoneNavigation({
  page,
  isFocusing,
  menuOpen,
  setMenuOpen,
  go,
}: {
  page: Route;
  isFocusing: boolean;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  go: (route: Route) => void;
}) {
  const sheet = useRef<HTMLDialogElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const selected = parents[page] ?? page;
  useLayoutEffect(() => {
    const dialog = sheet.current;
    if (!dialog) return;
    if (menuOpen && !dialog.open) {
      dialog.showModal();
      // A retained scroll offset can leave Search behind the sticky header.
      dialog.scrollTop = 0;
    } else if (!menuOpen && dialog.open) {
      dialog.close();
      more.current?.focus({ preventScroll: true });
    }
  }, [menuOpen]);
  return (
    <>
      <nav className="phone-navigation" aria-label="StudyFlow">
        {items.map(([route, label, Icon]) => (
          <button
            key={route}
            type="button"
            aria-current={selected === route ? 'page' : undefined}
            onClick={() =>
              page !== route ? go(route) : document.querySelector('main:not([hidden])')?.scrollTo(0, 0)
            }
            data-route={route}
          >
            <span className="phone-nav-icon">
              <Icon />
              {route === 'Focus' && isFocusing && <i aria-hidden="true" />}
            </span>
            {label}
          </button>
        ))}
        <button
          ref={more}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          aria-current={!items.some(([route]) => selected === route) ? 'page' : undefined}
          onClick={() => setMenuOpen(true)}
        >
          <span className="phone-nav-icon">
            <Ellipsis />
          </span>
          More
        </button>
      </nav>
      <dialog
        ref={sheet}
        className="phone-sheet ws-menu"
        aria-label="More in StudyFlow"
        onClose={(event) => {
          if (!event.currentTarget.open) setMenuOpen(false);
        }}
        onCancel={(event) => {
          event.preventDefault();
          setMenuOpen(false);
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const { top, right, bottom, left } = event.currentTarget.getBoundingClientRect();
          if (event.clientY < top || event.clientY > bottom || event.clientX < left || event.clientX > right)
            setMenuOpen(false);
        }}
      >
        <header>
          <h2>More</h2>
          <button type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)}>
            <X size={19} />
          </button>
        </header>
        <Button
          className="ws-find"
          onClick={() => {
            setMenuOpen(false);
            go('Find');
          }}
        >
          <Search />
          Search workspace
          <ChevronRight />
        </Button>
        {(
          [
            ['Plan', ['Plan', 'Subjects', 'Goals', 'Exams']],
            ['Study', ['Notes', 'Flashcards', 'Practice', 'Lab']],
            ['Progress & settings', ['Analytics', 'History', 'Achievements', 'Settings']],
          ] as const
        ).map(([group, routes]) => (
          <div key={group}>
            <h3>{group}</h3>
            <div className="phone-sheet-grid">
              {routes.map((route) => {
                const [, label, Icon] = destinations.find((d) => d[0] === route)!;
                return (
                  <Button
                    variant="ghost"
                    key={route}
                    aria-current={selected === route ? 'page' : undefined}
                    onClick={() => {
                      setMenuOpen(false);
                      go(route);
                    }}
                  >
                    <span>
                      <Icon />
                    </span>
                    {label}
                  </Button>
                );
              })}
            </div>
          </div>
        ))}
      </dialog>
    </>
  );
}
