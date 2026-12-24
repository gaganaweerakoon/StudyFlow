import {pack, unpack} from '../../companion/records';

export const packetLimit = 48 * 1024 * 1024;
export const chunkSize = 256 * 1024;
type Request = (action:string, fields:object, signal?:AbortSignal) => Promise<{
  accepted?:boolean; chunk?:string; total?:number; final?:boolean; removed?:boolean; revoked?:boolean;
}>;

// Each retry starts from zero with a fresh transport generation. The protocol
// transaction ID inside the packet survives retries.
export async function transfer(packet:object, request:Request, signal?:AbortSignal, progress?:(fraction:number)=>void):Promise<unknown>{
  signal?.throwIfAborted();
  const generation = crypto.randomUUID();
  const payload = pack(JSON.stringify(packet));
  if(payload.length > packetLimit) throw Error('Transfer exceeds 48 MiB. Files remain on this device.');
  async function send(action:string, fields:object){
    signal?.throwIfAborted();
    const result = await request(action,{generation,...fields},signal);
    signal?.throwIfAborted();
    if(result.removed || result.revoked) throw Error('Pairing revoked.');
    return result;
  }
  for(let offset=0; offset<payload.length; offset+=chunkSize){
    const result = await send('put',{offset,chunk:payload.slice(offset,offset+chunkSize),final:offset+chunkSize>=payload.length});
    if(result.accepted !== true) throw Error('Confirm both devices to continue.');
  }
  let reply = '';
  let waits = 0;
  for(;;){
    const {chunk,final,total} = await send('get',{offset:reply.length});
    if(chunk === undefined && final === undefined){
      if(++waits > 150) throw Error('Windows did not respond.');
      await new Promise(resolve=>setTimeout(resolve,100));
      continue;
    }
    if(typeof chunk !== 'string' || !chunk.length || chunk.length > chunkSize ||
       typeof final !== 'boolean' || (!final && chunk.length !== chunkSize) ||
       reply.length + chunk.length > packetLimit || !/^[A-Za-z0-9+/]+={0,2}$/.test(chunk) ||
       (!final && chunk.includes('='))) throw Error('Invalid or oversized Windows transfer.');
    reply += chunk;
    if(total!==undefined){
      if(!Number.isSafeInteger(total)||total>packetLimit||total<reply.length||final!==(reply.length===total))
        throw Error('Invalid Windows transfer length.');
      progress?.(reply.length/total);
    }
    if(final) return JSON.parse(unpack(reply));
  }
}
