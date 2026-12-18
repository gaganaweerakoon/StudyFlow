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
edit('src/main.tsx',s=>"import { backupOnExit } from './OfflineImport';\n"+splice(s,'  const path =','  root.render(<p role="status"').replace('await openDesktopWorkspace();','await openDesktopWorkspace();\n    host.workspace.offlineAchievements=true;\n    window.offlineHost=host;').replace('await host.flush();', 'await host.flush(); await backupOnExit();'))
// Keep the original assistant route, floating Pip, local history, focus timer overlay, updater and model usage.
// Drop the account gates and calendar publishers only in this build.
edit('src/App.tsx',s=>s.split('function AccountWorkspace(')[0].replace('<Onboarding/>','')
 .replace(/^import .* from '(?:\.\/companion\/DesktopPairing|\.\/integrations\/googleCalendar\/NativeCalendarSettingsCard|\.\/firebase\/[^']+|\.\/components\/auth\/[^']+|\.\/siteMode|\.\/browserWorkspace)';$/gm,'')+
`import {BackupSchedule} from './OfflineImport';
import {InterruptedFocus} from './components/focus/StudyRecordEditor';
export default function App({workspace,desktopUsage,desktopHistory}: {workspace:WorkspacePersistence;desktopUsage?:DesktopUsage;desktopHistory?:DesktopHistory}){
return <ErrorBoundary><AppProvider workspace={workspace}><BackupSchedule /><InterruptedFocus /><AssistantProvider desktopUsage={desktopUsage} desktopHistory={desktopHistory}><UpdateProvider><StudyFlowShell /></UpdateProvider></AssistantProvider></AppProvider></ErrorBoundary>
}`)
// Preserve the source type contract without linking an auth runtime.
const authTypes=load('src/firebase/AuthContext.tsx').match(/export interface CloudUserProfile[\s\S]+?(?=const FirebaseAuthContext =)/)
assert.ok(authTypes)
write('src/firebase/OfflineAuth.d.ts',`import type {User} from 'firebase/auth'
import type {CloudUserProfileInput,SanitizedUserProfileData} from './profileValidation'
${authTypes[0].replace('interface FirebaseAuthContextValue','export interface FirebaseAuthContextValue')}`)
write('src/firebase/AuthContext.tsx',`import type {FirebaseAuthContextValue} from './OfflineAuth'
export const AuthProvider=({children}: React.PropsWithChildren)=>children
const unavailable=async()=>{throw new Error('Accounts are unavailable in StudyFlow Offline')}
const local: FirebaseAuthContextValue={
  user:null,authReady:true,syncing:false,signingIn:false,cloudProfile:null,syncingProfile:false,
  authError:'',clearAuthError:()=>{},signInWithGoogle:unavailable,signOutGoogle:unavailable,
  signOutFromGoogle:unavailable,saveCloudProfilePatch:unavailable,syncProfileToCloud:unavailable
}
export function useAuth(){return local}
export const useFirebaseAuth=useAuth`)
edit('src/assistant/AssistantSettings.tsx',s=>s.replace("import { PhoneDeliverySettings } from './PhoneDeliverySettings';",'').replace('{desktop && <PhoneDeliverySettings />}',''))
edit('src/components/views/SettingsView.tsx',s=>{
 s=s.replace("import { BackupPanel } from '../../account/BackupPanel';\n",'')
 s=s.replace("import {\n  GoogleWorkspaceSettingsCard,\n  type GoogleWorkspaceCardMode,\n} from '../../integrations/GoogleWorkspaceSettingsCard';\n",'')
 s=s.replace("import { isSitesBuild } from '../../siteMode';\n",'')
 s=splice(s,'  const integrationsMode:','  const resetDialog =','  const integrationsMode = null;\n\n')
 s=splice(s,'              {/* OFFLINE_IMPORT_ANCHOR_START */}','              {/* OFFLINE_IMPORT_ANCHOR_END */}',`              <section
                aria-labelledby="offline-sqlite-import-heading"
                className="rounded-xl p-4 space-y-3"
                style={{
                  backgroundColor: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div className="space-y-1">
                  <h3 id="offline-sqlite-import-heading" className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
                    Local SQLite backups
                  </h3>
                  <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
                    Keep the latest backup and seven earlier versions on this PC. Restore replaces the study workspace, including progress and rewards. Pip chat history and API keys stay unchanged.
                  </p>
                </div>
                <div className="pt-1">
                  <OfflineImport />
                </div>
              </section>
`)
 return "import { OfflineImport } from '../../OfflineImport';\n"+s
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
${load('offline/commands.rs.in')}
fn main(){
 tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(ActiveChat::default())
        .manage(focus_window::FocusOverlayState::default())
        .manage(updater::UpdaterState::default())
`)
 s=splice(s,'            sync_replica_read,','            load_snapshot,','            offline_copy,\n            backup_info,\n')
 return splice(s,'            companion::companion_request,','        ])')
})
const app=load('src/App.tsx'),settings=load('src/components/views/SettingsView.tsx'),sidebar=load('src/components/shell/Sidebar.tsx'),native=load('src-tauri/src/main.rs')
assert(app.includes('<FloatingAssistant />') && app.includes('return <AiAssistantView />;') && app.includes('<UpdateProvider>'))
assert(!/AuthenticatedAppGate|NativeCalendarSyncHost|PublishCompanionCalendar|<TopBar/.test(app))
assert(settings.includes("id: 'assistant'") && settings.includes('<AssistantSettings />') && settings.includes('<OfflineImport />'))
assert(!sidebar.includes('<OfflineImport'))
const handlers=native.split('.invoke_handler(tauri::generate_handler![')[1].split('])')[0]
for(const command of [
 'assistant_chat','assistant_saved_providers','update_assistant_key','cancel_assistant_chat',
 'offline_copy','save_snapshot','load_snapshot',
 'focus_window::open_focus_overlay','focus_window::sync_focus_overlay_state',
 'updater::check_for_app_update','updater::download_app_update',
 'updater::prepare_for_update_install','updater::install_and_relaunch_update','updater::open_external_url',
]){
 assert(handlers.split(',').some(name=>name.trim()===command),command)
}
assert(!/google::|companion::|sync_replica_/.test(native))
await import('./pip-ui.mjs')
await import('./pip-engine.mjs')

// The guard above restricts preparation to CI or an explicitly disposable checkout.
// Install consent controls first, then local actions and the companion UI.
process.env.STUDYFLOW_DISPOSABLE = '1'
await import('./features/context/apply.mjs')
await import('./features/today/apply.mjs')
await import('./features/recovery/apply.mjs')
await import('./features/companion/apply.mjs')
