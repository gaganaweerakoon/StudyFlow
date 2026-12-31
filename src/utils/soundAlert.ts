import type { FocusTimerState } from '../domain/workspaceTypes';
import { localClock, validZone } from '../study/intervals';
import { finishedPomodoro } from './focusTimerLogic';

type Cue = 'notify' | 'study' | 'break';
type SoundPreferences = {
  soundAlerts?: boolean;
  calendarZone?: string;
  quietHours?: {enabled: boolean; start: string; end: string};
};

export function soundAllowed(p: SoundPreferences, now = Date.now()) {
  if (p.soundAlerts === false) return false;
  const quiet = p.quietHours;
  if (!quiet?.enabled || quiet.start === quiet.end) return true;
  const zone = p.calendarZone && validZone(p.calendarZone) ? p.calendarZone : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const time = localClock(zone)(now).slice(11, 16);
  return quiet.start < quiet.end
    ? time < quiet.start || time >= quiet.end
    : time < quiet.start && time >= quiet.end;
}

// A completed study round passes through review before an automatic break.
// Only the transition into review owns the alert, even on a late wake.
export function focusCue(previous: FocusTimerState, current: FocusTimerState, now: number): Cue | undefined {
  if (previous === current || previous.completionModalOpen) return;
  if (previous.running && previous.phase === 'focus' && current.completionModalOpen && finishedPomodoro(current))
    return 'study';
  if (previous.running && previous.mode === 'Pomodoro' && previous.phase === 'break' &&
      current.phase === 'focus' && previous.phaseStartedAtMs != null &&
      now >= previous.phaseStartedAtMs + (previous.phaseBaseSecondsLeft ?? previous.secondsLeft) * 1000)
    return 'break';
  if (previous.phase !== current.phase || previous.running !== current.running ||
      previous.completionModalOpen !== current.completionModalOpen) return 'notify';
}

let preferences: (() => SoundPreferences) | undefined;
let active: { cue: Cue; release: () => void } | undefined;

// All callers (including notes and Settings) share the current workspace policy.
export function bindSoundPreferences(read: () => SoundPreferences) {
  preferences = read;
  return () => {
    if (preferences !== read) return;
    preferences = undefined;
    active?.release();
  };
}

export function stopMutedAudio() {
  if (!soundAllowed(preferences?.() ?? {})) active?.release();
}

// Static URLs let Vite bundle all three assets in both desktop editions.
function source(cue: Cue) {
  switch (cue) {
    case 'study': return new URL('./soundAlertAssets/study.mp3', import.meta.url).href;
    case 'break': return new URL('./soundAlertAssets/break.mp3', import.meta.url).href;
    case 'notify': return new URL('./soundAlertAssets/notify.mp3', import.meta.url).href;
  }
}

export function playSessionStartChime(cue: Cue = 'notify'): void {
  if (typeof window === 'undefined' || !soundAllowed(preferences?.() ?? {})) return;
  // A rapid save, pause or other interaction must not interrupt a completion.
  if (active && (cue === 'notify' || active.cue === cue)) return;
  active?.release();
  let player: HTMLAudioElement | undefined;
  let timeout: number | undefined;
  function release() {
    if (!player) return;
    const audio = player;
    player = undefined;
    if (active?.release === release) active = undefined;
    window.clearTimeout(timeout);
    audio.onended = audio.onerror = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  try {
    player = new Audio(source(cue));
    active = { cue, release };
    player.onended = player.onerror = release;
    timeout = window.setTimeout(release, cue === 'notify' ? 2000 : 6000);
    void player.play().catch(release);
  } catch {
    release();
  }
}

export function showBrowserSessionNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  try {
    if (Notification.permission === 'granted') {
      new Notification(title, { body, silent: true });
    }
  } catch {
    // Ignore notification errors in restricted iframes or unsupported browsers.
  }
}
