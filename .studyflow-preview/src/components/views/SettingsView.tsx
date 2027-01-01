import { AndroidDownloadCard } from '../../updater/AndroidDownloadCard';
import {ReminderPreferences,WindowsStartup,WindowsNotificationTest} from '../../reminders/Preferences';
import { Smartphone } from 'lucide-react';
import { DesktopPairing } from '../../companion/DesktopPairing';
import { UserRound, Globe, Accessibility, Keyboard, LayoutGrid, Pipette, Search } from 'lucide-react';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Modes } from '../work/Controls';
import { SiteBackups } from './SiteBackups';
import './settings.css';
import { accentInk } from '../../utils/appearance';
import { SettingsSwitch } from '../ui/SettingsSwitch';
import { TypeSettings } from '../shell/WorkspaceAppearance';
import { updateLabel } from '../shell/statusLabels';
import { hasOverlaySession } from '../../utils/focusOverlay';
import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  FileJson,
  Info,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { BackupPanel } from '../../account/BackupPanel';
import { useAssistant } from '../../assistant/AssistantContext';
import { AssistantSettings } from '../../assistant/AssistantSettings';
import { APP_LANGUAGES, ASSISTANT_LANGUAGE_OPTIONS } from '../../assistant/companion';
import { useApp } from '../../context/AppContext';
import { ACCENT_PRESETS, THEME_OPTIONS } from '../../data/mockData';
import { WIPE_OPTIONS, type WipeSection } from '../../desktop/wipeWorkspace';
import { getEditionCapabilities } from '../../domain/capabilities';
import {
  GoogleWorkspaceSettingsCard,
  type GoogleWorkspaceCardMode,
} from '../../integrations/GoogleWorkspaceSettingsCard';
import { OfflineImport } from '../../OfflineImport';
import { isSitesBuild } from '../../siteMode';
import { useUpdate } from '../../updater/UpdateContext';
import {
  formatBytes,
  formatDownloadSpeed,
  GITHUB_RELEASES_URL,
  GITHUB_REPO_URL,
  RELEASE_CHANGELOG,
} from '../../updater/updateLogic';
import { playSessionStartChime } from '../../utils/soundAlert';
import { LanguageSelector } from '../ui/LanguageSelector';
import { TimezonePicker } from '../ui/TimezonePicker';
import { LocalRecoverySettings } from './LocalRecoverySettings';

type SettingsSection =
  | 'general'
  | 'appearance'
  | 'notifications'
  | 'assistant'
  | 'mobile'
  | 'backup'
  | 'updates';

const SECTIONS: {
  id: SettingsSection;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'general', label: 'General', description: 'Language, startup & accessibility', icon: SettingsIcon },
  { id: 'appearance', label: 'Appearance', description: 'Fonts, zoom, color & layout', icon: Palette },
  { id: 'notifications', label: 'Notifications', description: 'Reminders, alerts & sounds', icon: Bell },
  { id: 'assistant', label: 'Pip', description: 'Model, keys, context & privacy', icon: Sparkles },
  { id: 'mobile', label: 'Mobile Companion', description: 'Android download, pairing and sync', icon: Smartphone },
  { id: 'backup', label: 'Data & Backup', description: 'SQLite import, export & recovery', icon: Database },
  { id: 'updates', label: 'Updates & About', description: 'Version, auto-updates & GitHub', icon: Info },
];

const nativeTest: [string,string,string][] = isTauri()
  ? [['notification-test','Test Windows notifications','send test notification alert banner desktop']]
  : [];
