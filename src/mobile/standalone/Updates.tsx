import { Card } from '../../components/ui/card';
import { BookOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkAndroid, type Installation, type Update } from './androidRelease';

declare global {
  interface Window {
    DirectUpdates?: { check(): void; install(): void };
    AndroidUpdates?: { installed(): string; openStore(): void; openProject?(releases: boolean): void };
  }
}
const labels = {
  unavailable: 'No Android release source is configured for this build.',
  checking: 'Checking for updates…',
  offline: 'Offline. Connect to check for updates.',
  current: 'Up to date.',
  invalid: 'Incompatible or unverified release. No update offered.',
  error: 'Could not reach the Android release source.',
};
type DirectResult = Update | { state: 'permission' | 'installer' | 'busy' };
let pending: Promise<DirectResult> | undefined;
function direct(action: 'check' | 'install'): Promise<DirectResult> {
  if (pending) return pending;
  pending = new Promise<DirectResult>((resolve) => {
    const finish = (e?: Event) => {
      clearTimeout(timer);
      window.removeEventListener('direct-update', finish);
      resolve(e ? (e as CustomEvent<DirectResult>).detail : { state: 'error' });
    };
    const timer = window.setTimeout(finish, 120000);
    window.addEventListener('direct-update', finish);
    window.DirectUpdates![action]();
  }).finally(() => {
    pending = undefined;
  });
  return pending;
}
export function useAutomaticUpdate(enabled: boolean) {
  const [available, set] = useState('');
  useEffect(() => {
    if (!enabled || !window.AndroidUpdates) return;
    let active = true;
    async function check() {
      try {
        const build = JSON.parse(window.AndroidUpdates!.installed());
        if ((!window.DirectUpdates && !build.origin) || !navigator.onLine) return;
        const result = window.DirectUpdates ? await direct('check') : await checkAndroid(build, true);
        if (active) set(result.state === 'available' ? result.version : '');
      } catch {
        /* Offline launches never depend on release metadata. */
      }
    }
    void check();
    window.addEventListener('online', check);
    return () => {
      active = false;
      window.removeEventListener('online', check);
    };
  }, [enabled]);
  return enabled ? available : '';
}
export function Updates() {
  const [build] = useState<Installation | undefined>(
    () => window.AndroidUpdates && JSON.parse(window.AndroidUpdates.installed()),
  );
  const [result, set] = useState<DirectResult>();
  const [missing, report] = useState(false);
  useEffect(() => {
    const failed = () => report(true);
    window.addEventListener('store-unavailable', failed);
    return () => window.removeEventListener('store-unavailable', failed);
  }, []);
  return (
    <Card>
      <div className="ws-when">
        <span className="ws-icon">
          <BookOpen />
        </span>
        <div>
          <h2>StudyFlow</h2>
          <small>{build ? 'Android' : 'Browser edition'}</small>
        </div>
      </div>
      {build ? (
        <>
          <p>
            Android · {build.channel} · {build.versionName} ({build.versionCode})
          </p>
          <small>{build.packageName}</small>
          <button
            className="primary"
            disabled={result?.state === 'checking'}
            onClick={async () => {
              report(false);
              set({ state: 'checking' });
              set(
                window.DirectUpdates
                  ? await direct('check')
                  : await checkAndroid(build, navigator.onLine),
              );
            }}
          >
            {result && ['offline', 'error', 'invalid'].includes(result.state)
              ? 'Retry'
              : 'Check for updates'}
          </button>
          <div className="update-result" role="status">
            {result?.state === 'available' ? (
              <>
                <h3>{result.version} available</h3>
                <p>{result.notes}</p>
                {window.DirectUpdates ? (
                  <button
                    onClick={async () => {
                      set({ state: 'checking' });
                      set(await direct('install'));
                    }}
                  >
                    Download and install
                  </button>
                ) : (
                  <button onClick={() => window.AndroidUpdates?.openStore()}>
                    Review in Google Play
                  </button>
                )}
                {missing && <p>Google Play is unavailable on this device.</p>}
              </>
            ) : (
              result &&
              (result.state === 'permission'
                ? 'Allow installation in Android Settings, then check again.'
                : result.state === 'installer'
                  ? 'Review the Android installation prompt.'
                  : result.state === 'busy'
                    ? 'An update operation is already running.'
                    : result.state === 'error' && window.DirectUpdates
                      ? 'The download or verification failed. Try again later.'
                      : labels[result.state as keyof typeof labels])
            )}
          </div>
        </>
      ) : (
        <p>Android updates are available only in the installed app.</p>
      )}
      {window.AndroidUpdates?.openProject && (
        <>
          <button onClick={() => window.AndroidUpdates?.openProject?.(false)}>GitHub Repository</button>
          <button onClick={() => window.AndroidUpdates?.openProject?.(true)}>GitHub Releases</button>
        </>
      )}
    </Card>
  );
}
