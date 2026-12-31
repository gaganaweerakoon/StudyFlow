// Verifies the explicit StudyFlow Offline entry points, capabilities, and native
// Cargo feature configuration without rewriting tracked source files.
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { normalize } from '../.studyflow-preview/src/sleep.mjs';

const load = (p) => readFileSync(p, 'utf8').replaceAll('\r', '');

// 1. Verify overnight sleep normalization invariants.
const pair = [0, 23].map((startHour) => ({
  date: '2026-12-31',
  title: 'Sleep',
  blockType: 'sleep',
  startHour,
  durationHours: startHour ? 1 : 5,
}));
assert.deepEqual(normalize(pair), [{ ...pair[1], durationHours: 6 }]);
assert.deepEqual(normalize([pair[1]]), [pair[1]]);
assert.deepEqual(normalize(normalize(pair)), normalize(pair));

// 2. Verify explicit Offline frontend entry points & capability modules exist.
for (const required of [
  '.studyflow-preview/index.offline.html',
  'vite.offline.config.ts',
  '.studyflow-preview/src/main.offline.tsx',
  '.studyflow-preview/src/OfflineApp.tsx',
  '.studyflow-preview/src/OfflineImport.tsx',
  '.studyflow-preview/src/firebase/offlineAuth.ts',
  '.studyflow-preview/src/domain/capabilities.ts',
  '.studyflow-preview/src/assistant/outbound.ts',
  '.studyflow-preview/src/assistant/review.css',
  '.studyflow-preview/src/assistant/today/today.ts',
  '.studyflow-preview/src/assistant/today/TodayPanel.tsx',
  '.studyflow-preview/src/assistant/recovery/Recovery.tsx',
  '.studyflow-preview/src/assistant/localCompanion/LocalPip.tsx',
  'src-tauri/tauri.offline.conf.json',
  'src-tauri/src/offline_commands.rs',
]) {
  assert.ok(existsSync(required), `Missing explicit Offline module: ${required}`);
}

// 3. Verify explicit Offline shell, auth stub, and Tauri feature registration.
const offlineApp = load('.studyflow-preview/src/OfflineApp.tsx');
const shell = load('.studyflow-preview/src/components/shell/StudyFlowShell.tsx');
const offlineMain = load('.studyflow-preview/src/main.offline.tsx');
const offlineAuth = load('.studyflow-preview/src/firebase/offlineAuth.ts');
const settings = load('.studyflow-preview/src/components/views/SettingsView.tsx');
const sidebar = load('.studyflow-preview/src/components/shell/Sidebar.tsx');
const native = load('src-tauri/src/main.rs');
const cargo = load('src-tauri/Cargo.toml');
const offlineConf = JSON.parse(load('src-tauri/tauri.offline.conf.json'));

assert(offlineMain.includes("setActiveEdition('offline')"));
assert(offlineMain.includes('window.offlineHost = host'));
assert(offlineMain.includes('backupOnExit()'));
assert(shell.includes('<FloatingAssistant />') && shell.includes('return <AiAssistantView />;'));
assert(offlineApp.includes('<UpdateProvider>') && offlineApp.includes('<StudyFlowShell showOnboarding={false} />'));
assert(!/AuthenticatedAppGate|NativeCalendarSyncHost|PublishCompanionCalendar|<TopBar/.test(offlineApp));
assert(!/firebase\/auth|signInWithPopup|onAuthStateChanged/.test(offlineAuth));
assert(settings.includes("id: 'assistant'") && settings.includes('<AssistantSettings privacyPanel=') && settings.includes('<OfflineImport />'));
assert(!sidebar.includes('<OfflineImport'));

assert.equal(offlineConf.identifier, 'io.github.gaganaweerakoon.studyflowoffline');
assert.equal(offlineConf.productName, 'StudyFlow Offline');
assert.equal(offlineConf.build.beforeBuildCommand, 'bun run build:offline');
assert.equal(offlineConf.build.beforeDevCommand, 'bun run dev:offline');
const baseConf = JSON.parse(load('src-tauri/tauri.conf.json'));
assert.equal(offlineConf.version, baseConf.version, 'Desktop versions have drifted');
assert.equal(offlineConf.version, JSON.parse(load('package.json')).version);
assert.deepEqual(offlineConf.plugins.updater, baseConf.plugins.updater, 'Updater key or endpoint drift');
assert.equal(offlineConf.bundle.createUpdaterArtifacts, true);
assert.match(cargo, /\[features\][\s\S]*offline\s*=\s*\[\]/);

const offlineHandlerBlock = native.split('#[cfg(feature = "offline")]\n    let builder = builder.invoke_handler(tauri::generate_handler![')[1]?.split(']);')[0];
assert.ok(offlineHandlerBlock, 'Expected explicit #[cfg(feature = "offline")] invoke_handler block in src-tauri/src/main.rs');
for (const command of [
  'assistant_chat',
  'assistant_saved_providers',
  'update_assistant_key',
  'cancel_assistant_chat',
  'offline_commands::offline_copy',
  'offline_commands::backup_info',
  'save_snapshot',
  'load_snapshot',
  'focus_window::open_focus_overlay',
  'focus_window::sync_focus_overlay_state',
  'updater::check_for_app_update',
  'updater::download_app_update',
  'updater::prepare_for_update_install',
  'updater::install_and_relaunch_update',
  'updater::open_external_url',
]) {
  assert(
    offlineHandlerBlock.split(',').some((name) => name.trim() === command),
    `Missing offline command in #[cfg(feature = "offline")] handler: ${command}`,
  );
}
assert(!/google::|companion::|sync_replica_/.test(offlineHandlerBlock));

console.log('StudyFlow Offline explicit entry points, capabilities, and Cargo feature registration verified (zero source rewriting).');
