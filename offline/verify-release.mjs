// Independently verify the pinned Ed25519 minisign envelope and trusted version.
// The installed app still runs the native Tauri verifier before installation.
import { readFileSync } from 'node:fs';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const [directory, expected, sha] = process.argv.slice(2);
const mcp = process.argv.includes('--mcp');
// A promoted MCP build uses the Offline release naming and stable feed.
const mcpBuild = mcp || process.argv.includes('--stable-mcp');
const config = JSON.parse(readFileSync('src-tauri/tauri.'+(mcpBuild?'mcp':'offline')+'.conf.json','utf8'));
if (mcpBuild) assert.equal(config.plugins.updater.pubkey,JSON.parse(readFileSync('src-tauri/tauri.offline.conf.json','utf8')).plugins.updater.pubkey);
const version = expected || config.version;
const repo = 'gaganaweerakoon/StudyFlow';
const base = 'https://github.com/'+repo+'/releases/';
const filename = (mcp?'StudyFlow-MCP_':'StudyFlow-Offline_')+version+'_x64-setup.exe';
const tag = 'v'+version+(mcp?'-mcp':'');
const names = [filename,filename+'.sig','latest.json','SHA256SUMS.txt'];
const url = name => base+'download/'+tag+'/'+name;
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
assert.deepEqual(sums.toString().trim().split(/\r?\n/).sort(),
  names.slice(0,3).map((name,i)=>digest(files[i])+'  '+name).sort());
const lines=b64=>Buffer.from(b64,'base64').toString().trimEnd().split(/\r?\n/);
const pub=Buffer.from(lines(config.plugins.updater.pubkey)[1],'base64');
const [,packet,comment,globalSig]=lines(item.signature);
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
assert.ok(valid(installer));
const damaged=Buffer.from(installer);
damaged[0]^=1;
assert.ok(!valid(damaged));
if (published) {
  assert.ok(sha && version===config.version);
  const api='https://api.github.com/repos/'+repo;
  const release=JSON.parse(await download(api+'/releases/'+(mcp?'tags/'+tag:'latest')));
  assert.equal(release.tag_name,tag);
  assert.ok(!release.draft && release.prerelease===mcp);
  assert.equal(JSON.parse(await download(api+'/commits/'+tag)).sha,sha);
  assert.deepEqual(release.assets.map(a=>a.name).sort(),[...names].sort());
  for (const [i,name] of names.entries()){
    const asset=release.assets.find(a=>a.name===name);
    assert.equal(asset.browser_download_url,url(name));
    assert.equal(asset.size,files[i].length);
    assert.equal(asset.digest,'sha256:'+digest(files[i]));
  }
  if (!mcp) assert.ok(raw.equals(await download(base+'latest/download/latest.json')));
  else assert.notEqual(JSON.parse(await download(api+'/releases/latest')).tag_name,tag);
}
console.log('Verified',version,'signature and signed version, rejected tampering');
for (const [i,name] of names.entries()) console.log(name,files[i].length,digest(files[i]));
