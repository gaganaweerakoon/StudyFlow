import {readFile} from 'node:fs/promises'
import {createChannel} from '../../../src/sync/lan/channel.ts'
import {ec, secrets} from '../../../src/sync/lan/wire.ts'
import {digest} from '../../../src/sync/protocol.ts'

const published = new URL('./vectors.json', import.meta.url)
const suite = JSON.parse(await readFile(process.argv[2] ?? published, 'utf8'))
if (suite.synthetic !== true) throw Error('Synthetic fixtures only')
const template = new URL('../v1/pilot.json', import.meta.url)
const pilot = JSON.parse(await readFile(template, 'utf8'))
const operation = {...pilot.operations.subject, deviceId:'phone1', origin:'android',
  changedFields:{title:'ශ්‍රී ලංකා / Unicode 📚 "review"'}}
operation.payloadDigest = await digest(operation)
const plaintext = {kind:'push',operation}
const frames = []
for (const {mode,hello,reply,clientEphemeralJwk,secret} of suite.vectors) {
  const key = await crypto.subtle.importKey('jwk',clientEphemeralJwk,ec('ECDH'),false,['deriveBits'])
  const keys = await secrets(hello,reply.ephemeralKey,key,secret,'client')
  const peer = {project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',deviceId:'pc1',
    platform:'windows',label:'Synthetic',publicKey:'',expiresAt:suite.now+1}
  const channel = createChannel(hello.pairId,peer,'client',keys,()=>{},()=>{})
  frames.push({mode,plaintext,frame:await channel.sealJson(plaintext)})
  channel.close()
}
process.stdout.write(JSON.stringify(frames))
