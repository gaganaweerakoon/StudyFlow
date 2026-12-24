// Test Android UI handling in Chromium with synthetic installation metadata.
// No store navigation or network connection is made.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const assert = require('node:assert/strict');
async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  try {
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    p.setDefaultTimeout(Number(process.env.STUDYFLOW_QA_TIMEOUT || '6000'));
    const external = [];
    const installed = {
      packageName: 'test.phone',
      channel: 'preview',
      versionCode: 5,
      versionName: '2',
      sdk: 35,
      origin: '',
    };
    await p.addInitScript((info) => {
      window.AndroidUpdates = {
        installed: () => JSON.stringify(info),
        openStore: () => window.storeCount++,
      };
      window.storeCount = 0;
      window.setOrigin = (o) => {
        info.origin = o;
      };
    }, installed);
    const origin = 'https://mobile.example.org';
    await p.route('**/*', (r) => {
      const u = r.request().url();
      if (u.startsWith('http://127.0.0.1:4174/')) return r.continue();
      external.push(u);
      return r.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          ...installed,
          platform: 'android',
          versionCode: 6,
          versionName: '3.0',
          notes: 'New version',
          minSdk: 26,
          store: 'https://play.google.com/store/apps/details?id=test.phone',
        },
      });
    });
    const button = (name) => p.getByRole('button', { name, exact: typeof name === 'string' });
    const tap = (name) => button(name).click();
    const back = () => p.evaluate(() => window.studyFlowBack());
    const field = (label) => p.locator('main:visible').getByLabel(label);
    await p.goto('http://127.0.0.1:4174/');
    const nav = (name) => p.getByRole('navigation').getByRole('button', { name, exact: true });
    await p.getByRole('navigation').waitFor();
    const v8 = (await nav('Home').count()) > 0;
    const menu = async (name) => {
      await nav('More').click();
      return p.getByRole('dialog', { name: 'More in StudyFlow' }).getByRole('button', { name, exact: true }).click();
    };
    if (v8) {
      await nav('More').click();
      const sheet = p.getByRole('dialog', { name: 'More in StudyFlow' });
      await sheet.waitFor();
      assert.equal(await back(), true);
      await sheet.waitFor({ state: 'hidden' });
      assert.equal(await back(), false);
      await menu('Planner');
    } else await nav('Plan').click();
    await tap('Plan a session');
    await field('Task name').fill('Read');
    await back();
    await tap('Keep editing');
    assert.equal(await field('Task name').inputValue(), 'Read');
    await field(/^Repeat/).selectOption('7');
    await tap('Save task');
    await tap('Month');
    await tap('Goals');
    await tap('Add goal');
    await field('Goal name').fill('Atomic structure');
    await field('New Milestones').fill('Read chapter');
    await tap('Add item');
    await tap('Save');
    await p.locator('main:visible summary').click();
    await tap('Read chapter');
    await back();
    assert.equal(await p.locator('main:visible details[open]').count(), 0);
    await back();
    await tap('Exams');
    await tap('Add exam');
    await field('Exam name').fill('Chemistry');
    await field('Exam time').fill('08:00');
    await tap('Save exam');
    await tap('Edit exam');
    assert.equal(await field('Exam time').inputValue(), '08:00');
    await back();
    await back();
    await p.getByText(/Exam · Chemistry/).waitFor();
    if (v8) await nav('Tasks').click(); else await tap('Tasks');
    await field('Search').fill('Read');
    await button('Edit Read').first().click();
    await field(/^Goal/).selectOption({ label: 'Atomic structure' });
    await tap('Save task');
    assert.equal(await field('Search').inputValue(), 'Read');
    await tap('Focus');
    await field('Session name').fill('Custom study');
    await tap('Start focus');
    await p.waitForTimeout(1800);
    await tap('Finish & save');
    await tap(/^Focus history/);
    await tap(/^Custom study/);
    await field('Focused seconds').fill('1800');
    await tap('Save');
    await p.locator('main:visible').getByText(/30m/).waitFor();
    if (v8) await menu('Settings'); else {
      await nav('More').click();
      await tap(/^Settings/);
    }
    await field('Settings section').selectOption('4');
    await field('Restore phone backup').setInputFiles({
      name: 'unrecognized.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    });
    await p.getByText(/left intact/).waitFor();
    await field('Settings section').selectOption('5');
    await tap('Updates & About');
    await tap('Check for updates');
    await p.getByText(/No Android release source/).waitFor();
    assert.deepEqual(external, []);
    await back();
    await p.evaluate((o) => window.setOrigin(o), origin);
    await tap('Updates & About');
    await tap('Check for updates');
    await tap('Review in Google Play');
    assert.equal(await p.evaluate(() => window.storeCount), 1);
    assert.deepEqual(external, [origin + '/android/preview.json']);
    const restricted = await browser.newPage();
    await restricted.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', {
        get() {
          throw new Error('Denied');
        },
      });
    });
    await restricted.goto('http://127.0.0.1:4174/');
    await restricted.getByRole('alert').getByText('Retry').waitFor({ timeout: 5000 });
    console.log('Storage denied, malformed restore, custom focus and history editing passed');
    console.log(
      'Back, edit guard, filters, recurring tasks, milestones, exams and Android update UI fixtures passed',
    );
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
