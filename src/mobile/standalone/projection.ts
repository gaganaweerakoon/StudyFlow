import {validateFiles} from './files';
import {categories} from '../../companion/records';
import {canonical,normalizeLog,normalizeTask} from '../../companion/reconciliation';
import {empty,schema,type Data} from './model';
import {backup,restore} from './storage';

// Also works on the mobile-only baseline, before the shared categories gain
// daily reviews and planner exceptions.
export function project(data:Data){
  return {...Object.fromEntries(categories.map(k=>[k,data[k]])),
    tasks:data.tasks.map(normalizeTask),
    logs:data.logs.map(normalizeLog),
    reviews:data.reviews,removedOccurrences:data.removedOccurrences??[]} as
    Pick<Data,typeof categories[number]|'reviews'|'removedOccurrences'>;
}
export async function encodePhone(data:Data){
  await validateFiles(data.notes);
  return backup({...empty(),...project(data)});
}
export function decodePhone(raw:string){
  const input=JSON.parse(raw);
  if(!input.reviews||!Array.isArray(input.removedOccurrences))throw Error('Incomplete planner or review history.');
  if(new Set(input.removedOccurrences).size!==input.removedOccurrences.length)
    throw Error('Duplicate planner exception.');
  for(const category of categories){
    if(!Array.isArray(input[category]))throw Error('Missing collection: '+category);
    const ids=new Set<string>();
    for(const row of input[category]){
      if(typeof row?.id!=='string'||!row.id||ids.has(row.id))throw Error('Missing or duplicate record identity: '+category);
      ids.add(row.id);
    }
  }
  const data=restore(raw);
  for(const category of categories){
    for(const [i,row] of data[category].entries()){
      if(category==='tasks'&&row.sync?.kind==='session'&&!row.id.startsWith('event:'))
        throw Error('Planner identity changed.');
      const wire=input[category][i];
      // The backup parser tolerates unknown fields. An approved LAN write
      // must preserve every record field or fail before replacing local data.
      const decoded=category==='notes'
        ? {...row,assets:data.notes[i].assets.map((asset,j)=>({...asset,file:wire.assets[j].file}))}
        : row;
      if(canonical(decoded)!==canonical(wire))throw Error('Unsupported record fields: '+category+'/'+row.id);
    }
  }
  return project(schema.parse(data));
}
