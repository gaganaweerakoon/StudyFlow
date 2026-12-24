import { useDateLocale } from './dateLocale';
import { useEffect, useRef, useState } from 'react';
import {
  UserRound,
  Palette,
  Bell,
  HardDrive,
  MessagesSquare,
  Info,
  MonitorSmartphone,
  ChevronRight,
  Settings2,
  Check,
  Settings,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { themes, defaults } from './model';
import { usePhone } from './shared';

export const sections = [
  { id: 'general', title: 'General', icon: UserRound, color: '#6454ed' },
  { id: 'appearance', title: 'Appearance', icon: Palette, color: '#db5089' },
  { id: 'notifications', title: 'Notifications', icon: Bell, color: '#db8419' },
  { id: 'pip', title: 'Pip', icon: MessagesSquare, color: '#008c88' },
  { id: 'sync', title: 'Sync & pairing', icon: MonitorSmartphone, color: '#3984ea' },
  { id: 'backup', title: 'Data & Backup', icon: HardDrive, color: '#0b9b67' },
  { id: 'about', title: 'Updates & About', icon: Info, color: '#8e5ce1' },
] as const;

function Desk() {
  return (
    <svg viewBox="0 0 150 100" className="st-art" aria-hidden="true">
      <ellipse cx="80" cy="90" rx="67" ry="6" fill="currentColor" opacity=".13" />
      <circle cx="81" cy="52" r="46" fill="currentColor" opacity=".07" />
      <path d="M96 74Q84 48 67 51Q73 75 96 74" fill="#35b795" />
      <path d="M100 77Q103 45 136 40Q132 71 100 77" fill="#0ba98b" />
      <path d="M99 75Q78 38 107 15Q121 43 99 75" fill="#64d1a6" />
      <path d="M96 79L103 36M100 75L125 52" stroke="#168873" strokeWidth="2" fill="none" />
      <path d="M81 67H121L115 88Q113 92 108 92H92Q87 92 86 88Z" fill="#ffad66" />
      <rect x="78" y="64" width="46" height="8" rx="3" fill="#ffd588" />
      <path d="M79 78H24Q10 86 24 92H79Z" fill="#6452cc" />
      <path d="M77 81H25Q18 85 25 89H77Z" fill="#faf5ff" />
      <rect x="28" y="65" width="58" height="13" rx="4" fill="#9080f9" />
      <rect x="36" y="65" width="4" height="13" fill="#cbbfff" />
      <rect x="74" y="65" width="4" height="13" fill="#cbbfff" />
      <g transform="rotate(-12 51 40)">
        <rect x="25" y="16" width="52" height="49" rx="14" fill="#7862ef" />
        <rect x="25" y="11" width="52" height="49" rx="14" fill="#fff" />
        <Settings x="34" y="18" width="35" height="35" color="#624be5" strokeWidth="2.2" />
      </g>
      <Sparkles x="124" y="12" width="16" height="16" color="#efa326" />
      <Sparkles x="2" y="45" width="15" height="15" color="#9686fe" />
    </svg>
  );
}
export function Overview() {
  const locale = useDateLocale();
  const { data, go } = usePhone();
  const p = data.preferences ?? defaults;
  const hints = {
    general: 'Profile, language & accessibility',
    appearance:
      data.theme[0].toUpperCase() +
      data.theme.slice(1) +
      ' · ' +
      Math.round(data.scale * 100) +
      '% · ' +
      p.density,
    notifications: 'Reminders, breaks & sounds',
    pip: 'Check-ins, AI & privacy',
    sync: data.lan?.paused
      ? 'Sync paused'
      : data.lan?.at
        ? 'Last sync · ' + new Date(data.lan.at).toLocaleDateString(locale)
        : 'Connect to a Windows PC',
    backup: 'Back up, restore & reset',
    about: 'App information & release notes',
  };
  return (
    <div className="st-page">
      <Card className="st-hero">
        <span>
          <Settings2 /> StudyFlow
        </span>
        <strong>{p.name.trim() || 'Your workspace'}</strong>
        <small>
          {data.subjects.length} {data.subjects.length === 1 ? 'subject' : 'subjects'} ·{' '}
          {data.logs.length} {data.logs.length === 1 ? 'session' : 'sessions'}
        </small>
        <Desk />
      </Card>
      {['Preferences', 'Workspace'].map((group, i) => (
        <div key={group}>
          <h2 className="st-group">{group}</h2>
          <Card className="st-menu">
            {(i ? sections.slice(4) : sections.slice(0, 4)).map(
              ({ title, id, icon: Icon, color }) => (
                <Button
                  key={id}
                  variant="ghost"
                  aria-label={title}
                  onClick={() => go('Settings', id)}
                >
                  <span
                    style={{
                      color: 'color-mix(in srgb,' + color + ' 80%,var(--text-primary))',
                      background: 'color-mix(in srgb,' + color + ' 13%,var(--bg-surface))',
                    }}
                  >
                    <Icon />
                  </span>
                  <span>
                    {title}
                    <small>{hints[id]}</small>
                  </span>
                  <ChevronRight />
                </Button>
              ),
            )}
          </Card>
        </div>
      ))}
    </div>
  );
}
export function Heading({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <h2 className="st-heading">
      <Icon aria-hidden="true" />
      {children}
    </h2>
  );
}

const landscapes = {
  light: ['#edf1ff', '#adaafa', '#6960da'],
  dark: ['#282d44', '#545477', '#8785eb'],
  midnight: ['#0d1323', '#233969', '#4966bf'],
  ocean: ['#10374e', '#146389', '#28b6cf'],
  forest: ['#18342e', '#316856', '#45ae83'],
  warm: ['#fff2df', '#f7c186', '#dc844d'],
  mist: ['#e2f1f2', '#abcfd8', '#618fa9'],
  plum: ['#382540', '#704274', '#be7cbc'],
  espresso: ['#392921', '#775544', '#c49068'],
};
export function Themes() {
  const { data, save } = usePhone();
  return (
    <div className="st-themes" role="group" aria-label="Theme">
      {themes.map((theme) => {
        const [sky, hill, land] = landscapes[theme];
        return (
          <button key={theme} aria-pressed={data.theme === theme} onClick={() => save({ theme })}>
            <svg viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true">
              <rect width="100" height="34" fill={sky} />
              <circle cx="69" cy="12" r="6" fill="#ffda8e" />
              <path d="M0 24 Q20 4 48 17 T100 16V34H0" fill={hill} />
              <path d="M0 30 Q25 32 55 22 T100 25V34H0" fill={land} />
            </svg>
            {theme[0].toUpperCase() + theme.slice(1)}
            {data.theme === theme && <Check aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

type Prompt = { title: string; body: string; action: string };
export function useSettingsConfirm() {
  const dialog = useRef<HTMLDialogElement>(null);
  const resolve = useRef<((ok: boolean) => void) | undefined>(undefined);
  const [prompt, set] = useState<Prompt>();
  useEffect(
    () => () => {
      resolve.current?.(false);
    },
    [],
  );
  function ask(title: string, body: string, action: string) {
    if (resolve.current || !dialog.current) return Promise.resolve(false);
    set({ title, body, action });
    dialog.current.returnValue = '';
    dialog.current.showModal();
    return new Promise<boolean>((done) => {
      resolve.current = done;
    });
  }
  return [
    ask,
    <dialog
      className="editor-confirm"
      aria-label={prompt?.title}
      ref={dialog}
      onClose={(e) => {
        resolve.current?.(e.currentTarget.returnValue === 'yes');
        resolve.current = undefined;
      }}
    >
      <h2>{prompt?.title}</h2>
      <p>{prompt?.body}</p>
      <div>
        <Button variant="outline" onClick={() => dialog.current?.close()}>
          Cancel
        </Button>
        <Button className="danger" onClick={() => dialog.current?.close('yes')}>
          {prompt?.action}
        </Button>
      </div>
    </dialog>,
  ] as const;
}
