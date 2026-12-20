import type { MockGoogleCalendarAdapter } from './googleCalendar/mockAdapter';
import { GOOGLE_CALENDAR_APP_CREATED_SCOPE } from './googleCalendar/types';
import type { MockGoogleDriveAppDataAdapter } from './googleDrive/mockAdapter';
import { GOOGLE_DRIVE_APPDATA_SCOPE } from './googleDrive/types';

export const MOCK_GOOGLE_WORKSPACE_ACCOUNT = {
  accountSub: 'mock-student-sub-001',
  accountLabel: 'preview.student@example.test',
};

export function setMockGoogleWorkspaceConnection(
  connected: boolean,
  calendar: MockGoogleCalendarAdapter,
  drive: MockGoogleDriveAppDataAdapter,
): void {
  calendar.setAuthContext(connected ? {
    ...MOCK_GOOGLE_WORKSPACE_ACCOUNT,
    grantedScopes: [GOOGLE_CALENDAR_APP_CREATED_SCOPE],
  } : null);
  drive.setAuthContext(connected ? {
    ...MOCK_GOOGLE_WORKSPACE_ACCOUNT,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  } : null);
}
