import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'vite'
import tailwind from '@tailwindcss/vite'
import { mountPip, waitForPip } from '../tests/pip/context/mount.mjs'

test('Pomodoro controls, review, four rounds, sleep and restart', async () => {
  const {chromium} = await import(process.env.PIP_DRIVER + '/index.mjs')
  const result = await build({
    root: import.meta.dirname, configFile: false, logLevel: 'error', plugins: [tailwind()],
    build: {write: false, rollupOptions: {input: import.meta.dirname + '/src/index.css'}}
  })
  const css = result.output.find(asset => asset.fileName.endsWith('.css')).source
  const browser = await chromium.launch({executablePath: process.env.PIP_CHROMIUM})
  try {
    const page = await browser.newPage({viewport:{width:1100,height:768}})
    page.setDefaultTimeout(6000)
    page.on('pageerror', e => console.error(e.message))
    let now = Date.now()
    await page.clock.setFixedTime(new Date(now))
    const jump = async seconds => {
      now += seconds*1000
      await page.clock.setFixedTime(new Date(now))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    }
    await mountPip(page, {
      goals:[], subjects:[], tasks:[], notes:[], sessions:[], decks:[], flashcards:[],
      exams:[], quizzes:[], focusHistory:[], preferences:{name:'Synthetic',soundAlerts:false}
    }, {
      extraImports: "import {FocusTimerView} from './components/views/FocusTimerView'; import {QuickModals} from './components/shell/QuickModals';",
      extraUi: '<FocusTimerView/><QuickModals/>'
    })
    await page.addStyleTag({content:css})
    const button = name => page.getByRole('button',{name,exact:true})
    const field = name => page.getByRole('spinbutton',{name,exact:true})
    const change = async (name,value) => {
      await field(name).fill(String(value))
      await field(name).press('Enter')
    }
    const readout = page.getByTestId('focus-timer-readout')
    const timer = () => page.evaluate(() => window.app.focusTimer)
    const history = () => page.evaluate(() => window.app.focusHistory.map(row => row.durationMinutes))
    await field('Study minutes').waitFor()
    assert.equal(await field('Study minutes').inputValue(),'25')
    assert.equal(await field('Break minutes').inputValue(),'5')
    for (const width of [1100,390]) {
      await page.setViewportSize({width,height:768})
      assert.ok(await page.locator('.pomodoro-controls').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.TIMER_SHOTS)
        await page.locator('.ft-clock').screenshot({path:process.env.TIMER_SHOTS+'/timer-'+width+'.png'})
    }
    await page.setViewportSize({width:1100,height:768})
    await button('50 minutes study, 10 minutes break').click()
    assert.equal(await readout.textContent(),'50:00')
    await change('Study minutes',5)
    await change('Break minutes',2)
    await page.getByRole('tab',{name:'Custom'}).click()
    await page.getByRole('tab',{name:'Pomodoro'}).click()
    assert.equal(await readout.textContent(),'05:00')
    await button('Start focus').click()
    await jump(100)
    await button('Pause').click()
    await jump(80)
    assert.equal((await timer()).secondsLeft,200)
    await button('Resume').click()
    await jump(203)
    await button('Save & Start Break').waitFor()
    assert.equal(await readout.textContent(),'00:00')
    assert.deepEqual(await history(),[])
    await page.keyboard.press('Escape')
    await button('Review session').click()
    await button('Save & Start Break').click()
    await button('Pause break').waitFor()
    assert.equal((await timer()).secondsLeft,120)
    await jump(120)
    await button('Start focus').waitFor()
    assert.deepEqual(await history(),[5])
    await page.getByRole('checkbox',{name:'Auto-start breaks'}).check()
    for (const round of [2,3,4]) {
      await button('Start focus').click()
      await jump(300)
      await button('Pause break').waitFor()
      assert.equal((await timer()).secondsLeft,round===4 ? 360 : 120)
      assert.equal((await timer()).pomodoroCount,round)
      if (round===2) await button('Skip break').click()
      else if (round===3) await button('Reset focus timer').click()
      else await jump(360)
      await button('Start focus').waitFor()
      assert.equal(await readout.textContent(),'05:00')
    }
    await button('Start focus').click()
    await jump(3600)
    await button('Start focus').waitFor()
    assert.deepEqual(await history(),[5,5,5,5,5])
    await page.evaluate(() => window.app.saveWorkspace())
    await page.reload()
    await waitForPip(page)
    assert.equal(await field('Study minutes').inputValue(),'5')
    assert.equal(await field('Break minutes').inputValue(),'2')
    assert.equal((await timer()).pomodoroCount,5)
    assert.deepEqual(await history(),[5,5,5,5,5])
    await page.getByRole('checkbox',{name:'Auto-start breaks'}).uncheck()
    await button('Start focus').click()
    await jump(300)
    await button('Discard').click()
    await button('Start focus').waitFor()
    assert.equal((await timer()).pomodoroCount,5)
    assert.deepEqual(await history(),[5,5,5,5,5])
  } finally {
    await browser.close()
  }
})
