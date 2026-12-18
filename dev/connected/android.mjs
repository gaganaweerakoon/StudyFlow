import {connectPhone} from './client.mjs'
import {openStudy,requirePilot} from './study.mjs'
import {fromB64} from '../../src/sync/lan/wire.ts'

export function phoneAdapter(confirm){
  const bridge=window.StudyFlowTestDevice
  requirePilot(bridge)
  let closed=false,connection,drop=false
  const pending=new Map()
  window.__pilotResult=result=>{
    const finish=pending.get(result.id)
    if(finish){pending.delete(result.id);finish(result)}
  }
  const check=()=>requirePilot(!closed)
  function call(action,fields={}){
    check()
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID()
      const timeout=setTimeout(()=>{pending.delete(id);reject(Error('Native command timeout'))},35000)
      pending.set(id,r=>{clearTimeout(timeout);if(r.failed)reject(Error('Storage or connection failed'));else resolve(r.value)})
      bridge.call(JSON.stringify({id,action,...fields}))
    })
  }
  const port={check,
    async read(name){
      const row=await call('read',{name})
      return row?{revision:row.revision,data:JSON.parse(row.json)}:null
    },
    save:(name,expected,nonce,data)=>call('save',{name,expected,nonce,json:JSON.stringify(data)}),
    clock:()=>call('clock'),
    close(){closed=true;for(const done of pending.values())done({failed:true});pending.clear()}
  }
  async function dial(host,number){
    await call('dial',{host,port:number})
    let done=false
    return {
      async send(frame,reply=true){
        requirePilot(!done)
        const value=await call('send',{frame:JSON.stringify(frame),reply})
        return reply?JSON.parse(value):undefined
      },
      close(){
        if(!done&&!closed)void call('disconnect').catch(()=>{})
        done=true
      }
    }
  }
  const study=openStudy('android',port)
  return async(action,...args)=>{
    if(action==='drop'){drop=true;return}
    if(action==='public')return call('public')
    if(action==='connect'){
      connection?.close()
      const key={publicKey:await call('public'),
        sign:async bytes=>fromB64(await call('sign',{text:new TextDecoder().decode(bytes)}),64)}
      connection=await connectPhone({study,port,key,dial,config:JSON.parse(args[0]),confirm,
        dropCompletion(){const result=drop;drop=false;return result}})
      return
    }
    if(action==='close')connection?.close()
    requirePilot(['status','capture','timer','share','edit','resolve','sync','close'].includes(action))
    return study[action](...args)
  }
}
