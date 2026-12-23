import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { List, usePhone, type Route } from './shared';

export function SearchWorkspace({ visible = true }: { visible?: boolean }) {
  const { data, go, back } = usePhone();
  const [query, setQuery] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!visible || !element) return;
    let opener: HTMLElement | null = null;
    // If opened from More, that sheet is closing in the same render. Let it
    // restore focus to its opener before the search dialog takes focus.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      opener = active instanceof HTMLElement && active !== document.body ? active :
        document.querySelector('nav.phone-navigation button[aria-haspopup=dialog]');
      if (!element.open) element.showModal();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (element.open) element.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [visible]);

  const rows: { kind: string; title: string; route: Route; id: string; match: string }[] = [];
  const term = query.trim().toLocaleLowerCase();

  function include(kind: string, route: Route, id: string, title: string, body = '') {
    const titleMatches = title.toLocaleLowerCase().includes(term);
    const index = body.toLocaleLowerCase().indexOf(term);
    if (titleMatches || index >= 0) {
      rows.push({ kind, title, route, id, match: index >= 0 ? body.slice(Math.max(0, index - 35), index + 80) : '' });
    }
  }

  if (term) {
    data.tasks.forEach((t) => include(t.time ? 'Planner' : 'Task', 'Task', t.id, t.title, t.details));
    data.notes.forEach((n) => include('Note', 'Read', n.id, n.title, n.body + ' ' + n.assets.map((a) => a.name).join(' ')));
    data.goals.forEach((g) => include('Goal', 'Goal', g.id, g.title, g.milestones.map((m) => m.title).join(' ')));
    data.subjects.forEach((s) => include('Subject', 'Subject', s.id, s.title, s.topics.map((t) => [t.unit, t.chapter, t.title].join(' ')).join(' ')));
    data.exams.forEach((e) => include('Exam', 'Exam', e.id, e.title, e.room));
    data.cards.forEach((c) => include('Flashcard', 'Deck', c.deckId, c.front, c.back));
    data.quizzes.forEach((q) => include('Practice', 'Test', q.id, q.title, q.questions.map((v) => v.prompt).join(' ')));
    data.logs.forEach((l) => include('Focus', 'Record', l.id, l.title, l.date));
  }

  return (
    <dialog ref={dialog} className="phone-search" aria-label="Search workspace" onCancel={(event) => {
      event.preventDefault();
      back();
    }} onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientY < rect.top || event.clientY > rect.bottom ||
          event.clientX < rect.left || event.clientX > rect.right) back();
    }}>
      <div className="phone-search-pane">
        <header>
          <label className="phone-search-input">
            <Search size={18} aria-hidden="true" />
            <input aria-label="Search" placeholder="Search workspace" type="search" autoFocus
              value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <button type="button" aria-label="Close search" onClick={back}><X size={19} /></button>
        </header>
        <small role="status">{term ? rows.length + (rows.length === 1 ? ' match' : ' matches') :
          'Find notes, syllabus topics, tasks and study materials offline.'}</small>
        {term && <div className="phone-search-results">
          <List items={rows} render={(row) => (
            <button className="link" key={row.kind + row.id + row.title} onClick={() => go(row.route, row.id)}>
              <span className="grow">{row.title}<small>{row.kind}{row.match && ' · ' + row.match}</small></span>
            </button>
          )} />
        </div>}
      </div>
    </dialog>
  );
}
