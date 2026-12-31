import { Badge } from '../ui/badge';
import { ProgressPanel } from '../../../../src/companion/ProgressPanel';
import { progressRecords, streakCount } from '../../../../src/companion/progress';
import { localDay } from '../../domain/dateTime';
import { Button } from '../ui/button';
import { Finder, ChoiceSelect } from '../work/Controls';
import { Filter, Timer, SearchX } from 'lucide-react';
import { CustomizePip } from '../../assistant/portrait/ProfileEditor';
import { readProfile } from '../../assistant/portrait/profile';
import { Award as MedalIcon, Trophy, Sparkles, Gift } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Pin, Volume2, VolumeX, X } from 'lucide-react';
import { hasOverlaySession } from '../../utils/focusOverlay';
import { useApp } from '../../context/AppContext';
import { PetFace } from '../../assistant/AssistantChat';
import { useAssistant } from '../../assistant/AssistantContext';
import { useUpdate } from '../../updater/UpdateContext';
import { awards, families, label, slot, type Award } from '../../achievements/catalogue';
import { Artwork } from '../../achievements/Artwork';
import type { Cabinet } from '../../achievements/useCabinet';
import { bronzeDestination } from './notificationDestination';
import './achievementGallery.css';
import '../../../../src/companion/ProgressPanel.css';

