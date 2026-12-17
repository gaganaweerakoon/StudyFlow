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
write('src/OfflineImport.tsx',load('offline/OfflineImport.tsx.in'))
edit('src/main.tsx',s=>splice(s,'  const path =','  root.render(<p role="status"').replace('await openDesktopWorkspace();','await openDesktopWorkspace();\n    window.offlineHost=host;'))
edit('src/App.tsx',s=>s.split('function AccountWorkspace(')[0].replace('<FloatingAssistant />','').replace('<Onboarding/>','').replace('return <AiAssistantView />;','return <DashboardView />;')+
`export default function App({workspace,desktopUsage,desktopHistory}){
return <ErrorBoundary><AppProvider workspace={workspace}><AssistantProvider desktopUsage={desktopUsage} desktopHistory={desktopHistory}><StudyFlowShell /></AssistantProvider></AppProvider></ErrorBoundary>
}`)
write('src/firebase/AuthContext.tsx',`export const AuthProvider=({children})=>children
const local={user:null,authReady:true,syncing:false,signingIn:false,profile:null}
export function useAuth(){return local}
export const useFirebaseAuth=useAuth`)
const shell='src/components/shell/'
edit(shell+'Sidebar.tsx',s=>s.replace(/^.*\{ id: 'assistant', label:.*$/m,''))
edit(shell+'TopBar.tsx',s=>"import {OfflineImport} from '../../OfflineImport';\n"+splice(s,'{/* Direct Google','{/* Profile Avatar','<OfflineImport />\n').replace(/<GoogleAccount compact[^\n]+/,''))
edit('src/components/views/SettingsView.tsx',s=>{
 s=splice(s,'  const integrationsMode:', '  const profileAvatarSrc','  const integrationsMode=null;\n')
 s=splice(s,'              {desktopSession?.backups','              <section aria-labelledby="local-files-heading"','              <OfflineImport />\n')
 s=splice(s,'                Notes, files and conversations','            </div>','                Offline workspace. Your data stays on this PC.</p>\n')
 return "import {OfflineImport} from '../../OfflineImport';\n"+s.replace(/<GoogleAccount \/>/g,'').replace(/^.*\{ id: '(companion|assistant)', label:.*$/gm,'').replace(/Manage Google Calendar syncing.*/,'Import a local StudyFlow database. A rollback copy is saved before replacement.')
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
edit('src-tauri/src/main.rs',s=>{
 s=splice(s,'mod google;','mod ocr;')
 s=splice(s,'#[tauri::command]\nfn assistant_saved_providers','        .setup(|app|',`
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
`)
 return splice(s,'            sync_replica_read,','        ])','            load_snapshot,save_snapshot,inspect_legacy_backup,recognize_pdf_page,offline_copy,\n')
})
edit(shell+'CommandPalette.tsx',s=>splice(s,"      {\n        id: 'act-ai',","    ];"))
