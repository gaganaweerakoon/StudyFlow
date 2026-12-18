// Node 24 native SQLite for the disposable Windows development host and tests.
// Key material comes from the operator outside the project, never the WebView.
import {DatabaseSync} from 'node:sqlite'
import {createCipheriv,createDecipheriv,randomBytes,createHash,generateKeyPairSync} from 'node:crypto'
import {scope,devices,requirePilot} from './study.mjs'
import {connect} from 'node:net'
import {once} from 'node:events'
import {frames,encodeFrame} from '../../server/paired/endpoint.mjs'

export function sqlitePort(path,key,platform='windows',clock,fail=()=>{}){
  requirePilot(key?.length===32&&Object.hasOwn(devices,platform))
  const binding=JSON.stringify([...Object.values(scope),devices[platform]])
  const db=new DatabaseSync(path)
  let closed=false
  const check=()=>requirePilot(!closed)
  const context=(name,revision)=>Buffer.from(JSON.stringify([binding,name,revision]))
  function seal(name,revision,value){
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(context(name,revision))
    const content=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),content])
  }
  function read(name){
    check()
    const row=db.prepare('SELECT revision,body FROM pilot WHERE name=?').get(name)
    if(!row)return null
    const {revision,body}=row
    const cipher=createDecipheriv('aes-256-gcm',key,body.slice(0,12))
    cipher.setAAD(context(name,revision))
    cipher.setAuthTag(body.slice(12,28))
    return {revision,data:JSON.parse(Buffer.concat([cipher.update(body.slice(28)),cipher.final()]).toString())}
  }
  function save(name,expected,nonce,value){
    check()
    const next=expected+1
    const digest=createHash('sha256').update(JSON.stringify([name,expected,value])).digest('hex')
    db.exec('BEGIN IMMEDIATE')
    try{
      const prior=db.prepare('SELECT digest FROM receipts WHERE nonce=?').get(nonce)
      if(prior)requirePilot(prior.digest===digest)
      else{
        requirePilot((read(name)?.revision??0)===expected)
        db.prepare('INSERT OR REPLACE INTO pilot VALUES (?,?,?)').run(name,next,seal(name,next,value))
        fail(name)
        db.prepare('INSERT INTO receipts VALUES (?,?)').run(nonce,digest)
      }
      check()
      db.exec('COMMIT')
      return next
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  try{
    const version=db.prepare('PRAGMA user_version').get().user_version
    requirePilot(version===0||version===1)
    db.exec('PRAGMA synchronous=FULL')
    if(!version){
      requirePilot(db.prepare("SELECT count(*) AS n FROM sqlite_master").get().n===0)
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE pilot(name TEXT PRIMARY KEY,revision INTEGER NOT NULL,body BLOB NOT NULL);
        CREATE TABLE receipts(nonce TEXT PRIMARY KEY,digest TEXT NOT NULL);
        PRAGMA user_version=1; COMMIT`)
    }
    if(!read('binding')){
      requirePilot(db.prepare('SELECT count(*) AS n FROM pilot').get().n===0)
      save('binding',0,crypto.randomUUID(),binding)
    }
    requirePilot(read('binding').data===binding)
  }catch(e){db.close();throw e}
  return {check,read,save,clock,close(){if(!closed){closed=true;db.close()}}}
}

export async function deviceKey(port,name){
  if(!port.read(name)){
    const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
    port.save(name,0,crypto.randomUUID(),privateKey.export({format:'jwk'}))
  }
  const jwk=port.read(name).data
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
  const publicKey=Buffer.concat([Buffer.of(4),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]).toString('base64url')
  return {key,publicKey,sign:async bytes=>new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,bytes))}
}

// Same length-prefixed interface as the Android native socket.
export async function dial(host,port){
  const socket=connect({host,port})
  socket.setTimeout(15000,()=>socket.destroy())
  socket.on('error',()=>socket.destroy())
  await once(socket,'connect')
  const stream=frames(socket)
  return {
    async send(value,reply=true){
      requirePilot(!socket.destroyed)
      socket.write(encodeFrame(value))
      if(reply){
        const frame=await stream.next()
        requirePilot(!frame.done)
        return frame.value
      }
    },
    close:()=>socket.destroy()
  }
}
