// Mount the real offline controls with a synthetic Tauri bridge in disposable Chromium.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build } from 'esbuild';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const root = resolve('.studyflow-preview/src');
const bundle = await build({
  bundle: true, write: false, jsx: 'automatic', alias: { '@': root },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'no-workspace',
    setup(api) {
      api.onResolve({ filter: /context\/AppContext$/ }, () => ({ path: 'app', namespace: 'stub' }));
      api.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: 'export function useApp() { throw Error("No workspace or inbox access expected"); }',
      }));
    },
  }],
  stdin: { resolveDir: root, loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { WindowsNotificationTest } from './reminders/Preferences';
    import { AndroidDownloadCard } from './updater/AndroidDownloadCard';
    const root = createRoot(document.body);
    window.calls = [];
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = { async invoke(command, args) {
      window.calls.push({command, args});
      if (command === 'latest_standard_android') return {build: 101, qr: 'data:image/svg+xml;base64,PHN2Zy8+'};
      if (command === 'reminder_enabled') return new Promise(resolve => { window.allow = resolve; });
      if (command !== 'show_study_reminder') throw Error('Unexpected command');
      if (window.failed) throw Error('private system details 0x80040154');
    }};
    window.mount = (enabled, sound, autoCheck) => root.render(<>
      <WindowsNotificationTest key={String(enabled)} enabled={enabled} sound={sound}/>
      <AndroidDownloadCard autoCheck={autoCheck} open={url => window.opened = url}/>
    </>);
    window.mount(false, false, false);
  ` },
});
const browser = await chromium.launch({executablePath: process.env.PIP_CHROMIUM || '/usr/bin/chromium'});
try {
  const page = await browser.newPage();
  await page.addScriptTag({content: bundle.outputFiles[0].text});
  const button = page.getByRole('button', {name:'Send test notification'});
  const view = page.getByText('View Android release', {exact:false});
  const status = page.getByRole('status');
  await button.waitFor();
  assert.equal(await button.isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await view.click();
  assert.equal(await page.evaluate(() => window.opened), 'https://github.com/gaganaweerakoon/StudyFlow/releases/tag/android-v11');
  await page.evaluate(() => window.mount(true, false, true));
  await page.getByText(/Build 101/).waitFor();
  await view.click();
  assert.equal(await page.evaluate(() => window.opened), 'https://github.com/gaganaweerakoon/StudyFlow/releases/tag/android-v101');
  await button.click();
  await page.evaluate(() => window.allow(false));
  await status.getByText(/Windows is blocking/).waitFor();
  await button.click();
  await status.getByText(/Sending/).waitFor();
  assert.equal(await button.isDisabled(), true);
  await button.evaluate(b => b.click());
  await page.evaluate(() => window.allow(true));
  await status.getByText(/Sent to Windows/).waitFor();
  await page.evaluate(() => { window.failed = true; window.mount(true, true, true); });
  await button.click();
  await page.evaluate(() => window.allow(true));
  await status.getByText(/0x80040154/).waitFor();
  assert.doesNotMatch(await status.innerText(), /private/);
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(calls.map(c => c.command), ['latest_standard_android', 'reminder_enabled',
    'reminder_enabled','show_study_reminder','reminder_enabled','show_study_reminder']);
  assert.deepEqual(calls.filter(c => c.command === 'show_study_reminder').map(c => [c.args.id, c.args.silent]),
    [['pc:test', true], ['pc:test', false]]);
  // A delayed permission result must not outlive an explicit opt-out.
  await button.click();
  await status.getByText(/Sending/).waitFor();
  await page.evaluate(() => window.mount(false, false, true));
  await page.getByText(/Turn on Desktop notifications/).waitFor();
  await page.evaluate(() => window.allow(true));
  assert.equal(await page.evaluate(() =>
    window.calls.filter(c => c.command === 'show_study_reminder').length), 2);
  console.log('PASS Windows delivery controls, suppressed repeat, error redaction, offline and refreshed Android links');
} finally {
  await browser.close();
}
