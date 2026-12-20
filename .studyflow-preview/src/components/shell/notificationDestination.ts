import type { NavRoute, NotificationItem } from '../../types/studyflow';

// A supplies the owner-bound lookup and gallery when available. Never infer
// a grant from a notification title or use a legacy link to replay a reward.
interface Gallery {
  owner: string;
  resolve: (notificationId: string) => {owner:string; item:string} | undefined;
  current: ReadonlySet<string>;
  open: (item:string) => void;
}

export function openNotification(n: NotificationItem, route: (to:NavRoute)=>void,
  message: (id:string)=>void, gallery?: Gallery) {
  if (n.route === 'achievements') {
    const link = gallery?.owner && n.id ? gallery.resolve(n.id) : undefined;
    if (gallery && link && link.owner === gallery.owner && link.item && gallery.current.has(link.item)) {
      gallery.open(link.item);
    } else {
      route('dashboard');
    }
  } else if (n.companionMessageId) {
    message(n.companionMessageId);
  } else {
    route(n.route);
  }
}

export type AcknowledgedGrant = {
  owner:string; workspace:string; achievement_id:string; tier:number; grant_key:string;
};

// Only accept the exact owner/workspace-bound key of the currently committed
// grant. A bare item ID, stale correction or foreign grant cannot authorize a link.
export function bronzeDestination(grant: AcknowledgedGrant | undefined,
  route: (to:NavRoute)=>void): Gallery | undefined {
  if (!grant?.owner || !grant.workspace || grant.achievement_id !== 'ach.deep_focus_craft' ||
      grant.tier !== 1 || grant.grant_key !== JSON.stringify([grant.owner, grant.workspace, grant.achievement_id, 1, 'once'])) return;
  const owner = JSON.stringify([grant.owner,grant.workspace]);
  return {owner, current:new Set([grant.achievement_id]),
    resolve:id=>id===grant.grant_key ? {owner,item:grant.achievement_id} : undefined,
    open:()=>route('achievements')};
}