const groups:Record<SettingsSection,[string,string,string][]> = {
 general:[['profile','Workspace profile','name program major course email identity'],['region','Language and region','app language timezone clock schedule calendar'],['access','Startup and accessibility','startup launch windows motion contrast keyboard last view'],['keys','Keyboard shortcuts','command palette search control undo notes']],
 appearance:[['themes','Theme','dark light midnight ocean forest warm plum mist espresso'],['accent','Accent color','smart accent custom colors'],['type','Text and layout','fonts zoom corners type numbers'],['density','Layout density','spacing compact comfortable dashboard streak']],
 notifications:[['alerts','Delivery','windows notifications banners today plan quiet hours'],['sessions','Study reminders','session exam deadlines weekly digest analytics alerts'],['breaks','Focus and breaks','timer four hours'],['sleep','Sleep','bedtime wind down'],['inbox','Inbox reminders','tasks priority missed flashcards goals practice revision evening achievements'],['system','System alerts','automatic backup failure windows update'],['sounds','Sounds','audio chime test timer'],...nativeTest],
 assistant:[['provider','Connection and model','Gemini API key model provider'],['privacy','Privacy and context','sharing files data confirmation review send history'],['personality','Customize Pip','avatar pet profile name'],['languages','Language and timezone','reply fallback casual mix'],['checkins','Companion check-ins','reminders recap mute'],['tone','Reply tone','balanced formal concise'],['memory','Saved memory','preferences remember'],['usage','Usage and rate limits','token target quotas']],
 mobile:[['mobile','Mobile Companion','phone Android QR download pairing LAN sync']],
 backup:[['backup','Backups and transfer','database import restore backup file sqlite export json recovery'],['reset','Reset workspace data','delete wipe clear']],
 updates:[['about','About StudyFlow','version release updates'],['changes','Changelog and links','new github releases']],
};

function SettingsSearch({navigate}:{navigate:(id:SettingsSection,target?:string)=>void}){
 const [query,setQuery]=useState('');
 const [index,setIndex]=useState(0);
 const results=SECTIONS.flatMap(s=>groups[s.id].map(([key,title,tags])=>({key,title,tags,section:s}))).filter(r=>{
   const terms=[r.title,r.tags,r.section.label].join(' ').toLowerCase();
   return query.trim().toLowerCase().split(/\s+/).every(t=>terms.includes(t))
 });
 function choose(i:number){
   const item=results[i];
   if(item){setQuery('');navigate(item.section.id,item.key)}
 }
 const input=React.useRef<HTMLInputElement>(null);
 return <div className="sf-pref-search work-search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setQuery('')}}>
   <Search/><input ref={input} type="search" aria-label="Search settings" placeholder="Search settings" role="combobox"
    value={query} aria-expanded={!!query.trim()} aria-controls={query.trim()?'pref-results':undefined}
    aria-activedescendant={query.trim()&&results[index]?'pref-item-'+index:undefined}
    onChange={e=>{setQuery(e.target.value);setIndex(0)}}
    onKeyDown={e=>{
      if(e.key==='Escape'){e.stopPropagation();setQuery('')}
      if(e.key==='Enter'&&query.trim()){e.preventDefault();choose(index)}
      if(results.length&&query.trim()&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
        e.preventDefault();
        const next=(index+(e.key==='ArrowDown'?1:-1)+results.length)%results.length;
        setIndex(next);document.getElementById('pref-item-'+next)?.scrollIntoView({block:'nearest'})
      }
    }}/>
   {query&&<Button variant="ghost" size="icon-xs" aria-label="Clear search" onClick={()=>{setQuery('');input.current?.focus()}}><X/></Button>}
   {query.trim()&&<div id="pref-results" role="listbox" aria-label="Matching settings">
     {!results.length&&<p>No matching settings</p>}
     {results.map((r,i)=><div id={'pref-item-'+i} role="option" aria-selected={i===index} key={r.key} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(i)}>
       <r.section.icon/><div>{r.title}<small>{r.section.label}</small></div>
     </div>)}
   </div>}
 </div>
}

function PrefCard({id,title,icon:Icon,children}:{id:string;title:string;icon:React.ElementType;children:React.ReactNode}){
  return <Card className="pref-block" data-pref={id}><h2><Icon/>{title}</h2>{children}</Card>
}

