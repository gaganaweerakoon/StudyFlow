import {validateFiles} from './files';
import {categories} from '../../companion/records';
import {empty,schema,type Data} from './model';
import {backup,restore} from './storage';

// Also works on the mobile-only baseline, before the shared categories gain
// daily reviews and planner exceptions.
export function project(data:Data){
  return {...Object.fromEntries(categories.map(k=>[k,data[k]])),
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
  const data=restore(raw);
  for(const k of categories)for(const row of data[k]){
    if(k==='tasks'&&row.sync?.kind==='session'&&!row.id.startsWith('event:'))
      throw Error('Planner identity changed.');
  }
  return project(schema.parse(data));
}
