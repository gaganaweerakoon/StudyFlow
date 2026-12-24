import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ArrowUpRight, Check, ChevronDown, ChevronUp, Coffee, Flag, GripVertical, Pause, Play, X } from 'lucide-react';
import { overlayDisplay, type OverlayClock } from '../../utils/focusOverlay';
import { formatTimerSeconds } from '../../utils/studyLogic';
import './focusOverlay.css';
import { FloatingReadout } from './FloatingReadout';

export interface FocusOverlayPayload extends OverlayClock {
  token: string;
  subjectName?: string;
  subjectColor: string;
  taskTitle: string;
  cycles: number;
  theme: string;
  dark: boolean;
  reducedMotion: boolean;
  accentColor: string;
}

type Prefs = { expanded: boolean };


export const FocusOverlayWindow: React.FC = () => {
  const [payload, setPayload] = useState<FocusOverlayPayload>();
  const [expanded, setExpanded] = useState(false);
  const [dragError, setDragError] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [visible, setVisible] = useState(!document.hidden);

  useEffect(() => {
    let active = true;
    let received = false;
    const refresh = (data: FocusOverlayPayload | null) => {
      if (!active) return;
      setPayload(data ?? undefined);
      setNow(Date.now());
    };
    // Subscribe before reading so a pause during WebView startup cannot be lost.
    const state = listen<FocusOverlayPayload | null>('focus-timer-state', event => {
      received = true;
      refresh(event.payload);
    });
    void state.then(async () => {
      const data = await invoke<FocusOverlayPayload | null>('get_focus_overlay_state');
      if (!received) refresh(data);
    });
    void invoke<Prefs>('get_focus_overlay_prefs').then(prefs => {
      if (active) setExpanded(prefs.expanded);
    });

    let save: number | undefined;
    const reposition = () => {
      if (!active) return;
      clearTimeout(save);
      save = window.setTimeout(() => void invoke('save_focus_overlay_position'), 220);
    };
    const win = getCurrentWindow();
    const moved = win.onMoved(reposition);
    const scale = win.onScaleChanged(reposition);
    const wake = () => {
      setVisible(!document.hidden);
      setNow(Date.now());
      if (!document.hidden) reposition();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    const screen = window.screen as Screen & Partial<EventTarget>;
    screen.addEventListener?.('change', reposition);
    return () => {
      active = false;
      clearTimeout(save);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      screen.removeEventListener?.('change', reposition);
      for (const listener of [state, moved, scale]) void listener.then(stop => stop());
    };
  }, []);

  useEffect(() => {
    if (!visible || !payload?.running) return;
    const start = payload.phaseStartedAtMs ?? Date.now();
    let timeout: number;
    const repaint = () => {
      const time = Date.now();
      setNow(time);
      timeout = window.setTimeout(repaint, 1000 - ((time - start) % 1000));
    };
    repaint();
    return () => clearTimeout(timeout);
  }, [visible, payload?.running, payload?.phaseStartedAtMs]);

  useEffect(() => {
    if (!payload) return;
    const root = document.documentElement;
    root.dataset.theme = payload.theme;
    root.classList.toggle('dark', !!payload.dark);
    root.style.setProperty('--accent', payload.accentColor);
  }, [payload?.theme, payload?.accentColor, payload?.dark]);

  if (!payload) return null;
  const send = (command: string) => invoke('dispatch_focus_overlay_command', { command, token: payload.token })
    .catch(() => { /* The owning shell may have retired this presentation. */ });
  const { label, value, elapsed, left, rest, stopwatch, progress } = overlayDisplay(payload, now);
  const done = payload.completionModalOpen;
  const action = done ? 'Return to StudyFlow' : payload.running ? 'Pause' : 'Resume';
  const reduced = payload.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const resize = async () => {
    if (resizing) return;
    setResizing(true);
    try {
      if (expanded && !reduced) await new Promise(resolve => setTimeout(resolve, 165));
      const prefs = await invoke<Prefs>('set_focus_overlay_expanded', { expanded: !expanded });
      setExpanded(prefs.expanded);
    } finally {
      setResizing(false);
    }
  };

  return (
    <section aria-label="StudyFlow floating timer" className="focus-widget timer-surface"
      onMouseDown={event=>{
        if(event.button!==0 || (event.target as HTMLElement).closest('button'))return;
        event.preventDefault();
        const win=getCurrentWindow();
        setDragError(false);
        void win.startDragging().then(()=>invoke('save_focus_overlay_position'))
          .catch(()=>setDragError(true));
      }}
      data-state={label} data-motion={!reduced} data-closing={expanded && resizing}>
      <div className="widget-row">
        <div className="widget-grip" title={dragError ? "Could not move the timer. Try again." : "Drag to move timer"}><GripVertical size={16} /></div>
        <FloatingReadout key={payload.token + payload.phase} status={dragError ? "Drag failed" : label} value={value}
          elapsedSeconds={elapsed} secondsLeft={left} totalSeconds={payload.totalSeconds}
          rest={rest} stopwatch={stopwatch} />
        <button className="widget-primary" aria-label={action} title={action}
          onClick={() => void send(done ? 'return_to_app' : 'toggle')}>
          {done ? <Check /> : payload.running ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        <button aria-expanded={expanded} aria-disabled={resizing} onClick={() => void resize()}
          aria-label={expanded ? 'Collapse timer details' : 'Expand timer details'}>
          {expanded ? <ChevronUp /> : <ChevronDown />}
        </button>
        <button onClick={() => void send('hide')} aria-label="Hide floating timer without stopping"
          title="Hide without stopping"><X /></button>
      </div>
      {expanded && (
        <div className="widget-body">
          <div className="widget-meta">
            <i style={{ background: payload.subjectColor }} />
            <span className="truncate">{payload.subjectName || 'Study session'}</span>
            <span className="ml-auto">{payload.mode}</span>
          </div>
          <strong className="truncate" title={payload.taskTitle}>{payload.taskTitle || 'Independent study'}</strong>
          {progress !== null && <div className="widget-track"><div style={{ width: progress + '%' }} /></div>}
          <div className="widget-stats">
            <span>{formatTimerSeconds(elapsed)} {rest ? 'focused' : 'elapsed'}</span>
            {progress !== null && <span>{formatTimerSeconds(payload.totalSeconds)} {rest ? 'break' : 'planned'}</span>}
            {payload.cycles > 0 && <span>{payload.cycles} {payload.cycles === 1 ? 'cycle' : 'cycles'}</span>}
          </div>
          <div className="widget-actions">
            {!done && !rest && <button aria-label="Take a break" title="Take a break"
              disabled={!payload.running && elapsed === 0} onClick={() => void send('take_break')}>
              <Coffee /> Break
            </button>}
            {!done && <button disabled={!rest && elapsed === 0} onClick={() => void send(rest ? 'end_break' : 'finish')}>
              {rest ? <Coffee /> : <Flag />} {rest ? 'End break' : 'Finish session'}
            </button>}
            <button aria-label="Return to StudyFlow" title="Return to StudyFlow"
              onClick={() => void send('return_to_app')}>{done ? 'Review in StudyFlow' : 'Return'} <ArrowUpRight /></button>
          </div>
        </div>
      )}
    </section>
  );
};
