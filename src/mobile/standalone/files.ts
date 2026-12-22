import {allowed,MAX_ATTACHMENT_BYTES} from './storage';
import type {Data} from './model';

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
