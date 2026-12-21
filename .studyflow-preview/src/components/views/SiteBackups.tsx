import {useEffect,useRef,useState} from 'react'
import {Database,History,Download,Upload,FileJson,RotateCcw,Trash2} from 'lucide-react'
import {useApp} from '../../context/AppContext'
import {siteRecovery} from '../../siteMode'
import type {WorkspaceSnapshot} from '../../domain/workspaceTypes'
import {inspectSqliteDatabaseBytes,validateWorkspaceStructure,MAX_DATABASE_IMPORT_BYTES} from '../../desktop/databaseImport'
import {createSqliteExport} from '../../desktop/databaseExport'
import wasm from 'sql.js/dist/sql-wasm.wasm?url'
import {Card} from '../ui/card'
import {Button} from '../ui/button'
import {SettingsSwitch} from '../ui/SettingsSwitch'

export function SiteBackups(){
  const app=useApp()
  const [copies,setCopies]=useState<Awaited<ReturnType<typeof siteRecovery.list>>>([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [preview,setPreview]=useState<{name:string;data:WorkspaceSnapshot}>()
  const [deletion,setDeletion]=useState<{name:string;key:string}>()
  const removeModal=useRef<HTMLDialogElement>(null)
  useEffect(()=>{if(deletion)removeModal.current?.showModal()},[deletion])
  const file=useRef<HTMLInputElement>(null)
  const modal=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const fail=()=>setError('Backup storage unavailable. Download a SQLite copy and check your browser storage.')
    const refresh=()=>void siteRecovery.list().then(setCopies,fail)
    refresh()
    window.addEventListener('studyflow-recovery',refresh)
    window.addEventListener('studyflow-recovery-error',fail)
    return ()=>{
      window.removeEventListener('studyflow-recovery',refresh)
      window.removeEventListener('studyflow-recovery-error',fail)
    }
  },[])
  useEffect(()=>{if(preview)modal.current?.showModal()},[preview])
  async function run(action:()=>Promise<void>){
    setBusy(true);setError('')
    try{await action()}catch(e){setError(e instanceof Error?e.message:'Could not complete this action. Please try again.')}
    finally{setBusy(false)}
  }
  async function download(){
    await app.saveWorkspace()
    const bytes=await createSqliteExport(await siteRecovery.read(),()=>wasm)
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/vnd.sqlite3'}))
    link.download='StudyFlow-'+new Date().toISOString().slice(0,10)+'.studyflow.sqlite'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  async function inspect(f:File){
    if(f.size>MAX_DATABASE_IMPORT_BYTES)throw Error('Choose a database smaller than 128 MB.')
    const inspected=await inspectSqliteDatabaseBytes(new Uint8Array(await f.arrayBuffer()),f.name,{locateWasm:()=>wasm})
    setPreview({name:f.name,data:inspected.workspace})
  }
  return <>
    <Card className="pref-block">
      <h2><History/>Browser backups</h2>
      <p className="pref-note">Keep up to eight copies in this browser. Clearing site data removes them, so download a copy before switching devices.</p>
      <SettingsSwitch label="Automatic backups" description="Save changes every 15 minutes while this tab is open." checked={!!app.preferences.localBackupAuto} onChange={localBackupAuto=>app.updatePreferences({localBackupAuto})}/>
      <div className="pref-actions">
        <Button disabled={busy} onClick={()=>run(async()=>{await app.saveWorkspace();await siteRecovery.capture();app.pushToast('Backup saved')})}><Database/>Back up now</Button>
        <span className="pref-note">{copies.length?copies.length+' of 8 copies saved':'No backups yet'}</span>
      </div>
      {copies.map(({key,kind,at})=><div className="pref-copy" key={key}>
        <div>{kind}<p className="pref-note">{new Date(at).toLocaleString()}</p></div>
        <div className="pref-actions"><Button variant="outline" disabled={busy} onClick={()=>run(async()=>setPreview({name:kind+' · '+new Date(at).toLocaleString(),data:validateWorkspaceStructure(await siteRecovery.read(key))}))}><RotateCcw/>Restore</Button>
          <Button variant="ghost" disabled={busy} size="icon-sm" aria-label={'Delete backup from '+new Date(at).toLocaleString()} onClick={()=>{setError('');setDeletion({key,name:kind+' · '+new Date(at).toLocaleString()})}}><Trash2/></Button>
        </div>
      </div>)}
    </Card>
    <Card className="pref-block">
      <h2><Database/>Export and import</h2>
      <p className="pref-note">Use SQLite to move your workspace, progress and rewards. You can review the contents before restoring. JSON is a readable archive.</p>
      <div className="pref-actions">
        <Button variant="outline" disabled={busy} onClick={()=>run(download)}><Download/>Export SQLite</Button>
        <Button variant="outline" disabled={busy} onClick={()=>file.current?.click()}><Upload/>Import SQLite</Button>
        <Button variant="ghost" disabled={busy} onClick={app.exportWorkspace}><FileJson/>Export JSON</Button>
        <input ref={file} hidden type="file" accept=".sqlite,.db,.sqlite3" aria-label="Choose database" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void run(()=>inspect(f))}}/>
      </div>
    </Card>
    {busy&&!preview&&<p role="status">Preparing backup…</p>}
    {error&&!preview&&!deletion&&<p role="alert">{error}</p>}
    <dialog className="pref-restore" aria-label="Delete backup" ref={removeModal} onClose={()=>{setDeletion(undefined);setError('')}}>
      {deletion&&<>
        <h2>Delete this backup?</h2>
        <p className="pref-note">{deletion.name}</p>
        <p className="mt-3">This removes one copy permanently. Your current workspace stays intact.</p>
        {error&&<p role="alert">{error}</p>}
        <div className="pref-actions">
          <Button variant="outline" disabled={busy} onClick={()=>removeModal.current?.close()}>Cancel</Button>
          <Button variant="destructive" disabled={busy} onClick={()=>run(async()=>{await siteRecovery.remove(deletion.key);removeModal.current?.close()})}>Delete backup</Button>
        </div>
      </>}
    </dialog>
    <dialog className="pref-restore" aria-label="Review backup"  ref={modal} onClose={()=>{setPreview(undefined);setError('')}} onCancel={e=>{if(busy)e.preventDefault()}}>
      {preview&&<>
        <h2>Review backup</h2>
        <p className="pref-note">{preview.name}</p>
        <div className="pref-keys">{(['subjects','sessions','tasks','notes','goals','flashcards','exams','quizzes'] as const).map(key=><div key={key}>{key}<strong>{preview.data[key].length}</strong></div>)}</div>
        <p>Restoring replaces this workspace and reloads StudyFlow. A safety copy of your current workspace will be saved first.</p>
        {error&&<p role="alert">{error}</p>}
        <div className="pref-actions">
          <Button variant="outline" disabled={busy} onClick={()=>modal.current?.close()}>Cancel</Button>
          <Button disabled={busy||!app.restoreSiteBackup} onClick={()=>run(()=>app.restoreSiteBackup!(preview.data))}>Restore workspace</Button>
        </div>
      </>}
    </dialog>
  </>
}
