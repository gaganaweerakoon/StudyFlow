import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { GITHUB_RELEASES_URL } from './updateLogic';

type Download = { build: number; qr: string };
// The last verified production package, independent of the next Gradle version.
export const bundled: Download = { build: 11, qr: '/android-download.svg' };

export async function resolveAndroidDownload(): Promise<Download> {
  if (isTauri() && navigator.onLine !== false) {
    try {
      const result = await invoke<Download | null>('latest_standard_android');
      if (result && Number.isSafeInteger(result.build) && result.build > bundled.build &&
          result.build <= 999999999 && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/.test(result.qr))
        return result;
    } catch {
      // An offline or older desktop may not have the catalog command.
    }
  }
  return bundled;
}

export function AndroidDownloadCard({ autoCheck, open }: {
  autoCheck: boolean;
  open: (url: string) => Promise<void>;
}) {
  const [{ build, qr }, setDownload] = useState(bundled);
  useEffect(() => {
    if (!autoCheck) return;
    let current = true;
    void resolveAndroidDownload().then(download => {
      if (current) setDownload(download);
    });
    return () => { current = false; };
  }, [autoCheck]);

  return (
    <section className="sf-install">
      <div>
        <span className="sf-tag">ANDROID</span>
        <h2>Get StudyFlow on your phone</h2>
        <p>Scan to download the standard Android app from GitHub. Open the APK, then return here to pair.</p>
        <p>Upgrading from build 6, 10 or Recovery? Keep the old app installed until you’ve verified your backup on another device.</p>
        <button type="button" onClick={() => void open(GITHUB_RELEASES_URL + '/tag/android-v' + build)}>
          View Android release ↗
        </button>
        <small>Build {build} · Android 8 or later</small>
      </div>
      <img src={qr} alt={`Download StudyFlow for Android, build ${build}`} width="196" height="196"/>
    </section>
  );
}
