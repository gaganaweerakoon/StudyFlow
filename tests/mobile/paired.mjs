import {attach} from './webview.mjs';
import assert from 'node:assert/strict';
const desktop=await attach(9222);
if(process.argv[2]==='desktop'){
  if(await desktop.run("document.body.innerText.includes('Finish later')"))await desktop.click('Finish later');
  await desktop.shot('windows-home');
  await desktop.click('Open profile and settings');
  await desktop.click('Data & Backup');
  await desktop.wait("document.body.innerText.includes('Pair phone')",'pairing panel');
  await desktop.run("document.querySelector('[aria-label=\"Settings categories\"]').parentElement.querySelector('section')?.scrollIntoView({block:'center'})");
  await desktop.shot('windows-pairing');
  console.log('Native Windows Settings and pairing entry verified');
  desktop.close();
}else{
  const phone=await attach(9223);
  await phone.click('Add task');
  await phone.run("(()=>{const e=document.querySelector('main:not([hidden]) input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Native LAN record');e.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await phone.click('Save task');
  await phone.click('More');
  await phone.click('Settings');
  await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'Android scanner');
  await desktop.click('Pair phone');
  // Decode the native QR image inside the disposable WebView. No QR or key is logged.
  const qr=await desktop.wait(`(async()=>{
    const image=document.querySelector('img[alt*="pairing QR"]');if(!image||!image.complete)return;
    const canvas=document.createElement('canvas');canvas.width=canvas.height=800;
    const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,800,800);
    return canvas.toDataURL();
  })()`,'PC QR');
  const {PNG}=await import('pngjs');
  const {default:decode}=await import('jsqr');
  const image=PNG.sync.read(Buffer.from(qr.split(',')[1],'base64'));
  const code=JSON.parse(decode(new Uint8ClampedArray(image.data),image.width,image.height).data);
  // Android emulator routes the host through this private gateway.
  code.hosts=['10.0.2.2'];
  await phone.run("window.dispatchEvent(new CustomEvent('studyflow-scan',{detail:{code:"+JSON.stringify(JSON.stringify(code))+"}}))");
  await phone.click('Confirm PC');
  const digits=await phone.wait("document.body.innerText.match(/matches · (\\d{6})/)?.[1]",'phone challenge');
  assert.ok(await desktop.wait("document.body.innerText.includes("+JSON.stringify(digits)+")",'matching challenge'));
  await desktop.click('Confirm matching phone');
  await phone.click('Review workspaces');
  await phone.click('Back up both and enable sync');
  await phone.wait("document.body.innerText.includes('records checked')",'first sync');
  await phone.shot('android-sync');
  await desktop.shot('windows-sync');
  await desktop.click('Tasks');
  await desktop.wait("document.body.innerText.includes('Native LAN record')",'phone task on PC');
  await desktop.shot('windows-phone-task');
  await phone.click('Unpair both devices');
  await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'revocation');
  console.log('Native QR payload, matching challenge, safety backups, phone task on Windows and unpair verified');
  phone.close();desktop.close();
}
