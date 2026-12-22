import {attach} from './webview.mjs';

import {execFileSync} from 'node:child_process';
function windows(action,input=''){
 return execFileSync('python',['tests/mobile/windows-ui.py',action],{input,encoding:'utf8',stdio:['pipe','pipe','inherit']});
}
{
  const phone=await attach(9223);
  await phone.click('Add task');
  await phone.run("(()=>{const e=document.querySelector('main:not([hidden]) input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Native LAN record');e.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await phone.click('Save task');
  await phone.click('More');
  await phone.click('Settings');
  await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'Android scanner');
  const code=JSON.parse(windows('invite'));
  // Android emulator routes the host through this private gateway.
  code.hosts=['10.0.2.2'];
  await phone.run("window.dispatchEvent(new CustomEvent('studyflow-scan',{detail:{code:"+JSON.stringify(JSON.stringify(code))+"}}))");
  await phone.click('Confirm PC');
  const digits=await phone.wait("document.body.innerText.match(/matches · (\\d{6})/)?.[1]",'phone challenge');
  windows('confirm',digits);
  await phone.click('Review workspaces');
  await phone.click('Back up both and enable sync');
  await phone.wait("document.body.innerText.includes('records checked')",'first sync');
  await phone.shot('android-sync');
  windows('verify');
  await phone.click('Unpair both devices');
  await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'revocation');
  console.log('Native QR payload, matching challenge, safety backups, phone task on Windows and unpair verified');
  phone.close();
}