export const SettingsView: React.FC = () => {
  const {
    theme,
    setTheme,
    accentColor,
    setAccentColor,
    density,
    setDensity,
    preferences,
    updatePreferences,
    exportWorkspace,
    localRecovery,
    portableBackup,
    desktopSession,
    wipeData,
    subjects,
    tasks,
    sessions,
    notes,
    goals,
    focusHistory,
    focusTimer,
    quizzes,
    exams,
    flashcards,
    demo,
    durableWorkspace,
    pushToast,
  } = useApp();

  const {
    settingsRequested,
    setSettingsRequested,
    settings: assistantSettings,
    updateSettings: updateAssistantSettings,
    pipPrivacy,
    updatePipPrivacy,
  } = useAssistant();

  const update = useUpdate();
  const nativeUpdates = isTauri();
  const deferRestart = hasOverlaySession(focusTimer);
  const transfer = update.availableUpdate;
  const fullSize = transfer?.fullSizeBytes;
  const savings = fullSize && update.totalBytes && update.totalBytes < fullSize
    ? (100 * (1 - update.totalBytes / fullSize)).toFixed(1) : null;
  const updateMessage = update.status === 'downloading' && update.phase !== 'downloading'
    ? update.phase === 'applying' ? 'Applying changes…' : 'Verifying update…'
    : updateLabel(nativeUpdates, update, deferRestart);
  const knownSize = update.totalBytes != null && Number.isFinite(update.totalBytes) && update.totalBytes > 0;
  const percent = knownSize && Number.isFinite(update.progressPct)
    ? Math.max(0, Math.min(100, update.progressPct)) : undefined;

  const editionCaps = getEditionCapabilities();
  const integrationsMode: GoogleWorkspaceCardMode | null = !editionCaps.googleWorkspaceSync
    ? null
    : isTauri()
      ? 'tauri_native'
      : demo && !durableWorkspace
        ? 'demo'
        : !demo && !isSitesBuild
          ? 'live'
          : null;

  const resetDialog = React.useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<WipeSection[]>([]);
  const categories = Object.keys(WIPE_OPTIONS) as WipeSection[];
  const counts = {
    subjects: subjects.length,
    tasks: tasks.length,
    calendar: sessions.length,
    study:
      notes.length +
      goals.length +
      focusHistory.length +
      quizzes.length +
      exams.length +
      flashcards.length,
  };

  function reminderSection(){
    return (['notifications','updates','backup'] as const).find(id=>location.hash==='#settings/'+id);
  }
  useEffect(()=>{
    const onHash=()=>{
      const next=reminderSection();
      if(next){setSection(next);jump({id:''})}
    };
    window.addEventListener('hashchange',onHash);
    return ()=>window.removeEventListener('hashchange',onHash);
  },[]);
  // A local restore remounts Settings. Only a user action should restart the
  // Google status request when the backup tab reopens automatically.
  const [deferGoogleStatus, setDeferGoogleStatus] = useState(() => Boolean(localRecovery?.restored));
  const [section, setSection] = useState<SettingsSection>(() => {
    const requested = reminderSection();
    if (requested) return requested;
    if (localRecovery?.restored) return 'backup';
    if (settingsRequested) return 'assistant';
    if (update.availableUpdate) return 'updates';
    return 'general';
  });

  useEffect(() => {
    if (settingsRequested) {
      setSection('assistant');
      setSettingsRequested(false);
    }
  }, [settingsRequested, setSettingsRequested]);

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface-subtle)',
    border: '1px solid var(--border-subtle)',
    color: 'var(--text-primary)',
  };

  const root=React.useRef<HTMLDivElement>(null);
  const [destination,jump]=useState<{id:string}>();
  const go=(id:SettingsSection,target?:string)=>{
    if (reminderSection() && id!==reminderSection()) history.replaceState(history.state,'','#settings');
    setSection(id);jump({id:target||''});
  };
  React.useLayoutEffect(()=>{
    if(!destination)return;
    const main=root.current?.closest('main');
    const target=destination.id ? root.current?.querySelector<HTMLElement>('[data-pref="'+destination.id+'"]'):null;
    if(!target){main?.scrollTo(0,0);return}
    target.tabIndex=-1;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
    target.classList.add('pref-located');
    const timer=setTimeout(()=>target.classList.remove('pref-located'),1450);
    return ()=>{clearTimeout(timer);target.classList.remove('pref-located')};
  },[destination]);
  const chosen=SECTIONS.find(s=>s.id===section)!;
  const [hex,setHex]=useState(accentColor);
  useEffect(()=>setHex(accentColor),[accentColor]);
  const initials=(preferences.name||'Student').trim().split(/\s+/).map(x=>x.charAt(0)).slice(0,2).join('').toUpperCase()||'S';
  return (
    <div className="work sf-prefs" ref={root}>
      <header className="work-header">
        <div><h1>Settings</h1><p>Personalize your StudyFlow workspace.</p></div>
        <SettingsSearch navigate={go}/>
      </header>
      <div className="pref-grid">
        <nav aria-label="Settings categories">
          {SECTIONS.map(({id,label,icon:Icon})=>
            <Button key={id} variant="ghost" aria-current={section===id?'page':undefined} onClick={()=>go(id)}>
              <Icon/>{label}{id==='updates'&&update.availableUpdate&&<span>New</span>}
            </Button>)}
        </nav>
        <div className="pref-panel" key={section} role="region" aria-label={chosen.label+' settings'}>
          {section==='general'&&<>
            <PrefCard id="profile" icon={UserRound} title="Workspace profile">
              <div className="pref-profile">
                <div className="pref-initials" aria-hidden>{initials}</div>
                <label>Display name<input id="pref-name" maxLength={241} value={preferences.name} placeholder="Your name" onChange={e=>updatePreferences({name:e.target.value})}/></label>
                <label>Field or program<input id="pref-major" maxLength={120} value={preferences.major} placeholder="e.g. A/L Physical Science" onChange={e=>updatePreferences({major:e.target.value})}/></label>
              </div>
              <label>Email <span>· Shared with your paired phone</span><input type="email" id="pref-email" maxLength={120} value={preferences.email} placeholder="student@example.edu" onChange={e=>updatePreferences({email:e.target.value})}/></label>
            </PrefCard>
            <PrefCard id="region" icon={Globe} title="Language and region">
              <div className="pref-fields">
                <div><label htmlFor="pref-app-lang">App language</label>
                  <LanguageSelector id="pref-app-lang" ariaLabel="App language" value={preferences.appLanguage??'en'}
                    options={APP_LANGUAGES.map(l=>({...l,value:l.code}))}
                    onChange={code=>updatePreferences({appLanguage:code})}/>
                </div>
                <div><label htmlFor="pref-pip-lang">Pip reply language</label>
                  <LanguageSelector id="pref-pip-lang" ariaLabel="Pip reply language"
                    value={ASSISTANT_LANGUAGE_OPTIONS.find(l=>l.value===assistantSettings.language||l.code===assistantSettings.language)?.value??''}
                    options={ASSISTANT_LANGUAGE_OPTIONS}
                    emptyOption={{label:'Match my message',countryCode:'AUTO'}}
                    onChange={language=>updateAssistantSettings({...assistantSettings,language:language||undefined,casualMixLanguage:language===assistantSettings.casualMixLanguage?undefined:assistantSettings.casualMixLanguage})}/>
                </div>
              </div>
              <p className="pref-note">The app language preference is saved with your profile. Menus currently use English.</p>
              <div><label htmlFor="pref-zone">Schedule time zone</label>
                <TimezonePicker id="pref-zone" ariaLabel="Schedule time zone" value={preferences.calendarZone??''} onChange={tz=>updatePreferences({calendarZone:tz||undefined})}/>
              </div>
            </PrefCard>
            <PrefCard id="access" icon={Accessibility} title="Startup and accessibility">
              <div className="pref-switches">
                <SettingsSwitch label="Reopen last active view" description="Return to the last page you used when you open StudyFlow." checked={preferences.reopenLastView!==false} onChange={v=>updatePreferences({reopenLastView:v})}/>
                <WindowsStartup/>
                <SettingsSwitch label="Reduce motion" description="Limit transitions and card animations." checked={!!preferences.reducedMotion} onChange={reducedMotion=>updatePreferences({reducedMotion})}/>
                <SettingsSwitch label="Stronger text contrast" description="Make secondary text and keyboard focus easier to see." checked={!!preferences.highContrastText} onChange={highContrastText=>updatePreferences({highContrastText})}/>
              </div>
            </PrefCard>
            <PrefCard id="keys" title="Keyboard shortcuts" icon={Keyboard}>
              <div className="pref-keys">{[['Search StudyFlow','Ctrl + K'],['Undo or redo in Notes','Ctrl + Z / Y'],['Bold, italic or underline','Ctrl + B / I / U'],['Close a dialog','Esc']].map(([name,keys])=><div key={name}>{name}<kbd>{keys}</kbd></div>)}</div>
            </PrefCard>
          </>}
          {section==='appearance'&&<>
            <PrefCard id="themes" icon={Palette} title="Theme">
              <div className="pref-themes">{THEME_OPTIONS.map(t=>
                <button type="button" key={t.id} onClick={()=>setTheme(t.id)} aria-pressed={theme===t.id}>
                  <div aria-hidden className="pref-sample" style={{background:t.swatches[0],color:t.swatches[2],'--paper':t.swatches[1]} as React.CSSProperties}>
                    <div><b/><i/><i/><i/></div><div><i/><span/><span/></div>
                  </div>
                  <div>{t.name}{theme===t.id&&<CheckCircle2/>}</div>
                </button>)}
              </div>
            </PrefCard>
            <PrefCard id="accent" icon={Pipette} title="Accent color">
              <div className="pref-colors">{ACCENT_PRESETS.map(preset=>
                <button key={preset.hex} type="button" style={{background:preset.hex}} title={preset.name}
                  aria-label={'Use '+preset.name+' accent'} aria-pressed={accentColor.toLowerCase()===preset.hex.toLowerCase()}
                  onClick={()=>setAccentColor(preset.hex)}>
                  {accentColor.toLowerCase()===preset.hex.toLowerCase()&&<Check size={16} color={accentInk(preset.hex)}/>}
                </button>)}
                <div className="pref-hex">
                  <input type="color" aria-label="Custom accent" value={accentColor} onChange={e=>setAccentColor(e.target.value)}/>
                  <input aria-label="Accent hex value" spellCheck={false} value={hex} maxLength={7} onChange={e=>{
                    const next=e.target.value;setHex(next);
                    if(/^#?[0-9a-f]{6}$/i.test(next))setAccentColor('#'+next.replace('#',''));
                  }} onBlur={()=>setHex(accentColor)} onKeyDown={e=>{if(e.key==='Enter'||e.key==='Escape')e.currentTarget.blur()}}/>
                </div>
              </div>
              <SettingsSwitch label="Smart accent" description="Follow your active subject or focus session. Your chosen color stays as the fallback." checked={preferences.smartAccent===true} onChange={smartAccent=>updatePreferences({smartAccent})}/>
            </PrefCard>
            <Card className="pref-block" data-pref="type"><TypeSettings/></Card>
            <PrefCard id="density" title="Layout density" icon={LayoutGrid}>
              <Modes label="Layout density" value={density} choices={[['compact','Compact'],['comfortable','Comfortable']]} onChange={v=>setDensity(v as typeof density)}/>
              <SettingsSwitch label="Show focus streak on Dashboard" description="Show consecutive study days in your dashboard summary." checked={preferences.showFocusStreak!==false} onChange={showFocusStreak=>updatePreferences({showFocusStreak})}/>
            </PrefCard>
          </>}
          {section==='notifications'&&<div className="sf-reminder-settings">
            <ReminderPreferences/>
            <PrefCard id="sounds" title="Sounds" icon={Volume2}>
              <SettingsSwitch label="Sound alerts & focus chimes" description="Play a chime for scheduled sessions and focus alerts." checked={preferences.soundAlerts!==false} onChange={soundAlerts=>updatePreferences({soundAlerts})}/>
              <Button variant="outline" className="self-start" onClick={()=>{playSessionStartChime();pushToast('Chime preview started')}}><Volume2/>Test chime</Button>
            </PrefCard>
            {isTauri() && <WindowsNotificationTest key={String(preferences.desktopNotifications)}
              enabled={preferences.desktopNotifications} sound={preferences.soundAlerts !== false} />}
          </div>}
          {section==='assistant'&&<>
            <AssistantSettings privacyPanel={<PrefCard id="privacy" icon={ShieldCheck} title="Privacy and context">
              <p className="pref-note">Choose what Pip can share when you send a message. Local commands run on this device.</p>
              <div className="pref-switches">{([
                ['study','Schedule, tasks & subjects'],['notes','Selected notes & syllabus'],['files','Attached files & PDFs'],
                ['memory','Saved study preferences'],['history','Recent chat history']
              ] as const).map(([key,label])=>
                <SettingsSwitch key={key} label={label} checked={!!pipPrivacy[key]} onChange={v=>updatePipPrivacy({[key]:v})}/>
              )}</div>
            </PrefCard>}/>
          </>}
          {/* 5. DATA & BACKUP */}
          {section === 'mobile' && <div className="sf-device" data-pref="mobile">
            <AndroidDownloadCard autoCheck={preferences.autoCheckUpdates !== false} open={update.openExternalGitHubUrl}/>
            {document.querySelector('meta[name="studyflow-preview"]') ? <>
              <section><h2>Pair with your PC</h2><p>Open Settings → Mobile Companion in the Windows app and choose Pair phone. Keep both devices on the same Wi-Fi network. Scan the pairing code in the Android app and compare the numbers before confirming.</p>
              <small>Live pairing requires the installed apps. The download code above downloads the APK.</small></section>
            </> : isTauri() ? <DesktopPairing/> : <section><h2>Mobile Companion</h2><p>Open StudyFlow for Windows to pair an Android phone.</p></section>}
          </div>}
          {section === 'backup' && (
            <div data-pref="backup" className="pref-backup">

              {!isSitesBuild&&<div>
                <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
                  Data &amp; Backup
                </h2>
                <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
                  {editionCaps.localBackupImport ? 'Keep a recovery copy on this PC or move your workspace to another device.' : 'Manage local copies and export your study data.'}
                </p>
              </div>}

              {isSitesBuild ? <SiteBackups/> : editionCaps.localBackupImport ? (
                <OfflineImport />
              ) : (
                <>
                  {desktopSession?.backups && (
                    <BackupPanel controls={desktopSession.backups} session={desktopSession.session} />
                  )}
                  {!desktopSession && integrationsMode && (
                    <div className="[&>section]:border-t-0 [&>section]:pt-0">
                      {deferGoogleStatus ? (
                        <button type="button" className="rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-sm"
                          onClick={() => setDeferGoogleStatus(false)}>Check Google Workspace status</button>
                      ) : <GoogleWorkspaceSettingsCard mode={integrationsMode} />}
                    </div>
                  )}
                </>
              )}

              {!isSitesBuild && !editionCaps.localBackupImport && (
              <section aria-labelledby="local-files-heading" className="space-y-3 border-t border-[var(--border-subtle)] pt-5">
                <div>
                  <h3 id="local-files-heading" className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
                    Local Exports &amp; Recovery
                  </h3>
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    Portable study backups are restorable here. Raw workspace JSON exports are for archiving only.
                  </p>
                </div>
                <div className={portableBackup ? 'grid grid-cols-1 items-start gap-3 lg:grid-cols-2' : 'grid grid-cols-1 gap-3'}>
                  {portableBackup && (
                    <div className="min-w-0 space-y-3">
                      <LocalRecoverySettings controls={localRecovery} portable={portableBackup} portableOnly />
                    </div>
                  )}
                  <section
                    aria-label="Workspace data export"
                    className="flex min-w-0 flex-col justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4"
                  >
                    <div className="space-y-1.5">
                      <h4 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                        Raw Workspace JSON
                      </h4>
                      <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
                        Download an archive copy of your workspace JSON to your device.
                      </p>
                    </div>
                    <div className="border-t border-[var(--border-subtle)] pt-3">
                      <button
                        type="button"
                        onClick={exportWorkspace}
                        className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                      >
                        <FileJson className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        Export Workspace JSON
                      </button>
                    </div>
                  </section>
                </div>
              </section>
              )}

              {wipeData && (
                <section data-pref="reset" aria-label="Reset Workspace Data" className="border-t border-[var(--border-subtle)] pt-5">
                  <div className="flex flex-col gap-3 rounded-xl border border-rose-500/30 bg-rose-500/[0.04] p-4 dark:bg-rose-500/[0.08] sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
                        <h3 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                          Reset Workspace Data
                        </h3>
                      </div>
                      <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                        Clear selected subjects, tasks, calendar schedules or study items. {isSitesBuild&&'Saved backups are kept separately.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected([]);
                        resetDialog.current?.showModal();
                      }}
                      className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      style={{ border: '1px solid rgba(225, 29, 72, 0.35)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Reset Data
                    </button>
                  </div>

                  <dialog
                    ref={resetDialog} aria-label="Reset workspace data"
                    className="m-auto w-[min(440px,calc(100vw-2rem))] rounded-xl p-0 bg-[var(--bg-elevated)] text-[var(--text-primary)] backdrop:bg-black/60 shadow-xl"
                    style={{ border: '1px solid var(--border-subtle)' }}
                  >
                    <div className="flex items-center justify-between gap-3 px-5 py-4" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                        <h3 className="font-display text-[15px] font-semibold">Reset workspace data</h3>
                      </div>
                      <button
                        type="button"
                        aria-label="Close reset dialog"
                        onClick={() => resetDialog.current?.close()}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="p-5 space-y-3">
                      {isSitesBuild&&<p className="pref-note">This permanently removes selected items from the current workspace. Existing backups are unchanged.</p>}
                      <label className="flex items-center gap-2.5 text-[13px] font-medium cursor-pointer pb-2 border-b border-[var(--border-subtle)]">
                        <input
                          type="checkbox"
                          checked={selected.length === categories.length}
                          onChange={(e) => setSelected(e.target.checked ? categories : [])}
                          className="h-4 w-4 rounded accent-[var(--accent)]"
                        />
                        <span>Select all categories</span>
                      </label>
                      <div className="space-y-1.5">
                        {categories.map((key) => (
                          <label
                            key={key}
                            className="flex items-start gap-2.5 p-2 rounded-lg cursor-pointer hover:bg-[var(--bg-surface-hover)]"
                          >
                            <input
                              type="checkbox"
                              checked={selected.includes(key)}
                              onChange={(e) =>
                                setSelected(
                                  e.target.checked
                                    ? [...selected, key]
                                    : selected.filter((item) => item !== key),
                                )
                              }
                              className="mt-0.5 h-4 w-4 rounded accent-[var(--accent)]"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center justify-between text-[13px] font-medium">
                                <span>{WIPE_OPTIONS[key].label}</span>
                                <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">{counts[key]}</span>
                              </span>
                              <small className="block text-[11.5px] text-[var(--text-muted)]">{WIPE_OPTIONS[key].detail}</small>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 px-5 py-3.5" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                      <button
                        type="button"
                        onClick={() => resetDialog.current?.close()}
                        className="px-3.5 py-2 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!selected.length}
                        onClick={() => {
                          resetDialog.current?.close();
                          void wipeData(selected);
                        }}
                        className="px-3.5 py-2 rounded-lg text-[12.5px] font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-45 cursor-pointer"
                      >
                        Delete selected data
                      </button>
                    </div>
                  </dialog>
                </section>
              )}
            </div>
          )}

          {/* 6. UPDATES & ABOUT */}
          {section === 'updates' && (
            <div className="pref-about space-y-6" data-pref="about">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Info className="size-4 text-[var(--ink)]"/> Updates &amp; About
                  </h2>
                  <p className="text-[12.5px] text-[var(--text-muted)] mt-0.5">
                    StudyFlow v{update.currentVersion}{isSitesBuild && ' · Private browser preview'}{nativeUpdates && ' · Signed Windows x64 releases from GitHub.'}
                  </p>
                </div>
                {nativeUpdates && <button
                  type="button"
                  disabled={update.status === 'ready' || update.status === 'checking' || update.status === 'downloading' || update.status === 'installing'}
                  onClick={() => void update.checkForUpdates(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[12.5px] font-semibold text-white disabled:opacity-50 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {update.status === 'checking' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{update.status === 'checking' ? 'Checking…' : 'Check for updates'}</span>
                </button>}
              </div>

              {!nativeUpdates ? (
                <p role="status" className="text-sm text-[var(--text-secondary)]">{isSitesBuild?'This private preview updates when you reload after a new version is published. Windows updates are managed in the desktop app.':updateMessage}</p>
              ) : <>
              <div
                className="rounded-xl p-4 space-y-3"
                style={{
                  backgroundColor: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                    {update.status === 'up_to_date' && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
                    {update.status === 'error' && <AlertTriangle className="w-4 h-4 text-rose-500" />}
                    {(update.status === 'available' || update.status === 'ready') && (
                      <Download className="w-4 h-4 text-[var(--accent)]" />
                    )}
                    <span role="status" aria-atomic="true">{updateMessage}</span>
                  </div>
                  <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                    {update.availableUpdate
                      ? `v${update.availableUpdate.currentVersion} → v${update.availableUpdate.version}`
                      : `Current: v${update.currentVersion}`}
                  </span>
                </div>

                {transfer && fullSize && (
                  <dl className="flex flex-wrap gap-x-7 gap-y-2 border-y border-[var(--border-subtle)] py-3 text-xs text-[var(--text-secondary)]">
                    {[
                      ['Download size', formatBytes(update.totalBytes ?? fullSize)],
                      ['Full installer', formatBytes(fullSize)],
                      ...(savings ? [['Data saved', savings + '%']] : []),
                    ].map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd className="mt-1 text-base font-semibold tabular-nums" style={{ color: label === 'Data saved' ? 'color-mix(in srgb, var(--accent) 40%, var(--text-primary))' : 'var(--text-primary)' }}>{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {update.recovered && transfer && update.status === 'available' && (
                  <p className="text-sm">StudyFlow restored your previous version. Try the full installer if the smaller update fails again.</p>
                )}
                {update.status === 'error' && transfer && (
                  <p role="alert" className="text-sm text-[var(--text-secondary)]">
                    {update.errorMessage === 'Not enough free space to stage this update.'
                      ? 'Free up disk space before trying again.'
                      : 'The update couldn’t finish. Check your connection and available disk space, then try again.'}
                  </p>
                )}
                {update.availableUpdate?.body && (
                  <p className="text-[12px] text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">
                    {update.availableUpdate.body}
                  </p>
                )}

                {update.status === 'downloading' && (
                  <div className="space-y-1.5">
                    <progress aria-label="Update download" className="w-full h-2" max={100}
                      value={percent} style={{accentColor:'var(--accent)'}} />
                    <div className="flex items-center justify-between text-[11.5px] font-mono-num text-[var(--text-muted)]">
                      <span>
                        {update.downloadedBytes > 0 ? formatBytes(update.downloadedBytes) : '0 B'}
                        {percent != null ? ` / ${formatBytes(update.totalBytes)} (${percent}%)` : ' received'}
                      </span>
                      <span>{formatDownloadSpeed(update.speedBps)}</span>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {update.status === 'available' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void update.downloadUpdate()}
                        className="h-8 px-3.5 rounded-lg text-[12px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                        style={{ backgroundColor: 'var(--accent)' }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{transfer?.differential || !fullSize ? 'Download Update' : 'Download full installer'}{transfer?.sizeBytes ? ' · ' + formatBytes(transfer.sizeBytes) : ''}</span>
                      </button>
                      <button
                        type="button"
                        onClick={update.deferUpdate}
                        className="h-8 px-3 rounded-lg text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                      >
                        Later
                      </button>
                    </>
                  )}
                  {update.status === 'ready' && (
                    <>
                      <button
                        type="button"
                        disabled={deferRestart}
                        onClick={() => { if (!deferRestart) void update.restartAndInstallUpdate(); }}
                        className="h-8 px-3.5 rounded-lg text-[12px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                        style={{ backgroundColor: 'var(--accent)' }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restart &amp; Update</span>
                      </button>
                      <button
                        type="button"
                        onClick={update.deferUpdate}
                        className="h-8 px-3 rounded-lg text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                      >
                        Later
                      </button>
                    </>
                  )}
                  {transfer?.differential && fullSize && (update.status === 'error' || update.status === 'available') && (
                    <button type="button" onClick={() => void update.downloadUpdate(true)}
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-3 text-xs font-medium hover:bg-[var(--bg-surface-hover)]">
                      <Download size={14} /> Download full installer · {formatBytes(fullSize)}
                    </button>
                  )}
                  {update.status === 'error' && (
                    <button
                      type="button"
                      onClick={() => void update.checkForUpdates(true)}
                      className="h-8 px-3 rounded-lg text-[12px] font-medium text-[var(--text-primary)] cursor-pointer"
                      style={inputStyle}
                    >
                      Retry
                    </button>
                  )}
                </div>

                {update.lastCheckedAt && (
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Last checked: {new Date(update.lastCheckedAt).toLocaleString()}
                  </div>
                )}
              </div>

              <div className="divide-y divide-[var(--border-subtle)]">
                <SettingsSwitch
                  label="Automatic update checks"
                  description="Silently check GitHub Releases in the background when online. Never blocks offline use."
                  checked={preferences.autoCheckUpdates !== false}
                  onChange={(v) => updatePreferences({ autoCheckUpdates: v })}
                />
              </div>

              </>}

              {/* Changelog & GitHub Links */}
              <section data-pref="changes" className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                    Changelog · v{RELEASE_CHANGELOG[0].version}
                  </h3>
                  <button
                    type="button"
                    onClick={update.openWhatsNew}
                    className="min-h-7 text-[12px] font-medium text-[var(--text-primary)] underline underline-offset-4 hover:decoration-[var(--accent)] cursor-pointer"
                  >
                    Open What’s New
                  </button>
                </div>
                <ul className="space-y-1.5 text-[12px] text-[var(--text-secondary)]">
                  {RELEASE_CHANGELOG[0].highlights.map((line, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0" style={{ backgroundColor: 'var(--accent)' }} />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => void update.openExternalGitHubUrl(GITHUB_REPO_URL)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                    style={inputStyle}
                  >
                    <span>GitHub Repository</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[var(--accent)]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void update.openExternalGitHubUrl(GITHUB_RELEASES_URL)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                    style={inputStyle}
                  >
                    <span>GitHub Releases</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[var(--accent)]" />
                  </button>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
