// Remember successful negotiation across offline restarts. This preference
// controls the local completion UI only. It never authorizes a LAN request.
const key='studyflow.shared-focus.v1';
let enabled: boolean|undefined;
export function pairedFocus(){
  if(enabled!==undefined)return enabled;
  try{return localStorage.getItem(key)==='1'}catch{return false}
}
export function setPairedFocus(next:boolean){
  if(enabled===next)return;
  enabled=next;
  try{if(next)localStorage.setItem(key,'1');else localStorage.removeItem(key)}catch{/* storage unavailable */}
}
