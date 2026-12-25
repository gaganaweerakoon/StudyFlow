// The native alarms own notification deadlines. This clock only paints the UI.
// An activity pause, a frozen renderer and a hidden document can overlap.
// Resuming any one of them must not restart the others' suspended clock.
export function watchClock(running: boolean, tick: (now: number) => void, anchor = 0) {
  let timer: number | undefined;
  const stop = () => {
    window.clearTimeout(timer);
    timer = undefined;
  };
  function refresh() {
    stop();
    if (document.hidden || suspended) return;
    const now = Date.now();
    tick(now);
    // Paint at the next change of the displayed second. Starting a fresh
    // one-second interval on receipt would keep the entire delivery delay.
    const phase = ((now - anchor) % 1000 + 1000) % 1000;
    timer = window.setTimeout(refresh, running ? 1000 - phase : 60000 - now % 60000);
  }
  let suspended = 0;
  function lifecycle(target: EventTarget, pause: string, resume: string) {
    let paused = false;
    const suspend = () => {
      if (paused) return;
      paused = true;
      suspended++;
      stop();
    };
    const wake = () => {
      if (paused) suspended--;
      paused = false;
      refresh();
    };
    target.addEventListener(pause, suspend);
    target.addEventListener(resume, wake);
    return () => {
      target.removeEventListener(pause, suspend);
      target.removeEventListener(resume, wake);
    };
  }
  const page = lifecycle(window, 'pagehide', 'pageshow');
  const renderer = lifecycle(document, 'freeze', 'resume');
  const activity = lifecycle(window, 'studyflow-app-pause', 'studyflow-app-resume');
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return () => {
    stop();
    document.removeEventListener('visibilitychange', refresh);
    page();
    renderer();
    activity();
  };
}
