// Isolated acceptance entry. The production index never imports this file.
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { SyllabusImport } from '../../src/notes/SyllabusImport';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const privateNote = {
  id: 'fixture-note', title: 'Local Source', subjectId: 'syllabus-test', content: 'DO_NOT_SEND_EXCLUDED_NOTE_79D',
  folderId: '', tags: [], linkedResources: [], attachments: [], pdfHighlights: [], pinned: false, updatedAt: '',
};
const subject = { ...INITIAL_SUBJECTS[0], id: 'syllabus-test', name: 'Fixture Subject', chapters: [], units: [] };

function Fixture() {
  const workspace = useApp();
  return <main className="min-h-screen p-4">
    <SyllabusImport subject={subject.id} />
    <button type="button" className="h-9 min-w-40" onClick={() => workspace.setRoute('assistant')}>Open chat fixture</button>
    <output hidden data-testid="subject-tree">{JSON.stringify(workspace.subjects[0])}</output>
    {workspace.route === 'assistant' && <div style={{ height: 720 }}><AssistantChat /></div>}
  </main>;
}

createRoot(document.getElementById('root')!).render(
  <AppProvider workspace={{ initial: { subjects: [subject], notes: [privateNote] } as never, writer: { flush: async () => {}, save: async () => {} } }}>
    <AuthProvider><AssistantProvider><Fixture /></AssistantProvider></AuthProvider>
  </AppProvider>,
);
