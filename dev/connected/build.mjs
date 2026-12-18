// Explicit development builds only. Keep both normal entry modules intact.
import {build} from 'vite'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../../',import.meta.url))
const target=process.argv[2]
if(!['android','windows'].includes(target))throw Error('Choose android or windows')
const phone=target==='android'
const entry=resolve(root,phone?'android/web/entry.tsx':'src/main.tsx').replaceAll('\\','/')
await build({
  configFile:resolve(root,phone?'vite.android.config.ts':'vite.config.ts'),
  build:{outDir:resolve(root,phone?'android/build/pilot-web':'android/build/pilot-desktop'),emptyOutDir:true},
  plugins:[{
    name:'explicit-device-pilot',enforce:'pre',
    // A stalled external stylesheet blocks module evaluation before local
    // storage can open. The disposable builds use the existing fallback fonts.
    transformIndexHtml:{order:'pre',handler(html){
      return html.replace(/<link\b[^>]*\bhref="https:\/\/fonts\.(?:googleapis|gstatic)\.com(?:[/?"][^>]*)?>/gi,'')
    }},
    transform(source,id){
      if(id===entry)return source+"\nimport('"+(phone?'../..':'..')+"/dev/connected/Panel.jsx')"
    }
  }]
})
