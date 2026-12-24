import { Card } from '../../components/ui/card';
import { Picker } from './Picker';
import { useEffect, useState, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import { ACCENT_PRESETS, DEFAULT_ACCENT, normalizeAccentHex } from '../../data/appearancePalette';
import { OnlineSettings } from './Online';
import { usePhone } from './shared';
import { fonts, defaults } from './model';

function AccentPalette({ accent, onChange }: { accent: string; onChange: (hex: string) => void }) {
  const active = normalizeAccentHex(accent) ?? DEFAULT_ACCENT;
  const [hex, setHex] = useState(active);
  useEffect(() => setHex(active), [active]);
  return (
    <section className="phone-accent-palette" aria-labelledby="phone-accent-heading">
      <h2 id="phone-accent-heading">Accent color</h2>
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
            {active === color && <Check size={14} className="phone-accent-check" aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div className="phone-accent-custom">
        <label>
          Custom accent
          <input type="color" value={active.toLowerCase()} onChange={(e) => onChange(e.target.value)} />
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
    </section>
  );
}

export function Preferences({ group }: { group: 'General' | 'Appearance' | 'Pip' | 'Notifications' }) {
  const { data, save } = usePhone();
  const prefs = data.preferences ?? defaults;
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
          <h2>Workspace profile</h2>
          {(['name', 'field', 'email'] as const).map((k, i) => (
            <label key={k}>
              {['Display name', 'Field or program', 'Email · Local profile only'][i]}
              <input
                type={i === 2 ? 'email' : 'text'}
                maxLength={120}
                value={prefs[k]}
                onChange={(e) => change({ [k]: e.target.value })}
              />
            </label>
          ))}
        </Card>
        <Card>
          <h2>Language and region</h2>
          {choose('language', 'App language', ['English (US)', 'English (UK)'])}
          <small>
            Menus use English. Home dates use your language preference. Schedules follow Android time (
            {Intl.DateTimeFormat().resolvedOptions().timeZone}).
          </small>
        </Card>
        <Card>
          <h2>Startup and accessibility</h2>
          {toggle('reopen', 'Reopen last active view')}
          {toggle('motion', 'Reduce motion')}
          {toggle('contrast', 'Stronger text contrast')}
          <details>
            <summary>Keyboard shortcuts</summary>Use Tab and Shift + Tab to move between controls, Enter
            to activate and Ctrl + Z to undo typing. Windows sign-in startup is desktop only.
          </details>
        </Card>
      </>
    );
  if (group === 'Pip')
    return (
      <>
        <Card>
          <h2>Customize Pip</h2>
          {choose('tone', 'Reply tone', [
            'Balanced',
            'Direct and concise',
            'Warm and encouraging',
            'Formal and precise',
          ])}
          <p>
            Local commands run on this phone. Chats and AI credentials stay device-only during LAN sync.
          </p>
          <OnlineSettings />
        </Card>
        <Card>
          <h2>Local Pip check-ins</h2>
          <small>In-app only. Quiet during focus and from 21:30 to 05:00 device time.</small>
          {toggle('before', '10 minutes before class')}
          {toggle('after', 'After a study session')}
          {toggle('recap', 'Daily recap at 20:30')}
          {toggle('muted', 'Mute all local check-ins')}
          <button
            disabled={!data.chats.length}
            onClick={() => {
              if (confirm('Delete all saved Pip conversations?')) save({ chats: [] });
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
        <h2>Study reminders</h2>
        {!window.StudyFlowAlarms && <p>Scheduled alerts require the Android app.</p>}
        {toggle('sessions', 'Session start and timer reminders')}
        {toggle('exams', 'Exam readiness alerts one week ahead')}
        {toggle('sounds', 'Sound alerts and focus chimes')}
        {toggle('weekly', 'Sunday evening analytics reminder')}
        <small>
          Enable Android reminders to receive alerts. Android notification channels control sounds.
        </small>
        <button
          onClick={async () => {
            try {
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
              alert('Audio unavailable');
            }
          }}
        >
          Test chime
        </button>
      </Card>
    );
  return (
    <>
      <AccentPalette accent={prefs.accent} onChange={(accent) => change({ accent })} />
      <Card>
        {toggle('smart', 'Smart accent during subject focus')}
        {choose('font', 'Interface font', ['StudyFlow default', ...fonts])}
        {choose('mono', 'Numbers and code', fonts.slice(3))}
        {choose('corners', 'Panel corners', ['Straight', 'Standard', 'Rounded'])}
        {choose('density', 'Layout density', ['Compact', 'Comfortable'])}
        {toggle('streak', 'Show focus streak on Dashboard')}
        <section>
          Study session <code>01:25:00</code>
        </section>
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
          Reset text and corners
        </button>
      </Card>
    </>
  );
}
