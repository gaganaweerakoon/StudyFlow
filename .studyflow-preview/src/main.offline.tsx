import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { setActiveEdition } from './domain/capabilities';
import './index.css';

setActiveEdition('offline');

const root = createRoot(document.getElementById('root')!);

async function start() {
  if (getCurrentWindow().label === 'pip') {
    const { PipWindow } = await import('./assistant/PipWindow');
    root.render(<PipWindow />);
    return;
  }
  if (new URLSearchParams(window.location.search).get('window') === 'focus-timer') {
    const { FocusOverlayWindow } = await import('./components/focus/FocusOverlayWindow');
    root.render(<FocusOverlayWindow />);
    return;
  }

  root.render(
    <p role="status" className="p-5">
      Opening your StudyFlow Offline workspace…
    </p>,
  );
  try {
    const [{ openDesktopWorkspace }, { default: OfflineApp }, { backupOnExit }] = await Promise.all([
      import('./desktop/workspaceHost'), import('./OfflineApp'), import('./OfflineImport'),
    ]);
    const host = await openDesktopWorkspace();
    host.workspace.offlineAchievements = true;
    host.workspace.capabilities = {
      interruptedFocusRecovery: true,
      periodicTimerCheckpoints: true,
      historyRecordEditing: true,
      offlineAchievements: true,
    };
    window.offlineHost = host;
    await getCurrentWindow().onCloseRequested(async (event) => {
      try {
        await host.flush();
        await backupOnExit();
      } catch (error) {
        if (
          !window.confirm(
            `Workspace changes could not be saved. Close anyway?\n\n${String(error)}`,
          )
        ) {
          event.preventDefault();
        }
      }
    });
    root.render(
      <OfflineApp
        workspace={host.workspace}
        desktopHistory={host.desktopHistory}
        desktopUsage={host.desktopUsage}
      />,
    );
  } catch (error) {
    root.render(
      <div className="space-y-3 p-5" role="alert">
        <h1>StudyFlow Offline could not open your workspace</h1>
        <p>{String(error)}</p>
        <button type="button" className="underline" onClick={() => void start()}>
          Try again
        </button>
      </div>,
    );
  }
}

void start();
