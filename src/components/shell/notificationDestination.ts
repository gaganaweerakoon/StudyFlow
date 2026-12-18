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
