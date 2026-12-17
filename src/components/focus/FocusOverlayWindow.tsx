import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Flag,
  GripVertical,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { formatFocusCountdown, formatTimerSeconds } from '../../utils/studyLogic';

export interface FocusOverlayPayload {
  running: boolean;
  phase: 'focus' | 'break';
  mode: 'Pomodoro' | 'Countdown' | 'Stopwatch' | 'Custom';
  secondsLeft: number;
  totalSeconds: number;
  elapsedSeconds: number;
  phaseStartedAtMs?: number;
  phaseBaseSecondsLeft?: number;
  phaseBaseElapsedSeconds?: number;
  subjectName: string;
  subjectCode: string;
  subjectColor: string;
  taskTitle: string;
  theme: string;
  accentColor: string;
}

interface FocusOverlayPrefs {
  x: number | null;
  y: number | null;
  expanded: boolean;
}

function computeWallClockDisplay(payload: FocusOverlayPayload, nowMs: number) {
  if (!payload.running || !payload.phaseStartedAtMs) {
    return {
      secondsLeft: payload.secondsLeft,
      elapsedSeconds: payload.elapsedSeconds,
    };
  }
  const delta = Math.max(0, Math.floor((nowMs - payload.phaseStartedAtMs) / 1000));
  const baseLeft = payload.phaseBaseSecondsLeft ?? payload.secondsLeft;
  const baseElapsed = payload.phaseBaseElapsedSeconds ?? payload.elapsedSeconds;
  if (payload.phase === 'break') {
    return {
      secondsLeft: Math.max(0, baseLeft - delta),
      elapsedSeconds: baseElapsed,
    };
  }
  if (payload.mode === 'Stopwatch') {
    return {
      secondsLeft: 0,
      elapsedSeconds: Math.min(36000, baseElapsed + delta),
    };
  }
  return {
    secondsLeft: Math.max(0, baseLeft - delta),
    elapsedSeconds: baseElapsed + delta,
  };
}

