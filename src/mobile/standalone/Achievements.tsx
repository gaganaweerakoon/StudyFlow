import { ProgressPanel } from '../../companion/ProgressPanel';
import { phoneStats, streakCount } from '../../companion/progress';
import { today } from './model';
import { useId, useEffect, useState, type CSSProperties } from 'react';
import {
  Award,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  LockKeyhole,
  Pin,
  Target,
  Timer,
  Trophy,
} from 'lucide-react';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Progress } from '../../components/ui/progress';
import { Segments } from './WorkspaceUI';
import { titles, usePhone } from './shared';
import { collection, groups, type Group, type Medal } from './medals';

function Summit({ earned }: { earned: number }) {
  const id = useId();
  return (
    <svg
      className="an-art"
      viewBox="0 0 216 116"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="var(--an-sky)" />
          <stop offset=".84" stopColor="var(--an-horizon)" />
        </linearGradient>
        <linearGradient id={id + 'gold'}>
          <stop stopColor="#ffa634" />
          <stop offset=".34" stopColor="#fff4a0" />
          <stop offset=".8" stopColor="#ffc148" />
          <stop offset="1" stopColor="#ed7629" />
        </linearGradient>
      </defs>
      <rect width="216" height="116" fill={'url(#' + id + ')'} />
      <circle cx="144" cy="57" r="46" fill="#ffefbf" opacity=".21" />
      <circle cx="144" cy="57" r="34" fill="#fff0c9" opacity=".42" />
      <path fill="#9487cc" d="M0 82 45 69 82 81 109 70 148 85 190 62 216 52V116H0Z" />
      <path fill="#7568ba" d="M0 93 60 76 103 95 124 83 149 86 172 77 184 80 216 65V116H0Z" />
      <path fill="#464483" d="M0 110 80 94 113 103 195 88 216 78V116H0Z" />
      <path fill="#38336c" d="M63 116 87 105 104 90 179 90 190 103 216 110V116Z" />
      <path fill="#6256a7" d="M104 90 128 93 118 106 100 116H63L87 105Z" />
      <ellipse fill="#a9a0ee" cx="143" cy="90" rx="39" ry="5" />
      <g strokeLinejoin="round" strokeLinecap="round">
        <path
          d="M123 33H108Q109 55 132 56M165 33H180Q179 55 156 56"
          fill="none"
          stroke="#de7029"
          strokeWidth="5"
        />
        <path
          d="M123 32H108Q109 54 132 55M165 32H180Q179 54 156 55"
          fill="none"
          stroke="#ffdc70"
          strokeWidth="4"
        />
        <path
          d="M140 60h8v9q0 6 9 8v4h-26v-4q9-2 9-8Z"
          fill={'url(#' + id + 'gold)'}
          stroke="#ee8a31"
        />
        <path d="M121 29h46q-2 35-23 35t-23-35Z" fill={'url(#' + id + 'gold)'} stroke="#f09631" />
        <path d="M126 33q1 14 7 19" fill="none" stroke="#fff9c7" strokeWidth="3" />
        <rect x="118" y="24" width="52" height="6" rx="3" fill="#ffdb69" stroke="#fff4b9" />
        <path
          d="m144 34 3.5 7 8 1-6 5.5 1.4 8-6.9-4-7 4 1.5-8-6-5.5 8-1Z"
          fill="#e28323"
          stroke="#fff3a6"
        />
        <rect x="126" y="79" width="36" height="11" rx="2" fill="#55418d" />
        <rect x="134" y="81" width="20" height="6" rx="1" fill="#ffc257" />
        <path d="M124 90h40" stroke="#322457" strokeWidth="4" />
      </g>
      {[
        [95, 26, 5],
        [191, 41, 4],
        [175, 15, 5],
        [103, 64, 3],
        [79, 49, 3],
        [203, 20, 3],
        [119, 13, 3],
        [182, 64, 3],
        [145, 10, 3],
        [92, 12, 2],
        [201, 51, 2],
      ].map(([x, y, r], i) => (
        <path
          key={x}
          fill="#fffbdc"
          opacity={i < earned ? 1 : 0.28}
          transform={'translate(' + x + ' ' + y + ') scale(' + r + ')'}
          d="M0-1 .24-.24 1 0 .24.24 0 1-.24.24-1 0-.24-.24Z"
        />
      ))}
    </svg>
  );
}

function MedalArt({ medal, earned }: { medal: Medal; earned: boolean }) {
  const url = import.meta.env.BASE_URL + 'achievements/medal_' + medal.artwork;
  return (
    <span className="ac-art" aria-hidden="true">
      <img src={url + '_64.webp'} srcSet={url + '_128.webp 2x'} width={52} height={52} alt="" />
      {earned ? <Check /> : <LockKeyhole />}
    </span>
  );
}

