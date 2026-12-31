import { useLayoutEffect, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { ArrowUpRight } from 'lucide-react';
import { useAssistant } from './AssistantContext';
import { AssistantChat } from './AssistantChat';
import { captureSupport } from './pipDesktop';
import { closePip, Detached, mountSurface, useSurface } from './window/host';
import './pipWindow.css';

// #151 adds the optional detached prop. The pre-integration version ignores
// it and uses the same full-page chat with the host's compact CSS.
const SharedChat: ComponentType<{ detached?: boolean; onClose?: () => void }> = AssistantChat;

function ShortcutHint() {
  const [support, update] = useState({ supported: false, shortcut: false });
  useLayoutEffect(() => captureSupport(update), []);
  if (!support.supported) return null;
  return (
    <small role="status">
      {support.shortcut ? 'Capture · Alt + P' : 'Alt + P unavailable. Use Capture instead.'}
    </small>
  );
}

export function PipWindow() {
  const surface = useSurface();
  const assistant = useAssistant();
  function returnToApp() {
    closePip();
    assistant.openFullChat();
    void invoke('focus_main_window').catch(() => {});
  }
  useLayoutEffect(() => {
    if (!surface) return;
    return mountSurface(surface, () => {
      assistant.setNotice('Pip could not open separately. Continue here in StudyFlow.');
      returnToApp();
    });
  }, [surface]);
  if (!surface) return null;
  return createPortal(
    <Detached.Provider value>
      <main className="detached-pip">
        <div className="pip-window-bar">
          <ShortcutHint />
          <button type="button" className="pip-return" onClick={returnToApp}>
            Return to StudyFlow <ArrowUpRight size={15} aria-hidden />
          </button>
        </div>
        <SharedChat detached />
      </main>
    </Detached.Provider>,
    surface.root,
  );
}
