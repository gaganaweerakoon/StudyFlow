const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const assert = require('node:assert/strict');
const url = process.env.PHONE_URL || 'http://127.0.0.1:4173/mobile';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/(mobile)?$/);
async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  try {
    const p = await browser.newPage({
      viewport: { width: 360, height: 760 },
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'reduce',
    });
    const issues = new Set();
    p.on('pageerror', (e) => issues.add(e.message));
    p.on('dialog', (dialog) => dialog.accept());
    p.setDefaultTimeout(Number(process.env.STUDYFLOW_QA_TIMEOUT || '5000'));
    const button = (name) => p.getByRole('button', { name, exact: typeof name === 'string' });
    const tap = async (name) => button(name).click();
    const input = (name) => p.locator('main:visible').getByLabel(name);
    await p.goto(url);
    const nav = (name) => p.getByRole('navigation').getByRole('button', { name, exact: true });
    await p.getByRole('navigation').waitFor();
    const v8 = (await nav('Home').count()) > 0;
    const sheet = p.getByRole('dialog', { name: 'More in StudyFlow' });
    const menu = async (name) => {
      await nav('More').click();
      return sheet.getByRole('button', { name, exact: true }).click();
    };
    if (v8) assert.deepEqual(
      (await p.getByRole('navigation').getByRole('button').allTextContents()).map((name) => name.trim()),
      ['Home', 'Tasks', 'Pip', 'Focus', 'More'],
    );
    if (v8) {
      assert.equal(await p.locator('.phone').evaluate(e => getComputedStyle(e).fontSize), '15px');
      await nav('Pip').click();
      await tap('My day');
      await p.locator('main[data-page=Chat]:visible').waitFor();
      await nav('Pip').click();
      await button(/^Study tools 0 cards due$/).waitFor();
      await nav('Home').click();
      await nav('Tasks').click();
    }
    await tap('Add task');
    await input('Task name').fill('Cellular respiration ' + 'Biochemistry'.repeat(9));
    if (v8) {
      await input(/^Repeat/).click();
      await p.getByRole('option', { name: 'Daily' }).click();
    } else await input(/^Repeat/).selectOption('1');
    await input('Total occurrences').fill('52');
    await tap('Save task');
    if (v8) await nav('Home').click();
    let total = 0;
    const check = async (name) => {
      if (name === 'Notes') await button('New note').waitFor();
      await p.evaluate(() => document.fonts.ready);

      for (const [width, height] of [
        [320, 640],
        [360, 800],
        [390, 844],
        [430, 930],
        [740, 340],
      ]) {
        await p.setViewportSize({ width, height });
        await p.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const errors = await p.evaluate(() => {
          const result = [];
          for (const e of document.querySelectorAll(
            '.phone,main:not([hidden]),main:not([hidden]) .content,nav,button,input,select,textarea,summary',
          )) {
            const b = e.getBoundingClientRect();
            if (!b.width || !b.height) continue;
            if (
              b.x < -0.5 ||
              b.right > innerWidth + 0.5 ||
              (!e.matches('input,textarea,select') && e.scrollWidth > e.clientWidth + 2)
            )
              result.push('overflow ' + e.tagName + ' ' + e.innerText.slice(0, 15));
            if (
              e.matches('button,input:not([type=checkbox]),textarea,select,summary') &&
              (b.height < 47.9 || b.width < 47.9)
            )
              result.push('small ' + e.tagName + ' ' + e.innerText.slice(0, 15));
          }
          return result;
        });
        errors.forEach((e) => issues.add(name + ' ' + width + ' ' + e));
        if (process.env.SHOTS && width === 320)
          await p.screenshot({ path: process.env.SHOTS + '/' + theme + '-' + name + '.png' });
        total++;
      }
      await p.setViewportSize({ width: 360, height: 800 });
    };
    for (var theme of ['light', 'dark']) {
      if (theme === 'dark') {
        if (v8) {
          await menu('Settings');
          await tap('Appearance');
          await tap('Dark');
          await input(/^Text size/).click();
          await p.getByRole('option', { name: '150%' }).click();
          await p.locator('.phone[data-theme=dark][data-large=true]').waitFor();
        } else {
          await nav('More').click();
          await tap(/^Settings/);
          await input('Settings section').selectOption('1');
          await input(/^Theme/).selectOption('dark');
          await input(/Text size/).selectOption('1.5');
        }
        await nav(v8 ? 'Home' : 'Today').click();
      }
      await check('today');
      if (v8) await menu('Planner'); else await nav('Plan').click();
      await check('plan');
      if (v8) await p.getByRole('tab', { name: 'Month' }).click();
      else await tap('Month');
      await check('month');
      for (const [name, add] of [
        ['Tasks', 'Add task'],
        ['Goals', 'Add goal'],
        ['Subjects', 'Add subject'],
        ['Exams', 'Add exam'],
      ]) {
        if (v8 && name === 'Tasks') await nav(name).click();
        else if (v8) await menu(name);
        else await tap(name);
        await check(name);
        await tap(add);
        await check('add-' + name);
        await tap('Back');
        await tap('Back');
      }
      await tap('Focus');
      await check('focus');
      if (v8) await menu('Focus history');
      else await tap(/^Focus history/);
      await check('history');
      if (!v8) {
        await nav('Study').click();
        await check('study');
      }
      for (const [name, add] of [
        ['Notes', 'New note'],
        ['Flashcards'],
        ['Practice tests', 'Create test'],
      ]) {
        if (v8) await menu(name); else await tap(new RegExp('^' + name));
        await check(name);
        if (add) {
          await tap(add);
          if (v8 && name === 'Notes') {
            const height = await input(/Markdown/).evaluate(e => e.getBoundingClientRect().height);
            assert.ok(height >= 0.31 * p.viewportSize().height, 'Note editor collapsed');
          }
          await check('add-' + name);
          await tap('Back');
        }
        await tap('Back');
      }
      if (v8) {
        await menu('Search workspace');
        await p.getByRole('dialog').getByRole('searchbox', { name: 'Search' }).fill('Cellular');
        await check('search');
        await tap('Close search');
        await menu('Study lab');
        await input('Study tool').waitFor();
        await check('lab');
        await input('Study tool').getByRole('tab', { name: 'Whiteboard' }).click();
        await check('whiteboard');
      }
      await nav('More').click();
      await check('more');
      if (v8) await sheet.getByRole('button', { name: 'Close menu' }).click();
      for (const name of ['Analytics', 'Achievements', 'Pip', 'Settings']) {
        if (v8 && name === 'Pip') await nav(name).click();
        else if (v8) await menu(name);
        else await tap(new RegExp('^' + name));
        await check(name);
        if (name === 'Settings') {
          if (!v8) await input('Settings section').selectOption('5');
          await tap('Updates & About');
          await check('about');
          await tap('Back');
        }
        await tap('Back');
      }
    }
    console.log(total, 'layouts', issues.size, 'issues', {
      small: Array.from(issues).filter(e => e.includes(' small ')).length,
      overflow: Array.from(issues).filter(e => e.includes(' overflow ')).length,
    }, Array.from(issues).slice(0, 40));
    assert.equal(issues.size, 0);
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
