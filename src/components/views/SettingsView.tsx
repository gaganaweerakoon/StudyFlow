import { AndroidDownloadCard } from '../../updater/AndroidDownloadCard';
import { Smartphone } from 'lucide-react';
import { DesktopPairing } from '../../companion/DesktopPairing';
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

  // A local restore remounts Settings. Only a user action should restart the
  // Google status request when the backup tab reopens automatically.
  const [deferGoogleStatus, setDeferGoogleStatus] = useState(() => Boolean(localRecovery?.restored));
  const [section, setSection] = useState<SettingsSection>(() => {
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

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-subtle)',
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface-subtle)',
    border: '1px solid var(--border-subtle)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="space-y-4 pb-8 max-w-6xl mx-auto">
      <div>
        <h1 className="font-display text-[19px] font-semibold text-[var(--text-primary)]">
          Settings
        </h1>
        <p className="text-[12.5px] text-[var(--text-muted)]">
          Configure workspace preferences, appearance, notifications, Pip privacy, local backups, and signed updates.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Consolidated 6-Category Navigation */}
        <nav
          aria-label="Settings categories"
          className="lg:col-span-3 rounded-xl p-2 space-y-1"
          style={surfaceStyle}
        >
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            const active = section === s.id;
            const showUpdateDot = s.id === 'updates' && Boolean(update.availableUpdate);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                  color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium truncate flex items-center gap-1.5">
                    <span>{s.label}</span>
                    {showUpdateDot && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--accent)] text-white">
                        New
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{s.description}</div>
                </div>
              </button>
            );
          })}
        </nav>

        {/* Settings Main Content */}
        <div className="lg:col-span-9 rounded-xl p-5 space-y-6" style={surfaceStyle}>
          {/* 1. GENERAL */}
          {section === 'general' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
                  General
                </h2>
                <p className="text-[12.5px] text-[var(--text-muted)] mt-0.5">
                  Profile identity, language and region, startup behavior, and accessibility.
                </p>
              </div>

              {/* Profile Row */}
              <section className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Workspace Profile</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="pref-name" className="block text-[11.5px] text-[var(--text-muted)] mb-1">
                      Display Name
                    </label>
                    <input
                      id="pref-name" maxLength={241}
                      type="text"
                      value={preferences.name}
                      onChange={(e) => updatePreferences({ name: e.target.value })}
                      className="w-full h-9 px-3 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label htmlFor="pref-major" className="block text-[11.5px] text-[var(--text-muted)] mb-1">
                      Field / Program
                    </label>
                    <input
                      id="pref-major" maxLength={120}
                      type="text"
                      value={preferences.major}
                      onChange={(e) => updatePreferences({ major: e.target.value })}
                      placeholder="e.g. Computer Science"
                      className="w-full h-9 px-3 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label htmlFor="pref-email" className="block text-[11.5px] text-[var(--text-muted)] mb-1">
                      Email (shared with paired phone)
                    </label>
                    <input
                      id="pref-email" maxLength={120}
                      type="email"
                      value={preferences.email}
                      onChange={(e) => updatePreferences({ email: e.target.value })}
                      placeholder="student@example.edu"
                      className="w-full h-9 px-3 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>
                </div>
              </section>

              {/* Language & Region */}
              <section className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Language &amp; Region</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11.5px] text-[var(--text-muted)] mb-1">App Language</label>
                    <LanguageSelector
                      value={preferences.appLanguage ?? 'en'}
                      options={APP_LANGUAGES.map((l) => ({ ...l, value: l.code }))}
                      onChange={(code) => updatePreferences({ appLanguage: code })}
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] text-[var(--text-muted)] mb-1">Pip Reply Language</label>
                    <LanguageSelector
                      value={assistantSettings.language ?? 'auto'}
                      options={ASSISTANT_LANGUAGE_OPTIONS.map((l) => ({ ...l, value: l.code }))}
                      onChange={(code) => updateAssistantSettings({ ...assistantSettings, language: code })}
                    />
                  </div>
                </div>
                <div className="max-w-md">
                  <label className="block text-[11.5px] text-[var(--text-muted)] mb-1">Schedule Timezone</label>
                  <TimezonePicker
                    value={preferences.calendarZone ?? ''}
                    onChange={(tz) => updatePreferences({ calendarZone: tz || undefined })}
                  />
                </div>
              </section>

              {/* Startup & Accessibility */}
              <section className="divide-y divide-[var(--border-subtle)] pt-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <SettingsSwitch
                  label="Reopen last active view on launch"
                  description="Restore the workspace page you were working on when StudyFlow reopens."
                  checked={preferences.reopenLastView !== false}
                  onChange={(v) => updatePreferences({ reopenLastView: v })}
                />
                <SettingsSwitch
                  label="Start StudyFlow with Windows"
                  description="Keep your daily schedule and focus timer ready when you sign into Windows."
                  checked={Boolean(preferences.launchOnStartup)}
                  onChange={(v) => updatePreferences({ launchOnStartup: v })}
                />
                <SettingsSwitch
                  label="Reduce interface motion"
                  description="Minimize transitions, pulsing indicators, and card-flip animations."
                  checked={preferences.reducedMotion}
                  onChange={(v) => updatePreferences({ reducedMotion: v })}
                />
                <SettingsSwitch
                  label="Enhanced keyboard focus rings"
                  description="Display high-contrast focus outlines across buttons, inputs, and dialogs."
                  checked={preferences.highContrastText}
                  onChange={(v) => updatePreferences({ highContrastText: v })}
                />
              </section>

              {/* Compact Keyboard Shortcuts */}
              <section className="pt-4 space-y-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Keyboard Shortcuts</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
                  {[
                    { action: 'Command Palette / Search', keys: 'Ctrl + K' },
                    { action: 'Undo / Redo in Notes', keys: 'Ctrl + Z / Y' },
                    { action: 'Bold / Italic / Underline', keys: 'Ctrl + B / I / U' },
                    { action: 'Close Active Dialog', keys: 'Esc' },
                  ].map((row) => (
                    <div
                      key={row.action}
                      className="px-3 py-2 rounded-lg flex items-center justify-between"
                      style={{ backgroundColor: 'var(--bg-surface-subtle)', border: '1px solid var(--border-subtle)' }}
                    >
                      <span className="text-[var(--text-secondary)]">{row.action}</span>
                      <kbd className="px-1.5 py-0.5 rounded font-mono-num text-[11px] bg-[var(--bg-surface)] text-[var(--text-primary)]">
                        {row.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* 2. APPEARANCE */}
          {section === 'appearance' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
                  Appearance
                </h2>
                <p className="text-[12.5px] text-[var(--text-muted)] mt-0.5">
                  Choose how your workspace looks. Changes appear immediately.
                </p>
              </div>

              <section className="space-y-2.5">
                <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Theme</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {THEME_OPTIONS.map((t) => {
                    const active = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setTheme(t.id)}
                        className="p-2.5 rounded-xl text-left transition-colors cursor-pointer hover:brightness-105"
                        style={{
                          backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface-subtle)',
                          border: active ? '1px solid var(--accent-text)' : '1px solid var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-[var(--text-primary)]">{t.name}</span>
                          {active && <Check className="w-4 h-4 text-[var(--accent-text)]" />}
                        </div>
                        <div aria-hidden="true" className="flex mt-2 h-4 overflow-hidden rounded-md border border-[var(--border-strong)]">
                          {t.swatches.map((color, index) => (
                            <span key={color} style={{ backgroundColor: color, flex: index === 2 ? 1 : 3 }} />
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-2.5 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <TypeSettings />
              </section>
              <section className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]">
                <SettingsSwitch label="Smart Accent" checked={preferences.smartAccent === true}
                  description="Follow the focus timer, open subject or note, then the current study block. Your color below is the fallback."
                  onChange={smartAccent => updatePreferences({ smartAccent })} />
                <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Accent Color</h3>
                <div className="flex flex-wrap items-center gap-2">
                  {ACCENT_PRESETS.map((preset) => {
                    const active = accentColor.toLowerCase() === preset.hex.toLowerCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setAccentColor(preset.hex)}
                        aria-label={`Use ${preset.name} accent`}
                        title={preset.name}
                        className="w-8 h-8 rounded-full flex items-center justify-center transition-transform hover:scale-110 cursor-pointer"
                        style={{
                          backgroundColor: preset.hex,
                          boxShadow: active ? '0 0 0 2px var(--bg-surface), 0 0 0 4px var(--text-primary)' : 'none',
                        }}
                      >
                        {active && <Check className="w-4 h-4" color={accentInk(preset.hex)} />}
                      </button>
                    );
                  })}
                  <label className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] text-[var(--text-secondary)] cursor-pointer" style={inputStyle}>
                    <span>Custom</span>
                    <input
                      type="color"
                      value={accentColor}
                      onChange={(e) => setAccentColor(e.target.value)}
                      className="w-5 h-5 border-0 bg-transparent cursor-pointer"
                    />
                  </label>
                </div>
              </section>

              <section className="space-y-2.5 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Layout Density</h3>
                <div className="grid grid-cols-2 gap-2 max-w-sm">
                  {(['compact', 'comfortable'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDensity(d)}
                      className="py-2 rounded-lg text-[12.5px] font-medium capitalize transition-colors cursor-pointer"
                      style={{
                        backgroundColor: density === d ? 'var(--accent-soft)' : 'var(--bg-surface-subtle)',
                        color: density === d ? 'var(--accent-text)' : 'var(--text-secondary)',
                        border: density === d ? '1px solid var(--accent)' : '1px solid var(--border-subtle)',
                      }}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </section>

              <div className="pt-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <SettingsSwitch
                  label="Stronger text contrast"
                  description="Make secondary labels and supporting text easier to read."
                  checked={!!preferences.highContrastText}
                  onChange={highContrastText => updatePreferences({ highContrastText })} />
                <SettingsSwitch label="Reduce motion"
                  description="Minimize transitions when switching views and controls."
                  checked={!!preferences.reducedMotion}
                  onChange={reducedMotion => updatePreferences({ reducedMotion })} />
                <SettingsSwitch
                  label="Show focus streak on Dashboard"
                  description="Display your consecutive daily study streak in the dashboard summary."
                  checked={preferences.showFocusStreak}
                  onChange={(v) => updatePreferences({ showFocusStreak: v })}
                />
              </div>
            </div>
          )}

          {/* 3. NOTIFICATIONS */}
          {section === 'notifications' && (
            <div className="space-y-4">
              <div>
                <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
                  Notifications
                </h2>
                <p className="text-[12.5px] text-[var(--text-muted)] mt-0.5">
                  Control study reminders, exam alerts, weekly summaries, and audio chimes.
                </p>
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                <SettingsSwitch
                  label="Session start reminders"
                  description="Notify before a scheduled study block begins or when focus overtime starts."
                  checked={preferences.desktopNotifications}
                  onChange={(v) => updatePreferences({ desktopNotifications: v })}
                />
                <SettingsSwitch
                  label="Exam readiness alerts"
                  description="Highlight syllabus gaps 7 days prior to upcoming midterms and finals."
                  checked={preferences.examReminders}
                  onChange={(v) => updatePreferences({ examReminders: v })}
                />
                <SettingsSwitch
                  label="Weekly analytics summary"
                  description="Compile planned vs actual study adherence every Sunday evening."
                  checked={preferences.weeklyDigest}
                  onChange={(v) => updatePreferences({ weeklyDigest: v })}
                />
                <SettingsSwitch
                  label="Sound alerts & focus chimes"
                  description="Play gentle audio chimes when focus sessions start, pause, or reach overtime."
                  checked={preferences.soundAlerts !== false}
                  onChange={(v) => updatePreferences({ soundAlerts: v })}
                />
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    playSessionStartChime();
                    pushToast('Played notification chime');
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  style={inputStyle}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Test Chime</span>
                </button>
              </div>
            </div>
          )}

          {/* 4. PIP (Provider, Model, Keys, Context, Privacy, Memory) */}
          {section === 'assistant' && (
            <div className="space-y-6">
              {/* Persistent Privacy & Context Sharing Controls */}
              <section
                aria-label="Pip context and privacy controls"
                className="rounded-xl p-4 space-y-3"
                style={{
                  backgroundColor: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[var(--accent)] mt-0.5 shrink-0" />
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                      Pip Privacy &amp; Context Controls
                    </h3>
                    <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                      Control which local StudyFlow data Pip may include when answering questions. Normal messages send directly without a recurring confirmation popup unless you opt in below.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[12.5px]">
                  {(
                    [
                      { key: 'study', label: 'Schedule, tasks & subjects' },
                      { key: 'notes', label: 'Current note & syllabus' },
                      { key: 'files', label: 'Attached files & PDFs' },
                      { key: 'memory', label: 'Saved study preferences' },
                      { key: 'history', label: 'Recent chat history' },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={pipPrivacy[item.key]}
                        onChange={(e) => updatePipPrivacy({ [item.key]: e.target.checked })}
                        className="rounded accent-[var(--accent)]"
                      />
                      <span className="text-[var(--text-primary)]">{item.label}</span>
                    </label>
                  ))}
                </div>
              </section>

              <AssistantSettings />
            </div>
          )}

          {/* 5. DATA & BACKUP */}
          {section === 'mobile' && <div className="sf-device" data-pref="mobile">
            <AndroidDownloadCard autoCheck={preferences.autoCheckUpdates !== false} open={update.openExternalGitHubUrl}/>
            {document.querySelector('meta[name="studyflow-preview"]') ? <>
              <section><h2>Pair with your PC</h2><p>Open Settings → Mobile Companion in the Windows app and choose Pair phone. Keep both devices on the same Wi-Fi network. Scan the pairing code in the Android app and compare the numbers before confirming.</p>
              <small>Live pairing requires the installed apps. The download code above downloads the APK.</small></section>
            </> : isTauri() ? <DesktopPairing/> : <section><h2>Mobile Companion</h2><p>Open StudyFlow for Windows to pair an Android phone.</p></section>}
          </div>}
          {section === 'backup' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
                  Data &amp; Backup
                </h2>
                <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
                  {editionCaps.localBackupImport ? 'Keep a recovery copy on this PC or move your workspace to another device.' : 'Manage local copies and export your study data.'}
                </p>
              </div>


              {editionCaps.localBackupImport ? (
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

              {!editionCaps.localBackupImport && (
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
                <section aria-label="Reset Workspace Data" className="border-t border-[var(--border-subtle)] pt-5">
                  <div className="flex flex-col gap-3 rounded-xl border border-rose-500/30 bg-rose-500/[0.04] p-4 dark:bg-rose-500/[0.08] sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
                        <h3 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                          Reset Workspace Data
                        </h3>
                      </div>
                      <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                        Permanently clear selected subjects, tasks, calendar schedules, or study items.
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
                    ref={resetDialog}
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
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
                    Updates &amp; About
                  </h2>
                  <p className="text-[12.5px] text-[var(--text-muted)] mt-0.5">
                    StudyFlow v{update.currentVersion}{nativeUpdates && ' · Signed Windows x64 releases from GitHub.'}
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
                <p role="status" className="text-sm text-[var(--text-secondary)]">{updateMessage}</p>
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
              <section className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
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
