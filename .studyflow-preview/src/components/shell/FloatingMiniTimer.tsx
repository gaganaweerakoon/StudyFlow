import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Coffee,
  ExternalLink,
  Flag,
  GripVertical,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { useMiniBounds } from '../../hooks/timerBounds';
import { FloatingReadout } from '../focus/FloatingReadout';
import { useNativeOverlay } from '../focus/useNativeOverlay';
import { hasOverlaySession } from '../../utils/focusOverlay';
import { useApp } from '../../context/AppContext';
import { isTauri } from '../../desktop/storage';
import { useFloatingPosition } from '../../hooks/useFloatingPosition';
import { formatTimerSeconds, formatFocusCountdown } from '../../utils/studyLogic';

const EXPANDED_STORAGE_KEY = 'studyflow_floating_mini_timer_expanded';

export const FloatingMiniTimer: React.FC = () => {
  const {
    route,
    setRoute,
    focusTimer,
    toggleFocusRunning,
    takeFocusBreak,
    endFocusBreak,
    triggerCompleteFocusSession,
    setMiniTimerVisible,
    overlayRequest,
    focusOverlayDismissed,
    openFocusOverlay,
    subjects,
    preferences,
  } = useApp();

  const native = useNativeOverlay();
  const shouldShow = !native && !focusOverlayDismissed && route !== 'focus' &&
    (overlayRequest.choice === 'show' || hasOverlaySession(focusTimer));
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(EXPANDED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(EXPANDED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const {
    elementRef,
    position,
    isDragging,
    wasDraggedRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    resetPosition,
  } = useFloatingPosition<HTMLDivElement>({
    storageKey: 'studyflow_floating_mini_timer_pos',
    margin: 12,
    visible: shouldShow,
    ignoreSelector: 'button:not(.readout-time button), a, input, select, textarea',
  });

  useMiniBounds(elementRef, shouldShow, position);
  if (!shouldShow) return null;

  const subject = subjects.find((s) => s.id === focusTimer.subjectId);
  const isBreak = focusTimer.phase === 'break';
  const canTakeBreak =
    focusTimer.phase === 'focus' && (focusTimer.running || focusTimer.elapsedSeconds > 0);
  const displayTime =
    focusTimer.phase === 'focus' && focusTimer.mode === 'Stopwatch'
      ? formatTimerSeconds(focusTimer.elapsedSeconds)
      : formatFocusCountdown(
          focusTimer.secondsLeft,
          focusTimer.elapsedSeconds,
          focusTimer.totalSeconds,
          focusTimer.phase === 'focus' && focusTimer.mode !== 'Pomodoro',
        );

  const progressPct =
    focusTimer.phase === 'focus' && focusTimer.mode === 'Stopwatch'
      ? Math.min(100, (focusTimer.elapsedSeconds / 36000) * 100)
      : Math.min(
          100,
          Math.max(
            0,
            ((focusTimer.totalSeconds - focusTimer.secondsLeft) /
              Math.max(1, focusTimer.totalSeconds)) *
              100,
          ),
        );

  const statusText = focusTimer.completionModalOpen ? 'Review' : isBreak
    ? focusTimer.running
      ? 'Break'
      : 'Break paused'
    : focusTimer.running
      ? focusTimer.secondsLeft === 0 && focusTimer.mode !== 'Stopwatch'
        ? 'Overtime'
        : 'Focusing'
      : 'Paused';

  return (
    <div
      ref={elementRef}
      data-dragging={isDragging}
      onPointerDown={handlePointerDown}
      onClickCapture={e=>{
        if(wasDraggedRef.current && e.detail>0 && (e.target as HTMLElement).closest('.readout-time')){
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement | null)?.closest('button')) return;
        resetPosition();
      }}
      className={`timer-surface fixed data-[reduced-motion=true]:[&_*]:transition-none motion-reduce:[&_*]:transition-none [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[var(--text-primary)] [&_button:focus-visible]:outline-offset-[-2px] max-w-[calc(100vw-24px)] z-40 ${expanded ? 'w-[280px]' : isTauri() ? 'w-[252px]' : 'w-[224px]'} rounded-xl overflow-hidden select-none touch-none ${
        position ? '' : 'bottom-4 right-4'
      } ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      style={{
        ...(position ? { left: position.x, top: position.y } : {}),
        border: isDragging ? '1px solid var(--accent-border)' : '1px solid var(--border-subtle)',
        boxShadow: 'var(--shadow-floating)',
      }}
      data-reduced-motion={preferences.reducedMotion || undefined}
      role="region"
      aria-label="Floating Focus Mini-Timer"
      title="Drag to move timer · Double-click to reset position"
    >
      <div className="px-1.5 py-1 flex items-center justify-between gap-1">
        <div className="flex flex-1 items-center gap-1 min-w-0">
          <span
            className="text-[var(--text-secondary)] w-5 h-9 shrink-0 flex items-center justify-center"
            aria-hidden="true"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </span>
          <FloatingReadout key={overlayRequest.key + focusTimer.phase} status={statusText} value={displayTime}
            elapsedSeconds={focusTimer.elapsedSeconds} secondsLeft={focusTimer.secondsLeft}
            totalSeconds={focusTimer.totalSeconds} rest={isBreak} stopwatch={!isBreak && focusTimer.mode === 'Stopwatch'}
            dotColor={isBreak ? '#10B981' : focusTimer.running ? subject?.color ?? 'var(--accent)' : '#F59E0B'} />
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={focusTimer.completionModalOpen ? () => setRoute('focus') : toggleFocusRunning}
            aria-label={focusTimer.completionModalOpen ? 'Review in Focus' : focusTimer.running ? 'Pause timer' : 'Resume timer'}
            className="w-7 h-7 rounded-full flex items-center justify-center transition-opacity hover:opacity-90 cursor-pointer"
            style={{
              backgroundColor: isBreak ? 'color-mix(in srgb, #10B981 16%, var(--bg-elevated))' : 'var(--accent-soft)',
              color: 'var(--text-primary)',
            }}
          >
            {focusTimer.running ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5 ml-0.5" />
            )}
          </button>
          <button
            type="button"
            onClick={toggleExpanded}
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse mini timer' : 'Expand mini timer'}
            title={expanded ? 'Collapse' : 'Expand'}
            className="w-6 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {isTauri() && (
            <button
              type="button"
              onClick={() => void openFocusOverlay(expanded)}
              aria-label="Pop out always-on-top window"
              title="Pop out always-on-top window"
              className="w-6 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setMiniTimerVisible(false)}
            aria-label="Hide floating timer without stopping"
            title="Hide without stopping"
            className="w-6 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {expanded && (
        <div
          className="px-3 pb-3 pt-2 space-y-2.5"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)] truncate">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: subject?.color ?? 'var(--accent)' }}
                />
                <span className="truncate">
                  {subject ? `${subject.code} · ${subject.name}` : 'Focus Session'}
                </span>
              </span>
              <span className="font-mono-num text-[var(--text-secondary)] shrink-0">
                {formatTimerSeconds(focusTimer.elapsedSeconds)} elapsed
              </span>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)] truncate">
              {focusTimer.taskTitle || `${focusTimer.mode} session`}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {canTakeBreak && (
              <button
                type="button"
                onClick={() => takeFocusBreak(preferences.pomodoroBreakMin)}
                aria-label="Take a break without ending session"
                title="Take break"
                className="h-8 px-2.5 rounded-lg flex items-center justify-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                style={{ border: '1px solid var(--border-subtle)' }}
              >
                <Coffee className="w-3.5 h-3.5" />
              </button>
            )}
            {isBreak && (
              <button
                type="button"
                onClick={endFocusBreak}
                aria-label="Return to paused session"
                className="h-8 px-2.5 rounded-lg flex items-center justify-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                style={{ border: '1px solid var(--border-subtle)' }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                triggerCompleteFocusSession();
                setRoute('focus');
              }}
              disabled={focusTimer.elapsedSeconds < 1 && !isBreak}
              className="flex-1 h-8 px-2.5 rounded-lg text-[11.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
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
              onClick={() => setRoute('focus')}
              className="flex-1 h-8 px-2.5 rounded-lg text-[11.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--accent-border)',
                color: 'var(--text-primary)',
              }}
            >
              <span>Return</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      <div className="h-0.5 w-full" style={{ backgroundColor: 'var(--bg-surface-subtle)' }}>
        <div
          className="sf-progress h-full origin-left"
          style={{
            transform: `scaleX(${progressPct / 100})`,
            backgroundColor: isBreak ? '#10B981' : 'var(--accent)',
          }}
        />
      </div>
    </div>
  );
};
