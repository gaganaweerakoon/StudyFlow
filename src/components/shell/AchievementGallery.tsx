import { ProgressPanel } from '../../companion/ProgressPanel';
import { progressRecords, streakCount } from '../../companion/progress';
import { localDay } from '../../domain/dateTime';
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
import '../../companion/ProgressPanel.css';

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
        <p>{wearing.find(id => slot(id) === 'title') ?? 'Choose a title or accessory'}</p>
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
                          onClick={() => setPreview(preview === id ? '' : id)}>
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
  const [tab, setTab] = useState('Collection');
  const root = useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    root.current?.closest('main')?.scrollTo(0, 0);
  }, []);
  const { preferences,updatePreferences,xpPoints,companionWorkspace } = useApp();
  if (!c) return null;
  const medals = c.recent.filter((a) => !a.trophy).length;
  const pinned = c.display.pins.map((id) => awards.find((a) => a.reward === id)!);
  const showcase = pinned.length ? pinned : c.recent.slice(0, 3);
  return (
    <section
      ref={root}
      className="ac"
      aria-label="Achievements"
      data-motion={preferences.reducedMotion ? 'off' : 'on'}
    >
      <header className="ac-line">
        <div style={{ flex: 1 }}>
          <h1>Achievements</h1>
          <div className="ac-totals">
            <span><MedalIcon size={16} aria-hidden/><b>{medals}/29</b> medals</span>
            <span><Trophy size={16} aria-hidden/><b>{c.recent.length - medals}/2</b> trophies</span>
            <span><Gift size={16} aria-hidden/><b>{c.gifts.size}/10</b> rewards</span>
          </div>
        </div>
        <button className="ac-control" onClick={() => c.customize({ muted: !c.display.muted })}>
          {c.display.muted ? <VolumeX size={16} /> : <Volume2 size={16} />} Sound {c.display.muted ? 'off' : 'on'}
        </button>
      </header>
      {companionWorkspace&&<ProgressPanel xp={xpPoints} source="Phone"
        streak={streakCount(new Set(progressRecords(companionWorkspace).days),localDay())}
        awards={(preferences.phoneMedals??[]).map(title=>({id:title,title}))}
        pins={preferences.phoneBadge?[preferences.phoneBadge]:[]}
        onPin={pins=>updatePreferences({phoneBadge:pins[0]??''})}/>}
      {c.failed && (
        <p role="alert">StudyFlow couldn’t save your progress. Awards will appear after the workspace saves.</p>
      )}
      <nav className="ac-line ac-tabs" aria-label="Collection views">
        {(['Collection', 'Earned', 'Pip & titles'] as const).map(t => {
          const Icon = { Collection: MedalIcon, Earned: Trophy, 'Pip & titles': Sparkles }[t];
          return (
          <button key={t} className="ac-control" onClick={() => setTab(t)} aria-pressed={tab === t}>
            <Icon size={16} /> {t}
          </button>
          );
        })}
      </nav>
      {tab === 'Collection' && <section className="ac-box ac-line ac-hero">
        <div style={{ flex: '1 1 200px' }}>
          <small>
            {pinned.length ? 'Personal showcase' : showcase.length ? 'Recent unlocks' : 'Your showcase'}
          </small>
          <h2>
            {c.display.equipped.find((id) => slot(id) === 'title') ??
              (showcase.length ? 'Study milestones' : 'Start your collection')}
          </h2>
          <p>
            {pinned.length
              ? 'Choose up to three favorites.'
              : showcase.length
                ? 'Select an award to pin it here.'
                : 'Complete a 25–90 minute focus block to begin Deep Focus Craft.'}
          </p>
          <progress value={medals} max={29} aria-label="Medals earned" />
        </div>
        {showcase.map((a) => (
          <button className="ac-medal" key={a.reward} onClick={() => c.select(a)}>
            <Artwork id={a.reward} size={76} />
            {a.name}
            <small>{a.tierName}</small>
          </button>
        ))}
        <Artwork id="illustration.craft_tray" size={165} />
      </section>}
      {tab === 'Collection' ? (
        <>
          <div className="ac-grid">
            {families.map(([family, name]) => {
              const rows = awards.filter((a) => a.family === family);
              const next = rows.find((a) => !c.earned.has(a.reward));
              const current = rows.filter((a) => c.earned.has(a.reward)).at(-1);
              const hidden = next?.discovery;
              const value = c.values[family];
              return (
                <section className="ac-box" key={family}>
                  <div className="ac-line">
                    <h3 style={{ flex: 1 }}>{hidden ? 'Hidden discovery' : name}</h3>
                    {current && <small><Check size={13} /> {current.tierName}</small>}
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
                          <Artwork id={a.reward} size={60} locked={!earned} hidden={hidden} />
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
                        {next.tierName} · {progress(c, next)} <ChevronRight size={14} />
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
