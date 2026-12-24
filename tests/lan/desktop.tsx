import { reviews } from '../../src/companion/desktopExchange';
import { toPhone } from '../../src/companion/desktopRecords';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { loadSnapshot, snapshotWriter } from '../../src/desktop/storage';
import { DesktopPairing, PublishCompanionCalendar } from '../../src/companion/DesktopPairing';
function Surface() {
  const app = useApp();
  Object.assign(window, { fixture: app, reviews, records: () => toPhone(app.companionWorkspace) });
  return <><PublishCompanionCalendar />{location.search.includes("pair") && <DesktopPairing />}</>;
}
async function start() {
  const state = await loadSnapshot<WorkspaceSnapshot>('workspace');
  const writer = snapshotWriter<WorkspaceSnapshot>('workspace', state?.revision ?? 0);
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={{ initial: state?.data, writer }}>
      <Surface />
    </AppProvider>,
  );
}
void start();
