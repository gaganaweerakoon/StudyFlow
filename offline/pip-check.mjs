// Static integration checks against the explicit Offline entry points, Cargo
// feature gates, and synthetic overnight sleep migration. Does not start the
// provider or access real user files.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { normalize } from '../src/sleep.mjs';

const read = (p) => readFileSync(p, 'utf8').replaceAll('\r\n', '\n');

const offlineApp = read('src/OfflineApp.tsx');
const offlineMain = read('src/main.offline.tsx');
const offlineVite = read('vite.offline.config.ts');
const offlineHtml = read('index.offline.html');
const native = read('src-tauri/src/main.rs');
const settings = read('src/assistant/AssistantSettings.tsx');
const settingsView = read('src/components/views/SettingsView.tsx');
const sidebar = read('src/components/shell/Sidebar.tsx');
const config = JSON.parse(read('src-tauri/tauri.offline.conf.json'));
const auth = read('src/firebase/offlineAuth.ts');
const importer = read('src/OfflineImport.tsx');
const dbImport = read('src/desktop/databaseImport.ts');
const gemini = read('src-tauri/assistant/src/lib.rs');
const credentials = read('src-tauri/src/credentials.rs');

assert.equal(config.identifier, 'io.github.gaganaweerakoon.studyflowoffline');
assert.equal(config.productName, 'StudyFlow Offline');
const connect = config.app.security.csp
  .split(';')
  .map((s) => s.trim())
  .find((s) => s.startsWith('connect-src '));
const addOn = JSON.parse(read('src/chatgpt/config.json'));
if (addOn.origin) {
  assert.match(addOn.origin, /^https:\/\/studyflow-connect\.[a-z0-9-]+\.workers\.dev$/);
  assert.match(addOn.sha256, /^[0-9a-f]{64}$/);
  assert(addOn.size > 0 && addOn.size <= 256000);
}
assert.equal(connect, "connect-src 'self' ipc: http://ipc.localhost" +
  (addOn.origin ? ' ' + addOn.origin + ' ' + addOn.origin.replace('https:', 'wss:') : ''));
assert.doesNotMatch(offlineHtml, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
assert.match(offlineVite, /__STUDYFLOW_EDITION__:\s*JSON\.stringify\('offline'\)/);
assert.match(offlineVite, /offlineAuth\.ts/);

assert.match(auth, /user:\s*null/);
assert.doesNotMatch(auth, /firebase\/auth|signInWithPopup|onAuthStateChanged/);

assert.match(offlineMain, /setActiveEdition\('offline'\)/);
assert.match(offlineMain, /host\.workspace\.offlineAchievements\s*=\s*true/);
assert.match(offlineMain, /await openDesktopWorkspace\(\)/);
assert.match(offlineMain, /window=focus-timer|focus-timer/);

assert.match(offlineApp, /<AssistantProvider[^>]*desktopUsage=\{desktopUsage\}[^>]*desktopHistory=\{desktopHistory\}/);
assert.match(offlineApp, /<UpdateProvider>/);
assert.doesNotMatch(
  offlineApp,
  /<(?:AuthenticatedAppGate|DesktopAppGate|AuthLandingPage|PublishCompanionCalendar|NativeCalendarSyncHost|TopBar)\b/,
);

assert.match(sidebar, /id:\s*'assistant'/);
assert.doesNotMatch(sidebar, /<OfflineImport\b/);
assert.match(settingsView, /<OfflineImport\b/);
assert.match(settings, /<ProviderSettings\b/);
assert.match(settings, /!getEditionCapabilities\(\)\.localCompanionSync[\s\S]*<PhoneDeliverySettings \/>/);

assert.match(native, /#\[cfg\(feature = "offline"\)\]\s*mod offline_commands;/);
assert.match(native, /#\[cfg\(not\(feature = "offline"\)\)\]\s*mod google;/);
assert.match(native, /#\[cfg\(not\(feature = "offline"\)\)\]\s*mod companion;/);
assert.match(native, /\.manage\(ActiveChat::default\(\)\)/);
assert.match(native, /\.manage\(focus_window::FocusOverlayState::default\(\)\)/);
assert.match(native, /\.manage\(updater::UpdaterState::default\(\)\)/);
assert.match(native, /tauri_plugin_updater/);
assert.match(native, /tauri_plugin_process/);
assert.match(native, /studyflow_assistant::stream\(/);
assert.match(credentials, /StudyFlowOffline\/API\//);

assert.match(gemini, /https:\/\/generativelanguage\.googleapis\.com\//);
assert.match(gemini, /\.https_only\(true\)/);
assert.match(gemini, /\.redirect\(Policy::none\(\)\)/);
assert.match(gemini, /\.header\("x-goog-api-key", key\)/);
assert.match(gemini, /fn gemini_access_hint\(/);
assert.match(gemini, /fn gemini_delay\(/);

assert.match(importer, /<DatabaseImportModal\b/);
assert.match(importer, /offline_copy/);
assert.doesNotMatch(importer, /\b(?:confirm|alert)\s*\(/);
assert.match(dbImport, /delete prefs\.googleAccount/);
assert.match(dbImport, /delete workspace\.nativeCalendarSync/);
assert.match(dbImport, /delete prefs\.googleCalendarSyncByAccount/);
assert.match(importer, /stripCloudIntegrations\(workspace\)/);
assert.match(dbImport, /phoneDelivery:\s*false/);

const day = '2026-12-31';
const sleep = (id, h, d) => ({
  id,
  date: day,
  title: 'Sleep',
  blockType: 'sleep',
  startHour: h,
  durationHours: d,
  countsTowardStudy: false,
});
const study = {
  id: 'chem',
  date: day,
  title: 'Kinetics',
  blockType: 'study',
  startHour: 9,
  durationHours: 3,
  linkedTaskId: 'lesson-1',
};
const legacy = [sleep('am', 0, 5), study, sleep('pm', 23, 1)];
const result = normalize(legacy);
assert.deepEqual(result, [study, sleep('pm', 23, 6)]);
assert.deepEqual(normalize(result), result);
assert.deepEqual(normalize([legacy[0], study]), [legacy[0], study]);
assert.equal(legacy[2].durationHours, 1);
console.log(
  'StudyFlow Offline + Pip source boundary, sidebar/settings layout, focus overlay, updater, and overnight migration checks passed',
);
