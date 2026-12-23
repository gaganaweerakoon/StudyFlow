import type {Choice,Plan} from './client';

export function SyncReview(_props:{
  plan:Plan;peer:string;last?:number;busy:boolean;auto:boolean;
  submit:(decision:{plan:Plan;choices:Record<string,Choice>})=>void;
}){
  return null;
}
