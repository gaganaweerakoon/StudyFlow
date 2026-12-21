import { useSyncExternalStore } from 'react';

const query = '(max-width: 600px)';
function subscribe(onChange: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
export const isPhone = () => Boolean(globalThis.matchMedia?.(query).matches);
export const usePhone = () => useSyncExternalStore(subscribe, isPhone, () => false);
