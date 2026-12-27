import { Heading } from './SettingsUI';
import { usePhone } from './shared';
import { defaults } from './model';
import { RefreshCw, Sparkles, HardDrive, ShieldCheck } from 'lucide-react';
import { Card } from '../../components/ui/card';
import { BookOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkAndroid, type Installation, type Update } from './androidRelease';

declare global {
  interface Window {
    DirectUpdates?: { check(): void; install(): void };
    AndroidUpdates?: {
      installed(): string;
      openStore(): void;
      openProject?(releases: boolean): void;
    };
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
        const result = window.DirectUpdates
          ? await direct('check')
          : await checkAndroid(build, true);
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
  const { data, save, go } = usePhone();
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
    <div className="st-page">
      <Card className="st-brand">
        <div className="ws-when">
          <span className="ws-icon">
            <BookOpen />
          </span>
          <div>
            <h2>StudyFlow</h2>
            <small>{build ? 'Android' : 'Browser edition'}</small>
          </div>
        </div>
      </Card>
      <Card>
        <Heading icon={RefreshCw}>App updates</Heading>
        {(window.DirectUpdates || build?.origin) && (
          <label className="row">
            <input
              type="checkbox"
              checked={!!data.preferences?.autoUpdate}
              onChange={(e) =>
                save({
                  preferences: { ...(data.preferences ?? defaults), autoUpdate: e.target.checked },
                })
              }
            />
            Automatic update checks
          </label>
        )}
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
          <p>
            Reload this page to use the latest deployed version. Android updates are managed in the
            installed app.
          </p>
        )}
        {window.AndroidUpdates?.openProject && (
          <>
            <button onClick={() => window.AndroidUpdates?.openProject?.(false)}>
              GitHub Repository
            </button>
            <button onClick={() => window.AndroidUpdates?.openProject?.(true)}>
              GitHub Releases
            </button>
          </>
        )}
      </Card>
      <Card>
        <Heading icon={Sparkles}>What’s new</Heading>
        <div className="st-news">
          <strong>Focus screensaver</strong>
          <p>Tap Screensaver during a session or hold the timer for 3 seconds. Automatic mode opens it after 15 seconds of inactivity during focus or a break.</p>
        </div>
        <div className="st-news">
          <strong>Break countdowns</strong>
          <p>See running and paused breaks on your timer and screensaver. Pair with Windows 2.2.7 or later to share the countdown.</p>
        </div>
        <div className="st-news">
          <strong>Focus history</strong>
          <p>Search by subject, adjust logged time down to the second and preview your changes before saving.</p>
        </div>
        <div className="st-news">
          <strong>Exams &amp; analytics</strong>
          <p>Choose multiple subjects per exam and see all-time statistics.</p>
        </div>
        <div className="st-news">
          <strong>Personalization</strong>
          <p>Preview nine themes and customize your accent, fonts and layout.</p>
        </div>
      </Card>
      <Card>
        <Heading icon={ShieldCheck}>Local storage</Heading>
        <p>
          StudyFlow saves your workspace on this device. Export a backup before clearing app or
          browser data.
        </p>
        <button onClick={() => go('Settings', 'backup')}>
          <HardDrive />
          Data &amp; Backup
        </button>
      </Card>
    </div>
  );
}
