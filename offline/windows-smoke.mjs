import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
if(process.env.GITHUB_ACTIONS!=='true'||process.platform!=='win32')throw Error('CI only')
const app=spawn(resolve('StudyFlow-Offline-Pip.exe'),[],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:resolve('test-views'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=9333 --remote-debugging-address=127.0.0.1'}})
let browser
try{
 for(let n=0;n<45&&!browser;n++){
  await sleep(1000)
  try{browser=await chromium.connectOverCDP('http://127.0.0.1:9333',{timeout:2500})}catch(error){if(n%10===0)console.log(String(error).slice(0,300),app.exitCode)}
 }
 assert(browser,'WebView2 automation unavailable')
 const c=browser.contexts()[0],page=c.pages()[0]||await c.waitForEvent('page',{timeout:12000})
 page.setDefaultTimeout(16000)
 const text=()=>page.locator('body').innerText()
 try{
 const button=name=>page.getByRole('button',{name}).first()
 const imp=button(/Import database/i)
 await imp.waitFor()
 assert(!/Sign in with Google/i.test(await text()))
 console.log('Local desktop started without login')
 await button(/AI Assistant|^Pip$/i).click()
 await page.getByText('Add Gemini API key',{exact:true}).first().waitFor()
 console.log('Pip chat opened with key setup')
 await page.getByText('Add Gemini API key',{exact:true}).first().click()
 await page.getByText('Save settings',{exact:true}).first().waitFor()
 console.log('Pip settings opened')
 const db=new DatabaseSync('sample.sqlite')
 db.exec('CREATE TABLE documents(name TEXT PRIMARY KEY,revision INTEGER,data TEXT)')
 const w={subjects:[],goals:[],tasks:[],notes:[],preferences:{name:'Offline test'},sessions:[0,23].map(h=>({id:'sleep'+h,title:'Sleep',date:'2026-12-17',dayIndex:3,subjectId:'',startHour:h,durationHours:h?1:5,blockType:'sleep',status:'upcoming',countsTowardStudy:false,recurring:false}))}
 db.prepare("INSERT INTO documents VALUES('workspace',1,?)").run(JSON.stringify(w))
 db.close()
 const chooser=page.waitForEvent('filechooser')
 await imp.click()
 const input=await chooser
 await page.evaluate(()=>{window.confirm=()=>true; window.alert=message=>{sessionStorage.setItem('result',message)}})
 await input.setFiles(resolve('sample.sqlite'))
 await page.waitForFunction(()=>sessionStorage.getItem('result') && (sessionStorage.getItem('result').startsWith('Cannot') || window.offlineHost?.workspace.initial?.sessions?.length===1))
 const result=await page.evaluate(()=>sessionStorage.getItem('result'))
 assert(result.startsWith('Imported.'),result)
 await page.waitForFunction(()=>window.offlineHost?.workspace.initial?.sessions?.length===1)
 assert.equal(await page.evaluate(()=>window.offlineHost.workspace.initial.sessions[0].durationHours),6)
 await imp.waitFor()
 await button(/Study Planner/i).click()
 await page.getByRole('tab',{name:/^Agenda$/i}).click()
 await page.getByText('Sleep',{exact:true}).first().waitFor()
 assert.match(await text(),/Sleep\s*·\s*6h/)
 assert.match(await text(),/1 block\s*·\s*0h study/)
 console.log('SQLite import, reload, six-hour sleep and planner verified')
 }catch(e){console.log((await text().catch(()=>'' )).slice(0,1500));console.log(await page.evaluate(()=>sessionStorage.getItem('result')).catch(()=>''));throw e}
}finally{await browser?.close();app.kill()}