export function useAchievementGallery() {
  const { cabinet, demo, desktopSession, setRoute } = useApp();
  if (!cabinet || demo || desktopSession?.session.signal.aborted) return;
  return { cabinet, destination: bronzeDestination(cabinet.earned.get('medal.deep_focus_craft.t1'), setRoute) };
}
function progress(c: Cabinet, a: Award) {
  const value = c.values[a.family];
  return (
    value.count +
    ' / ' +
    a.target +
    ' ' +
    a.unit +
    (a.months ? ' · ' + value.months + ' / ' + a.months + ' months' : '')
  );
}
function Detail({ c, a }: { c: Cabinet; a: Award }) {
  const ref = useRef<HTMLDialogElement>(null);
  const grant = c.earned.get(a.reward);
  const pins = c.display.pins,
    pinned = pins.includes(a.reward);
  const zone = useApp().preferences.calendarZone;
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="ac-detail ac" onCancel={() => c.select(undefined)} aria-labelledby="award-name">
      <button className="ac-close" aria-label="Close details" onClick={() => c.select(undefined)}>
        <X size={18} />
      </button>
      <Artwork id={a.reward} size={154} locked={!grant} />
      <small>{a.tierName}</small>
      <h2 id="award-name">{a.name}</h2>
      <p>
        {grant
          ? 'Earned ' +
            new Date(grant.awarded_at).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: zone }) +
            ' · ' +
            grant.reason_parameters.blocks +
            ' ' +
            a.unit
          : progress(c, a)}
      </p>
      <p>{a.description}</p>
      {grant && <p>Current record · {progress(c, a)}</p>}
      {a.gifts.map((id) => (
        <strong key={id}>
          {grant ? 'Unlocked' : 'Unlocks'} · {label(id)}
        </strong>
      ))}
      {grant && (
        <button
          className="ac-control"
          disabled={!pinned && pins.length >= 3}
          onClick={() => c.customize({ pins: pinned ? pins.filter((p) => p !== a.reward) : [...pins, a.reward] })}
        >
          <Pin size={15} />
          {pinned ? 'Remove from showcase' : pins.length >= 3 ? 'Showcase full' : 'Pin to showcase'}
        </button>
      )}
      <div className="ac-line">
        {awards
          .filter((r) => r.family === a.family)
          .map((r) => (
            <button className="ac-control" key={r.reward} aria-pressed={r === a} onClick={() => c.select(r)}>
              {r.tierName}
            </button>
          ))}
      </div>
    </dialog>
  );
}
function Gear({ c }: { c: Cabinet }) {
  const [preview, setPreview] = useState('');
  const { preferences } = useApp();
  const { equipped } = c.display;
  const outfit = (id: string) => [...equipped.filter((item) => slot(item) !== slot(id)), id];
  const wearing = preview ? outfit(preview) : equipped;
  const rewards = awards.flatMap(award => award.gifts.map(id => ({ award, id })));
  return (
    <div className="ac-gear">
      <section className="ac-box ac-pip">
        <div className="ac-portrait"><PetFace preview={wearing} /></div>
        <h2>{readProfile(preferences.pipProfile).name}</h2>
        <p>{wearing.filter(id=>slot(id)==='title').map(label)[0] ?? 'Choose a title or accessory'}</p>
        {preview && (
          <button className="ac-control" onClick={() => setPreview('')}>
            <X size={14} /> End preview
          </button>
        )}
        <CustomizePip />
      </section>
      <div className="ac-rewards">
        {['Accessories', 'Titles'].map(group => (
          <section key={group}>
            <h2>{group}</h2>
            <div className="ac-grid">
              {rewards.filter(({ id }) => (slot(id) === 'title') === (group === 'Titles')).map(({ award, id }) => {
                const earned = c.gifts.has(id);
                const active = equipped.includes(id);
                const title = slot(id) === 'title';
                return (
                  <section className="ac-box ac-reward" key={id}>
                    <Artwork id={title ? award.reward : id} size={50} locked={!earned} />
                    <div>
                      <h3>{label(id)}</h3>
                      <p>{!earned && award.discovery ? 'Hidden discovery' : award.name + ' · ' + award.tierName}</p>
                      <div className="ac-line">
                        <button className="ac-control" aria-pressed={preview === id}
                          aria-label={'Preview ' + label(id)}
                          onClick={e => {
                            setPreview(preview === id ? '' : id);
                            const portrait=e.currentTarget.closest('.ac-gear')?.querySelector('.ac-pip');
                            if(portrait && portrait.getBoundingClientRect().top<0) portrait.scrollIntoView({block:'start'});
                          }}>
                          {preview === id ? 'Previewing' : 'Preview'}
                        </button>
                        {earned ? (
                          <button className="ac-control" aria-pressed={active} onClick={() => {
                            c.customize({ equipped: active ? equipped.filter(x => x !== id) : outfit(id) });
                            setPreview('');
                          }}>
                            {active ? 'Unequip' : 'Equip'}
                          </button>
                        ) : award.discovery ? <small>Locked</small> : (
                          <button className="ac-requirement" onClick={() => c.select(award)}>
                            How to unlock <ChevronRight size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </section>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export function AchievementGallery() {
  const c = useAchievementGallery()?.cabinet;
  const [query,setQuery] = useState('');
  const [status,setStatus] = useState('all');
  const {setRoute} = useApp();
  const [tab, setTab] = useState('Collection');
  const root = useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    root.current?.closest('main')?.scrollTo(0, 0);
  }, []);
  const { preferences,updatePreferences,xpPoints,companionWorkspace } = useApp();
  if (!c) return null;
  const collection = families.filter(([family,name,unit,,description])=>{
    const tiers=awards.filter(a=>a.family===family);
    const hidden=tiers.some(a=>a.discovery&&!c.earned.has(a.reward));
    const text=hidden?'Hidden discovery':[name,unit,description,...tiers.flatMap(a=>a.gifts.map(label))].join(' ');
    if(!text.toLowerCase().includes(query.trim().toLowerCase()))return false;
    const done=tiers.every(a=>c.earned.has(a.reward));
    if(status==='complete')return done;
    if(status==='progress')return !hidden&&!done&&(c.values[family].count>0||tiers.some(a=>c.earned.has(a.reward)));
    return status!=='locked'||!tiers.some(a=>c.earned.has(a.reward));
  });
  const medals = c.recent.filter((a) => !a.trophy).length;
  const pinned = c.display.pins.map((id) => awards.find((a) => a.reward === id)!);
  const showcase = pinned.length ? pinned : c.recent.slice(0, 3);
  return (
    <section
      ref={root}
      className="ac work ac-page"
      aria-label="Achievements"
      data-motion={preferences.reducedMotion ? 'off' : 'on'}
    >
      <header className="work-header">
        <div>
          <h1>Achievements</h1>
          <div className="ac-totals">
            <span><MedalIcon size={16} aria-hidden/><b>{medals}/29</b> medals</span>
            <span><Trophy size={16} aria-hidden/><b>{c.recent.length - medals}/2</b> trophies</span>
            <span><Gift size={16} aria-hidden/><b>{c.gifts.size}/10</b> rewards</span>
          </div>
        </div>
        <Button variant="outline" aria-pressed={!c.display.muted} onClick={() => c.customize({ muted: !c.display.muted })}>
          {c.display.muted ? <VolumeX size={16} /> : <Volume2 size={16} />} Sound {c.display.muted ? 'off' : 'on'}
        </Button>
      </header>
      {companionWorkspace&&<ProgressPanel xp={xpPoints} source="Phone"
        streak={streakCount(new Set(progressRecords(companionWorkspace).days),localDay())}
        awards={(preferences.phoneMedals??[]).map(title=>({id:title,title}))}
        pins={preferences.phoneBadge?[preferences.phoneBadge]:[]}
        onPin={pins=>updatePreferences({phoneBadge:pins[0]??''})}/>}
      {c.failed && (
        <p role="alert">StudyFlow couldn’t save your progress. Awards will appear after the workspace saves.</p>
      )}
      <nav className="work-scope"><div role="group" aria-label="Collection views">
        {(['Collection', 'Earned', 'Pip & titles'] as const).map(t => {
          const Icon = { Collection: MedalIcon, Earned: Trophy, 'Pip & titles': Sparkles }[t];
          return (
          <Button key={t} variant="ghost" onClick={() => setTab(t)} aria-pressed={tab === t}>
            <Icon size={16} /> {t}
          </Button>
          );
        })}
      </div></nav>
      {tab === 'Collection' && <section className="ac-box ac-line ac-hero">
        <div style={{ flex: '1 1 200px' }}>
          <small>
            {pinned.length ? 'Personal showcase' : showcase.length ? 'Recent unlocks' : 'First milestone'}
          </small>
          <h2>
            {c.display.equipped.filter((id) => slot(id) === 'title').map(label)[0] ??
              (showcase.length ? 'Study milestones' : 'Deep Focus Craft')}
          </h2>
          <p>
            {pinned.length
              ? 'Choose up to three favorites.'
              : showcase.length
                ? 'Select an award to pin it here.'
                : 'Earn bronze with eight qualifying focus blocks of 25–90 minutes each.'}
          </p>
          {showcase.length ? <progress value={medals} max={29} aria-label="Medals earned" /> :
            <div className="ac-line mt-3">
              <Button onClick={()=>setRoute('focus')}><Timer/>Open Focus Timer</Button>
              <Button variant="outline" onClick={()=>c.select(awards.find(a=>a.family==='deep_focus_craft'))}>View criteria</Button>
            </div>}
        </div>
        {showcase.map((a) => (
          <button className="ac-medal" key={a.reward} onClick={() => c.select(a)}>
            <Artwork id={a.reward} size={76} />
            {a.name}
            <small>{a.tierName}</small>
          </button>
        ))}
        {showcase.length ? null : <Artwork id="medal.deep_focus_craft.t1" size={120} />}
      </section>}
      {tab === 'Collection' ? (
        <>
          <div className="ac-filters">
            <span role="status" className="sr-only">{collection.length} matching collections</span>
            <Finder label="Search achievements" placeholder="Search achievements and rewards" value={query} onChange={setQuery}/>
            <ChoiceSelect label="Achievement status" icon={Filter} value={status} onChange={setStatus}>
              <option value="all">All achievements</option><option value="progress">In progress</option>
              <option value="locked">None earned</option><option value="complete">Completed</option>
            </ChoiceSelect>
          </div>
          {!collection.length&&<div className="ac-box ac-none"><SearchX/><h3>No matching achievements</h3>
            <Button variant="outline" onClick={()=>{setQuery('');setStatus('all')}}>Reset filters</Button></div>}
          {collection.length > 0 && (query || status !== 'all') && (
            <Button variant="ghost" size="sm" onClick={() => {setQuery(''); setStatus('all')}}>
              <X aria-hidden/> Clear filters ({collection.length} matching)
            </Button>
          )}
          <div className="ac-grid">
            {collection.map(([family, name]) => {
              const rows = awards.filter((a) => a.family === family);
              const next = rows.find((a) => !c.earned.has(a.reward));
              const current = rows.filter((a) => c.earned.has(a.reward)).at(-1);
              const hidden = next?.discovery;
              const value = c.values[family];
              return (
                <section className="ac-box" key={family}>
                  <div className="ac-line">
                    <h3 style={{ flex: 1 }}>{hidden ? 'Hidden discovery' : name}</h3>
                    {current && <Badge variant="secondary"><Check aria-hidden /> {current.tierName}</Badge>}
                  </div>
                  <div className="ac-shelf">
                    {rows.map((a) => {
                      const earned = c.earned.has(a.reward);
                      return (
                        <button
                          className="ac-medal"
                          key={a.reward}
                          disabled={hidden}
                          onClick={() => c.select(a)}
                          aria-label={
                            hidden
                              ? 'Hidden discovery'
                              : name + ' · ' + a.tierName + (earned ? ' earned' : ' locked')
                          }
                        >
                          <Artwork id={a.reward} size={64} locked={!earned} hidden={hidden} />
                          {a.trophy ? 'Trophy' : a.tierName}
                        </button>
                      );
                    })}
                  </div>
                  {hidden ? (
                    <p>Revealed when you earn it.</p>
                  ) : next ? (
                    <>
                      <progress
                        aria-label={name}
                        value={Math.min(
                          1,
                          value.count / next.target,
                          next.months ? (value.months ?? 0) / next.months : 1,
                        )}
                        max={1}
                      />
                      <button className="ac-next" onClick={() => c.select(next)}>
                        <span>{next.tierName} · {progress(c, next)}</span> <ChevronRight size={14} />
                      </button>
                      {value.hint && <p>{value.hint}</p>}
                    </>
                  ) : (
                    <p>All tiers earned</p>
                  )}
                </section>
              );
            })}
          </div>
          <p>
            Only verified study records count. {c.progress.held} awaiting review · {c.progress.unsupported} missing
            reliable timing or completion data.
          </p>
        </>
      ) : tab === 'Earned' ? (
        <div className="ac-grid">
          {c.recent.length ? (
            c.recent.map((a) => (
              <button className="ac-box ac-line" key={a.reward} onClick={() => c.select(a)}>
                <Artwork id={a.reward} size={64} />
                <span>
                  <strong>{a.name}</strong>
                  <br />
                  {a.tierName} ·{' '}
                  {new Date(c.earned.get(a.reward)!.awarded_at).toLocaleDateString(undefined, {
                    timeZone: preferences.calendarZone,
                  })}
                </span>
              </button>
            ))
          ) : (
            <div className="ac-empty">
              <section className="ac-box">
                <div className="ac-sample" aria-hidden="true">
                  <Artwork id="medal.sustainable_rhythm.t1" size={66} />
                  <Artwork id="medal.deep_focus_craft.t1" size={96} />
                  <Artwork id="medal.planning_accuracy.t1" size={66} />
                </div>
                <h2>Your first medal awaits</h2>
                <p>Try Deep Focus Craft. Earn bronze with eight qualifying focus blocks of 25–90 minutes each.</p>
                <button className="ac-control" onClick={() => setTab('Collection')}>
                  Explore collection <ChevronRight size={16} />
                </button>
              </section>
            </div>
          )}
        </div>
      ) : (
        <Gear c={c} />
      )}
      {c.selected && <Detail c={c} a={c.selected} />}
    </section>
  );
}

function chime() {
  try {
    const audio = new AudioContext(),
      note = audio.createOscillator(),
      gain = audio.createGain();
    note.frequency.value = 660;
    gain.gain.value = 0.025;
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.35);
    note.connect(gain).connect(audio.destination);
    note.onended = () => void audio.close();
    note.start();
    note.stop(audio.currentTime + 0.36);
  } catch {
    /* The visual announcement also works without audio. */
  }
}
export function Celebration() {
  const { cabinet: c, route, setRoute, focusTimer: t, activeModal, commandPaletteOpen, preferences } = useApp();
  const { petOpen } = useAssistant();
  const { whatsNewOpen } = useUpdate();
  const played = useRef('');
  const first = c?.pending[0];
  const visible =
    c &&
    first &&
    !hasOverlaySession(t) &&
    !activeModal &&
    !commandPaletteOpen &&
    !whatsNewOpen &&
    !petOpen &&
    !c.selected &&
    ['dashboard', 'achievements'].includes(route);
  const historical = !!(first && c?.earned.get(first.reward)?.historical);
  useEffect(() => {
    if (visible && !historical && !c.display.muted && played.current !== first.reward) {
      played.current = first.reward;
      chime();
    }
  }, [visible, first, historical, c?.display.muted]);
  if (!visible) return null;
  const group = historical ? c.pending.filter((a) => c.earned.get(a.reward)?.historical) : [first];
  return (
    <aside className="ac ac-box ac-toast" role="status" data-motion={preferences.reducedMotion ? 'off' : 'on'}>
      <div className="ac-line">
        <Artwork id={first.reward} size={58} />
        {!historical && first.gifts.some((id) => id.startsWith('cosmetic.')) && <PetFace />}
        <div style={{ flex: 1 }}>
          <small>{historical ? 'Welcome back' : 'Achievement unlocked'}</small>
          <h3>
            {historical
              ? group.length + (group.length === 1 ? ' award' : ' awards') + ' from your study history'
              : first.name + ' · ' + first.tierName}
          </h3>
        </div>
        <button aria-label="Dismiss award" onClick={() => c.dismiss(group)}>
          <X size={17} />
        </button>
      </div>
      <p>
        {historical
          ? 'Your past study records counted toward your collection.'
          : first.target + ' ' + first.unit + ' completed.'}
      </p>
      {group
        .flatMap((a) => a.gifts)
        .map((id) => (
          <p key={id}>New reward · {label(id)}</p>
        ))}
      <button
        className="ac-control"
        onClick={() => {
          c.dismiss(group);
          setRoute('achievements');
          if (!historical) c.select(first);
        }}
      >
        {historical ? 'View collection' : 'View achievement'}
      </button>
    </aside>
  );
}
