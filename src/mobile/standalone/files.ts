import {allowed,MAX_ATTACHMENT_BYTES} from './storage';
import type {Asset,Data,Note} from './model';

// Older local copies can have duplicate IDs. Edit the selected attachment
// without replacing another file or copying the ink to a different PDF.
export function annotateAttachment(note: Note, asset: Asset, ink: Asset['ink']): Note {
  return { ...note, assets: note.assets.map(item => item === asset ? { ...item, ink } : item) };
}

// Desktop PDF marks live on the note and describe its first PDF only.
// Other attachments retain their own strokes, even for identical filenames.
export function removeAttachment(note:Note, asset:Asset):Note {
  const assets=note.assets.filter(a=>a!==asset);
  if(!note.sync || note.assets.find(a=>a.file.type==='application/pdf')!==asset)
    return {...note,assets};
  const {pdfMarks,pdfHighlights,...sync}=note.sync;
  return {...note,assets,sync:Object.keys(sync).length ? sync : undefined};
}

// Validate before encoding and again before persisting a Windows proposal.
// Identity is scoped to a note, never inferred from the display filename.
export async function validateFiles(notes:Data['notes']){
  let encoded=0;
  for(const note of notes){
    const seen=new Set<string>();
    for(const asset of note.assets){
      if(seen.has(asset.id))throw Error('Duplicate attachment identity.');
      seen.add(asset.id);
      const file=asset.file;
      if(!file?.size)throw Error('Missing or empty attachment.');
      if(!allowed.test(file.type))throw Error('Unsupported attachment format.');
      if(file.size>MAX_ATTACHMENT_BYTES)throw Error('Attachment exceeds 20 MiB.');
      encoded+=4*Math.ceil(file.size/3);
      if(encoded>36*1024*1024)throw Error('Files exceed the 48 MiB LAN packet limit.');
      const header=new Uint8Array(await file.slice(0,12).arrayBuffer());
      const ascii=String.fromCharCode(...header);
      if(file.type==='application/pdf'){
        const end=await file.slice(-1024).text();
        if(!ascii.startsWith('%PDF-')||!end.includes('%%EOF'))throw Error('Missing or incomplete PDF.');
      }else if((file.type==='image/png'&&!ascii.startsWith('\x89PNG\r\n\x1a\n'))||
        (file.type==='image/jpeg'&&!ascii.startsWith('\xff\xd8\xff'))||
        (file.type==='image/webp'&&(!ascii.startsWith('RIFF')||ascii.slice(8)!=='WEBP'))){
        throw Error('Attachment bytes do not match the image format.');
      }
    }
  }
}

// Keep references within one snapshot or prepared transaction. A restart
// resolves commit references only from its durable stage.
type WireFile={file:string;sha256?:string};
function assets(packet:{notes:{assets:WireFile[]}[]}){
  return packet.notes.flatMap(note=>note.assets);
}
async function checksum(file:string){
  if(!file.startsWith('data:'))throw Error('Missing attachment data.');
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(file));
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
export async function uploadFiles(raw:string,known:string[]){
  const packet=JSON.parse(raw);
  const remote=new Set(known);
  for(const asset of assets(packet)){
    asset.sha256=await checksum(asset.file);
    if(remote.has(asset.sha256))asset.file='sha256:'+asset.sha256;
  }
  return JSON.stringify(packet);
}
export async function receiveFiles(raw:string,local:string){
  const packet=JSON.parse(raw);
  const references=new Map<string,string>();
  for(const asset of assets(packet)){
    const expected=asset.sha256;
    if(!expected)throw Error('Missing attachment checksum.');
    if(asset.file.startsWith('sha256:')){
      if(!references.size)for(const entry of assets(JSON.parse(local))){
        references.set(await checksum(entry.file),entry.file);
      }
      const file=references.get(expected);
      if(!file||asset.file!=='sha256:'+expected)throw Error('Missing staged file. Reconnect to retry.');
      asset.file=file;
    }
    if(await checksum(asset.file)!==expected)throw Error('Attachment checksum failed.');
    delete asset.sha256;
  }
  return JSON.stringify(packet);
}
