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
  try{
    await phone.wait("document.body.innerText.includes('records checked')",'first sync');
  }catch(e){
    await phone.shot('first-merge-diagnostic');
    console.error(await phone.run("[...document.querySelectorAll('main:not([hidden]) [role=status]')].map(e=>e.innerText.replace(/[0-9]{6,}/g,'…').slice(0,180))"));
    throw e;
  }
  await phone.shot('android-sync');
  windows('verify');
  if(process.env.OFFLINE_INSTALLER){
    const settings=async()=>{await phone.click('More');await phone.click('Settings')};
    const fill=async title=>phone.run("(()=>{const e=document.querySelector('main:not([hidden]) input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,"+JSON.stringify(title)+");e.dispatchEvent(new Event('input',{bubbles:true}))})()");
    windows('desktop-task');
    await phone.click('Tasks');
    await phone.wait("document.body.innerText.includes('Windows test task')",'desktop task');
    await phone.shot('both-tasks');
    console.log('Windows task received by Android');
    await phone.click('More');await phone.click('Notes');await phone.click('New note');
    await fill('Transfer check');
    await phone.run(`(()=>{const e=document.querySelector('main:not([hidden]) input[type=file]');const d=new DataTransfer();d.items.add(new File(['a'.repeat(280000)],'proof.txt',{type:'text/plain'}));e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await phone.click('Save note');
    await settings();
    await phone.click('Sync now');
    await phone.wait("document.body.innerText.includes('records checked')&&[...document.querySelectorAll('button')].some(b=>b.innerText==='Sync now'&&!b.disabled)",'file sync');
    windows('file');
    console.log('Verified attachment bytes in Windows SQLite');
    const adb=(...args)=>execFileSync('adb',['shell',...args]);
    adb('cmd','connectivity','airplane-mode','enable');adb('svc','wifi','disable');
    await phone.click('Tasks');await phone.click('Edit Native LAN record');
    await fill('Offline rename');await phone.click('Save task');
    windows('delete');
    adb('cmd','connectivity','airplane-mode','disable');adb('svc','wifi','enable');
    await settings();
    await phone.wait("document.body.innerText.includes('Keep Windows · Deleted')",'edit versus deletion');
    await phone.shot('conflict');
    await phone.click('Keep Windows · Deleted');
    await phone.click('Sync now');
    await phone.wait("document.body.innerText.includes('records checked')",'resolution');
    await phone.click('Tasks');
    await phone.wait("document.body.innerText.includes('Windows test task')&&!document.body.innerText.includes('Offline rename')",'deletion');
    await phone.shot('resolved');
    await settings();
    console.log('Concurrent deletion and offline rename resolved after reconnect');
    await phone.click('Tasks');
    await phone.click('Start Windows test task');
    await phone.run("window.confirm=message=>message.startsWith('Save elapsed time here')");
    await phone.click('Finish here and hand off to Windows');
    await settings();
    await phone.click('Sync now');
    await phone.wait("document.body.innerText.includes('records checked')",'handoff synced');
    windows('handoff');
    console.log('Windows accepted remaining focus from Android');

  }
  await phone.click('Unpair both devices');
  await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'revocation');
  console.log('Native QR payload, matching challenge, safety backups, phone task on Windows and unpair verified');
  if(process.env.OFFLINE_INSTALLER){
    const backup=async()=>phone.run(`(()=>{const e=document.querySelector('select[aria-label="Settings section"]');e.value='4';e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await backup();
    await phone.click('Back up now');
    await phone.wait("document.body.innerText.includes('Saved a local recovery copy')",'backup');
    await phone.click('Tasks');await phone.click('Edit Windows test task');
    await phone.run("window.confirm=message=>message.startsWith('Delete this item?')");
    await phone.click('Delete');
    await phone.wait("!document.body.innerText.includes('Windows test task')",'removed test task');
    await phone.click('More');await phone.click('Settings');
    await backup();
    await phone.wait(`(()=>{const d=[...document.querySelectorAll('details')].find(e=>e.textContent.includes('Restore backup'));if(!d?.querySelector('button'))return false;d.open=true;d.querySelector('button').click();return true})()`,'manual copy');
    await phone.wait("document.body.innerText.includes('Review backup')",'review');
    await phone.run("window.confirm=message=>message.startsWith('Replace all current phone data')");
    await phone.click('Replace local data');
    await phone.click('Tasks');
    await phone.wait("document.body.innerText.includes('Windows test task')",'restored task');
    await phone.shot('restored');
    console.log('Android manual backup, deletion and recovery passed');
  }
  phone.close();
}
