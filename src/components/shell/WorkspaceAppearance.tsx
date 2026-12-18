import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { hasOverlaySession } from '../../utils/focusOverlay';
import { accentInk, fonts, type FontChoice, fontStack, scheduledSubject, subjectAccent, textZoom } from '../../utils/appearance';

export function useWorkspaceAppearance() {
  const { preferences: prefs, route, selectedSubjectId, selectedNoteId, notes, focusTimer,
    sessions, subjects } = useApp();
  const smart = prefs.smartAccent !== false;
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
  const ink = color && accentInk(color);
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
      ...(color && {
        '--accent': color, '--accent-fg': ink,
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
        <button type="button" className="text-[12px] underline underline-offset-4" onClick={() =>
          updatePreferences({ uiFont: 'default', numberFont: 'jetbrains', textZoom: 100, uiCorners: 'standard' })}>
          Reset text and corners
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
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <label htmlFor="sf-zoom" className="font-medium">Text zoom</label>
        <input type="range" min={90} max={130} step={5} value={zoom} id="sf-zoom"
          aria-valuetext={zoom + '%'} className="flex-1 min-w-24 accent-[var(--accent)]"
          onChange={e => updatePreferences({ textZoom: Number(e.target.value) })} />
        <output htmlFor="sf-zoom" className="font-mono-num">{zoom}%</output>
      </div>
      <div className="rounded-xl p-3 bg-[var(--bg-surface-subtle)] flex flex-wrap gap-3 items-center justify-between">
        <div><strong className="font-display">Study session</strong><p className="text-[12px] text-[var(--text-secondary)]">All fonts work offline.</p></div>
        <span className="font-mono-num text-[20px]">01:25:00</span>
      </div>
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <label htmlFor="sf-corners">Panel corners</label>
        <select id="sf-corners" className={select + ' sm:w-auto'} value={preferences.uiCorners ?? 'standard'}
          onChange={e => updatePreferences({ uiCorners: e.target.value as typeof preferences.uiCorners })}>
          <option value="straight">Straight</option><option value="standard">Standard</option><option value="round">Rounded</option>
        </select>
      </div>
    </section>
  );
}
