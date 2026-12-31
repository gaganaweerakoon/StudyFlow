import { invoke } from '@tauri-apps/api/core';
import { createContext, useSyncExternalStore } from 'react';

export const Detached = createContext(false);
type Surface = { child: Window; root: HTMLElement; generation: number; ready: boolean };
const listeners = new Set<() => void>();
let surface: Surface | undefined;
let opening: Promise<void> | undefined;
let ownerEpoch = 0;

function publish(value?: Surface) {
  surface = value;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useSurface = () => useSyncExternalStore(subscribe, () => surface);

const nativeState = (generation: number, close: boolean) =>
  invoke<void>('pip_window_state', { generation, close });

export function releasePip(generation: number) {
  if (surface?.generation !== generation) return false;
  publish();
  window.dispatchEvent(new Event('studyflow-pip-closed'));
  return true;
}

export function closePip() {
  ownerEpoch++;
  if (!surface) return;
  const { generation, child } = surface;
  releasePip(generation);
  void nativeState(generation, true).catch(() => {
    if (!child.closed) child.close();
  });
}

// The portal lives in the original React tree. Only a blank, non-navigable
// child document is created. Do not bootstrap another app or copy scripts.
async function createSurface() {
  const epoch = ownerEpoch;
  const generation = await invoke<number>('open_pip_window');
  let child: Window | null = null;
  try {
    if (epoch !== ownerEpoch) throw Error('StudyFlow workspace changed');
    child = window.open('about:blank', '_blank', 'popup');
    if (!child || child.closed) throw Error('Pip window unavailable');
    child.opener = null;
    const doc = child.document;
    doc.title = 'Pip · StudyFlow';
    const root = doc.createElement('div');
    root.id = 'root';
    doc.body.replaceChildren(root);
    const next = { child, root, generation, ready: false };
    child.addEventListener(
      'pagehide',
      () => {
        if (next === surface) closePip();
      },
      { once: true },
    );
    publish(next);
  } catch (error) {
    await nativeState(generation, true).catch(() => child?.close());
    throw error;
  }
}

export async function openPip() {
  if (opening) return opening;
  if (surface && !surface.child.closed) {
    const active = surface;
    if (!active.ready) return;
    await nativeState(active.generation, false);
    if (surface === active) active.root.querySelector('textarea')?.focus();
    return;
  }
  opening = createSurface().finally(() => {
    opening = undefined;
  });
  return opening;
}

// CSSOM resolves stylesheet URLs for about:blank. Lazy chat modules may add
// more sheets later. Copy only presentation attributes and CSS, never markup.
export function mountSurface(target: Surface, failed: () => void) {
  const { child, root, generation } = target;
  const doc = root.ownerDocument;
  const copies = new Map<Element, HTMLElement>();
  function theme() {
    for (const [source, dest] of [
      [document.documentElement, doc.documentElement],
      [document.body, doc.body],
    ]) {
      for (const key of [
        'class',
        'style',
        'data-theme',
        'data-density',
        'data-motion',
        'lang',
        'dir',
      ]) {
        const value = source.getAttribute(key);
        if (value == null) dest.removeAttribute(key);
        else dest.setAttribute(key, value);
      }
    }
  }
  function styles() {
    for (const [source, copy] of copies) {
      if (!source.isConnected) {
        copy.remove();
        copies.delete(source);
      }
    }
    for (const source of document.head.querySelectorAll('link[rel="stylesheet"],style')) {
      const existing = copies.get(source);
      if (existing) {
        if (source instanceof HTMLStyleElement) existing.textContent = source.textContent;
        continue;
      }
      // A hidden WebView may defer external stylesheets indefinitely. Reuse
      // the already loaded same-origin rules before the first visible frame.
      const copy = doc.createElement('style');
      if (source instanceof HTMLLinkElement) {
        const update = () => {
          if (source.sheet)
            copy.textContent = Array.from(source.sheet.cssRules, (r) => r.cssText).join('\n');
        };
        if (source.sheet) update();
        else source.addEventListener('load', update, { once: true });
      } else copy.textContent = source.textContent;
      copies.set(source, copy);
      doc.head.append(copy);
    }
  }
  theme();
  styles();
  const attributes = new MutationObserver(theme);
  attributes.observe(document.documentElement, { attributes: true });
  attributes.observe(document.body, { attributes: true });
  const sheets = new MutationObserver(styles);
  sheets.observe(document.head, { childList: true, subtree: true, characterData: true });
  // Consent belongs to main. Some shared popovers also portal to main's
  // body. Restore only when one of this window's triggers opened that menu.
  const dialogs = new MutationObserver((records) => {
    for (const record of records) {
      const opened =
        record.type === 'attributes' &&
        record.target instanceof HTMLDialogElement &&
        record.target.open;
      const ownerMenu = Array.from(record.addedNodes).some((node) => {
        if (!(node instanceof Element)) return false;
        const menu = node.matches('[data-slot="popover-content"]')
          ? node
          : node.querySelector('[data-slot="popover-content"]');
        return menu?.id && root.querySelector('[aria-controls="' + CSS.escape(menu.id) + '"]');
      });
      if (opened || ownerMenu) {
        void invoke('focus_main_window').catch(() => {});
        break;
      }
    }
  });
  dialogs.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['open'],
  });
  const check = window.setInterval(() => {
    if (surface === target && (child.closed || !root.isConnected)) closePip();
  }, 500);
  window.addEventListener('pagehide', closePip);
  let live = true;
  const timeout = window.setTimeout(() => {
    if (live && surface === target) {
      closePip();
      failed();
    }
  }, 10000);
  async function reveal() {
    // Flush layout first so fonts.ready includes the actual chat fonts.
    root.getBoundingClientRect();
    await Promise.race([doc.fonts.ready, new Promise((resolve) => setTimeout(resolve, 750))]);
    if (!live || surface !== target) return;
    target.ready = true;
    await nativeState(generation, false);
    window.clearTimeout(timeout);
    root.querySelector('textarea')?.focus();
  }
  void reveal().catch(() => {
    if (live && surface === target) {
      closePip();
      failed();
    }
  });
  return () => {
    live = false;
    window.clearTimeout(timeout);
    window.clearInterval(check);
    attributes.disconnect();
    sheets.disconnect();
    dialogs.disconnect();
    window.removeEventListener('pagehide', closePip);
    for (const copy of copies.values()) copy.remove();
  };
}
