import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { FloatingAssistant } from '../../src/assistant/FloatingAssistant';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { StudySession, Subject, TaskItem } from '../../src/types/studyflow';
import '../../src/index.css';

const floating = new URLSearchParams(location.search).get('surface') === 'floating';
const today = '2028-02-29';
const twinTitle = 'Shared worksheet';

function subject(id: string, name: string): Subject {
  return {
    ...INITIAL_SUBJECTS[0], id, name, code: '', archived: false,
    units: [{ id: id + '-unit-a', title: 'Foundations' }, { id: id + '-unit-b', title: 'Applied topics' }],
    chapters: [
      { id: id + '-chapter-a', unitId: id + '-unit-a', title: 'Shared chapter', topics: [] },
      { id: id + '-chapter-b', unitId: id + '-unit-b', title: 'Shared chapter', topics: [] },
    ],
  };
}

function task(id: string, subjectId: string, dueDate: string): TaskItem {
  return { id, subjectId, title: twinTitle, dueDate, dueLabel: dueDate,
    status: 'todo', priority: 'medium', estimatedMinutes: 30, description: '', subtasks: [] };
}

function session(id: string, hour: number): StudySession {
  return { id, title: twinTitle, date: today, dayIndex: 1, startHour: hour, durationHours: 1,
    subjectId: 'synthetic-phys', blockType: 'study', status: 'upcoming' };
}

const initial: WorkspaceSnapshot = {
  theme:'dark', accentColor:'#818cf8', density:'comfortable', dashboardWidgets:[],
  subjects:[subject('synthetic-phys','Physics'),subject('synthetic-maths','Maths')],
  tasks:[task('phys-a','synthetic-phys',today),task('phys-b','synthetic-phys',today),
    task('phys-c','synthetic-phys','2028-03-01'),task('maths-a','synthetic-maths',today)],
  sessions:[session('session-a',9),session('session-b',11)],
  notes:[],decks:[],quizzes:[],goals:[],folders:[],exams:[],flashcards:[],
  focusHistory:[],challenges:[],xpPoints:0,notifications:[],
  preferences: {
    name: 'Synthetic learner', email: '', major: '',
    pomodoroFocusMin: 25, pomodoroBreakMin: 5, breaksEnabled: true, autoStartBreaks: false,
    ambientSound: 'None', desktopNotifications: false, examReminders: false, weeklyDigest: false,
    reducedMotion: true, highContrastText: false, showFocusStreak: false, localBackupAuto: false,
  },
};

function Surface() {
  const app = useApp();
  useEffect(() => { if (!floating) app.setRoute('assistant'); }, [app.setRoute]);
  return <>
    <output hidden data-testid="command-destination">
      {JSON.stringify({
        route: app.route, task: app.taskDueView, calendar: app.calendarEventToOpen,
        subjectId: app.selectedSubjectId, chapterId: app.chapterToOpen,
      })}
    </output>
    <output hidden data-testid="workspace-records">
      {JSON.stringify({tasks: app.tasks, sessions: app.sessions, subjects: app.subjects})}
    </output>
    {floating ? <FloatingAssistant /> : app.route === 'assistant' ? <AssistantChat /> : (
      <button type="button" onClick={() => app.setRoute('assistant')}>Return to fixture Pip</button>
    )}
  </>;
}

const writer = {
  async flush() {},
  async save() {
    // Evidence even when an unexpected save rejection gets swallowed by autosave.
    sessionStorage.setItem('pip-picker-unexpected-write','1');
    throw Error('The synthetic picker fixture must not persist workspace changes.');
  },
};

createRoot(document.getElementById('root')!).render(
  <AppProvider workspace={{ initial, writer }}>
    <AuthProvider>
      <AssistantProvider browserScope="pip-picker-fixture">
        <Surface />
      </AssistantProvider>
    </AuthProvider>
  </AppProvider>,
);
