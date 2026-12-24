import {responseTones,type ResponseTone} from '../../assistant/responsePreferences';
import {profileChanges,type Progress,type ProgressRequest} from '../../companion/progress';
import {defaults,profileNames,type Data} from './model';
import {collection} from './medals';

const memo=new WeakMap<Data,ProgressRequest>();
export function personal(data:Data){
  let packet=memo.get(data);
  if(!packet){
    const p=data.preferences??defaults;
    const tone=(Object.keys(responseTones) as ResponseTone[]).find(k=>responseTones[k]===p.tone);
    packet=profileChanges({
      name:p.name,email:p.email,major:p.field,tone:data.progress&&!data.progress.profile.tone?undefined:tone,
      phonePin:data.pinnedBadge,pcPins:data.pcPins??[],
    },data.progress,collection(data).earned.map(b=>b.title));
    memo.set(data,packet);
  }
  return packet;
}
export function acceptProgress(data:Data,progress:Progress):Partial<Data>{
  const p=data.preferences??defaults;
  const {name,major,email,tone,phonePin,pcPins}=progress.profile;
  const split=profileNames({name});
  return {
    progress,pcPins,pinnedBadge:phonePin,
    preferences:{...p,name,field:major,email,...(tone?{tone:responseTones[tone]}:{}),
      ...(p.name===name?{}:split.firstName.length<=120&&split.lastName.length<=120
        ?split:{firstName:undefined,lastName:undefined})},
  };
}
