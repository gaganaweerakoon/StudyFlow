// Real AppProvider, Pip and Focus view with disposable storage only.
import { startTransition, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AssistantProvider, useAssistant } from '../../src/assistant/AssistantContext';
import { FocusTimerView } from '../../src/components/views/FocusTimerView';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import '../../src/index.css';

function Surface() {
  const app = useApp();
  const assistant = useAssistant();
  useEffect(() => { app.setRoute('assistant'); }, [app.setRoute]);
  return <>
    <button onClick={() => app.setRoute('assistant')}>Open Pip fixture</button>
    <button onClick={() => app.toggleFocusRunning()}>Start local Focus while awaiting Pip</button>
    <button onClick={() => app.resetFocusTimer()}>Reset local Focus while awaiting Pip</button>
    <button onClick={() => assistant.setIncludeContext(!assistant.includeContext)}>Toggle synthetic Workspace</button>
    <button onClick={() => {
      const baseline=app.focusTimer;
      const workspaceEpoch=app.getTaskWorkspaceEpoch();
      const timerEpoch=app.getPipFocusTimerEpoch();
      const start={mode:'Countdown' as const,minutes:25,subjectId:'qa-physics',taskTitle:'Competing Pip timer'};
      startTransition(() => app.toggleFocusRunning());
      localStorage.setItem('qa-same-task-admission', String(workspaceEpoch !== undefined && app.startPipFocusTimer(start,{
        intent:{mode:'Countdown',minutes:25}, baseline, workspaceEpoch, timerEpoch,
        pomodoroMinutes:app.preferences.pomodoroFocusMin, stillAuthorized:()=>true,
      }) !== undefined));
    }}>Queue local timer before testing Pip admission</button>
    <output hidden data-testid="focus-state">{JSON.stringify({
      timer:app.focusTimer, history:app.focusHistory, sessions:app.sessions,
      pomodoroMin:app.preferences.pomodoroFocusMin, route:app.route,
    })}</output>
    {app.route === 'focus' ? <FocusTimerView /> : <main style={{ height: 760 }}><AssistantChat /></main>}
  </>;
}

const seed = JSON.parse(localStorage.getItem('qa-focus-start') || 'null') as WorkspaceSnapshot;
if (!seed) throw new Error('Synthetic seed required');
localStorage.setItem('studyflow.assistant.settings.v1', JSON.stringify({ provider: 'gemini', timezone: 'UTC' }));
createRoot(document.getElementById('root')!).render(
  <AppProvider workspace={{initial:seed,writer:{async flush() {},async save(snapshot) {
    localStorage.setItem('qa-focus-start', JSON.stringify(snapshot));
  }}}}>
    <AuthProvider><AssistantProvider browserScope="synthetic-pip-focus-start"><Surface /></AssistantProvider></AuthProvider>
  </AppProvider>,
);
