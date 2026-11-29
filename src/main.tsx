import { desktopAssistantBridge } from './desktop/assistantBridge';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import App from './App.tsx';
import type { Conversation } from './assistant/AssistantContext';
import type { CompanionThreadState } from './assistant/companion';
import type { UsageEntry } from './assistant/usage';
import type { WorkspaceSnapshot } from './context/AppContext';
import { isTauri, loadSnapshot, snapshotWriter } from './desktop/storage';
import { isSitesBuild, openSiteWorkspace } from './siteMode';
import './index.css';

type AssistantHistoryDocument = {
  conversations: Conversation[];
  companion?: CompanionThreadState;
};

const root = createRoot(document.getElementById('root')!);

async function start() {
  const path = window.location.pathname.replace(/\/$/, '');
  if (path === '/mobile' || window.location.hash === '#/mobile') {
    const { MobileCompanionApp } = await import('./mobile/MobileCompanionApp');
    root.render(<MobileCompanionApp />);
    return;
  }

  if (!isTauri()) {
    try {
      root.render(<App workspace={isSitesBuild ? await openSiteWorkspace() : undefined} />);
    } catch {
      root.render(<div className="space-y-3 p-5" role="alert">
        <p>StudyFlow could not open browser storage.</p>
        <button type="button" className="underline" onClick={() => void start()}>Try again</button>
      </div>);
    }
    return;
  }

  root.render(<p role="status" className="p-5">Opening your StudyFlow workspace…</p>);
  try {
    const [saved, usage, history] = await Promise.all([
      loadSnapshot<WorkspaceSnapshot>('workspace'),
      loadSnapshot<{ records: UsageEntry[] }>('assistant_usage'),
      loadSnapshot<AssistantHistoryDocument>('assistant_history'),
    ]);
    const usageWriter = snapshotWriter<{ records: UsageEntry[] }>('assistant_usage', usage?.revision ?? 0);
    const historyWriter = snapshotWriter<AssistantHistoryDocument>('assistant_history', history?.revision ?? 0);
    const writer = snapshotWriter<WorkspaceSnapshot>('workspace', saved?.revision ?? 0);
    await getCurrentWindow().onCloseRequested(async event => {
      try {
        await Promise.all([writer.flush(), usageWriter.flush(), historyWriter.flush()]);
      } catch (error) {
        if (!window.confirm(`Workspace changes could not be saved. Close anyway?\n\n${String(error)}`)) {
          event.preventDefault();
        }
      }
    });
    const assistant = desktopAssistantBridge(
      history?.data ?? { conversations: [] },
      usage?.data ?? { records: [] },
      historyWriter.save,
      usageWriter.save,
    );
    root.render(<App
      workspace={{ initial: saved?.data, writer }}
      desktopHistory={assistant.history}
      desktopUsage={assistant.usage}
    />);
  } catch (error) {
    root.render(
      <div className="space-y-3 p-5" role="alert">
        <h1>StudyFlow could not open your workspace</h1>
        <p>{String(error)}</p>
        <button type="button" className="underline" onClick={() => void start()}>Try again</button>
      </div>
    );
  }
}

void start();
