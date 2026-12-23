import React, { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { GITHUB_RELEASES_URL } from './updateLogic';

type CardRelease = { tag: string; label: string; qr: string };
const fallback: CardRelease = { tag: 'android-v6', label: 'Version 2.2.1', qr: '/android-download.svg' };
const cacheKey = 'studyflow.android-download.v1';

function valid(value: unknown): value is CardRelease {
  if (!value || typeof value !== 'object') return false;
  const {tag,label,qr} = value as Record<string,unknown>;
  return typeof tag === 'string' && /^android-(?:recovery-)?v[1-9][0-9]{0,8}$/.test(tag)
    && typeof label === 'string' && /^(?:Version|Recovery) (?:build [1-9][0-9]{0,8}|[0-9]{1,4}(?:\.[0-9]{1,4}){2})$/.test(label)
    && typeof qr === 'string' && qr.length <= 131072 && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/.test(qr);
}
function remembered(): CardRelease {
  try { const c: unknown = JSON.parse(localStorage.getItem(cacheKey) ?? 'null'); if (valid(c)) return c; } catch {}
  return fallback;
}
export function AndroidDownloadCard({ open }: { open: (url: string) => Promise<void> }) {
  const [release,setRelease] = useState(remembered);
  const [source,setSource] = useState<'checking'|'live'|'saved'>(() => isTauri() ? 'checking' : 'saved');
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void invoke<unknown>('latest_android_download').then(candidate => {
      if (!active) return;
      if (!valid(candidate)) { setSource('saved'); return; }
      setRelease(candidate);
      setSource('live');
      try { localStorage.setItem(cacheKey,JSON.stringify(candidate)); } catch {}
    }, () => { if (active) setSource('saved'); });
    return () => { active=false; };
  }, []);
  return <section className="sf-install">
    <div><span className="sf-tag">ANDROID</span>
      <h2>Get StudyFlow on your phone</h2>
      <p>Scan with your phone’s camera to download the Android installer from GitHub. Open the APK to install, then return here to pair.</p>
      <button type="button" onClick={() => void open(GITHUB_RELEASES_URL + '/tag/' + release.tag)}>View Android release ↗</button>
      <small>{release.label} · Android 8 or later{source === 'checking' ? ' · Checking for a newer Android release…' : source === 'saved' ? ' · Saved download link' : ''}</small>
    </div>
    <img src={release.qr} alt={'Download StudyFlow for Android: ' + release.label} width="196" height="196"/>
  </section>;
}