const icons = { 'Focus & habits': Timer, 'Study tools': BookOpen, 'Goals & practice': Target };
function MedalGroup({ name, items, filtered }: { name: Group; items: Medal[]; filtered: boolean }) {
  const { data, save, go } = usePhone();
  const [open, set] = useState(true);
  const Icon = icons[name];
  const done = items.filter((b) => b.count >= b.target).length;
  return (
    <Card className="ac-group" data-category={name}>
      <h2>
        <Button variant="ghost" aria-expanded={open} onClick={() => set(!open)}>
          <Icon />
          {name}
          <span>{filtered ? items.length : done + ' / ' + items.length}</span>
          <ChevronDown />
        </Button>
      </h2>
      {open &&
        items.map((b) => {
          const earned = b.count >= b.target;
          const pinned = data.pinnedBadge === b.title;
          const content = (
            <>
              <MedalArt medal={b} earned={earned} />
              <span className="ac-text">
                <strong>{b.title}</strong>
                <small>{b.requirement}</small>
                {!earned && (
                  <span className="ac-meter">
                    <span className="ac-track">
                      <span style={{ width: (100 * b.count) / b.target + '%' }} />
                    </span>
                    {b.count}/{b.target}
                  </span>
                )}
              </span>
            </>
          );
          if (!earned)
            return (
              <button
                type="button"
                key={b.title}
                className="ac-row ac-go"
                data-earned="false"
                aria-label={
                  'Open ' +
                  titles[b.page] +
                  ' for ' +
                  b.title +
                  '. ' +
                  b.requirement +
                  ', ' +
                  b.count +
                  ' of ' +
                  b.target
                }
                onClick={() => go(b.page)}
              >
                {content}
                <ChevronRight />
              </button>
            );
          return (
            <div key={b.title} data-award={b.title} className="ac-row" data-earned="true" data-pinned={pinned}>
              {content}
              <Button
                variant="ghost"
                className="ac-pin"
                aria-pressed={pinned}
                aria-label={(pinned ? 'Unpin ' : 'Pin to Home: ') + b.title}
                onClick={() => save({ pinnedBadge: pinned ? '' : b.title })}
              >
                <Pin fill={pinned ? 'currentColor' : 'none'} />
              </Button>
            </div>
          );
        })}
    </Card>
  );
}

export function Achievements() {
  const { data, go, save, entry } = usePhone();
  useEffect(() => {
    if (!entry.id) return;
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-award]')).find(r=>r.dataset.award===entry.id);
    row?.scrollIntoView({block:'center'});
  }, [entry.id]);
  const { badges, earned, locked, next } = collection(data);
  const [filter, set] = useState(0);
  const values = ['All ' + badges.length, 'Earned ' + earned.length, 'Locked ' + locked.length];
  const visible = [badges, earned, locked][filter];
  const stats=phoneStats(data);
  const progress = (100 * earned.length) / badges.length;
  return (
    <div className="ac-page">
      {data.progress&&<ProgressPanel xp={stats.xp} pending={stats.pending} source="Windows"
        streak={streakCount(stats.days,today())} awards={data.progress.pcAwards}
        pins={data.pcPins??[]} onPin={pcPins=>save({pcPins})}/>}
      <Card className="ac-summary">
        <div className="an-cover">
          <Summit earned={earned.length} />
          <span className="sf-kicker">
            <Award />
            Medals earned
          </span>
          <strong>
            {earned.length}
            <span> / {badges.length}</span>
          </strong>
          <div className="ac-total" style={{ '--steps': badges.length } as CSSProperties}>
            <Progress aria-label="Medals earned" value={progress} />
            {Math.round(progress)}%
          </div>
        </div>
        {next ? (
          <Button variant="ghost" className="ac-next" onClick={() => go(next.page)}>
            <span>
              <Target />
            </span>
            <span>
              <strong>Next up · {next.title}</strong>
              <small>{next.requirement}</small>
            </span>
            <b>
              {next.count}/{next.target}
            </b>
            <ChevronRight />
          </Button>
        ) : (
          <div className="ac-complete">
            <Trophy />
            All medals earned
          </div>
        )}
      </Card>
      <Segments
        label="Achievements"
        values={values}
        value={values[filter]}
        change={(v) => set(values.indexOf(v))}
      />
      {visible.length > 0 ? (
        <>
          <div className="ac-caption" role="status">
            {data.pinnedBadge && !earned.some((b) => b.title === data.pinnedBadge) ? (
              <>
                <Pin />
                Pinned to Home · {data.pinnedBadge}
                <Button variant="ghost" onClick={() => save({ pinnedBadge: '' })}>
                  Unpin
                </Button>
              </>
            ) : filter === 2 ? (
              <>
                <LockKeyhole />
                Tap a medal to open its study activity.
              </>
            ) : data.pinnedBadge ? (
              <>
                <Pin fill="currentColor" />
                Pinned to Home · {data.pinnedBadge}
              </>
            ) : (
              <>
                <Pin />
                Pin an earned medal to Home.
              </>
            )}
          </div>
          {groups.map((name) => {
            const items = visible.filter((b) => b.group === name);
            return (
              items.length > 0 && (
                <MedalGroup key={name + filter} name={name} items={items} filtered={filter !== 0} />
              )
            );
          })}
        </>
      ) : (
        <Card className="ac-empty">
          {next ? (
            <>
              <Award />
              <h2>Ready for your first medal?</h2>
              <small>
                {next.requirement} to earn “{next.title}”.
              </small>
              <Button className="primary" onClick={() => go(next.page)}>
                Open {titles[next.page]}
              </Button>
            </>
          ) : (
            <>
              <CircleCheck />
              <h2>Collection complete</h2>
              <small>You’ve unlocked every medal.</small>
              <Button onClick={() => set(1)}>View earned medals</Button>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
