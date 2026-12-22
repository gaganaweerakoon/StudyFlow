// The shell harness verifies that this is an isolated debug emulator.
import {attach} from './webview.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
let phone;
for(let i=0;i<30&&!phone;i++){
  try {phone=await attach(9223)} catch {await sleep(1000)}
}
if(!phone)throw Error('Android WebView did not attach');
try {
  await phone.wait("!!document.querySelector('#intro .option')",'onboarding');
  await phone.shot('welcome');
  await phone.click('Continue without pairing');
  await phone.shot('personalise');
  await phone.click('Skip for now');
  await phone.wait("!!document.querySelector('.phone nav')",'independent home');
  console.log('Installed app reached independent Home through onboarding');
} finally {phone.close()}
