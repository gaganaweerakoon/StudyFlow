import { subjectAccent } from '../../utils/appearance';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { reportTimerBounds, type TimerBounds } from '../../hooks/timerBounds';
import { useApp } from '../../context/AppContext';
import { THEME_OPTIONS } from '../../data/mockData';
import { hasOverlaySession } from '../../utils/focusOverlay';

// All shell generations share one native window. A retiring owner must finish
// clearing it before a new owner can send a subject or issue a show request.
let pending = Promise.resolve();
function enqueue(operation: () => Promise<void>, fail: () => void) {
  pending = pending.then(operation).catch(fail);
}

export function useNativeOverlay() {
  const {focusTimer, subjects, accentColor, theme, preferences, desktopSession,
    overlayRequest, setFocusOverlayOpen, hideFocusOverlay, toggleFocusRunning,
    triggerCompleteFocusSession, takeFocusBreak, endFocusBreak, setRoute, pushToast} = useApp();
  const signal = desktopSession?.session.signal;
  const requested = isTauri() && !signal?.aborted && (overlayRequest.choice === 'show' ||
    (overlayRequest.choice === 'auto' && preferences.focusAlwaysOnTop !== false && hasOverlaySession(focusTimer)));
  // A fresh presentation token invalidates commands from a previous owner,
  // dismissed window or run, even if the restored records have matching IDs.
  const token = useMemo(() => requested ? crypto.randomUUID() : null, [requested, overlayRequest, signal]);
  const [failure, setFailure] = useState<string>();
  const active = token && token !== failure ? token : null;
  const visible = useRef(false);
  // Send one baseline per segment. A pause always sends the exact frozen values.
  const overlaySubject = subjects.find(s => s.id === focusTimer.subjectId);
  const anchored = focusTimer.running && focusTimer.phaseStartedAtMs != null;
  const overlayState = JSON.stringify({
    token, running: focusTimer.running, phase: focusTimer.phase, mode: focusTimer.mode,
    secondsLeft: anchored ? focusTimer.phaseBaseSecondsLeft ?? focusTimer.secondsLeft : focusTimer.secondsLeft,
    elapsedSeconds: anchored ? focusTimer.phaseBaseElapsedSeconds ?? focusTimer.elapsedSeconds : focusTimer.elapsedSeconds,
    totalSeconds: focusTimer.totalSeconds,
    phaseStartedAtMs: focusTimer.phaseStartedAtMs,
    phaseBaseSecondsLeft: focusTimer.phaseBaseSecondsLeft,
    phaseBaseElapsedSeconds: focusTimer.phaseBaseElapsedSeconds,
    completionModalOpen: focusTimer.completionModalOpen, cycles: focusTimer.cycleCount,
    subjectName: overlaySubject?.name, subjectColor: overlaySubject?.color ?? accentColor,
    taskTitle: focusTimer.taskTitle, theme,
    accentColor: preferences.smartAccent === false ? accentColor : subjectAccent(subjects, focusTimer.subjectId) ?? accentColor,
    reducedMotion: preferences.reducedMotion,
    dark: THEME_OPTIONS.find(t => t.id === theme)?.isDark,
  });

  const onCommand = useRef<(command: string) => void>(() => {});
  useLayoutEffect(() => {
    onCommand.current = command => {
      if (command === 'hide') void hideFocusOverlay();
      else if (command === 'toggle') toggleFocusRunning();
      else if (command === 'take_break') takeFocusBreak(preferences.pomodoroBreakMin);
      else if (command === 'end_break') endFocusBreak();
      else if (command === 'finish' || command === 'return_to_app') {
        if (command === 'finish') triggerCompleteFocusSession();
        setRoute('focus');
        void invoke('focus_main_window').catch(() => pushToast('Open StudyFlow to review Focus.'));
      }
    };
  });

  // The component is mounted only inside the unlocked shell, including in
  // the offline edition. Revoke commands synchronously on lock or unmount.
  useLayoutEffect(() => {
    if (!active) return;
    let retired = false;
    const listener = listen<{token:string; command:string}>('focus-timer-command', ({payload}) => {
      if (!retired && !signal?.aborted && payload?.token === active) onCommand.current(payload.command);
    });
    const geometry = listen<TimerBounds & {token:string}>('focus-timer-bounds', ({payload}) => {
      if (retired || signal?.aborted || payload?.token !== active) return;
      const {left, top, right, bottom} = payload;
      const scale = window.devicePixelRatio || 1;
      reportTimerBounds({left:left/scale, top:top/scale, right:right/scale, bottom:bottom/scale});
    });
    void geometry.catch(() => {}); // A legacy shell may not report bounds.
    void listener.catch(() => { if (!retired) setFailure(active); });
    const retire = () => {
      if (retired) return;
      retired = true;
      reportTimerBounds(null);
      for (const sub of [listener, geometry]) void sub.then(stop => stop()).catch(() => {});
      visible.current = false;
      setFocusOverlayOpen(false);
      enqueue(async () => { await invoke('close_focus_overlay'); },
        () => pushToast('Could not clear the floating timer. Reopen StudyFlow.'));
    };
    signal?.addEventListener('abort', retire, {once:true});
    return () => {
      signal?.removeEventListener('abort', retire);
      retire();
    };
  }, [active, signal, setFocusOverlayOpen, pushToast]);

  useLayoutEffect(() => {
    if (!active) return;
    let stale = false;
    const live = () => !stale && !signal?.aborted;
    enqueue(async () => {
      if (!live()) return;
      await invoke('sync_focus_overlay_state', {payload: JSON.parse(overlayState)});
      if (!live() || visible.current) return;
      await invoke('open_focus_overlay', {expanded: overlayRequest.expanded ?? null});
      if (live()) {
        visible.current = true;
        setFocusOverlayOpen(true);
      }
    }, () => {
      if (!live()) return;
      setFailure(active);
      pushToast('Could not open the floating window. Try again from Focus.');
    });
    return () => { stale = true; };
  }, [active, signal, overlayState, overlayRequest, setFocusOverlayOpen, pushToast]);
  return !!active;
}
