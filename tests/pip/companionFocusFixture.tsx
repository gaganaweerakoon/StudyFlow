// Full desktop Companion Inbox, workspace and Focus route, synthetic browser storage only.
import { startTransition, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AssistantProvider, useAssistant } from '../../src/assistant/AssistantContext';
import { NotesView } from '../../src/components/views/NotesView';
import { FocusTimerView } from '../../src/components/views/FocusTimerView';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import '../../src/index.css';

const scope = 'synthetic-companion-focus-card';
const workspaceKey = 'qa-companion-focus-workspace';

function Surface() {
  const app = useApp();
  const assistant = useAssistant();
  useEffect(() => { app.setRoute('assistant'); }, [app.setRoute]);
  return <>
    <nav aria-label="Synthetic workspace controls">
      <button onClick={() => app.setRoute('assistant')}>Open Companion fixture</button>
      <button onClick={() => app.resetFocusTimer()}>Reset timer fixture</button>
      <button onClick={() => app.toggleTaskStatus('qa-task')}>Complete exact task fixture</button>
      <button onClick={() => app.deleteTasks(['qa-task'])}>Remove exact task fixture</button>
      <button onClick={() => app.updateTask('qa-task', { title: 'Changed exact task title' })}>Rename exact task fixture</button>
      <button onClick={() => app.updateTask('qa-task', { subjectId: 'qa-maths' })}>Move exact task fixture</button>
      <button onClick={() => app.updateSubject('qa-physics', { archived: true })}>Archive exact subject fixture</button>
      <button onClick={() => {
        startTransition(() => app.toggleFocusRunning());
        // Same event and actual Companion button. A prior queued local Start
        // must win without an incorrect Inbox marker or route change.
        document.querySelector<HTMLButtonElement>('[data-companion-message-id="qa-pending"] button')?.click();
      }}>Queue original timer then click Companion card</button>
      <button onClick={() => {
        startTransition(() => app.toggleTaskStatus('qa-task'));
        document.querySelector<HTMLButtonElement>('[data-companion-message-id="qa-pending"] button')?.click();
      }}>Queue exact Task completion then click Companion card</button>
      <button onClick={() => {
        const card = document.querySelector('[data-companion-message-id="qa-pending"]');
        const controls = [...(card?.querySelectorAll('button') ?? [])];
        startTransition(() => controls.find(button => button.textContent?.trim()==='Later')?.click());
        controls.find(button => button.textContent?.trim()==='Start 10 min')?.click();
      }}>Queue Later then click old Companion card</button>
    </nav>
    <output hidden data-testid="companion-focus-state">{JSON.stringify({
      route:app.route, timer:app.focusTimer, tasks:app.tasks, subjects:app.subjects,
      history:app.focusHistory, acceptance:assistant.companionThread.messages
        .find(message=>message.id==='qa-pending')?.suggestion?.accepted ?? false,
    })}</output>
    {app.route==='focus' ? <FocusTimerView/> : app.route==='notes' ? <NotesView/> : <main style={{height:800}}><AssistantChat/></main>}
  </>;
}

const seed = JSON.parse(localStorage.getItem(workspaceKey)||'null') as WorkspaceSnapshot;
if (!seed) throw new Error('Synthetic workspace was not initialized');
createRoot(document.getElementById('root')!).render(
  <AppProvider workspace={{initial:seed,writer:{
    async flush(){},
    async save(snapshot){localStorage.setItem(workspaceKey,JSON.stringify(snapshot));},
  }}}>
    <AuthProvider><AssistantProvider browserScope={scope}><Surface/></AssistantProvider></AuthProvider>
  </AppProvider>,
);
