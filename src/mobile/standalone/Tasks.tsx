import { useDateLocale } from './dateLocale';
import { isPlannerBlock } from './model';
import { Picker } from './Picker';
import { useId, useMemo, useState } from 'react';
import {
  CalendarDays,
  CalendarClock,
  CalendarOff,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ClockAlert,
  ListFilter,
  Search,
  X,
} from 'lucide-react';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui/tabs';
import { usePhone } from './shared';
import { pretty, today, type Task } from './model';
import { TaskItem } from './TaskItem';

const groups = [
  ['today', 'Today', CalendarDays],
  ['late', 'Overdue', ClockAlert],
  ['upcoming', 'Upcoming', CalendarClock],
  ['undated', 'No date', CalendarOff],
  ['done', 'Completed', CheckCheck],
] as const;
type Group = (typeof groups)[number][0];
const views = ['Open', 'Done', 'All'] as const;
const batch = 8;

function TaskGroup({
  group,
  rows,
  day,
  filtered,
  only,
}: {
  group: (typeof groups)[number];
  rows: Task[];
  day: string;
  filtered: boolean;
  only: boolean;
}) {
  const locale = useDateLocale();
  const [kind, title, Icon] = group;
  const overdue = kind === 'late';
  const [expanded, toggle] = useState(!overdue || filtered || only);
  const [limit, setLimit] = useState(batch);
  const id = useId();
  const shown = overdue ? rows : rows.slice(0, limit);
  return (
    <Card className="task-group" data-group={kind}>
      <h2>
        <Button
          variant="ghost"
          className="task-toggle"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => toggle(!expanded)}
        >
          <Icon />
          {title}
          <span className="task-count">{rows.length}</span>
          <span className="task-day">{kind === 'today' && pretty(day, locale)}</span>
          <ChevronDown className="task-chevron" />
        </Button>
      </h2>
      <div
        id={id}
        hidden={!expanded}
        className={overdue ? 'sf-scroll' : ''}
        role="region"
        aria-label={title}
        tabIndex={overdue ? 0 : undefined}
      >
        {expanded &&
          shown.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              mode={kind === 'today' ? 'today' : 'list'}
            />
          ))}
        {rows.length > shown.length && (
          <Button
            variant="ghost"
            className="sf-link task-more"
            onClick={() => setLimit((n) => n + batch)}
          >
            Show more ({rows.length - shown.length})<ChevronDown />
          </Button>
        )}
      </div>
    </Card>
  );
}

export function Tasks() {
  const { data } = usePhone();
  const [view, setView] = useState('Open');
  const [query, search] = useState('');
  const [subject, choose] = useState('');
  const term = query.trim().toLowerCase();
  const day = today();
  const buckets = useMemo(() => {
    const result: Record<Group, Task[]> = {
      today: [],
      late: [],
      upcoming: [],
      undated: [],
      done: [],
    };
    for (const t of data.tasks) {
      if (isPlannerBlock(t)) continue;
      if (subject && t.subject !== subject) continue;
      if (term && !t.title.toLowerCase().includes(term)) continue;
      const kind = t.done
        ? 'done'
        : !t.date
          ? 'undated'
          : t.date === day
            ? 'today'
            : t.date < day
              ? 'late'
              : 'upcoming';
      result[kind].push(t);
    }
    for (const [key, items] of Object.entries(result)) {
      const order = key === 'late' || key === 'done' ? -1 : 1;
      items.sort(
        (a, b) =>
          order * a.date.localeCompare(b.date) ||
          (a.time || '24').localeCompare(b.time || '24'),
      );
    }
    return result;
  }, [data.tasks, day, term, subject]);
  const done = buckets.done.length;
  const open =
    buckets.today.length +
    buckets.late.length +
    buckets.upcoming.length +
    buckets.undated.length;
  const counts = { Open: open, Done: done, All: open + done };
  const visible = groups.filter(
    ([kind]) =>
      buckets[kind].length &&
      (view === 'All' || (kind === 'done') === (view === 'Done')),
  );
  const filtered = !!(term || subject);
  const selected = data.subjects.find((s) => s.id === subject);
  return (
    <div className="sf task-page">
      <div className="task-controls">
        <div className="task-query">
          <Search aria-hidden />
          <input
            type="search"
            aria-label="Search tasks"
            placeholder="Search tasks"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => search('')}>
              <X />
            </button>
          )}
        </div>
        <div className="task-filter">
          <Picker
            icon={selected ? <i style={{ background: selected.color }} /> : <ListFilter aria-hidden />}
            aria-label="Filter subjects"
            value={subject}
            onValueChange={picked=> choose(picked)}
          >
            <option value="">All subjects</option>
            {data.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </Picker>
        </div>
      </div>
      <Tabs value={view} onValueChange={setView}>
        <TabsList aria-label="Task status">
          {views.map((v) => (
            <TabsTrigger key={v} value={v}>
              {v}
              <span>{counts[v]}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {views.map((v) => (
          <TabsContent key={v} value={v}>
            {v === view &&
              (visible.length ? (
                visible.map((group) => (
                  <TaskGroup
                    key={JSON.stringify([group[0], term, subject, day])}
                    group={group}
                    rows={buckets[group[0]]}
                    day={day}
                    filtered={filtered}
                    only={visible.length === 1}
                  />
                ))
              ) : (
                <Card className="task-empty">
                  {filtered ? <Search /> : <CheckCircle2 />}
                  <h2>
                    {filtered
                      ? 'No matching tasks'
                      : view === 'Done'
                        ? 'No completed tasks yet'
                        : done
                          ? 'All caught up'
                          : 'No tasks yet'}
                  </h2>
                  {filtered && (
                    <Button
                      variant="ghost"
                      className="sf-link"
                      onClick={() => {
                        choose('');
                        search('');
                      }}
                    >
                      Clear filters
                    </Button>
                  )}
                </Card>
              ))}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