export const FocusOverlayWindow: React.FC = () => {
  const [payload, setPayload] = useState<FocusOverlayPayload | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    void invoke<FocusOverlayPrefs>('get_focus_overlay_prefs')
      .then((prefs) => {
        if (active) setExpanded(Boolean(prefs?.expanded));
      })
      .catch(() => {});
    void invoke<FocusOverlayPayload | null>('get_focus_overlay_state')
      .then((initial) => {
        if (active && initial) setPayload(initial);
      })
      .catch(() => {});

    const unlistenState = listen<FocusOverlayPayload>('focus-timer-state', (event) => {
      if (active && event.payload) {
        setPayload(event.payload);
        setNowMs(Date.now());
      }
    });

    // Save logical position when user finishes moving the window
    let saveTimer: number | undefined;
    const win = getCurrentWindow();
    const unlistenMoved = win.onMoved(async () => {
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(async () => {
        try {
          const [pos, scale] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
          const safeScale = Math.max(0.5, scale || 1);
          await invoke('save_focus_overlay_position', {
            x: pos.x / safeScale,
            y: pos.y / safeScale,
          });
        } catch {
          // Ignore transient move errors
        }
      }, 220);
    });

    return () => {
      active = false;
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      void unlistenState.then((fn) => fn());
      void unlistenMoved.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const theme = payload?.theme || 'obsidian-slate';
    const accent = payload?.accentColor || '#DC143C';
    root.setAttribute('data-theme', theme);
    const isLight = theme === 'clean-light';
    if (isLight) {
      root.classList.remove('dark');
    } else {
      root.classList.add('dark');
    }
    root.style.setProperty('--accent', accent);
  }, [payload?.theme, payload?.accentColor]);

  const sendCommand = (command: string) => {
    void invoke('dispatch_focus_overlay_command', { command }).catch(() => {});
  };

  const toggleExpanded = async () => {
    const next = !expanded;
    setExpanded(next);
    try {
      await invoke('set_focus_overlay_expanded', { expanded: next });
    } catch {
      // keep local state
    }
  };

  const data: FocusOverlayPayload = payload ?? {
    running: false,
    phase: 'focus',
    mode: 'Pomodoro',
    secondsLeft: 25 * 60,
    totalSeconds: 25 * 60,
    elapsedSeconds: 0,
    subjectName: 'Focus Session',
    subjectCode: 'FOCUS',
    subjectColor: '#DC143C',
    taskTitle: 'Ready to focus',
    theme: 'obsidian-slate',
    accentColor: '#DC143C',
  };

  const live = computeWallClockDisplay(data, nowMs);
  const isBreak = data.phase === 'break';
  const displayTime =
    !isBreak && data.mode === 'Stopwatch'
      ? formatTimerSeconds(live.elapsedSeconds)
      : formatFocusCountdown(live.secondsLeft, live.elapsedSeconds, data.totalSeconds, !isBreak);

  const progressPct =
    !isBreak && data.mode === 'Stopwatch'
      ? Math.min(100, (live.elapsedSeconds / 36000) * 100)
      : Math.min(
          100,
          Math.max(0, ((data.totalSeconds - live.secondsLeft) / Math.max(1, data.totalSeconds)) * 100),
        );

  const statusLabel = isBreak
    ? data.running
      ? 'Break'
      : 'Break paused'
    : data.running
      ? live.secondsLeft === 0 && data.mode !== 'Stopwatch'
        ? 'Overtime'
        : 'Focusing'
      : 'Paused';

  const statusColor = isBreak ? '#10B981' : data.running ? data.subjectColor || 'var(--accent)' : '#F59E0B';

  return (
    <div
      className="w-screen h-screen flex flex-col justify-between overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-subtle)',
      }}
      role="region"
      aria-label="StudyFlow Always-on-Top Focus Timer"
    >
      {/* Top Compact Row (draggable) */}
      <div
        data-tauri-drag-region
        className="px-3 py-2 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
      >
        <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
          <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 pointer-events-none" />
          <div data-tauri-drag-region className="min-w-0">
            <div data-tauri-drag-region className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: statusColor }}
              />
              <span data-tauri-drag-region className="truncate font-medium">
                {statusLabel}
              </span>
            </div>
            <div
              data-tauri-drag-region
              className="font-mono-num text-[19px] font-bold leading-tight tracking-tight"
            >
              {displayTime}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => sendCommand('toggle')}
            aria-label={data.running ? 'Pause focus timer' : 'Resume focus timer'}
            title={data.running ? 'Pause' : 'Resume'}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-white transition-opacity hover:opacity-90 cursor-pointer"
            style={{ backgroundColor: isBreak ? '#10B981' : data.accentColor || 'var(--accent)' }}
          >
            {data.running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={() => void toggleExpanded()}
            aria-label={expanded ? 'Collapse timer details' : 'Expand timer details'}
            title={expanded ? 'Collapse' : 'Expand'}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => sendCommand('hide')}
            aria-label="Hide floating timer without stopping"
            title="Hide without stopping"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Expanded Details Section */}
      {expanded && (
        <div
          className="px-3 pb-2.5 pt-2 flex-1 flex flex-col justify-between gap-2"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full truncate"
                style={{
                  backgroundColor: 'var(--bg-surface-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: data.subjectColor || 'var(--accent)' }}
                />
                <span className="truncate">{data.subjectCode ? `${data.subjectCode} · ${data.subjectName}` : data.subjectName}</span>
              </span>
              <span className="font-mono-num text-[11px] text-[var(--text-muted)] shrink-0">
                {formatTimerSeconds(live.elapsedSeconds)} elapsed
              </span>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)] truncate" title={data.taskTitle}>
              {data.taskTitle || 'Deep focus block'}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => sendCommand('finish')}
              disabled={live.elapsedSeconds < 1 && !isBreak}
              className="flex-1 h-8 px-2.5 rounded-lg text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              style={{
                backgroundColor: 'var(--bg-surface-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Flag className="w-3 h-3" />
              <span>Finish</span>
            </button>
            <button
              type="button"
              onClick={() => sendCommand('return_to_app')}
              className="flex-1 h-8 px-2.5 rounded-lg text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--accent-border)',
                color: 'var(--accent)',
              }}
            >
              <span>StudyFlow</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Progress Bar */}
      <div className="h-1 w-full shrink-0" style={{ backgroundColor: 'var(--bg-surface-subtle)' }}>
        <div
          className="h-full transition-all duration-300"
          style={{
            width: `${progressPct}%`,
            backgroundColor: isBreak ? '#10B981' : data.accentColor || 'var(--accent)',
          }}
        />
      </div>
    </div>
  );
};
