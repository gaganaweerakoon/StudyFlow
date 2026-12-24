import {displayClock,type Mirror} from '../../companion/sharedFocus';
import { useState, type CSSProperties } from 'react';
import { Award, History as HistoryIcon, Pause, Play, Coffee, Timer, SlidersHorizontal, Target } from 'lucide-react';
import { takeHandoff, freshTask, clock, elapsed, change, finish, put, today, shift, pretty, duration } from './model';
import { usePhone, Link, Editor, SubjectSelect, SubjectName, List, Empty } from './shared';
function FocusDial({ value, status, fraction = 1, end }: { value: string; status: string; fraction?: number; end?: string }) {
  const dial = { '--focus-angle': fraction * 360 + 'deg' } as CSSProperties;
  return (
    <div className="focus-clock" style={dial}>
      <div className="focus-clock-face">
        <small><Timer size={15} />{status}</small>
        <span className="digits" aria-label={status + ': ' + value}>{value}</span>
        <small aria-hidden={!end}>{end && <>Ends at <strong>{end}</strong></>}</small>
      </div>
    </div>
  );
}
function SharedTimer({timer}:{timer:Mirror}){
  const {exchange,now}=usePhone();
  const [rating,rate]=useState(3);
  const {elapsed,remaining,display}=displayClock(timer,now);
  const rest=timer.phase==='break';
  const status=timer.pending?'Ready to save':!timer.running?'Paused':rest?'Break remaining':
    timer.stopwatch?'Elapsed':remaining<0?'Overtime':'Time remaining';
  const send=exchange.controlFocus;
  return <section className="center focus-card">
    <small>{timer.disconnected?'Disconnected from':'Shared with'} {exchange.peer}</small>
    <FocusDial value={clock(display)} status={status}
      fraction={timer.stopwatch?1:Math.min(1,Math.max(0,remaining/Math.max(1,timer.total*1000)))}/>
    <h2>{timer.title||'Focus'}</h2>
    <SubjectName value={timer.subject}/>
    <small>{clock(elapsed)} focused</small>
    {timer.disconnected?<><p>Showing the last Windows timer. Reconnect to control it.</p>
      <button onClick={exchange.standalone}>Use a separate offline timer</button></>:<>
    {!timer.pending&&<>
      <button className="primary" disabled={exchange.controlling}
        onClick={()=>send({action:timer.running?'pause':'resume'})}>
        {timer.running?<><Pause size={18}/>Pause</>:<><Play size={18}/>Resume</>}
      </button>
      <button disabled={exchange.controlling} onClick={()=>send({action:rest?'end_break':'take_break'})}>
        <Coffee size={18}/>{rest?'End break':'Take a break'}
      </button>
    </>}
    {timer.canFinish&&<>
      <label>Focus rating
        <select value={rating} onChange={e=>rate(Number(e.target.value))}>
          {[1,2,3,4,5].map(n=><option key={n} value={n}>{n} / 5</option>)}
        </select>
      </label>
      <button disabled={exchange.controlling} onClick={()=>send({action:'finish',rating})}>Finish &amp; save</button>
    </>}
    {!timer.pending&&<button className="plain danger" disabled={exchange.controlling} onClick={()=>{
      if(confirm('Discard this session on both devices?'))send({action:'reset'});
    }}>Discard session</button>}</>}
  </section>;
}
export function Focus() {
  const { data, now, save, commit, start, go, exchange } = usePhone();
  const [task, set] = useState(() => ({...freshTask('Focus'),minutes:data.preferences?.quickMinutes??25}));
  const [complete, mark] = useState(false);
  const t = data.timer;
  const rest = t?.mode === 'break';
  const ms = t ? elapsed(t, now) : 0;
  const left = t ? (rest ? data.breakMinutes * 60000 - (now - t.since) : t.target - ms) : 0;
  const day = today();
  const focused = data.logs.filter((session) => session.date === day).reduce((sum, session) => sum + session.ms, 0);
  const planned = data.tasks.filter((item) => item.date === day && item.time).reduce((sum, item) => sum + item.minutes * 60000, 0);
  const fraction = t ? Math.min(1, Math.max(0, left / Math.max(1, rest ? data.breakMinutes * 60000 : t.target))) : 1;
  const status = rest ? 'Break remaining' : t?.mode === 'paused' ? 'Paused' : left < 0 ? 'Overtime' : 'Time remaining';
  const end = t?.mode === 'paused' || left <= 0 ? '' : new Date(now + left).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return (
    <>
      {exchange.notice&&<p role="status">{exchange.notice}</p>}
      {!exchange.focus&&!t&&data.logs.filter(l=>l.handoff?.to==='android'&&!data.lanClaims?.includes(l.id)&&!data.logs.some(row=>row.id==='handoff:'+l.id)).map(l=><button key={l.id} onClick={()=>void commit(data,takeHandoff(data,l.id,Date.now()))}>Continue from Windows · {l.title} · {clock(l.handoff!.remainingMs)}</button>)}
      <button type="button" className="focus-settings"  onClick={() => go('Settings')}><SlidersHorizontal size={17} /> Timer settings</button>
      {!t&&exchange.focus?.active?<SharedTimer timer={exchange.focus}/>:t ? (
        <section className="center focus-card">
          <FocusDial value={clock(left)} status={status} fraction={fraction} end={end} />
          <h2>{t.title}</h2>
          <SubjectName value={t.subject} />
          <small>
            {clock(ms)} focused · {t.target / 60000} min target
          </small>
          <button
            className="primary"
            onClick={() =>
              save({ timer: change(t, t.mode === 'focus' ? 'paused' : 'focus', Date.now()) })
            }
          >
            {t.mode === 'focus' ? (
              <>
                <Pause />
                Pause
              </>
            ) : (
              <>
                <Play />
                {rest ? 'End break' : 'Resume'}
              </>
            )}
          </button>
          {!rest && (
            <button onClick={() => save({ timer: change(t, 'break', Date.now()) })}>
              <Coffee size={19} />
              Take {data.breakMinutes} min break
            </button>
          )}
          {t.task && (
            <label className="row">
              <input type="checkbox" checked={complete} onChange={(e) => mark(e.target.checked)} />
              Complete linked task
            </label>
          )}
          <button
            disabled={ms < 1000}
            onClick={() => {
              save(finish(data, t.id, Date.now(), complete));
              mark(false);
            }}
          >
            Finish & save
          </button>
          {data.lan && !rest && left>0 && <button disabled={ms<1000} onClick={()=>{
            if(confirm('Save elapsed time here and offer the remaining interval in Windows Settings → Data & Backup?'))void commit(data,finish(data,t.id,Date.now(),false,true));
          }}>Finish here and hand off to Windows</button>}
          <button
            className="plain danger"
            onClick={() => {
              if (confirm('Discard the current session without saving time?')) {
                save({ timer: null });
                mark(false);
              }
            }}
          >
            Discard session
          </button>
        </section>
      ) : (
        <form className="focus-setup"
          onSubmit={(e) => {
            e.preventDefault();
            start(task, true);
          }}
        >
          <section className="center focus-card">
            <FocusDial value={clock(task.minutes * 60000)} status="Time remaining" />
            <h2>{task.title === 'Focus' ? 'General focus' : task.title || 'General focus'}</h2>
            <div className="focus-presets" role="group" aria-label="Focus duration presets">
              {[15, 25, 45, 60].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={n + ' minutes'}
                  aria-pressed={n === task.minutes}
                  onClick={() => set({ ...task, minutes: n })}
                >
                  {n}m
                </button>
              ))}
            </div>
            <button className="primary" disabled={exchange.controlling}><Play size={18} />Start focus</button>
          </section>
          <section className="focus-inputs">
          <h2>Session setup</h2>
          <label>
            Session name
            <input
              required
              value={task.title}
              onChange={(e) => set({ ...task, title: e.target.value })}
            />
          </label>
          <SubjectSelect value={task.subject} onChange={(subject) => set({ ...task, subject })} />
          <label>
            Minutes
            <input
              type="number"
              required
              min={1}
              max={600}
              value={task.minutes || ''}
              onChange={(e) => set({ ...task, minutes: +e.target.value })}
            />
          </label>
          </section>
        </form>
      )}
      <section className="focus-target">
        <div className="row">
          <Target size={18} /><h2 className="grow">Daily target</h2>
          <button type="button" onClick={() => go('Analytics')}>Full trends</button>
        </div>
        <small>{duration(focused)} logged today {planned > 0 ? '· ' + duration(planned) + ' planned' : '· No sessions planned'}</small>
        {planned > 0 && <progress aria-label="Focus progress against today's planned time" max={planned} value={Math.min(focused, planned)} />}
      </section>
      <Link
        to="History"
        icon={HistoryIcon}
        hint={
          data.logs.length
            ? data.logs[0].title + ' · ' + duration(data.logs[0].ms)
            : 'View and edit sessions'
        }
      />
      {!t && (
        <>
          <h2>Planned tasks</h2>
          <List
            items={data.tasks.filter((x) => !x.done).sort((a, b) => a.date.localeCompare(b.date))}
            render={(x) => (
              <button key={x.id} onClick={() => start(x)}>
                <Play size={18} />
                {x.title} · {x.minutes} min
              </button>
            )}
          />
        </>
      )}
    </>
  );
}
export function History() {
  const { data, go } = usePhone();
  return (
    <List
      items={data.logs}
      empty="Finish a focus session to see it here."
      render={(l) => (
        <button className="link" key={l.id} onClick={() => go('Record', l.id)}>
          <span className="grow">
            {l.title}
            <small>
              {l.date} · {duration(l.ms)}
            </small>
            <SubjectName value={l.subject} />
          </span>
          Edit
        </button>
      )}
    />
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
export function Analytics() {
  const { data } = usePhone();
  const [end, set] = useState(today),
    [days, span] = useState(7),
    [subject, choose] = useState('');
  const start = shift(end, 1 - days);
  const logs = data.logs.filter(
    (l) => l.date >= start && l.date <= end && (!subject || l.subject === subject),
  );
  const dateList = Array.from({ length: days }, (_, i) => shift(end, -i));
  const bars = dateList.map((day) => {
    const entries = logs.filter((l) => l.date === day);
    return { day, entries, ms: entries.reduce((n, l) => n + l.ms, 0) };
  });
  const activeDays = bars.filter(b => b.ms > 0).length;
  const max = Math.max(1, ...bars.map((b) => b.ms));
  return (
    <>
      <div className="row">
        {[1, 7, 14, 30].map((n) => (
          <button key={n} aria-pressed={days === n} className="grow" onClick={() => span(n)}>
            {n===1?"Day":n+" days"}
          </button>
        ))}
      </div>
      <label>
        Through
        <input
          type="date"
          value={end}
          onChange={(e) => {
            if (e.target.value) set(e.target.value);
          }}
        />
      </label>
      <select value={subject} aria-label="Filter subjects" onChange={(e) => choose(e.target.value)}>
        <option value="">All subjects</option>
        {data.subjects.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
      <section>
        <h2>{duration(logs.reduce((n, l) => n + l.ms, 0))} focused</h2>
        <small>
          {logs.length} {logs.length === 1 ? 'session' : 'sessions'} · {pretty(start)} – {pretty(end)}
        </small>
        {!logs.length ? (
          <Empty>No focus time in this period.</Empty>
        ) : (
          <>
            <p>Daily focus time · tap for sessions</p>
            {bars.map((b) => (
              <details key={b.day}>
                <summary>
                  {pretty(b.day)} · {duration(b.ms)}
                  <progress max={max} value={b.ms} />
                </summary>
                {b.entries.length ? (
                  b.entries.map((l) => (
                    <p key={l.id}>
                      <SubjectName value={l.subject} />
                      {l.title} · {clock(l.ms)}
                    </p>
                  ))
                ) : (
                  <small>No sessions</small>
                )}
              </details>
            ))}
          </>
        )}
      </section>
      <details><summary>Patterns</summary>
        {bars.some(b=>b.ms)?<p>Most focus · {pretty(bars.find(b=>b.ms===max)!.day)} · {duration(max)}</p>:<p>No focused days in this range.</p>}
        <p>{activeDays} active {activeDays === 1 ? 'day' : 'days'} · {duration(logs.reduce((n,l)=>n+l.ms,0)/days)} per day</p>
        <p>Planned · {duration(data.tasks.filter(t=>t.time&&t.date>=start&&t.date<=end&&(!subject||t.subject===subject)).reduce((sum,t)=>sum+t.minutes*60000,0))}</p>
      </details>
      <details><summary>Results</summary>
        {data.attempts.filter(a=>a.date>=start&&a.date<=end&&(!subject||a.subject===subject)).map(a=><p key={a.id}>{a.title} · {a.score}/{a.questions.length}</p>)}
        {data.exams.filter(e=>e.grade&&e.date>=start&&e.date<=end&&(!subject||e.subject===subject)).map(e=><p key={e.id}>{e.title} · {e.grade}</p>)}
        <small>Practice scores and graded exams in the selected period.</small>
      </details>
      <Link to="History" icon={HistoryIcon} />
      <Link to="Achievements" icon={Award} />
    </>
  );
}
export function Achievements() {
  const { data: d,save } = usePhone();
  const [earnedOnly,filter]=useState(false);
  const badges: [string, number, number, string][] = [
    ['First session', d.logs.length, 1, 'deep_focus_craft_t1'],
    ['Five study days', new Set(d.logs.map((l) => l.date)).size, 5, 'sustainable_rhythm_t1'],
    ['One hour focused', Math.floor(d.logs.reduce((n, l) => n + l.ms, 0) / 60000), 60, 'deep_focus_craft_t2'],
    ['Ten tasks done', d.tasks.filter((t) => t.done).length, 10, 'meaningful_delivery_t1'],
    ['Twenty reviews', Object.values(d.reviews).reduce((n, x) => n + x, 0), 20, 'personal_calibration_t1'],
    ['First practice test', d.attempts.length, 1, 'personal_calibration_t2'],
    ['Syllabus explorer', d.subjects.flatMap((s) => s.topics).filter((t) => t.done).length, 10, 'long_horizon_t1'],
    ['Note keeper', d.notes.length, 10, 'long_horizon_t2'],
    ['Deck builder', d.cards.length, 20, 'planning_accuracy_t1'],
    ['Goal finisher', d.goals.filter((g) => g.milestones.length && g.milestones.every((m) => m.done)).length, 1, 'meaningful_delivery_t2'],
    ['Exam ready', d.attempts.filter((t) => t.questions.length === t.score).length, 3, 'planning_accuracy_t2'],
  ];
  const earned = badges.filter(([, count, goal]) => count >= goal);
  const visible = earnedOnly ? earned : badges;
  return (
    <>
      <div className="row">
        <button aria-pressed={!earnedOnly} onClick={() => filter(false)}>Collection</button>
        <button aria-pressed={earnedOnly} onClick={() => filter(true)}>Earned · {earned.length}</button>
      </div>
      {visible.length === 0 ? <Empty>No medals earned yet.</Empty> :
        <div className="medal-grid">
          {visible.map(([title, count, goal, art]) => {
            const achieved = count >= goal;
            const pinned = d.pinnedBadge === title;
            const artwork = import.meta.env.BASE_URL + 'achievements/medal_' + art;
            return (
              <section key={title} className="medal-card" data-earned={achieved}>
                <img src={artwork + '_64.webp'} srcSet={artwork + '_128.webp 2x'}
                  alt="" width={64} height={64} loading="lazy" decoding="async" />
                <h2>{title}</h2>
                <progress value={Math.min(count, goal)} max={goal} aria-label={title + ' progress'} />
                <small>{achieved ? 'Earned' : count + ' / ' + goal}</small>
                {achieved && <button aria-label={(pinned ? 'Unpin ' : 'Pin to Home: ') + title}
                  onClick={() => save({ pinnedBadge: pinned ? '' : title })}>{pinned ? 'Unpin' : 'Pin to Home'}</button>}
              </section>
            );
          })}
        </div>}
    </>
  );
}
