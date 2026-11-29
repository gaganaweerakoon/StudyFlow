// Isolated acceptance entry. The production index never imports this file.
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { SyllabusImport } from '../../src/notes/SyllabusImport';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { localDay } from '../../src/assistant/workspaceContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const privateNote = {
  id: 'fixture-note', title: 'Local Source', subjectId: 'syllabus-test', content: 'DO_NOT_SEND_EXCLUDED_NOTE_79D',
  folderId: '', tags: [], linkedResources: [], attachments: [], pdfHighlights: [], pinned: false, updatedAt: '',
};
const subject = { ...INITIAL_SUBJECTS[0], id: 'syllabus-test', name: 'Fixture Subject', chapters: [], units: [] };

const withSyllabus = new URLSearchParams(location.search).has('mentions');
const mentionSubject = {
  ...subject,
  units: [{ id: 'fixture-unit-1', title: 'Spoken Japanese' }, { id: 'fixture-unit-2', title: 'Written Japanese' }],
  chapters: [
    { id: 'fixture-chapter-1', unitId: 'fixture-unit-1', title: '挨拶と自己紹介 Introduction and conversation practice '.repeat(12).trim(), topics: [] },
    { id: 'fixture-chapter-2', unitId: 'fixture-unit-2', title: 'Writing systems', topics: [] },
  ],
};

const fixtureTask = {
  id: 'fixture-task', title: '読解 · Reading practice', dueDate: '2026-12-01',
  subjectId: subject.id, status: 'todo', priority: 'medium', estimatedMinutes: 30,
  dueLabel: '', description: '', subtasks: [],
};

const fixtureHistory = [{
  id: 'fixture-log', subjectId: subject.id, taskTitle: fixtureTask.title, completedAt: localDay(),
  durationMinutes: 45, mode: 'Countdown', qualityRating: 4,
}];
const fixtureSchedule = [{
  id: 'fixture-session', title: fixtureTask.title, date: localDay(), subjectId: subject.id,
  dayIndex: (new Date().getDay() + 6) % 7, startHour: 8, durationHours: 2, status: 'scheduled',
}];

function Fixture() {
  const workspace = useApp();
  return <main className="min-h-screen p-4">
    <SyllabusImport subject={subject.id} />
    <button type="button" className="h-9 min-w-40" onClick={() => workspace.setRoute('assistant')}>Open chat fixture</button>
    {withSyllabus && <button type="button" className="h-9 min-w-40" onClick={() => workspace.addSubject({ ...subject, name: 'New Subject' })}>Create clean subject</button>}
    <output hidden data-testid="created-subject">{JSON.stringify(workspace.subjects.at(-1))}</output>
    <output hidden data-testid="memory-fixture">{JSON.stringify(workspace.preferences.pipMemory ?? {})}</output>
    <output hidden data-testid="command-destination">{JSON.stringify({ route: workspace.route, task: workspace.taskDueView })}</output>
    <output hidden data-testid="subject-tree">{JSON.stringify(workspace.subjects[0])}</output>
    {workspace.route === 'assistant' && <div style={{ height: 720 }}><AssistantChat /></div>}
  </main>;
}

createRoot(document.getElementById('root')!).render(
  <AppProvider workspace={{ initial: { subjects: [withSyllabus ? mentionSubject : subject], notes: [privateNote], tasks: withSyllabus ? [fixtureTask] : [], focusHistory: withSyllabus ? fixtureHistory : [], sessions: withSyllabus ? fixtureSchedule : [] } as never, writer: { flush: async () => {}, save: async () => {} } }}>
    <AuthProvider><AssistantProvider><Fixture /></AssistantProvider></AuthProvider>
  </AppProvider>,
);
