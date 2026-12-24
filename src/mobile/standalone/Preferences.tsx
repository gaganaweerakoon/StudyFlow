import { profileNames } from './model';
import { Card } from '../../components/ui/card';
import { Picker } from './Picker';
import { useEffect, useState, type ReactNode, type CSSProperties } from 'react';
import {
  Check,
  UserRound,
  Languages,
  Accessibility,
  Sparkles,
  Bell,
  BellRing,
  Type,
  LayoutGrid,
  MessageCircle,
  Volume2,
  Palette,
  RotateCcw,
} from 'lucide-react';
import { ACCENT_PRESETS, DEFAULT_ACCENT, normalizeAccentHex } from '../../data/appearancePalette';
import { Heading, useSettingsConfirm } from './SettingsUI';
import { OnlineSettings } from './Online';
import { usePhone } from './shared';
import { fonts, defaults } from './model';

function AccentPalette({
  accent,
  onChange,
  children,
}: {
  children: ReactNode;
  accent: string;
  onChange: (hex: string) => void;
}) {
  const active = normalizeAccentHex(accent) ?? DEFAULT_ACCENT;
  const [hex, setHex] = useState(active);
  useEffect(() => setHex(active), [active]);
  return (
    <section className="phone-accent-palette" aria-label="Accent color">
      <Heading icon={Palette}>Accent color</Heading>
      <div className="phone-accent-presets" role="group" aria-label="Accent presets">
        {ACCENT_PRESETS.map(({ name, hex: color }) => (
          <button
            type="button"
            key={name}
            aria-pressed={active === color}
            aria-label={`Use ${name} accent`}
            onClick={() => onChange(color)}
          >
            <span
              className="phone-accent-swatch"
              style={{ '--swatch': color } as CSSProperties}
              aria-hidden="true"
            />
            <span>{name}</span>
            {active === color && (
              <Check size={14} className="phone-accent-check" aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
      <div className="phone-accent-custom">
        <label>
          Custom accent
          <input
            type="color"
            value={active.toLowerCase()}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
        <label>
          Accent hex value
          <input
            value={hex}
            maxLength={7}
            spellCheck={false}
            autoCapitalize="characters"
            autoComplete="off"
            onChange={(e) => {
              setHex(e.target.value);
              const color = normalizeAccentHex(e.target.value);
              if (color) onChange(color);
            }}
            onBlur={() => setHex(active)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
            }}
          />
        </label>
      </div>
      {children}
    </section>
  );
}

export function Preferences({
  group,
}: {
  group: 'General' | 'Appearance' | 'Pip' | 'Notifications';
}) {
  const { data, save } = usePhone();
  const [ask, confirmation] = useSettingsConfirm();
  const [message, notify] = useState('');
  const prefs = data.preferences ?? defaults;
  const profile = { ...prefs, ...profileNames(prefs) };
  function change(patch: Partial<typeof prefs>) {
    save({ preferences: { ...prefs, ...patch } });
  }
  function toggle(key: keyof typeof prefs, label: string) {
    return (
      <label className="row">
        <input
          type="checkbox"
          checked={Boolean(prefs[key])}
          onChange={(e) => change({ [key]: e.target.checked })}
        />
        {label}
      </label>
    );
  }
  function choose(key: keyof typeof prefs, label: string, choices: readonly string[]) {
    return (
      <label>
        {label}
        <Picker value={String(prefs[key])} onValueChange={(picked) => change({ [key]: picked })}>
          {choices.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Picker>
      </label>
    );
  }
  if (group === 'General')
    return (
      <>
        <Card>
          <Heading icon={UserRound}>Workspace profile</Heading>
          {(['firstName', 'lastName', 'field', 'email'] as const).map((k, i) => (
            <label key={k}>
              {['First name', 'Last name', 'Field or program', 'Email'][i]}
              <input
                type={k === 'email' ? 'email' : 'text'}
                placeholder={['Your first name', 'Your last name', 'What you study', 'Your email'][i]}
                maxLength={120}
                value={profile[k]}
                onChange={(e) => {
                  const next = { ...profile, [k]: e.target.value };
                  change({ ...next, name: [next.firstName.trim(), next.lastName.trim()].filter(Boolean).join(' ') });
                }}
              />
            </label>
          ))}
          <small>Your name, program and email sync with your paired PC.</small>
        </Card>
        <Card>
          <Heading icon={Languages}>Language and region</Heading>
          {choose('language', 'App language', ['English (US)', 'English (UK)'])}
          <small>
            Home dates follow this setting. Schedules use device time (
            {Intl.DateTimeFormat().resolvedOptions().timeZone}).
          </small>
        </Card>
        <Card>
          <Heading icon={Accessibility}>Startup and accessibility</Heading>
          {toggle('reopen', 'Reopen last active view')}
          {toggle('motion', 'Reduce motion')}
          {toggle('contrast', 'Stronger text contrast')}
          <details>
            <summary>Keyboard shortcuts</summary>Use Tab and Shift + Tab to move between controls,
            Enter to activate and Ctrl + Z to undo typing. Windows sign-in startup is desktop only.
          </details>
        </Card>
      </>
    );
  if (group === 'Pip')
    return (
      <>
        <Card>
          <Heading icon={Sparkles}>Customize Pip</Heading>
          {choose('tone', 'Reply tone', [
            'Balanced',
            'Direct and concise',
            'Warm and encouraging',
            'Formal and precise',
          ])}
          <p>
            Only the reply tone syncs with your PC. Chats and AI credentials stay device-only during LAN
            sync.
          </p>
        </Card>
        <Card>
          <OnlineSettings />
        </Card>
        <Card>
          <Heading icon={Bell}>Local Pip check-ins</Heading>
          <small>In-app only. Quiet during focus and from 21:30 to 05:00 device time.</small>
          {toggle('before', '10 minutes before class')}
          {toggle('after', 'After a study session')}
          {toggle('recap', 'Daily recap at 20:30')}
          {toggle('muted', 'Mute all local check-ins')}
        </Card>
        <Card>
          <Heading icon={MessageCircle}>Chat history</Heading>
          {confirmation}
          <button
            className="danger"
            disabled={!data.chats.length}
            onClick={async () => {
              if (
                await ask(
                  'Clear conversations?',
                  'Delete all saved Pip conversations on this device?',
                  'Delete',
                )
              )
                save({ chats: [] });
            }}
          >
            Clear saved conversations ({data.chats.length})
          </button>
        </Card>
      </>
    );
  if (group === 'Notifications')
    return (
      <Card>
        <Heading icon={BellRing}>Study reminders</Heading>

        {toggle('sessions', 'Session start and timer reminders')}
        {toggle('exams', 'Exam readiness alerts one week ahead')}
        {toggle('sounds', 'Sound alerts and focus chimes')}
        {toggle('weekly', 'Sunday evening analytics reminder')}
        <small>
          {window.StudyFlowAlarms
            ? 'Android notification channels control sounds.'
            : 'Scheduled alerts require the Android app. Your preferences are saved here.'}
        </small>
        <button
          onClick={async () => {
            try {
              notify('');
              const audio = new AudioContext();
              await audio.resume();
              const osc = audio.createOscillator(),
                gain = audio.createGain();
              gain.gain.value = 0.15;
              gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.6);
              osc.connect(gain).connect(audio.destination);
              osc.onended = () => void audio.close();
              osc.start();
              osc.stop(audio.currentTime + 0.65);
            } catch {
              notify('Audio unavailable. Check your device settings.');
            }
          }}
        >
          <Volume2 />
          Test chime
        </button>
        {message && <p role="status">{message}</p>}
      </Card>
    );
  return (
    <>
      <AccentPalette accent={prefs.accent} onChange={(accent) => change({ accent })}>
        {toggle('smart', 'Smart accent during subject focus')}
      </AccentPalette>
      <Card>
        <Heading icon={Type}>Typography</Heading>
        {choose('font', 'Interface font', ['StudyFlow default', ...fonts])}
        {choose('mono', 'Numbers and code', fonts.slice(3))}
        <div className="st-sample">
          Study session <code>01:25:00</code>
        </div>
      </Card>
      <Card>
        <Heading icon={LayoutGrid}>Layout</Heading>
        {choose('corners', 'Panel corners', ['Straight', 'Standard', 'Rounded'])}
        {choose('density', 'Layout density', ['Compact', 'Comfortable'])}
        {toggle('streak', 'Show focus streak on Dashboard')}

        <button
          onClick={() =>
            save({
              scale: 1,
              preferences: {
                ...prefs,
                font: defaults.font,
                mono: defaults.mono,
                corners: defaults.corners,
              },
            })
          }
        >
          <RotateCcw />
          Reset text and corners
        </button>
      </Card>
    </>
  );
}
