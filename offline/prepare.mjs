if(process.env.GITHUB_ACTIONS!=="true" && process.env.STUDYFLOW_DISPOSABLE!=="1")throw Error("Use the dedicated offline workflow in a disposable checkout")
import {readFileSync as read, writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
import {normalize} from './sleep.mjs'
const load=p=>read(p,'utf8').replaceAll(String.fromCharCode(13),'')
function edit(p,fn) {const old=load(p),next=fn(old);assert.notEqual(old,next,p);write(p,next)}
function splice(s,from,to,replacement=''){
 const i=s.indexOf(from), j=s.indexOf(to,i+from.length)
 assert(i>=0&&j>i,from)
 return s.slice(0,i)+replacement+s.slice(j)
}
const pair=[0,23].map(startHour=>({date:'2026-12-31',title:'Sleep',blockType:'sleep',startHour,durationHours:startHour?1:5}))
assert.deepEqual(normalize(pair),[{...pair[1],durationHours:6}])
assert.deepEqual(normalize([pair[1]]),[pair[1]])
assert.deepEqual(normalize(normalize(pair)),normalize(pair))
write('src/sleep.mjs',load('offline/sleep.mjs'))
write('src/OfflineImport.tsx',load('offline/OfflineImport.tsx.in').replace('delete w.nativeCalendarSync',`delete w.nativeCalendarSync
 if(w.preferences.pipCheckIns)w.preferences.pipCheckIns={...w.preferences.pipCheckIns,phoneDelivery:false}`))
edit('src/main.tsx',s=>splice(s,'  const path =','  root.render(<p role="status"').replace('await openDesktopWorkspace();','await openDesktopWorkspace();\n    window.offlineHost=host;'))
// Keep the original assistant route, floating Pip, local history and model usage.
// Drop the account gates and calendar publishers only in this build.
edit('src/App.tsx',s=>s.split('function AccountWorkspace(')[0].replace('<Onboarding/>','')
 .replace(/^import .* from '(?:\.\/companion\/DesktopPairing|\.\/integrations\/googleCalendar\/NativeCalendarSettingsCard|\.\/firebase\/[^']+|\.\/components\/auth\/[^']+|\.\/siteMode|\.\/browserWorkspace)';$/gm,'')+
`export default function App({workspace,desktopUsage,desktopHistory}){
return <ErrorBoundary><AppProvider workspace={workspace}><AssistantProvider desktopUsage={desktopUsage} desktopHistory={desktopHistory}><StudyFlowShell /></AssistantProvider></AppProvider></ErrorBoundary>
}`)
write('src/firebase/AuthContext.tsx',`export const AuthProvider=({children})=>children
const local={user:null,authReady:true,syncing:false,signingIn:false,profile:null}
export function useAuth(){return local}
export const useFirebaseAuth=useAuth`)
const shell='src/components/shell/'
edit('src/assistant/AssistantSettings.tsx',s=>s.replace("import { PhoneDeliverySettings } from './PhoneDeliverySettings';",'').replace('{desktop && <PhoneDeliverySettings />}',''))
edit(shell+'TopBar.tsx',s=>"import {OfflineImport} from '../../OfflineImport';\n"+splice(s,'{/* Direct Google','{/* Profile Avatar','<OfflineImport />\n').replace(/<GoogleAccount compact[^\n]+/,''))
edit('src/components/views/SettingsView.tsx',s=>{
 s=splice(s,'  const integrationsMode:', '  const profileAvatarSrc','  const integrationsMode=null;\n')
 s=splice(s,'              {desktopSession?.backups','              <section aria-labelledby="local-files-heading"','              <OfflineImport />\n')
 s=splice(s,'                Notes, files and conversations','            </div>','                StudyFlow stores your planner and chat history on this PC. Online Pip requests send your prompt and relevant context to Gemini. Calendar, Drive and device sync are disabled.</p>\n')
 s=splice(s,'                {user && (','                {legacyCalendar && (')
 return "import {OfflineImport} from '../../OfflineImport';\n"+s.replace(/<GoogleAccount \/>/g,'').replace(/^.*\{ id: 'companion', label:.*$/gm,'').replace(/Manage Google Calendar syncing.*/,'Import a local StudyFlow database. A rollback copy is saved before replacement.')
})
edit('src/components/views/PlannerView.tsx',s=>s.replace('{formatHourLabel(ses.startHour)} – {formatHourLabel(endHour)}','{formatHourLabel(ses.startHour)} – {formatHourLabel(endHour)}{ses.startHour + ses.durationHours > 24 ? " (+1)" : ""}').replace('w-[132px] shrink-0 tabular-nums','w-[164px] shrink-0 tabular-nums'))
edit('index.html',s=>splice(s,'    <link rel="preconnect"','  </head>').replace('StudyFlow —','StudyFlow Offline —'))
edit('src-tauri/tauri.conf.json',s=>{
 let cfg=JSON.parse(s)
 cfg.identifier+='offline'
 cfg.productName='StudyFlow Offline'
 cfg.app.windows[0].title='StudyFlow Offline'
 cfg.app.security.csp="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' ipc: http://ipc.localhost; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' blob: data:; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"
 return JSON.stringify(cfg,null,2)
})
// Use the Windows credential vault, separate from the signed-in edition.
edit('src-tauri/src/credentials.rs',s=>s.replace('StudyFlow/API/{provider}', 'StudyFlowOffline/API/{provider}'))
edit('src-tauri/src/main.rs',s=>{
 s=splice(s,'mod google;','mod credentials;')
 s=splice(s,'#[tauri::command]\nasync fn sync_replica_read','        .setup(|app|',`
#[tauri::command]
fn offline_copy(database:State<'_,WorkspaceDatabase>,revision:u64)->Result<String,String>{
 let path=&database.0;
 let saved=Storage::open(path).and_then(|db|db.load(Document::Workspace)).map_err(|e|e.to_string())?.ok_or("No saved workspace")?;
 if saved.revision!=revision{return Err("Workspace changed. Retry import.".into());}
 let dest=path.with_file_name(format!("StudyFlow-rollback-{}.studyflow.sqlite",uuid::Uuid::new_v4()));
 Storage::open(&dest).and_then(|mut db|db.save(Document::Workspace,0,&saved.data)).map_err(|e|e.to_string())?;
 Ok(dest.display().to_string())
}
fn main(){
 tauri::Builder::default()
        .manage(ActiveChat::default())
`)
 s=splice(s,'            sync_replica_read,','            load_snapshot,','            offline_copy,\n')
 return splice(s,'            companion::companion_request,','        ])')
})
const app=load('src/App.tsx'),settings=load('src/components/views/SettingsView.tsx'),native=load('src-tauri/src/main.rs')
assert(app.includes('<FloatingAssistant />') && app.includes('return <AiAssistantView />;'))
assert(!/AuthenticatedAppGate|NativeCalendarSyncHost|PublishCompanionCalendar/.test(app))
assert(settings.includes("id: 'assistant'") && settings.includes('<AssistantSettings />') && settings.includes('<OfflineImport />'))
const handlers=native.split('.invoke_handler(tauri::generate_handler![')[1].split('])')[0]
for(const command of ['assistant_chat','assistant_saved_providers','update_assistant_key','cancel_assistant_chat','offline_copy','save_snapshot','load_snapshot']){
 assert(handlers.split(',').some(name=>name.trim()===command),command)
}
assert(!/google::|companion::|sync_replica_/.test(native))
// Opening an empty chat should not by itself send study context.
edit('src/assistant/AssistantContext.tsx',s=>splice(s,'  const welcomeVisible =','  const activityStarters = useMemo('))
await import('./pip-ui.mjs')
await import('./pip-engine.mjs')

// The guard above restricts preparation to CI or an explicitly disposable checkout.
// Install consent controls first, then local actions and the companion UI.
process.env.STUDYFLOW_DISPOSABLE = '1'
await import('./features/context/apply.mjs')
await import('./features/today/apply.mjs')
await import('./features/recovery/apply.mjs')
await import('./features/companion/apply.mjs')
