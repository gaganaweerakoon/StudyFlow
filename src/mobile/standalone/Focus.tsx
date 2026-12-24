import { LibraryRow, Metrics, Segments } from './WorkspaceUI';
import { Timer } from 'lucide-react';
import { Card } from '../../components/ui/card';
import { Progress } from '../../components/ui/progress';
import { timeLabel } from './TaskItem';
import { useState } from 'react';
import { put, today } from './model';
import { Search, usePhone, Editor, SubjectSelect, SubjectName, List, Empty } from './shared';
export { Focus } from './FocusTimer';
function duration(ms: number) {
  return ms < 60000 ? Math.floor(ms / 1000) + 's' : timeLabel(Math.floor(ms / 60000));
}
export function History() {
  const { data, go } = usePhone();
  const [query, search] = useState('');
  const logs = data.logs
    .filter((l) => l.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <>
      <Metrics
        values={[
          ['Sessions', logs.length],
          ['Focused', duration(logs.reduce((n, l) => n + l.ms, 0))],
          ['Days', new Set(logs.map((l) => l.date)).size],
        ]}
      />
      {data.logs.length > 0 && <Search value={query} set={search} />}
      <List
        items={logs}
        empty={query ? 'No matching sessions.' : 'Finish a focus session to see it here.'}
        render={(l) => (
          <LibraryRow
            icon={Timer}
            key={l.id}
            title={l.title}
            aside={<span className="ws-count">{duration(l.ms)}</span>}
            onClick={() => go('Record', l.id)}
          >
            <small>{l.date}</small>
            <SubjectName value={l.subject} />
          </LibraryRow>
        )}
      />
    </>
  );
}
export function RecordEditor() {
  const { entry, data, save } = usePhone();
  const [l, set] = useState(() => data.logs.find((x) => x.id === entry.id)!);
  return (
    <Editor
      submit={() => save({ logs: put(data.logs, l) })}
      remove={() => save({ logs: data.logs.filter((x) => x.id !== l.id) })}
    >
      <label>
        Session name
        <input required value={l.title} onChange={(e) => set({ ...l, title: e.target.value })} />
      </label>
      <label>
        Date
        <input
          type="date"
          required
          max={today()}
          value={l.date}
          onChange={(e) => set({ ...l, date: e.target.value })}
        />
      </label>
      <label>
        Focused seconds
        <input
          type="number"
          required
          min={1}
          value={Math.floor(l.ms / 1000) || ''}
          onChange={(e) => set({ ...l, ms: +e.target.value * 1000 })}
        />
      </label>
      <label>
        Focus rating (0–5)
        <input
          type="number"
          min={0}
          max={5}
          value={l.rating}
          onChange={(e) => set({ ...l, rating: +e.target.value })}
        />
      </label>
      <SubjectSelect value={l.subject} onChange={(subject) => set({ ...l, subject })} />
    </Editor>
  );
}
export function Achievements() {
  const { data: d, save } = usePhone();
  const [earnedOnly, filter] = useState(false);
  const badges: [string, number, number, string][] = [
    ['First session', d.logs.length, 1, 'deep_focus_craft_t1'],
    ['Five study days', new Set(d.logs.map((l) => l.date)).size, 5, 'sustainable_rhythm_t1'],
    [
      'One hour focused',
      Math.floor(d.logs.reduce((n, l) => n + l.ms, 0) / 60000),
      60,
      'deep_focus_craft_t2',
    ],
    ['Ten tasks done', d.tasks.filter((t) => t.done).length, 10, 'meaningful_delivery_t1'],
    [
      'Twenty reviews',
      Object.values(d.reviews).reduce((n, x) => n + x, 0),
      20,
      'personal_calibration_t1',
    ],
    ['First practice test', d.attempts.length, 1, 'personal_calibration_t2'],
    [
      'Syllabus explorer',
      d.subjects.flatMap((s) => s.topics).filter((t) => t.done).length,
      10,
      'long_horizon_t1',
    ],
    ['Note keeper', d.notes.length, 10, 'long_horizon_t2'],
    ['Deck builder', d.cards.length, 20, 'planning_accuracy_t1'],
    [
      'Goal finisher',
      d.goals.filter((g) => g.milestones.length && g.milestones.every((m) => m.done)).length,
      1,
      'meaningful_delivery_t2',
    ],
    [
      'Exam ready',
      d.attempts.filter((t) => t.questions.length === t.score).length,
      3,
      'planning_accuracy_t2',
    ],
  ];
  const earned = badges.filter(([, count, goal]) => count >= goal);
  const visible = earnedOnly ? earned : badges;
  return (
    <>
      <Segments
        label="Achievements"
        values={['Collection', 'Earned · ' + earned.length]}
        value={earnedOnly ? 'Earned · ' + earned.length : 'Collection'}
        change={(v) => filter(v !== 'Collection')}
      />
      {visible.length === 0 ? (
        <Empty>No medals earned yet.</Empty>
      ) : (
        <div className="medal-grid">
          {visible.map(([title, count, goal, art]) => {
            const achieved = count >= goal;
            const pinned = d.pinnedBadge === title;
            const artwork = import.meta.env.BASE_URL + 'achievements/medal_' + art;
            return (
              <Card key={title} className="medal-card" data-earned={achieved}>
                <img
                  src={artwork + '_64.webp'}
                  srcSet={artwork + '_128.webp 2x'}
                  alt=""
                  width={64}
                  height={64}
                  loading="lazy"
                  decoding="async"
                />
                <h2>{title}</h2>
                <Progress
                  value={(100 * Math.min(count, goal)) / goal}
                  aria-label={title + ' progress'}
                />
                <small>{achieved ? 'Earned' : count + ' / ' + goal}</small>
                {achieved && (
                  <button
                    aria-label={(pinned ? 'Unpin ' : 'Pin to Home: ') + title}
                    onClick={() => save({ pinnedBadge: pinned ? '' : title })}
                  >
                    {pinned ? 'Unpin' : 'Pin to Home'}
                  </button>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
