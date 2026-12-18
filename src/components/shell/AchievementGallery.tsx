import React, { useLayoutEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { bronzeDestination, type AcknowledgedGrant } from './notificationDestination';

// Optional until A's modules AND its scoped workspace provider land together.
// The provider owns eligibility, acknowledgement and any historical replay.
const views = typeof window === 'undefined' ? {} : import.meta.glob<{
  BronzeGallery: React.ComponentType<{detail: unknown}>;
}>('../../achievements/BronzeGallery.tsx', {eager:true});
const View = views['../../achievements/BronzeGallery.tsx']?.BronzeGallery;

export function useAchievementGallery() {
  const app = useApp();
  const detail = 'bronzeDetail' in app ? app.bronzeDetail as {grant?:AcknowledgedGrant} | undefined : undefined;
  if (!View || !detail || app.demo || app.desktopSession?.session.signal.aborted) return undefined;
  return {View, detail, destination:bronzeDestination(detail.grant, app.setRoute)};
}

export function AchievementGallery() {
  const gallery = useAchievementGallery();
  const host = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const item = host.current?.querySelector<HTMLDetailsElement>('details[data-achievement="ach.deep_focus_craft"]');
    if (item) {
      item.open = true;
      item.querySelector('summary')?.focus();
    }
  }, []);
  if (!gallery) return null;
  const {View, detail} = gallery;
  return <section ref={host} className="max-w-3xl space-y-4" aria-labelledby="gallery-heading">
    <h1 id="gallery-heading" className="font-display text-xl font-semibold">Achievements</h1>
    <View detail={detail}/>
  </section>;
}
