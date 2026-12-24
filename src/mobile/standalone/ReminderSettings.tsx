import { Heading } from './SettingsUI';
import { Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useNotificationPermission } from './reminders';

export function ReminderSettings({
  enabled,
  change,
}: {
  enabled: boolean;
  change: (enabled: boolean) => void;
}) {
  const allowed = useNotificationPermission();
  const [permissionError, setPermissionError] = useState(false);
  const bridge = window.StudyFlowAlarms;
  if (!bridge) return null;
  return (
    <section>
      <Heading icon={Smartphone}>Android notifications</Heading>
      <label className="row">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => change(event.target.checked)}
        />
        Send study reminders to Android
      </label>
      <p>Android may delay reminders. The inbox, wake-up alarm and live timer work independently.</p>
      {enabled && !allowed && (
        <button
          onClick={() => {
            try {
              bridge.enableNotifications();
              setPermissionError(false);
            } catch {
              setPermissionError(true);
            }
          }}
        >
          Allow Android notifications
        </button>
      )}
      {enabled && !allowed && permissionError && (
        <p role="status">Could not open permissions. Check StudyFlow in Android Settings.</p>
      )}
      <small>Android notifications: {allowed ? 'allowed' : 'not allowed'}</small>
    </section>
  );
}
