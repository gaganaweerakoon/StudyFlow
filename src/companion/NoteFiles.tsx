import {useRef} from 'react';
import {validateAsset} from './assets';
import type { NoteItem } from '../types/studyflow';
import { dataUrl } from '../mobile/standalone/storage';
import type { Data } from '../mobile/standalone/model';

type Asset = Omit<Data['notes'][number]['assets'][number], 'file'> & {file:string};
type Note = NoteItem & {phoneAssets?:Asset[]};
const supported = /^(text\/plain|image\/(png|jpeg|webp))$/;

function contents(file:string) {
  try {
    const bytes=Uint8Array.from(atob(file.substring(file.indexOf(',')+1)),c=>c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch { return 'This file cannot be read.'; }
}

export function NoteFiles({note,update,notify}:{
  note:Note;
  update:(id:string,patch:Partial<Note>)=>void;
  notify:(message:string)=>void;
}) {
  const assets=note.phoneAssets??[];
  const latest=useRef(note);
  latest.current=note;
  return <section className="space-y-2 text-xs">
    <strong>Companion files</strong>
    <p>Text and images travel with the note when LAN sync is enabled. Use Upload File for PDFs.</p>
    <label>Add an image or text file
      <input type="file" className="block max-w-full" accept="text/plain,image/jpeg,image/png,image/webp"
        onChange={async event=>{
          const input=event.currentTarget;
          const file=input.files?.[0];
          input.value='';
          if(!file)return;
          if(!supported.test(file.type)||file.size>20*1024*1024){notify('Select an image or text file up to 20 MiB.');return}
          try{
            const value=await dataUrl(file);
            validateAsset(value);
            if(!input.isConnected||latest.current!==note){notify('Note changed. Select the file again.');return}
            update(note.id,{phoneAssets:[...assets,{id:crypto.randomUUID(),name:file.name,file:value,ink:[]}],updatedAt:new Date().toISOString()});
          }catch{notify('Could not attach this file.')}
        }}/>
    </label>
    {assets.map(asset=>{
      const type=asset.file.match(/^data:([^;]+);base64,/)?.[1];
      if(type==='application/pdf')return <p key={asset.id}>{asset.name} · PDF · {asset.ink.length} annotations</p>;
      if(!type||!supported.test(type))return <p role="alert" key={asset.id}>Sync paused for unsupported file {asset.name}.</p>;
      return <details key={asset.id}>
        <summary className="cursor-pointer break-all">{asset.name}</summary>
        {type==='text/plain'?<pre className="whitespace-pre-wrap break-all max-h-64 overflow-auto">{contents(asset.file)}</pre>:
          <img src={asset.file} alt={asset.name} loading="lazy" className="max-w-full"/>}
        <button type="button" onClick={()=>{
          if(confirm('Remove this local attachment? Review its removal on the other device during sync.'))
            update(note.id,{phoneAssets:assets.filter(a=>a.id!==asset.id),updatedAt:new Date().toISOString()});
        }}>Remove attachment</button>
      </details>
    })}
  </section>
}
