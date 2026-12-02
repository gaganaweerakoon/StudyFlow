// Isolated acceptance entry. The production index never imports this file.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { NotesView } from '../../src/components/views/NotesView';
import { FloatingAssistant } from '../../src/assistant/FloatingAssistant';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { isTauri, loadSnapshot, snapshotWriter, type StoredSnapshot } from '../../src/desktop/storage';
import { desktopAssistantBridge, type HistoryDocument } from '../../src/desktop/assistantBridge';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

function Surface() {
  const app = useApp();
  return app.route === 'notes' ? <><button onClick={() => app.setRoute('assistant')}>Back to Pip</button><output data-note={app.selectedNoteId}>{app.notes.find(n => n.id === app.selectedNoteId)?.content}</output>{isTauri() && <><NotesView /><FloatingAssistant /></>}</> : <AssistantChat />;
}
async function start() {
  const native = isTauri();
  const saved = native ? await loadSnapshot<WorkspaceSnapshot>('workspace') : null;
  const synthetic = { subjects:[{...INITIAL_SUBJECTS[0],id:'chem',name:'Chemistry',code:'CHEM',chapters:isTauri()?[]:[{id:'calculations',unitId:'redox',title:'Chemical Calculations',topics:[]},{id:'oxidation',unitId:'redox',title:'Oxidation Numbers',topics:[]}],units:isTauri()?[{id:'first',title:'Foundations'},{id:'second',title:'Bonding'},{id:'redox',title:'Redox'}]:[{id:'redox',title:'Redox'}]}] };
  const initial = saved?.data ?? (native ? null : JSON.parse(localStorage.getItem('disposable') ?? 'null')) ?? synthetic;
  // Both acceptance modes exercise the desktop persistence contract. Only native
  // uses real Tauri IPC here; the browser uses disposable per-test local storage.
  function readBrowserStorage<T>(key: string): StoredSnapshot<T> | null {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null');
    return raw ? { data: raw, revision: Number(localStorage.getItem(key + '-rev') ?? 0) } : null;
  }
  async function saveBrowserStorage<T>(key: string, revision: number, data: T) {
    const current = Number(localStorage.getItem(key + '-rev') ?? 0);
    if (current !== revision) throw Error('Disposable storage revision conflict');
    localStorage.setItem(key, JSON.stringify(data));
    localStorage.setItem(key + '-rev', String(revision + 1));
    return revision + 1;
  }
  const browserWorkspace = readBrowserStorage<WorkspaceSnapshot>('disposable');
  const writer = native
    ? snapshotWriter<WorkspaceSnapshot>('workspace', saved?.revision ?? 0)
    : snapshotWriter<WorkspaceSnapshot>('workspace', browserWorkspace?.revision ?? 0, {
      load: async () => readBrowserStorage<WorkspaceSnapshot>('disposable'),
      save: async (_document, revision, data) => {
        if (sessionStorage.getItem('failSave')) throw Error('Disposable storage failure');
        return saveBrowserStorage('disposable', revision, data);
      },
    });
  const history = native
    ? await loadSnapshot<HistoryDocument>('assistant_history')
    : readBrowserStorage<HistoryDocument>('disposable-history');
  const historyWriter = native
    ? snapshotWriter<HistoryDocument>('assistant_history', history?.revision ?? 0)
    : snapshotWriter<HistoryDocument>('assistant_history', history?.revision ?? 0, {
      load: async () => readBrowserStorage<HistoryDocument>('disposable-history'),
      save: async (_document, revision, data) => saveBrowserStorage('disposable-history', revision, data),
    });
  const bridge = desktopAssistantBridge(
    history?.data ?? { conversations: [] }, { records: [] }, historyWriter.save, async () => {},
  );
  createRoot(document.getElementById('root')!).render(<AppProvider workspace={{ initial, writer }}>
    <AuthProvider><AssistantProvider desktopHistory={bridge.history}><Surface /></AssistantProvider></AuthProvider>
  </AppProvider>);
  if (native) void import('./nativeAcceptance').then(({runNativeAcceptance}) => runNativeAcceptance());
}
void start();
