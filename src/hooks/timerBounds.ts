import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';

export type TimerBounds = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

// Main-window CSS pixels only. Nothing identifying the owner or task is exposed.
let bounds: TimerBounds | null = null;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function useTimerBounds() {
  return useSyncExternalStore(subscribe, () => bounds, () => null);
}

export function reportTimerBounds(next: TimerBounds | null) {
  if (bounds?.left === next?.left && bounds?.top === next?.top &&
      bounds?.right === next?.right && bounds?.bottom === next?.bottom) return;
  bounds = next;
  listeners.forEach(fn => fn());
}

export function useMiniBounds(ref: RefObject<HTMLElement | null>, visible: boolean, position: unknown) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!visible || !el) return;
    const measure = () => {
      const {left, top, right, bottom} = el.getBoundingClientRect();
      reportTimerBounds({left, top, right, bottom});
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      reportTimerBounds(null);
    };
  }, [ref, visible, position]);
}

export function avoidTimer(point: {x:number; y:number}, timer: TimerBounds | null,
  viewport: {width:number; height:number}, size: number, margin: number) {
  const {x, y} = point;
  const gap = 10;
  if (!timer || x + size + gap <= timer.left || x >= timer.right + gap ||
      y + size + gap <= timer.top || y >= timer.bottom + gap) return point;
  // A temporary offset must never overwrite a user's stored placement.
  return [
    {x, y: timer.top - gap - size}, {x, y: timer.bottom + gap},
    {x: timer.left - gap - size, y}, {x: timer.right + gap, y},
  ].find(p => p.x >= margin && p.y >= margin && p.x + size <= viewport.width - margin &&
    p.y + size <= viewport.height - margin) ?? point;
}
