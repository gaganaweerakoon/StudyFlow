// Development companion process for the isolated Tauri devUrl. Serve only
// the built frontend on loopback. No private-network listener before approval.
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {mkdirSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,resolve,extname} from 'node:path'
import {once} from 'node:events'
import {pathToFileURL} from 'node:url'
import {sqlitePort} from './store.mjs'
import {openStudy,requirePilot} from './study.mjs'
import {hostPilot} from './broker.mjs'

export async function desktopServer({directory,key,port=31479,root=resolve('android/build/pilot-desktop')}){
  const token=randomBytes(16).toString('hex')
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml',
    '.woff2':'font/woff2','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.wasm':'application/wasm'}
  let study,store,host,decision,origin,busy=false,signedOut=false
  const confirm=(verification,signal)=>new Promise(resolve=>{
    if(decision||signal.aborted)return resolve('')
    const cancel=()=>{if(decision?.resolve===resolve){decision=null;resolve('')}}
    decision={resolve,code:verification.code}
    signal.addEventListener('abort',cancel,{once:true})
  })
  async function leave(){
    signedOut=true
    decision?.resolve('')
    decision=null
    host?.close()
    await study?.close()
  }
  async function command(action,args){
    requirePilot(!signedOut&&Array.isArray(args))
    if(!study){
      requirePilot(action==='status')
      mkdirSync(directory,{recursive:true,mode:0o700})
      store=sqlitePort(join(directory,'pilot-c.sqlite'),key)
      study=openStudy('windows',store)
    }
    if(action==='status')return {...await study.status(),code:decision?.code}
    if(action==='host'){
      host?.close()
      host=await hostPilot({study,port:store,address:args[0],phoneKey:args[1],confirm})
      return host.config
    }
    if(action==='confirm'){
      requirePilot(decision)
      decision.resolve(args[0])
      decision=null
      return
    }
    if(action==='revoke')return host.revoke()
    if(action==='close')return leave()
    requirePilot(['sync','resolve','edit'].includes(action))
    return study[action](...args)
  }
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('X-Content-Type-Options','nosniff')
    try{
      requirePilot(origin==='http://'+req.headers.host)
      if(req.method==='POST'&&req.url==='/pilot-command'){
        requirePilot(req.headers.origin===origin&&req.headers['x-studyflow-pilot']===token&&
          req.headers['content-type']==='application/json')
        let input=''
        req.setEncoding('utf8')
        for await(const chunk of req){input+=chunk;requirePilot(input.length<=8192)}
        const {action,args}=JSON.parse(input)
        requirePilot(!busy)
        busy=true
        try{
          const value=await command(action,args)
          res.setHeader('Content-Type','application/json')
          res.end(JSON.stringify({value}))
        }finally{busy=false}
      }else{
        requirePilot(req.method==='GET'||req.method==='HEAD')
        const path=req.url.split('?')[0]
        requirePilot(/^\/[a-zA-Z0-9_./-]*$/.test(path)&&!path.includes('..')&&!path.includes('//'))
        const file=join(root,path==='/'?'index.html':path)
        const type=types[extname(file)]
        requirePilot(type)
        const bytes=readFileSync(file)
        res.setHeader('Content-Type',type)
        res.end(bytes)
      }
    }catch{res.writeHead(403);res.end()}
  })
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  origin='http://127.0.0.1:'+server.address().port
  return {token,origin,async close(){
    server.close()
    if(!signedOut)await leave()
  }}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const secret=process.env.STUDYFLOW_TEST_KEY
  if(!/^[a-f0-9]{64}$/i.test(secret??''))throw Error('Supply a disposable 32-byte hex STUDYFLOW_TEST_KEY')
  const server=await desktopServer({directory:join(homedir(),'.studyflow-connected-c'),key:Buffer.from(secret,'hex')})
  console.log('Development profile only. Enter this one-time console code locally. Exclude it from evidence.',server.token)
  for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>void server.close())
}
