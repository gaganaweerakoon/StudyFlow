// Independently verify the pinned Ed25519 minisign envelope and trusted version.
// The installed app still runs the native Tauri verifier before installation.
import { readFileSync } from 'node:fs';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const [directory, expected, sha] = process.argv.slice(2);
const config = JSON.parse(readFileSync('src-tauri/tauri.offline.conf.json','utf8'));
const version = expected || config.version;
const repo = 'gaganaweerakoon/StudyFlow';
const base = 'https://github.com/'+repo+'/releases/';
const filename = 'StudyFlow-Offline_'+version+'_x64-setup.exe';
const names = [filename,filename+'.sig','latest.json','SHA256SUMS.txt'];
const url = name => base+'download/v'+version+'/'+name;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function download(address) {
  const response=await fetch(address,{signal:AbortSignal.timeout(90000)});
  assert.ok(response.ok && response.url.startsWith('https://'),address);
  return Buffer.from(await response.arrayBuffer());
}
const published = directory === 'public';
const files = await Promise.all(names.map(name => published ? download(url(name)) : readFileSync(join(directory,name))));
const [installer,sig,raw,sums] = files;
const manifest=JSON.parse(raw.toString().replace(/^\uFEFF/,''));
assert.equal(manifest.version,version);
assert.ok(manifest.notes.trim() && Number.isFinite(Date.parse(manifest.pub_date)));
if(version==='2.1.1') assert.match(manifest.notes,/StudyFlow-Backup\.studyflow\.sqlite/);
assert.deepEqual(Object.keys(manifest.platforms),['windows-x86_64']);
const item=manifest.platforms['windows-x86_64'];
assert.equal(item.url,url(filename));
assert.equal(item.size,installer.length);
assert.equal(item.signature,sig.toString().trim());
const lines=b64=>Buffer.from(b64,'base64').toString().trimEnd().split(/\r?\n/);
const pub=Buffer.from(lines(config.plugins.updater.pubkey)[1],'base64');
function verifySigned(data,signature){
const [,packet,comment,globalSig]=lines(signature);
const signed=Buffer.from(packet,'base64');
assert.equal(signed.length,74);
assert.ok(signed.subarray(2,10).equals(pub.subarray(2,10)));
const key=createPublicKey({format:'der',type:'spki',key:Buffer.concat([
  Buffer.from('302a300506032b6570032100','hex'),pub.subarray(10)])});
assert.ok(comment.startsWith('trusted comment: '));
const trusted=comment.slice('trusted comment: '.length);
assert.equal(trusted.split('\t').find(s=>s.startsWith('version:')),'version:'+version);
assert.ok(verify(null,Buffer.concat([signed.subarray(10),Buffer.from(trusted)]),key,Buffer.from(globalSig,'base64')));
const algorithm=signed.subarray(0,2).toString();
assert.ok(['Ed','ED'].includes(algorithm));
const valid=bytes=>verify(null,algorithm==='ED'?createHash('blake2b512').update(bytes).digest():bytes,key,signed.subarray(10));
assert.ok(valid(data));
const damaged=Buffer.from(data);
damaged[0]^=1;
assert.ok(!valid(damaged));
}
verifySigned(installer,item.signature);
const baseline=sha==='baseline';
const hashes=names.slice(0,3).map((name,i)=>digest(files[i])+'  '+name);
if(manifest.studyflow_delta || baseline || !expected || published){
  const {manifest:payload,signature}=manifest.studyflow_delta;
  verifySigned(Buffer.from(payload), signature);
  const plan=JSON.parse(payload);
  assert.equal(plan.format,'studyflow/windows-x86_64/bsdiff40/v1');
  assert.equal(plan.product,config.identifier);
  assert.match(plan.layout,/^[0-9a-f]{64}$/);
  assert.equal(plan.version,version);
  assert.equal(plan.url,item.url);
  assert.equal(plan.signature,item.signature);
  assert.deepEqual(plan.installer,{size:installer.length,sha256:digest(installer)});
  assert.ok(plan.target.size>0 && plan.target.size<=96*1024*1024);
  assert.match(plan.target.sha256,/^[0-9a-f]{64}$/);
  if(!published && !baseline && process.env.TEST_APP){
    const image=readFileSync(process.env.TEST_APP);
    assert.deepEqual(plan.target,{size:image.length,sha256:digest(image)});
  }
  assert.ok(plan.patches.length<=5);
  for(const entry of plan.patches){
    assert.match(entry.from,/^\d+\.\d+\.\d+$/);
    const [major,minor,fix]=entry.from.split('.').map(Number);
    const [toMajor,toMinor,toFix]=version.split('.').map(Number);
    assert.ok(major===toMajor && (minor<toMinor || (minor===toMinor && fix<toFix)));
    const name='StudyFlow-'+entry.from+'-to-'+version+'-x64.bsdiff';
    assert.ok(!names.includes(name));
    assert.equal(entry.url,url(name));
    assert.match(entry.base.sha256,/^[0-9a-f]{64}$/);
    assert.ok(entry.base.size>0 && entry.base.size<=96*1024*1024);
    assert.ok(entry.patch.size>0 && entry.patch.size<=24*1024*1024 && entry.patch.size*10<=installer.length*7);
    if(!baseline){
      const patch=published?await download(url(name)):readFileSync(join(directory,name));
      assert.deepEqual(entry.patch,{size:patch.length,sha256:digest(patch)});
      files.push(patch);
    }
    names.push(name);
    hashes.push(entry.patch.sha256+'  '+name);
  }
}
assert.deepEqual(sums.toString().trim().split(/\r?\n/).sort(),hashes.sort());
if (published) {
  assert.ok(sha && version===config.version);
  const api='https://api.github.com/repos/'+repo;
  const release=JSON.parse(await download(api+'/releases/latest'));
  assert.equal(release.tag_name,'v'+version);
  assert.ok(!release.draft && !release.prerelease);
  assert.equal(JSON.parse(await download(api+'/commits/v'+version)).sha,sha);
  assert.deepEqual(release.assets.map(a=>a.name).sort(),[...names].sort());
  for (const [i,name] of names.entries()){
    const asset=release.assets.find(a=>a.name===name);
    assert.equal(asset.browser_download_url,url(name));
    assert.equal(asset.size,files[i].length);
    assert.equal(asset.digest,'sha256:'+digest(files[i]));
  }
  assert.ok(raw.equals(await download(base+'latest/download/latest.json')));
}
console.log('Verified',version,'signature and signed version, rejected tampering');
for (const [i,file] of files.entries()) console.log(names[i],file.length,digest(file));
