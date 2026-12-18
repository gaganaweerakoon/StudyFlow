// Only run on a fresh GitHub-hosted Windows VM. Never enable debugging on a student's PC.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

let child;
export async function launch() {
  if (
    process.platform !== 'win32' ||
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RUNNER_ENVIRONMENT !== 'github-hosted'
  )
    throw Error('Requires a disposable hosted VM.');
  const app = 'io.github.gaganaweerakoon.studyflowoffline';
  if (!child && [process.env.APPDATA, process.env.LOCALAPPDATA].some((dir) => existsSync(join(dir, app))))
    throw Error('Expected an empty test profile.');
  child = spawn('src-tauri/target/release/studyflow.exe', [], {
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=49257' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const endpoint = 'http://127.0.0.1:49257';
  for (let i = 0; i < 80 && child.exitCode === null; i++) {
    await delay(500);
    const targets = await fetch(endpoint + '/json/list')
      .then((r) => r.json())
      .catch(() => []);
    if (i === 10 || i === 70)
      console.log(
        'WebView target origins',
        targets.map((t) => {
          try {
            return new URL(t.url).origin;
          } catch {
            return 'starting';
          }
        }),
      );
    if (!targets.some((t) => t.url.startsWith('http://tauri.localhost/'))) continue;
    const browser = await chromium.connectOverCDP(endpoint);
    const page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().startsWith('http://tauri.localhost/'));
    if (page) return { browser, page };
    await browser.close();
  }
  child.kill();
  throw Error('Windows StudyFlow WebView2 did not start.');
}
export async function closeNative(browser) {
  await browser.close().catch(() => {});
  if (child?.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  await delay(1000);
}
