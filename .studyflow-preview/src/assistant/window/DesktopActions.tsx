import { Detached } from './host';
import { useContext, useEffect, useState } from 'react';
import { AppWindow, ScanLine } from 'lucide-react';
import { useAssistant } from '../AssistantContext';
import { desktopPip, openPip, captureSupport, requestCapture } from '../pipDesktop';

export function DesktopActions() {
  const detached = useContext(Detached);
  const assistant = useAssistant();
  const [support, setSupport] = useState({ supported: false, shortcut: false });
  useEffect(() => {
    if (!desktopPip()) return;
    return captureSupport(setSupport);
  }, []);
  if (!desktopPip()) return null;
  const label = support.shortcut
    ? 'Capture screen area (Alt + P)'
    : 'Alt + P unavailable. Click to capture a screen area.';
  return (
    <>
      {!detached && (
        <button
          type="button"
          className="pip-icon"
          aria-label="Open Pip in a separate window"
          title="Open Pip in a separate window"
          onClick={() =>
            void openPip()
              .then(() => assistant.setPetOpen(false))
              .catch(() =>
                assistant.setNotice('Could not open the Pip window. Try again in StudyFlow.'),
              )
          }
        >
          <AppWindow size={16} />
        </button>
      )}
      {support.supported && (
        <button
          type="button"
          className="pip-icon"
          title={label}
          aria-label={
            detached ? (support.shortcut ? 'Capture (Alt + P)' : 'Capture') : 'Capture screen area'
          }
          aria-keyshortcuts={support.shortcut ? 'Alt+P' : undefined}
          disabled={assistant.busy}
          onClick={requestCapture}
        >
          <ScanLine size={16} />
        </button>
      )}
    </>
  );
}
