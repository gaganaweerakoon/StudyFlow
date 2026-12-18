// Chromium and a synthetic phone bridge. Never count as installed evidence.
import {desktopServer} from './windows.mjs'
import {deviceKey,dial,sqlitePort} from './store.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {randomBytes} from 'node:crypto'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.PIP_DRIVER)
const directory=mkdtempSync(join(tmpdir(),'c-mounted-')),key=randomBytes(32)
const host=await desktopServer({directory,key,port:0})
const android=await desktopServer({directory,key,port:0,root:resolve('android/build/pilot-web')})
const db=sqlitePort(join(directory,'phone.db'),key,'android')
const signer=await deviceKey(db,'signer')
const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']})
let socket,failPlan=true
try{
  const request=await fetch(host.origin+'/pilot-command',{method:'POST',body:'{}'})
  assert.equal(request.status,403)
  const pc=await browser.newPage(),phone=await browser.newPage({viewport:{width:360,height:640}})
  await phone.exposeFunction('deviceCall',async raw=>{
    const r=JSON.parse(raw)
    switch(r.action){
      case 'clock':return {wall:Date.now(),elapsed:Math.floor(performance.now()),boot:1}
      case 'public':return signer.publicKey
      case 'read':{
        const row=db.read(r.name)
        return row&&{revision:row.revision,json:JSON.stringify(row.data)}
      }
      case 'save':{
        const value=JSON.parse(r.json)
        if(failPlan&&r.name==='replica'&&value.journal.changes.some(op=>op.entityType==='planner')){
          failPlan=false
          throw Error('Interrupted plan write')
        }
        return db.save(r.name,r.expected,r.nonce,value)
      }
      case 'sign':return Buffer.from(await signer.sign(Buffer.from(r.text))).toString('base64url')
      case 'dial':socket=await dial(r.host,r.port);return true
      case 'send':return JSON.stringify(await socket.send(JSON.parse(r.frame),r.reply))
      case 'disconnect':socket?.close();return true
      default:throw Error('Unexpected native command')
    }
  })
  await phone.addInitScript(()=>{
    window.StudyFlowTestDevice={call(raw){
      const {id}=JSON.parse(raw)
      window.deviceCall(raw).then(value=>window.__pilotResult({id,value}),()=>window.__pilotResult({id,failed:true}))
    }}
  })
  const button=(page,name)=>page.locator('.sf-pilot').getByRole('button',{name,exact:true}).click()
  for(const [page,url] of [[phone,android.origin],[pc,host.origin]]){
    page.setDefaultTimeout(9000)
    page.on('pageerror',e=>console.error(e.message.slice(0,150)))
    const held=[]
    await page.route('**/*',r=>{
      const dest=new URL(r.request().url())
      if(dest.origin===url)return r.continue()
      if(['fonts.googleapis.com','fonts.gstatic.com'].includes(dest.hostname)){
        held.push(r)
        return
      }
      return r.abort()
    })
    await page.goto(url,{waitUntil:'commit'})
    await page.locator('.pilot-open').click()
    assert.equal(held.length,0,'Pilot startup must not depend on external fonts')
  }
  await pc.getByLabel('Local console code').fill(host.token)
  await button(pc,'Open test profile')
  await button(phone,'Create Physics task and 90 min plan')
  await phone.locator('.sf-pilot [role="alert"]').waitFor()
  assert.equal(await phone.locator('.sf-pilot').getByText('Saved locally').count(),0)
  await phone.reload()
  await phone.locator('.pilot-open').click()
  await button(phone,'Finish saving the 90 min plan')
  await phone.locator('.sf-pilot').getByText('Saved locally',{exact:true}).waitFor()
  assert.deepEqual(db.read('replica').data.journal.changes.map(op=>op.entityType),['subject','task','planner'])
  await button(phone,'Start subject timer')
  await button(phone,'Take break')
  await button(phone,'Resume')
  await button(phone,'Finish')
  await phone.locator('.sf-pilot').getByText(/active seconds/).waitFor()
  for(const p of [pc,phone])await p.locator('.sf-pilot summary').click()
  await pc.getByLabel('PC private IPv4').fill('127.0.0.1')
  await pc.getByLabel('Phone public key').fill(await phone.getByLabel('Public phone key').inputValue())
  await button(pc,'Approve key and open listener')
  await phone.getByLabel('Verified PC setup').fill(await pc.getByLabel('Transfer privately').inputValue())
  await button(phone,'Connect to verified PC')
  const verify=p=>p.locator('.sf-pilot .verify strong').innerText()
  assert.equal(await verify(phone),await verify(pc))
  await button(pc,'Codes match');await button(phone,'Codes match')
  await button(phone,'Share this test profile’s prior study changes')
  const sync=p=>button(p,'Check for changes')
  await sync(phone);await sync(pc)
  await pc.getByLabel('New title').fill('Revised motion')
  await button(pc,'Rename');await sync(pc);await sync(phone)
  await phone.locator('.sf-pilot').getByText('Revised motion',{exact:true}).waitFor()
  await button(phone,'Simulate lost completion reply')
  await button(phone,'Complete task');await sync(phone)
  await phone.locator('.sf-pilot').getByText(/1 pending/).waitFor()
  await phone.locator('.sf-pilot').getByText(/Sync incomplete/).waitFor()
  for(let i=0;i<2;i++){
    await phone.reload()
    await phone.locator('.pilot-open').click()
    await phone.locator('.sf-pilot summary').click()
    await button(pc,'Approve key and open listener')
    await pc.locator('.sf-pilot fieldset:not([disabled])').waitFor()
    await phone.getByLabel('Verified PC setup').fill(await pc.getByLabel('Transfer privately').inputValue())
    await button(phone,'Connect to verified PC')
    await sync(phone);await sync(pc)
  }
  for(const p of [pc,phone]){
    await p.locator('.sf-pilot').getByText(/1 milestone complete/).waitFor()
    await p.locator('.sf-pilot').getByText(/0 pending/).waitFor()
    await p.locator('.sf-pilot').getByText(/active seconds/).waitFor()
  }
  await button(pc,'Revoke test phone')
  await button(pc,'Sign out of test workspace')
  console.log('Built phone and desktop controls passed in Chromium, with native phone test double')
}finally{
  await browser.close()
  socket?.close();db.close()
  await host.close();await android.close()
  rmSync(directory,{recursive:true,force:true})
}
