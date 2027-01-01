// Run against the repository's disposable Pip fixture, with no external calls.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const origin = process.env.PIP_PLANNER_ORIGIN || 'http://127.0.0.1:4173';
assert.equal(new URL(origin).hostname, '127.0.0.1');
async function check() {
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route('**/api/**',route => route.fulfill({json:{geminiConfigured:true}}));
    await page.goto(origin+'/tests/pip/');
    const send = async text => {
      const box=page.getByRole('textbox',{name:'Message Pip'});
      await box.fill(text);
      await box.press('Enter');
    };
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const saved=async expected=>page.waitForFunction(value=>{
      const events=JSON.parse(localStorage.getItem('disposable')||'{}').legacyArchive?.recurring_events;
      return events && (value===null ? events.length===0 : events.length===1 && events[0].blockType==='class' && (events[0].valid_until||'')===value);
    },expected);
    const year=new Date().getFullYear()+1;
    await send('Add a weekly Chemistry class at 6pm through June 30, '+year);
    await page.locator('.sf-prompt input[type=time]').waitFor();
    assert.equal(await page.locator('.sf-prompt input[type=time]').inputValue(),'18:00');
    assert.equal(await page.locator('.sf-prompt input[type=date]').last().inputValue(),year+'-06-30');
    await page.locator('.sf-prompt button').filter({hasText:'Cancel'}).click();
    await send('Add Chemistry class every Monday from 4pm to 6pm until '+year+'-06-30');
    await click('Add to planner');
    await saved(year+'-06-30');
    await send('Set the end date for Chemistry class to March 31, '+year);
    await click('Save end date');
    await saved(year+'-03-31');
    await send('Clear the end date for Chemistry class');
    await click('Clear end date');
    await saved('');
    await send('Delete all Chemistry classes');
    await click('Review deletion');
    const dialog = page.getByRole('dialog',{name:'Remove scheduled block'});
    assert.ok(await dialog.getByRole('radio',{name:/Entire series/}).isChecked());
    await dialog.getByRole('button',{name:'Review deletion'}).click();
    await saved('');
    await click('Delete series');
    await saved(null);
    await send('tart a 4-hour Countdown focus timer Chemistry · Impulse & momentum');
    await click('Start timer');
    await page.getByText(/Started “Impulse & momentum”/).waitFor();
    console.log('Pip planner and timer actions passed.');
  } catch (err) {
    console.error((await page.locator('body').innerText()).slice(-650));
    throw err;
  } finally { await browser.close(); }
}
check().catch(err=>{console.error(err);process.exitCode=1;});
