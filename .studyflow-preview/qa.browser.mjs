import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {existsSync} from 'node:fs'
const {chromium}=await import(process.env.PIP_DRIVER+'/index.mjs')

test('Site regression checks on a disposable built workspace', async () => {
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM})
  try {
    const p=await browser.newPage({viewport:{width:1180,height:757}})
    p.setDefaultTimeout(3000)
    const dist=resolve(import.meta.dirname,'dist')
    await p.route('**/*', route=>{
      const url=new URL(route.request().url())
      const path=resolve(dist,'.'+(url.pathname==='/'?'/index.html':url.pathname))
      return url.origin==='https://study.test' && path.startsWith(dist+'/') && existsSync(path)
        ? route.fulfill({path}) : route.abort()
    })
    await p.clock.setFixedTime(new Date('2026-12-31T04:00:00Z'))
    await p.goto('https://study.test/')
    const role=(r,name)=>p.getByRole(r,{name,exact:true})
    const click=name=>role('button',name).click()
    const mode=name=>role('tab',name).click()
    for(const [section,action] of [['Study Planner','Schedule Block'],['Goals','New goal'],['Subjects','New subject'],['Exams','New exam'],['Tasks 13','New task'],['Flashcards','Add card']]){
      await click(section)
      await click(action)
      const dialog=role('dialog',action)
      await dialog.waitFor()
      if(section==='Tasks 13'){
        const field=role('spinbutton','Est. Minutes')
        await field.fill('450')
        assert.ok(await field.evaluate(e=>e.validity.valid))
      }
      await p.keyboard.press('Control+k')
      assert.equal(await role('dialog','Global Command Palette').count(),0,section)
      assert.ok(await dialog.isVisible())
      await p.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
    }
    await click('Focus Timer')
    await mode('Custom')
    await click('1h 30m')
    await mode('Scheduled')
    await click('Dashboard')
    await click('Focus Timer')
    await mode('Custom')
    assert.equal(await p.getByTestId('focus-timer-readout').innerText(),'01:30:00')
    await click('Notes')
    await role('searchbox','Search notes').fill('zznoresult')
    await click('Show all notes')
    await click('AI Assistant')
    const draft=role('textbox','Message Pip')
    await draft.fill('Test draft')
    await draft.press('Enter')
    await p.getByText(/Connect a provider in Pip Settings/).waitFor()
    assert.equal(await draft.inputValue(),'Test draft')
    await draft.fill('/agenda')
    await draft.press('Escape'); await role('button',/Send message/).click()
    assert.match(await p.locator('main').innerText(), /Scheduled sessions/)
    await p.setViewportSize({width:590,height:371})
    const box=await draft.boundingBox()
    assert.ok(box && box.y>=0 && box.y+box.height<=371,JSON.stringify(box))
  } finally {await browser.close()}
})
