import { openDesktopWorkspace } from './desktop/workspaceHost';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import App from './App.tsx';
import { isTauri } from './desktop/storage';
import { isSitesBuild, openSiteWorkspace } from './siteMode';
import './index.css';

const root = createRoot(document.getElementById('root')!);

async function start() {
  if (new URLSearchParams(window.location.search).get('window') === 'focus-timer') {
    const { FocusOverlayWindow } = await import('./components/focus/FocusOverlayWindow');
    root.render(<FocusOverlayWindow />);
    return;
  }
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
    // The existing v1 store stays local until a verified native unlock and reviewed migration.
    const host = await openDesktopWorkspace();
    await getCurrentWindow().onCloseRequested(async event => {
      try {
        await host.flush();
      } catch (error) {
        if (!window.confirm(`Workspace changes could not be saved. Close anyway?\n\n${String(error)}`)) {
          event.preventDefault();
        }
      }
    });
    root.render(<App workspace={host.workspace} desktopHistory={host.desktopHistory} desktopUsage={host.desktopUsage} />);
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
