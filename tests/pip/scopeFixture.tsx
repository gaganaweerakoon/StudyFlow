// Isolated A01 conversation-scope acceptance entry. The production index never imports this file.
import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { localDay } from '../../src/assistant/workspaceContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { Subject } from '../../src/types/studyflow';
import '../../src/index.css';

declare global {
  interface Window {
    __scopeFixture?: {
      setPhysicsArchived: (archived: boolean) => void;
      setDuplicatePhysics: (enabled: boolean) => void;
    };
  }
}

function isoOffset(days: number): string {
  const date = new Date(localDay() + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function createSyntheticWorkspace(): WorkspaceSnapshot {
  const today = localDay();
  const yesterday = isoOffset(-1);
  const base = INITIAL_SUBJECTS[0];
  const subjects: Subject[] = [
    {
      ...base,
      id: 'sub-cmaths',
      name: 'සංයුක්ත ගණිතය',
      code: '',
      color: '#2563eb',
      units: [{ id: 'unit-calc', title: 'කලනය' }],
      chapters: [
        {
          id: 'ch-int',
          unitId: 'unit-calc',
          title: 'අනුකලනය',
          topics: [
            { id: 't-cm-1', title: 'Basic Integration', completed: true, difficulty: 'medium', confidence: 4, revisionStatus: 'mastered' },
            { id: 't-cm-2', title: 'Integration by Parts', completed: false, difficulty: 'hard', confidence: 2, revisionStatus: 'in_review' },
          ],
        },
      ],
    },
    {
      ...base,
      id: 'sub-phys',
      archived: false,
      name: 'භෞතික විද්‍යාව',
      code: '',
      color: '#7c3aed',
      units: [{ id: 'unit-mech', title: 'යාන්ත්‍ර විද්‍යාව' }],
      chapters: [
        {
          id: 'ch-kin',
          unitId: 'unit-mech',
          title: 'චලිතය',
          topics: [
            { id: 't-ph-1', title: 'Velocity-Time Graphs', completed: true, difficulty: 'easy', confidence: 5, revisionStatus: 'mastered' },
            { id: 't-ph-2', title: 'Projectile Motion', completed: true, difficulty: 'medium', confidence: 4, revisionStatus: 'mastered' },
          ],
        },
      ],
    },
    {
      ...base,
      id: 'chem',
      name: 'Chemistry',
      code: 'CHEM',
      color: '#059669',
      units: [{ id: 'redox', title: 'Redox' }],
      chapters: [
        { id: 'calculations', unitId: 'redox', title: 'Chemical Calculations', topics: [] },
      ],
    },
  ];

  return {
    subjects,
    sessions: [
      {
        id: 'sess-cmaths',
        title: 'Maths Integration Drill',
        date: today,
        startHour: 9,
        durationHours: 1,
        subjectId: 'sub-cmaths',
        status: 'upcoming',
        blockType: 'study',
      },
      {
        id: 'sess-phys',
        title: 'Physics Mechanics Lab',
        date: today,
        startHour: 11,
        durationHours: 1,
        subjectId: 'sub-phys',
        status: 'upcoming',
        blockType: 'study',
      },
    ],
    tasks: [
      {
        id: 'task-cmaths-today',
        title: 'Maths Integration Sheet',
        dueDate: today,
        dueLabel: 'Today',
        status: 'todo',
        priority: 'high',
        estimatedMinutes: 45,
        description: '',
        subtasks: [],
        subjectId: 'sub-cmaths',
      },
      {
        id: 'task-cmaths-overdue',
        title: 'Maths Overdue Vectors',
        dueDate: yesterday,
        dueLabel: 'Yesterday',
        status: 'todo',
        priority: 'high',
        estimatedMinutes: 30,
        description: '',
        subtasks: [],
        subjectId: 'sub-cmaths',
      },
      {
        id: 'task-phys-today',
        title: 'Physics Kinematics Set',
        dueDate: today,
        dueLabel: 'Today',
        status: 'todo',
        priority: 'medium',
        estimatedMinutes: 40,
        description: '',
        subtasks: [],
        subjectId: 'sub-phys',
      },
    ],
    notes: [
      {
        id: 'note-cmaths',
        title: 'Integration Formula Sheet',
        subjectId: 'sub-cmaths',
        syllabusLinks: { unitIds: ['unit-calc'], chapterIds: ['ch-int'] },
        tags: ['calculus'],
        content: 'Combined maths integration notes.',
        updatedAt: today,
      },
      {
        id: 'note-phys',
        title: 'Kinematics Equations',
        subjectId: 'sub-phys',
        syllabusLinks: { unitIds: ['unit-mech'], chapterIds: ['ch-kin'] },
        tags: ['mechanics'],
        content: 'Physics kinematics notes.',
        updatedAt: today,
      },
    ],
    exams: [],
    goals: [],
    decks: [],
    flashcards: [],
    quizzes: [],
    focusHistory: [],
  } as unknown as WorkspaceSnapshot;
}

function Surface() {
  const app = useApp();

  useEffect(() => {
    window.__scopeFixture = {
      setPhysicsArchived(archived: boolean) {
        app.updateSubject('sub-phys', { archived });
      },
      setDuplicatePhysics(enabled: boolean) {
        const existing = app.subjects.find((s) => s.name === 'Physics Paper 2');
        if (enabled && !existing) {
          const { id: _id, chapters: _chapters, ...base } = INITIAL_SUBJECTS[0];
          app.addSubject({
            ...base,
            name: 'Physics Paper 2',
            code: '',
            color: '#db2777',
            units: [],
          });
        } else if (!enabled && existing) {
          app.deleteSubject(existing.id);
        }
      },
    };
    return () => {
      delete window.__scopeFixture;
    };
  }, [app]);

  return app.route === 'notes' ? (
    <>
      <button onClick={() => app.setRoute('assistant')}>Back to Pip</button>
      <output data-note={app.selectedNoteId}>
        {app.notes.find((n) => n.id === app.selectedNoteId)?.content}
      </output>
    </>
  ) : (
    <AssistantChat />
  );
}

function start() {
  const saved = JSON.parse(localStorage.getItem('scope_disposable') ?? 'null');
  const initial = saved ?? createSyntheticWorkspace();
  if (!saved) localStorage.setItem('scope_disposable', JSON.stringify(initial));
  const writer = {
    async flush() {},
    async save(data: WorkspaceSnapshot) {
      if (sessionStorage.getItem('failSave')) throw Error('Disposable storage failure');
      localStorage.setItem('scope_disposable', JSON.stringify(data));
    },
  };
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={{ initial, writer }}>
      <AuthProvider>
        <AssistantProvider browserScope="scope-acceptance">
          <Surface />
        </AssistantProvider>
      </AuthProvider>
    </AppProvider>,
  );
}

start();
