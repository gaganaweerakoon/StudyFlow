import { Picker } from './Picker';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Monitor, Smartphone } from 'lucide-react';
import reading from './pip-reading.svg';
import logo from './welcome-mark.svg';
import type { Data } from './model';
import './welcome.css';

type Stage = 'welcome' | 'solo' | 'pc';

declare global {
  interface Window {
    studyFlowBack?: () => boolean;
  }
}

export function Welcome({ complete, initial }: {
  initial: Data;
  complete: (pair: boolean, name: string, theme: Data['theme'], minutes: number) => Promise<void>;
}) {
  const [stage, setStage] = useState<Stage>('welcome');
  const [name, setName] = useState(initial.preferences?.name ?? '');
  const [theme, setTheme] = useState(() =>
    !initial.preferences && initial.theme === 'light' && matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark' : initial.theme);
  const initialMinutes = initial.preferences?.quickMinutes ?? 25;
  const [minutes, setMinutes] = useState(initialMinutes);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const intro = useRef<HTMLElement>(null);
  const canPair = typeof window.StudyFlowLan?.scan === 'function' &&
    typeof window.StudyFlowLan?.request === 'function';
  const night = !['light', 'warm', 'mist'].includes(theme);

  useLayoutEffect(() => {
    intro.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [stage]);

  useEffect(() => {
    function back() {
      if (saving.current) return true;
      const picker = intro.current?.querySelector('.sf-options[role=listbox]');
      if (picker) {
        picker.dispatchEvent(new CustomEvent('picker-close'));
        return true;
      }
      if (stage === 'welcome') return false;
      setStage('welcome');
      return true;
    }
    function escape(event: KeyboardEvent) {
      if (!event.defaultPrevented && !event.isComposing && event.key === 'Escape' && back()) event.preventDefault();
    }
    window.studyFlowBack = back;
    window.addEventListener('keydown', escape);
    return () => {
      if (window.studyFlowBack === back) delete window.studyFlowBack;
      window.removeEventListener('keydown', escape);
    };
  }, [stage]);

  async function finish(useOriginal = false) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await complete(
        stage === 'pc' && canPair,
        useOriginal ? initial.preferences?.name ?? '' : name.trim(),
        useOriginal ? initial.theme : theme,
        useOriginal ? initialMinutes : minutes,
      );
    } catch {
      saving.current = false;
      setFailed(true);
      setBusy(false);
    }
  }

  const title = stage === 'solo' ? 'Make it yours' :
    stage === 'pc' ? 'Pair with your PC' : 'Welcome to StudyFlow';

  return (
    <main id="intro" ref={intro} className={night ? 'night' : ''} data-motion={initial.preferences?.motion}
      aria-labelledby="intro-stage" aria-busy={busy}>
      <article>
        <header>
          {stage === 'welcome' ? <span /> :
            <button type="button" disabled={busy} className="back" aria-label="Back" onClick={() => setStage('welcome')}>
              <ArrowLeft aria-hidden="true" size={21} />
            </button>}
          <strong><img src={logo} width={26} height={26} alt="" />StudyFlow</strong>
        </header>
        {stage === 'welcome' && <img src={reading} width={400} height={200} alt="Pip reading a book" className="art" />}
        <h1 id="intro-stage" tabIndex={-1} ref={heading}>{title}</h1>
        {stage === 'welcome' && <>
          <p>How would you like to get started?</p>
          <button type="button" className="option featured" aria-label="Pair with your PC" onClick={() => setStage('pc')}>
            <i><Monitor aria-hidden="true" /></i>
            <span><b>Pair with your PC</b><small>Bring your study space to your phone. Keep studying when your PC is off.</small></span>
            <ChevronRight className="chevron" aria-hidden="true" size={16} />
          </button>
          <button type="button" className="option" aria-label="Continue without pairing" onClick={() => setStage('solo')}>
            <i className="mint"><Smartphone aria-hidden="true" /></i>
            <span><b>Continue without pairing</b><small>Study independently on this phone. You can pair later in Settings.</small></span>
            <ChevronRight className="chevron" aria-hidden="true" size={16} />
          </button>
          <p className="caption">Your existing study records stay on this phone.</p>
        </>}
        {stage === 'pc' && <>
          {canPair ? <>
            <p>Use the same Wi-Fi network on both devices.</p>
            <div className="panel pairing-steps">
              <b>1. Open StudyFlow on your PC</b>
              <p>In the Windows app, choose Pair phone.</p>
              <b>2. Scan and confirm</b>
              <p>Open the scanner in Settings and scan the QR code. Compare the digits on both devices before approving.</p>
            </div>
            <button type="button" className="primary" disabled={busy} onClick={() => void finish(true)}>Open pairing settings</button>
          </> : <p>LAN pairing requires StudyFlow for Android. You can use this browser independently.</p>}
          <button type="button" className={canPair ? 'plain' : 'primary'} disabled={busy}
            onClick={() => setStage('solo')}>Continue without pairing</button>
        </>}
        {stage === 'solo' && <>
          <p>Set up your workspace on this device.</p>
          <form onSubmit={(event) => { event.preventDefault(); void finish(); }}>
            <div className="panel">
              <label>Your name
                <input autoComplete="given-name" maxLength={48} placeholder="Student" value={name}
                  disabled={busy} onChange={(event) => setName(event.target.value)} />
              </label>
              <label>Focus session
                <Picker value={minutes} disabled={busy} onValueChange={picked=> setMinutes(Number(picked))}>
                  {[...new Set([15, 25, 45, 60, initialMinutes])].sort((a, b) => a - b).map((n) =>
                    <option key={n} value={n}>{n} minutes</option>)}
                </Picker>
              </label>
              <b id="intro-appearance">Appearance</b>
              <div className="row" role="group" aria-labelledby="intro-appearance">
                <button type="button" disabled={busy} aria-pressed={!night} onClick={() => setTheme('light')}>☀ Light</button>
                <button type="button" disabled={busy} aria-pressed={night} onClick={() => setTheme('dark')}>☾ Dark</button>
              </div>
            </div>
            <button className="primary" disabled={busy}>Create workspace</button>
            <button type="button" className="plain" disabled={busy} onClick={() => void finish(true)}>Skip for now</button>
          </form>
        </>}
        {busy && <p role="status">Saving setup…</p>}
        {failed && <p role="alert">Couldn’t save setup. Check free storage and try again.</p>}
      </article>
    </main>
  );
}
