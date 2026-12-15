const assert=require('node:assert/strict')
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core')
const origin=process.env.PLANNER_FOCUS_ORIGIN||'http://127.0.0.1:4395'
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)

async function main(){
  const {createLanTestPair,establishLanChannels}=await import('../../src/sync/lan/test-support.mjs')
  const {pairExchange}=await import('../../server/paired/endpoint.mjs')
  const {boundPairStore}=await import('../../server/paired/store.mjs')
  const {host,client}=await createLanTestPair()
  const {hostChannel:h,clientChannel:c}=await establishLanChannels(host,client)
  const owner={project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',device:'pc1',signal:new AbortController().signal}
  function storage(peerId){
    const route={kind:'peer',pairId:h.pairId,peerId}
    let row={revision:1,data:{version:1,project:owner.project,journal:{ownerUid:owner.uid,workspaceId:owner.workspace,changes:[]},
      mode:route,activation:1,local:[],reviews:[],routes:[{route,cursor:0,entries:[],pending:[],acks:[],provisional:[],failedAcks:0}]}}
    return {read:async()=>structuredClone(row),async save(expected,_,data){
      if(row.revision!==expected)throw Error('Stale CAS')
      row={revision:expected+1,data:structuredClone(data)}
      return row.revision
    }}
  }
  const desktop=storage('phone1'),mobile=storage('pc1')
  const service=pairExchange(owner,h,boundPairStore(desktop,owner,h.pairId,h.peer))
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']})
  let offline=false
  try{
    async function open(phone,store){
      const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1280,height:900}})
      page.setDefaultTimeout(9000)
      page.setDefaultNavigationTimeout(30000)
      page.on('pageerror',e=>console.error(e.message))
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
      await page.exposeFunction('readRow',store.read)
      await page.exposeFunction('writeRow',async(_,expected,operation,data)=>({
        entity:'sync:replica:v1',operation,revision:await store.save(expected,operation,data)}))
      await page.exposeFunction('exchange',async req=>{
        if(offline)return {status:'unavailable'}
        if(!phone)return service.local({kind:'peer',peerId:'phone1',pairId:h.pairId},req,owner.signal)
        return c.openJson(await service.receive(await c.sealJson(req)))
      })
      await page.goto(origin+'/tests/shared-study/fixture.html'+(phone?'?phone':''))
      await page.getByLabel('Shared subject',{exact:true}).waitFor()
      return page
    }
    const pc=await open(false,desktop),phone=await open(true,mobile)
    const button=(p,name)=>p.getByRole('button',{name,exact:true}).click()
    const tick=p=>p.evaluate(()=>window.dispatchEvent(new Event('online')))
    const settled=p=>p.locator('fieldset').getByText(/^0 pending · 0 to review/).waitFor()
    const task=(p,name)=>p.getByRole('checkbox',{name,exact:true})
    async function add(p,kind,title){
      await p.getByLabel('Shared '+kind,{exact:true}).fill(title)
      await button(p,'Add shared '+kind)
      await p.getByLabel('Shared '+kind,{exact:true}).evaluate(el=>el.blur())
      await p.waitForFunction(k=>document.querySelector('[aria-label="Shared '+k+'"]').value==='',kind)
      await settled(p)
    }
    await add(pc,'subject','Algebra')
    await add(pc,'task','From Windows')
    await tick(phone)
    await task(phone,'From Windows').waitFor()
    assert.equal(await task(phone,'From Windows').count(),1)
    offline=true
    await phone.getByLabel('Shared task',{exact:true}).fill('From Android')
    await button(phone,'Add shared task')
    await phone.getByText(/^1 pending/).waitFor()
    await phone.reload()
    await task(phone,'From Android').waitFor()
    offline=false
    await tick(phone)
    await settled(phone)
    await tick(pc)
    await task(pc,'From Android').waitFor()
    await task(pc,'From Android').click()
    await pc.getByRole('checkbox',{name:'From Android',checked:true}).waitFor()
    await settled(pc)
    await tick(phone)
    await phone.getByRole('checkbox',{name:'From Android',checked:true}).waitFor()
    await task(phone,'From Android').click()
    await phone.getByRole('checkbox',{name:'From Android',checked:false}).waitFor()
    await settled(phone)
    await tick(pc)
    await pc.getByRole('checkbox',{name:'From Android',checked:false}).waitFor()
    const row=task(pc,'From Android').locator('../..')
    await row.getByText('Edit',{exact:true}).click()
    await row.getByLabel('New task title').fill('Renamed')
    await button(row,'Save title')
    await task(pc,'Renamed').waitFor()
    await settled(pc)
    await tick(phone)
    await task(phone,'Renamed').waitFor()
    pc.once('dialog',dialog=>dialog.accept())
    await button(task(pc,'Renamed').locator('../..'),'Delete')
    await task(pc,'Renamed').waitFor({state:'detached'})
    await settled(pc)
    await tick(phone)
    await task(phone,'Renamed').waitFor({state:'detached'})
    await pc.reload()
    await task(pc,'From Windows').waitFor()
    assert.equal(await task(pc,'Renamed').count(),0)
    assert.equal((await desktop.read()).data.journal.changes.length,7)
    assert.deepEqual((await desktop.read()).data.journal,(await mobile.read()).data.journal)
    console.log('Mounted shared study passed with encrypted frames and seven operations')
  }finally{await browser.close();host.close();client.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
