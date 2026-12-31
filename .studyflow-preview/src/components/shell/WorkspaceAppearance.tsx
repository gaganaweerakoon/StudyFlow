import { Minus, Plus, RotateCcw } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { hasOverlaySession } from '../../utils/focusOverlay';
import { accentInk, fonts, type FontChoice, fontStack, scheduledSubject, subjectAccent, textZoom } from '../../utils/appearance';

export function useWorkspaceAppearance() {
  const { preferences: prefs, route, selectedSubjectId, selectedNoteId, notes, focusTimer,
    sessions, subjects, accentColor } = useApp();
  const smart = prefs.smartAccent === true;
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60000));
  useEffect(() => {
    if (!smart) return;
    let timer: number;
    const tick = () => {
      clearTimeout(timer);
      setMinute(Math.floor(Date.now() / 60000));
      timer = window.setTimeout(tick, 60000 - Date.now() % 60000);
    };
    tick();
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [smart]);
  const scheduled = useMemo(() => smart
    ? scheduledSubject(sessions, prefs.calendarZone, new Date(minute * 60000)) : undefined,
  [sessions, smart, minute, prefs.calendarZone]);
  const viewed = route === 'subjects' ? selectedSubjectId
    : route === 'notes' ? notes.find(note => note.id === selectedNoteId)?.subjectId
    : route === 'focus' && (focusTimer.manualDurationOverride || !scheduled) ? focusTimer.subjectId
    : undefined;
  const subject = hasOverlaySession(focusTimer) ? focusTimer.subjectId : viewed || scheduled;
  const color = smart ? subjectAccent(subjects, subject) : undefined;
  const font = fontStack(prefs.uiFont);
  const mono = fontStack(prefs.numberFont);
  const ink = accentInk(color ?? accentColor);
  return {
    className: 'sf-workspace flex h-screen w-screen overflow-hidden',
    'data-corners': prefs.uiCorners,
    'data-contrast': !!prefs.highContrastText,
    'data-motion': prefs.reducedMotion ? 'reduced' : 'normal',
    'data-smart': color ? 'active' : undefined,
    style: {
      backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)',
      '--ui-text-scale': textZoom(prefs.textZoom) / 100,
      fontSize: 'calc(14px * var(--ui-text-scale))',
      ...(font && { '--font-body': font, '--font-display': font, fontFamily: font }),
      ...(mono && { '--font-mono': mono }),
      '--accent-fg': ink,
      ...(color && {
        '--accent': color,
        '--accent-hover': 'color-mix(in srgb, var(--accent) 88%, var(--text-primary))',
        '--accent-soft': 'color-mix(in srgb, var(--accent) 14%, transparent)',
        '--accent-border': 'color-mix(in srgb, var(--accent) 38%, transparent)',
      }),
    } as React.CSSProperties,
  };
}

export function TypeSettings() {
  const { preferences, updatePreferences } = useApp();
  const zoom = textZoom(preferences.textZoom);
  const select = 'mt-1.5 w-full min-w-0 rounded-lg px-3 py-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)]';
  return (
    <section aria-label="Text and layout" className="space-y-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-[14px] font-semibold">Text and layout</h3>
        <button type="button" className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]" onClick={() =>
          updatePreferences({ uiFont: 'default', numberFont: 'jetbrains', textZoom: 100, uiCorners: 'standard' })}>
          <RotateCcw size={14} /> Reset text and corners
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="min-w-0">Interface font
          <select className={select} value={preferences.uiFont ?? 'default'}
            onChange={e => updatePreferences({ uiFont: e.target.value as FontChoice })}>
            {Object.entries(fonts).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="min-w-0">Numbers and code
          <select className={select} value={preferences.numberFont ?? 'jetbrains'}
            onChange={e => updatePreferences({ numberFont: e.target.value as typeof preferences.numberFont })}>
            {(['jetbrains', 'roboto', 'source'] as const).map(id => <option key={id} value={id}>{fonts[id]}</option>)}
          </select>
        </label>
        <div>
          <label htmlFor="sf-zoom">Text zoom</label>
          <div className="mt-1.5 flex items-stretch rounded-lg border border-[var(--border-subtle)] overflow-hidden">
            <button type="button" aria-label="Decrease text size" disabled={zoom <= 90}
              className="px-3 bg-[var(--bg-surface-subtle)] enabled:hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
              onClick={() => updatePreferences({ textZoom: textZoom(zoom - 5) })}><Minus size={17} /></button>
            <select id="sf-zoom" value={zoom} className="min-w-0 flex-1 py-2 px-2 text-center font-mono-num bg-[var(--bg-surface)]"
              onChange={e => updatePreferences({ textZoom: Number(e.target.value) })}>
              {Array.from({ length: 41 }, (_, i) => 90 + i).filter(n => n % 5 === 0 || n === zoom)
                .map(n => <option key={n} value={n}>{n}%</option>)}
            </select>
            <button type="button" aria-label="Increase text size" disabled={zoom >= 130}
              className="px-3 bg-[var(--bg-surface-subtle)] enabled:hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
              onClick={() => updatePreferences({ textZoom: textZoom(zoom + 5) })}><Plus size={17} /></button>
          </div>
        </div>
        <label className="min-w-0">Panel corners
          <select id="sf-corners" className={select} value={preferences.uiCorners ?? 'standard'}
            onChange={e => updatePreferences({ uiCorners: e.target.value as typeof preferences.uiCorners })}>
            <option value="straight">Straight</option><option value="standard">Standard</option><option value="round">Rounded</option>
          </select>
        </label>
      </div>
      <div className="rounded-xl p-3 bg-[var(--bg-surface-subtle)] flex flex-wrap gap-3 items-center justify-between">
        <div><strong className="font-display">Study session</strong><p className="text-[12px] text-[var(--text-secondary)]">All fonts work offline.</p></div>
        <span className="font-mono-num text-[20px]">01:25:00</span>
      </div>
    </section>
  );
}
