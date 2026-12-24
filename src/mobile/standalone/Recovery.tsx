import { useDateLocale } from './dateLocale';
import { Heading, useSettingsConfirm } from './SettingsUI';
import {
  Database,
  RotateCcw,
  HardDrive,
  Upload,
  Download,
  ArchiveRestore,
  ListChecks,
} from 'lucide-react';
import { resetCounts, resetGroups, resetSelected, type ResetGroup } from './reset';
import { useEffect, useState, useRef } from 'react';
import { defaults, type Data } from './model';
import { usePhone } from './shared';
import { copies, dataUrl } from './storage';

export function Recovery({
  review,
  report,
}: {
  review: (d: Data | undefined, label: string) => void;
  report: (s: string) => void;
}) {
  const locale = useDateLocale();
  const { data, save, commit } = usePhone();
  const [ask, confirmation] = useSettingsConfirm();
  const prefs = data.preferences ?? defaults;
  const [working, work] = useState<'import' | 'export' | 'snapshot'>();
  const [list, set] = useState<number[]>([]);
  const [selected, select] = useState<ResetGroup[]>([]);
  const categories = [...resetGroups];
  const counts = resetCounts(data);
  const latest = useRef(data);
  latest.current = data;
  const [clearing, setClearing] = useState(false);
  function failed() {
    report('Local recovery storage unavailable. Check free space.');
  }
  useEffect(() => {
    copies.list().then(set, failed);
  }, []);
  async function snapshot() {
    await copies.add(data);
    set(await copies.list());
    report('Saved a local recovery copy.');
  }
  async function clear() {
    const scope = selected.map((name) => name + ' (' + counts[name] + ')').join(', ');
    const sync = data.lan ? ' Review both workspaces before syncing again.' : '';
    if (
      clearing ||
      !selected.length ||
      !(await ask(
        'Delete selected data?',
        'Delete ' + scope + ' after creating a recovery copy?' + sync,
        'Delete',
      ))
    )
      return;
    setClearing(true);
    try {
      await snapshot();
      if (latest.current !== data) {
        report('Records changed while backing up. Review the counts and try again.');
        return;
      }
      if (!(await commit(data, { ...resetSelected(data, selected), lan: undefined }, true))) {
        report('Reset cancelled. A recovery copy is available.');
        return;
      }
      select([]);
      report('Removed the selected records. A recovery copy is available.');
    } catch {
      failed();
    } finally {
      setClearing(false);
    }
  }
  return (
    <>
      {confirmation}
      <section>
        <Heading icon={HardDrive}>Local backups</Heading>
        <label className="row">
          <input
            type="checkbox"
            checked={prefs.automatic}
            onChange={(e) => save({ preferences: { ...prefs, automatic: e.target.checked } })}
          />
          Automatic backups
        </label>
        <small>
          Save changes up to once every 15 minutes. The last eight copies stay on this device until
          you clear app data.
        </small>
        <button
          className="primary"
          disabled={clearing || !!working}
          onClick={() => {
            work('snapshot');
            void snapshot()
              .catch(failed)
              .finally(() => work(undefined));
          }}
        >
          <ArchiveRestore />
          {working === 'snapshot' ? 'Saving copy…' : 'Back up now'}
        </button>
        <details>
          <summary>
            <RotateCcw />
            Restore backup ({list.length})
          </summary>
          {!list.length ? (
            <p>No recovery copies yet. Use Back up now to create one.</p>
          ) : (
            <div className="st-list">
              {list.map((time) => (
                <button
                  key={time}
                  onClick={() =>
                    copies
                      .read(time)
                      .then(
                        (copy) => review(copy, 'Local copy · ' + new Date(time).toLocaleString(locale)),
                        failed,
                      )
                  }
                >
                  {new Date(time).toLocaleString(locale)}
                </button>
              ))}
            </div>
          )}
        </details>
      </section>
      <section>
        <details>
          <summary>
            <Database />
            Portable SQLite database
          </summary>
          <p>
            Use phone databases only. Desktop databases use a different format. Excludes chat
            history, draft, active timer and profile. A restore keeps local chats and appearance and
            replaces study records. Finish your timer and save your draft first.
          </p>
          <button
            disabled={!!working}
            onClick={async () => {
              work('export');
              try {
                const module = await import('./sqliteBackup');
                const bytes = await module.exportSqlite(data);
                const file = new Blob([new Uint8Array(bytes)], {
                  type: 'application/octet-stream',
                });
                if (window.PhoneFiles?.exportSqlite)
                  window.PhoneFiles.exportSqlite((await dataUrl(file)).split(',')[1]);
                else {
                  const link = document.createElement('a');
                  link.href = URL.createObjectURL(file);
                  link.download = 'StudyFlow-phone.sqlite';
                  link.click();
                  report('Database download started.');
                  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
                }
              } catch {
                report('Could not export the phone database.');
              } finally {
                work(undefined);
              }
            }}
          >
            <Download />
            {working === 'export' ? 'Preparing database…' : 'Export SQLite Database'}
          </button>
          <label className="st-upload">
            <Upload />
            {working === 'import' ? 'Reading database…' : 'Import SQLite Database'}
            <input
              type="file"
              accept=".sqlite,.db"
              disabled={!!working || !!data.timer || !!data.draft}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  work('import');
                  report('');
                  review(undefined, '');
                  if (file.size > 128 * 1024 * 1024) throw Error();
                  review(
                    await (await import('./sqliteBackup')).readSqlite(file, data),
                    'Phone database (SQLite)',
                  );
                } catch {
                  report('Select a valid StudyFlow phone SQLite file up to 128 MiB.');
                } finally {
                  work(undefined);
                }
              }}
            />
          </label>
        </details>
        <details className="st-reset">
          <summary>
            <ListChecks />
            Reset data
          </summary>
          <p>
            Study data includes focus, goals, notes, exams, flashcards and practice. Calendar
            includes Planner events. Tasks includes scheduled and unscheduled tasks. Study data also
            removes any running timer and note draft. Subjects will be unlinked from retained
            records.
          </p>
          <label className="row">
            <input
              type="checkbox"
              checked={selected.length === categories.length}
              onChange={(e) => select(e.target.checked ? categories : [])}
            />
            Select all categories
          </label>
          {categories.map((c) => (
            <label key={c} className="row">
              <input
                type="checkbox"
                checked={selected.includes(c)}
                onChange={(e) =>
                  select(e.target.checked ? [...selected, c] : selected.filter((k) => k !== c))
                }
              />
              {c} ({counts[c]})
            </label>
          ))}
          <button onClick={() => select([])} disabled={clearing || !!working || !selected.length}>
            Clear selection
          </button>
          <button
            className="danger"
            disabled={clearing || !!working || !selected.length}
            onClick={clear}
          >
            Delete selected data
          </button>
        </details>
      </section>
    </>
  );
}
