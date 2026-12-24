import { isPlannerBlock } from './model';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { UserRound, Palette, Bell, HardDrive } from 'lucide-react';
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
  NotebookPen,
  Layers,
  FileCheck2,
  Info,
  History,
} from 'lucide-react';
import { usePhone, Link } from './shared';
import { defaults, themes, empty, today, type Data } from './model';
import { backup, restore } from './storage';
import { ReminderSettings } from './ReminderSettings';

export function Hub() {
  const { data, entry } = usePhone();
  const due = data.cards.filter((c) => !c.nextReviewDate || c.nextReviewDate <= today()).length;
  return entry.page === 'Study' ? (
    <>
      <Link
        to="Notes"
        icon={NotebookPen}
        hint={data.draft ? 'Resume your draft' : 'Read, write and annotate'}
      />
      <Link to="Flashcards" icon={Layers} hint={due + (due === 1 ? ' card due' : ' cards due')} />
      <Link
        to="Practice"
        icon={FileCheck2}
        hint={
          data.quizzes.some((t) => t.answers.length)
            ? 'Resume a test'
            : 'Create a test or review results'
        }
      />
      <Link to="Subjects" icon={BookOpen} hint="Syllabus and progress" />
      <Link to="Pip" icon={MessagesSquare} />
    </>
  ) : (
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
    tasks + (tasks === 1 ? ' task' : ' tasks'),
    blocks + (blocks === 1 ? ' planner block' : ' planner blocks'),
    data.notes.length + (data.notes.length === 1 ? ' note' : ' notes'),
    data.logs.length + (data.logs.length === 1 ? ' session' : ' sessions'),
  ].join(' · ');
}
export function Settings() {
  const { data, save, commit, go, entry } = usePhone();
  const [tab, openTab] = useState(entry.id === 'appearance' ? 1 : entry.id === 'notifications' ? 2 : 0);
  const reviewPanel = useRef<HTMLElement>(null);
  const [status, report] = useState(''),
    [pending, review] = useState<Data>();
  useEffect(() => {
    if (pending && tab === 4) {
      reviewPanel.current?.focus({ preventScroll: true });
      reviewPanel.current?.scrollIntoView({ block: 'center' });
    }
  }, [pending, tab]);
  useEffect(() => {
    const done = (e: Event) => report((e as CustomEvent).detail.message);
    window.addEventListener('backup-result', done);
    return () => window.removeEventListener('backup-result', done);
  }, []);
  async function download() {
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
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch {
      report('Could not prepare a backup. Check storage and try again.');
    }
  }
  return (
    <>
      <Card className="ws-preferences" role="group" aria-label="Settings section">
        {(
          [
            ['General', UserRound],
            ['Appearance', Palette],
            ['Notifications', Bell],
            ['Pip', MessagesSquare],
            ['Data & Backup', HardDrive],
            ['Updates & About', Info],
          ] as const
        ).map(([label, Icon], i) => (
          <Button key={label} variant="ghost" aria-pressed={tab === i} onClick={() => openTab(i)}>
            <Icon />
            {label}
          </Button>
        ))}
      </Card>
      {tab === 0 && (
        <>
          <Preferences group="General" />
          <Lan />
        </>
      )}
      {tab === 1 && (
        <>
          <Card>
            <h2>Appearance</h2>
            <label>
              Theme
              <Picker
                value={data.theme}
                onValueChange={(picked) => save({ theme: picked as Data['theme'] })}
              >
                {themes.map((t) => (
                  <option key={t} value={t}>
                    {t[0].toUpperCase() + t.slice(1)}
                  </option>
                ))}
              </Picker>
            </label>
            <div role="group" aria-label="UI size">
              <h3>UI size</h3>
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
                    {scale === 1 && <small>Default</small>}
                  </button>
                ))}
              </div>
              <label>
                Text size
                <Picker value={data.scale} onValueChange={(picked) => save({ scale: Number(picked) })}>
                  {[...new Set([0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.5, data.scale])].map(
                    (s) => (
                      <option key={s} value={s}>
                        {Math.round(s * 100)}%
                      </option>
                    ),
                  )}
                </Picker>
              </label>
            </div>
          </Card>
          <Preferences group="Appearance" />
        </>
      )}
      {tab === 2 && (
        <>
          <Card>
            <h2>Notifications</h2>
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
      {tab === 3 && (
        <>
          <Preferences group="Pip" />
        </>
      )}
      {tab === 4 && (
        <>
          <h2>Data &amp; Backup</h2>
          <section>
            <Recovery review={review} report={report} />
            <h2>Local data</h2>
            <p>{workspaceCounts(data)}</p>
            <small>
              Backups include private notes, files and conversations in plain text. Keep them somewhere
              safe.
            </small>
            <button onClick={download}>Export backup</button>
            <label>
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
            {pending && (
              <section
                className="backup-review"
                ref={reviewPanel}
                tabIndex={-1}
                aria-label="Review backup"
              >
                <h3>Review backup</h3>
                <p>{workspaceCounts(pending)}</p>
                <button onClick={() => review(undefined)}>Cancel</button>
                <button
                  className="danger"
                  onClick={async () => {
                    if (
                      confirm('Replace all current phone data and any running timer with this backup?')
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
                        report('Restore cancelled. Review the current workspace before trying again.');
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
            {status && <p role="status">{status}</p>}
            <button
              className="danger"
              onClick={async () => {
                if (
                  confirm(
                    'Erase the active workspace, files, chats and timer? Local recovery copies are retained.',
                  ) &&
                  confirm('This cannot be undone. Erase this workspace?')
                ) {
                  if (
                    !(await commit(data, { ...empty(), lan: undefined, preferences: undefined }, true))
                  )
                    return;
                  go('Today');
                }
              }}
            >
              Erase workspace
            </button>
          </section>
        </>
      )}
      {tab === 5 && (
        <>
          <Card>
            <h2>App information</h2>
            <Link to="Updates" icon={Info} />
            {window.DirectUpdates ||
            (window.AndroidUpdates && JSON.parse(window.AndroidUpdates.installed()).origin) ? (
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
            ) : (
              <small>
                Automatic checks require a configured Android release feed. This preview has none.
              </small>
            )}
          </Card>
          <details>
            <summary>What’s New</summary>Compact layout, local profile, appearance and reminder
            preferences.
          </details>
        </>
      )}
    </>
  );
}
