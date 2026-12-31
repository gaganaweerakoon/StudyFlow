import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Real offline IPC client, writer, controller, Settings and composer. Only
// the native host is synthetic. The same disposable origin survives reload.
export async function mountPip(page, initial, { revision=7, extraImports='', extraUi='', startup='' }={}) {
  const ui=await build({
    stdin:{resolveDir:fileURLToPath(new URL('../../../.studyflow-preview/src/',import.meta.url)),loader:'tsx',contents:`
      import { createRoot } from 'react-dom/client';
      import { AppProvider, useApp } from './context/AppContext';
      import { openDesktopWorkspace } from './desktop/workspaceHost';
      import { AssistantProvider, useAssistant } from './assistant/AssistantContext';
      import { AssistantChat } from './assistant/AssistantChat';
      import { SettingsView } from './components/views/SettingsView';
      import { UpdateProvider } from './updater/UpdateContext';
      ${extraImports}
      function Surface(){
        const app=window.app=useApp();
        const assistant=window.assistant=useAssistant();
        return <>
          ${extraUi}
          <AssistantChat/>
          <SettingsView/>
        </>;
      }
      ${startup}
      openDesktopWorkspace().then(host=>{
        window.host=host;
        host.workspace.offlineAchievements=true;
        createRoot(document.getElementById('root')).render(
          <AppProvider workspace={host.workspace}>
            <UpdateProvider>
              <AssistantProvider desktopUsage={host.desktopUsage} desktopHistory={host.desktopHistory}>
                <Surface/>
              </AssistantProvider>
            </UpdateProvider>
          </AppProvider>
        );
      });
    `},
    bundle:true,minify:true,write:false,jsx:'automatic',format:'esm',outfile:'app.js',
    define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}','__STUDYFLOW_EDITION__':'"offline"'},
    loader:{'.wasm':'dataurl','.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl','.svg':'dataurl'},
  });
  const origin='http://127.0.0.1:3217';
  const app=ui.outputFiles.find(f=>f.path.endsWith('.js')).text;
  const css=ui.outputFiles.find(f=>f.path.endsWith('.css'))?.text;
  await page.route('**/*',route=>{
    const url=route.request().url();
    if (url===origin+'/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script>'});
    if (url===origin+'/app.js') return route.fulfill({contentType:'text/javascript',body:app});
    if (url===origin+'/app.css') return route.fulfill({contentType:'text/css',body:css});
    return route.abort();
  });
  const bridge=process.env.PIP_STORAGE_BRIDGE;
  if(bridge){
    const file=join(mkdtempSync(join(dirname(bridge),'synthetic-pip-')),'workspace.sqlite');
    const ipc=args=>JSON.parse(execFileSync(bridge,[file],{input:JSON.stringify(args),encoding:'utf8'}));
    revision=ipc({document:'workspace',revision:0,data:initial});
    await page.exposeFunction('storageRequest',ipc);
  }
  await page.addInitScript(({initial,revision})=>{
    window.isTauri=true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
    window.disk=JSON.parse(localStorage.syntheticDisk??'null')??{workspace:{data:initial,revision}};
    window.stages=[];
    window.requests=[];
    window.cancelled=[];
    window.writes=[];
    window.__TAURI_INTERNALS__={
      metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
      transformCallback:()=>1,unregisterCallback:()=>{},
      invoke:async (name,args={})=>{
        const key=args.document;
        if (name==='load_snapshot') {
          if(window.storageRequest) window.disk[key]=await window.storageRequest({document:key});
          return structuredClone(window.disk[key]??null);
        }
        if (name==='save_snapshot') {
          if ((window.disk[key]?.revision??0)!==args.revision) throw Error('Stale synthetic snapshot');
          const revision=window.storageRequest ? await window.storageRequest(args) : args.revision+1;
          window.disk[key]={revision,data:JSON.parse(JSON.stringify(args.data))};
          localStorage.syntheticDisk=JSON.stringify(window.disk);
          window.writes.push(key);
          return revision;
        }
        if (name==='check_for_app_update') return {available:false};
        if (name==='plugin:event|listen') return 1;
        if (name==='assistant_saved_providers') return ['gemini'];
        if (name==='stage_assistant_chat') {
          window.stages.push(structuredClone(args.request));
          return window.onStage?.(args);
        }
        if (name==='cancel_assistant_chat') { window.cancelled.push(args.id); return; }
        if (name==='assistant_chat') {
          window.requests.push(structuredClone(args.request));
          if (window.provider) return window.provider(args);
          const text=args.request.studyGeneration==='turn_intent'
            ? JSON.stringify({routingText:args.request.prompt,explicitWrite:false,detailed:false,reminder:'none'})
            : 'Synthetic reply';
          args.events.onmessage({type:'text',text});
          args.events.onmessage({type:'usage',usage:{input:9,output:3,total:12,cached:0}});
          args.events.onmessage({type:'done'});
          return;
        }
        return null;
      },
    };
  },{initial,revision});
  await page.goto(origin);
  await waitForPip(page);
}

export async function waitForPip(page) {
  await page.waitForFunction(()=>window.assistant?.configured.includes('gemini'));
  await page.evaluate(()=>window.app.saveWorkspace());
}

export async function send(page,text) {
  const composer=page.getByRole('textbox',{name:/^Message /});
  await composer.fill(text);
  await page.getByRole('button',{name:'Send message',exact:true}).click();
}
