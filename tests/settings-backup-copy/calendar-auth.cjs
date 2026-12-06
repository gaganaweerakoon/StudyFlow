// Real Data & Backup Settings UI with a synthetic Tauri boundary. No account,
// provider requests, calendar writes or installed-Windows claims.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.BACKUP_COPY_ORIGIN || 'http://127.0.0.1:4641';
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const button = (host, name) => host.getByRole('button', { name, exact: true });

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.PIP_CHROMIUM,
    args: ['--no-sandbox'],
  });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
    await context.route('**/*', route => {
      const request = route.request();
      return new URL(request.url()).origin === origin && request.method() === 'GET'
        ? route.fallback()
        : route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => {
      window.isTauri = true;
      const connects = [];
      const cancels = [];
      const calendarWrites = [];
      let finish;
      let providerResponding = false;
      window.fixtureCalendarAuth = {
        connects, cancels, calendarWrites,
        blockLateCancel: () => { providerResponding = true; },
        end: (code, message) => {
          providerResponding = false;
          const settle = finish;
          finish = undefined;
          if (!settle) throw Error('No pending sign-in');
          settle.reject(JSON.stringify({ code, message, retryable: code !== 'denied' }));
        },
        success: () => {
          providerResponding = false;
          const settle = finish;
          finish = undefined;
          if (!settle) throw Error('No pending sign-in');
          settle.resolve({ accountSub: 'test-calendar-account',
            grantedScopes: ['openid','https://www.googleapis.com/auth/calendar.app.created'] });
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        if (command === 'google_calendar_connect') {
          if (finish) throw Error('Overlapping sign-ins');
          connects.push(args.attemptId);
          return new Promise((resolve, reject) => { finish = { resolve, reject }; });
        }
        if (command === 'google_calendar_cancel_sign_in') {
          cancels.push(args.attemptId);
          if (providerResponding || args.attemptId !== connects.at(-1) || !finish) return false;
          window.fixtureCalendarAuth.end('sign_in_cancelled', 'Google Calendar sign-in was cancelled. You can try again.');
          return true;
        }
        if (command === 'google_calendar_status') {
          return {available:true, connected:true, accountSub:args.accountSub,
            grantedScopes:['https://www.googleapis.com/auth/calendar.app.created']};
        }
        if (command.startsWith('google_calendar_')) calendarWrites.push(command);
        return null;
      } };
    });
    await page.goto(origin + '/tests/settings-backup-copy/fixture.html?desktop');
    await button(page, 'Data & Backup').click();
    const card = page.getByRole('region', { name:'Google Calendar desktop sync' });
    const connect = button(card, 'Connect Google Calendar');
    const cancel = button(card, 'Cancel sign-in');
    const waiting = button(card, 'Waiting for browser…');
    const alert = card.getByRole('alert');
    if (process.env.STUDYFLOW_TEST_SCREENSHOT) {
      await connect.waitFor();
      await page.screenshot({path:process.env.STUDYFLOW_TEST_SCREENSHOT, animations:'disabled'});
    }
    await connect.click();
    await cancel.waitFor();
    assert.equal(await waiting.isEnabled(), false);
    await card.getByText(/If Google shows “Access blocked”/).waitFor();
    await cancel.click();
    await alert.getByText(/cancelled/i).waitFor();
    assert.equal(await connect.isEnabled(), true);
    assert.equal(await cancel.count(), 0);

    await connect.click();
    await cancel.waitFor();
    await page.evaluate(() => window.fixtureCalendarAuth.end('sign_in_timeout',
      'Google did not finish connecting. If your browser showed 403 or Access blocked, ask the app publisher to approve this Google account for the pilot, then try again.'));
    await alert.getByText(/showed 403/).waitFor();
    assert.equal(await connect.isEnabled(), true);

    await connect.click();
    await cancel.waitFor();
    await page.evaluate(() => window.fixtureCalendarAuth.end('denied',
      'Google did not authorize this connection. If your account was blocked, ask the app publisher to approve it for the pilot or try an approved account.'));
    await card.getByText(/Google did not authorize this connection/).waitFor();
    assert.equal(await connect.isEnabled(), true);

    await connect.click();
    await cancel.waitFor();
    await page.evaluate(() => window.fixtureCalendarAuth.blockLateCancel());
    await cancel.click();
    await cancel.waitFor();
    assert.equal(await waiting.isEnabled(), false);
    await page.evaluate(() => window.fixtureCalendarAuth.success());
    await button(card, 'Disconnect Calendar').waitFor();
    assert.equal(await card.getByRole('switch').getAttribute('aria-checked'), 'false');
    const { connects, cancels, calendarWrites } = await page.evaluate(() => window.fixtureCalendarAuth);
    assert.deepEqual(cancels, [connects[0], connects[3]]);
    assert.equal(connects.length, 4);
    assert.equal(new Set(connects).size, 4);
    assert.deepEqual(calendarWrites, []);
    console.log('PASS mounted Calendar sign-in: cancel, timeout, denial, retry and publishing remains off');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
