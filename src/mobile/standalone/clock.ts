// The native alarms own notification deadlines. This clock only paints the UI.
// Idle screens still need calendar boundaries and minute-based check-ins.
export function watchClock(running: boolean, tick: (now: number) => void) {
  let timer: number | undefined;
  function stop() {
    window.clearTimeout(timer);
    timer = undefined;
  }
  function refresh() {
    stop();
    if (document.hidden) return;
    const now = Date.now();
    tick(now);
    timer = window.setTimeout(refresh, running ? 1000 : 60000 - now % 60000);
  }
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', refresh);
  refresh();
  return () => {
    stop();
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('pagehide', stop);
    window.removeEventListener('pageshow', refresh);
  };
}
