import { isPlannerBlock } from './model';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Timer, Archive, Download, Upload, Trash2, Palette, Type, ShieldCheck } from 'lucide-react';
import { Overview, Themes, Heading, useSettingsConfirm, sections } from './SettingsUI';
import { Updates } from './Updates';
import { Picker } from './Picker';
import { Lan } from './Lan';
import { Recovery } from './Recovery';
import { copies } from './storage';
import { Preferences } from './Preferences';
import { useEffect, useRef, useState } from 'react';
export { Pip } from './Pip';
import {
  MessagesSquare,
  BarChart3,
  Award,
  Settings as Gear,
  BookOpen,
  ClipboardList,
  GraduationCap,
  Target,
  History,
} from 'lucide-react';
import { StudyTools } from './StudyTools';
import { usePhone, Link } from './shared';
import { defaults, empty, today, type Data } from './model';
import { backup, restore } from './storage';
import { ReminderSettings } from './ReminderSettings';

export function Hub() {
  const { entry } = usePhone();
  if (entry.page === 'Study') return <StudyTools />;
  return (
    <>
      <h2>Progress</h2>
      <Link to="Analytics" icon={BarChart3} />
      <Link to="History" icon={History} />
      <Link to="Achievements" icon={Award} />
      <h2>Workspace</h2>
      <Link to="Pip" icon={MessagesSquare} />
      <Link to="Settings" icon={Gear} hint="Appearance, backups and updates" />
      <h2>Planning</h2>
      <Link to="Tasks" icon={ClipboardList} />
      <Link to="Subjects" icon={BookOpen} />
      <Link to="Goals" icon={Target} />
      <Link to="Exams" icon={GraduationCap} />
    </>
  );
}
declare global {
  interface Window {
    PhoneFiles?: { exportSqlite?: (base64: string) => void; exportBackup: (json: string) => void };
  }
}
function workspaceCounts(data: Data) {
  const blocks = data.tasks.filter(isPlannerBlock).length;
  const tasks = data.tasks.length - blocks;
  return [
    [tasks, tasks === 1 ? 'task' : 'tasks'],
    [blocks, blocks === 1 ? 'planner block' : 'planner blocks'],
    [data.notes.length, data.notes.length === 1 ? 'note' : 'notes'],
    [data.logs.length, data.logs.length === 1 ? 'session' : 'sessions'],
  ] as const;
}
export function Settings() {
  const { data, save, commit, go, entry } = usePhone();
  const tab = sections.find((s) => s.id === entry.id)?.id;
  const [ask, confirmation] = useSettingsConfirm();
  const reviewPanel = useRef<HTMLElement>(null);
  const [status, report] = useState('');
  const [preview, setPreview] = useState<{ snapshot: Data; source: string; original: Data }>();
  const [exporting, setExporting] = useState(false);
  // The backup screen stays mounted while other screens edit the workspace.
  // Bind the review to the snapshot used when the file was selected.
  function review(snapshot?: Data, source = 'Phone backup (JSON)') {
    setPreview(snapshot && { snapshot, source, original: data });
  }
  const pending = preview?.original === data ? preview.snapshot : undefined;
  useEffect(() => {
    if (preview && preview.original !== data) {
      setPreview(undefined);
      report('Workspace changed. Review the backup again.');
    }
  }, [preview, data]);
  useEffect(() => {
    if (pending && tab === 'backup') {
      reviewPanel.current?.focus({ preventScroll: true });
      reviewPanel.current?.scrollIntoView({ block: 'center' });
    }
  }, [pending, tab]);
  useEffect(() => {
    if (tab !== 'backup') return;
    const done = (e: Event) => report((e as CustomEvent).detail.message);
    window.addEventListener('backup-result', done);
    return () => window.removeEventListener('backup-result', done);
  }, [tab]);
  async function download() {
    setExporting(true);
    try {
      const raw = await backup(data);
      if (window.PhoneFiles) {
        window.PhoneFiles.exportBackup(raw);
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      a.download = 'StudyFlow-' + today() + '.json';
      a.click();
      report('Backup download started.');
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch {
      report('Could not prepare a backup. Check storage and try again.');
    } finally {
      setExporting(false);
    }
  }
  if (!tab) return <Overview />;
  return (
    <div className="st-page">
      {confirmation}
      {tab === 'general' && <Preferences group="General" />}
      {tab === 'sync' && <Lan />}
      {tab === 'appearance' && (
        <>
          <Card>
            <Heading icon={Palette}>Theme</Heading>
            <Themes />
          </Card>
          <Card>
            <Heading icon={Type}>Interface size</Heading>
            <div role="group" aria-label="UI size">
              <div className="size-options">
                {(
                  [
                    ['Small', 0.9],
                    ['Medium', 1],
                    ['Large', 1.1],
                  ] as const
                ).map(([label, scale]) => (
                  <button
                    key={label}
                    aria-pressed={data.scale === scale}
                    onClick={() => save({ scale })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label>
                Text size
                <Picker
                  value={data.scale}
                  onValueChange={(picked) => save({ scale: Number(picked) })}
                >
                  {[
                    ...new Set([0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.5, data.scale]),
                  ].map((s) => (
                    <option key={s} value={s}>
                      {Math.round(s * 100)}%
                    </option>
                  ))}
                </Picker>
              </label>
            </div>
          </Card>
          <Preferences group="Appearance" />
        </>
      )}
      {tab === 'notifications' && (
        <>
          <Card>
            <Heading icon={Timer}>Focus screensaver</Heading>
            <label className="row">
              <input type="checkbox" checked={data.preferences?.focusSaver !== false}
                onChange={e=>save({preferences:{...(data.preferences ?? defaults),focusSaver:e.target.checked}})}/>
              Show after 15 seconds of inactivity during focus or breaks
            </label>
            <small>The lock screen hides your session name. Tap Screensaver or hold the Focus timer for 3 seconds to open it manually. Swipe up to exit. Android still requires your usual unlock.</small>
          </Card>
          <Card>
            <Heading icon={Timer}>Focus breaks</Heading>
            <label>
              Break length
              <Picker
                value={data.breakMinutes}
                onValueChange={(picked) => save({ breakMinutes: +picked })}
              >
                {[...new Set([5, 10, 15, 20, data.breakMinutes])].map((s) => (
                  <option key={s} value={s}>
                    {s} min
                  </option>
                ))}
              </Picker>
            </label>
          </Card>
          <ReminderSettings
            enabled={data.notifications}
            change={(notifications) => save({ notifications })}
          />
          <Preferences group="Notifications" />
        </>
      )}
      {tab === 'pip' && <Preferences group="Pip" />}
      {tab === 'backup' && (
        <>
          <Card className="st-total">
            <Heading icon={ShieldCheck}>On this device</Heading>
            <div>
              {workspaceCounts(data).map(([count, label]) => (
                <span key={label}>
                  <b>{count}</b>
                  {label}
                </span>
              ))}
            </div>
          </Card>
          {status && (
            <p role="status" className="st-feedback">
              {status}
              <button aria-label="Dismiss message" onClick={() => report('')}>
                ×
              </button>
            </p>
          )}
          <Recovery review={review} report={report} />
          {preview && pending && (
            <section
              className="backup-review"
              ref={reviewPanel}
              tabIndex={-1}
              aria-label="Review backup"
            >
              <h3>Review backup</h3>
              <strong>{preview.source}</strong>
              <p>
                {workspaceCounts(pending)
                  .map(([count, label]) => count + ' ' + label)
                  .join(' · ')}
              </p>
              <button onClick={() => review(undefined)}>Cancel</button>
              <button
                className="danger"
                onClick={async () => {
                  if (
                    await ask(
                      'Replace local data?',
                      preview.source === 'Phone database (SQLite)'
                        ? 'This replaces study records and attachments. A recovery copy will be saved first.'
                        : 'This backup will replace all phone data and any running timer. A recovery copy will be saved first.',
                      'Replace',
                    )
                  ) {
                    report('Saving…');
                    try {
                      await copies.add(data);
                    } catch {
                      report('Could not save a safety copy. Restore cancelled.');
                      return;
                    }
                    report('');
                    if (
                      !(await commit(
                        data,
                        {
                          ...pending,
                          lan: undefined,
                          preferences: pending.preferences,
                          notifications: data.notifications,
                        },
                        true,
                      ))
                    ) {
                      report(
                        'Restore cancelled. Review the current workspace before trying again.',
                      );
                      return;
                    }
                    review(undefined);
                    go('Today');
                  }
                }}
              >
                Replace local data
              </button>
            </section>
          )}
          <Card>
            <Heading icon={Archive}>Phone backup (JSON)</Heading>
            <small>
              Backups include private notes, files and conversations in plain text. Keep them
              somewhere safe.
            </small>
            <Button variant="outline" disabled={exporting} onClick={download}>
              <Download />
              {exporting ? 'Preparing backup…' : 'Export backup'}
            </Button>
            <label className="st-upload">
              <Upload />
              Restore phone backup
              <input
                type="file"
                accept=".json,application/json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  report('');
                  review(undefined);
                  if (file)
                    try {
                      review(restore(await file.text()));
                    } catch {
                      report('Cannot read this phone backup. Your data was left intact.');
                    }
                }}
              />
            </label>
          </Card>
          <Card>
            <Heading icon={Trash2}>Clear workspace</Heading>
            <small>Clear this browser’s data, Pip memory, usage and settings. Recovery copies, previous Site versions and other devices are unchanged.</small>
            <button
              className="danger"
              onClick={async () => {
                if (
                  (await ask(
                    'Erase workspace?',
                    'This removes your files, chats, settings and running timer. Local recovery copies are retained.',
                    'Continue',
                  )) &&
                  (await ask('Erase all active data?', 'This cannot be undone.', 'Erase'))
                ) {
                  if (
                    !(await commit(
                      data,
                      { ...empty(), lan: undefined, preferences: undefined },
                      true,
                    ))
                  )
                    return;
                  try {
                    localStorage.removeItem('pip.mobile.options');
                    localStorage.removeItem('pip.mobile.usage');
                  } catch {
                    report('Workspace cleared. Could not clear Pip storage. Clear site data in your browser.');
                    return;
                  }
                  go('Today');
                }
              }}
            >
              Erase workspace
            </button>
          </Card>
        </>
      )}
      {tab === 'about' && <Updates />}
    </div>
  );
}
