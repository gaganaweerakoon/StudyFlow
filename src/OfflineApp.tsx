import React from 'react';
import { AppProvider, type WorkspacePersistence } from './context/AppContext';
import { AssistantProvider, type DesktopHistory, type DesktopUsage } from './assistant/AssistantContext';
import { UpdateProvider } from './updater/UpdateContext';
import { ErrorBoundary } from './components/shell/ErrorBoundary';
import { StudyFlowShell } from './components/shell/StudyFlowShell';
import { BackupSchedule } from './OfflineImport';
import { InterruptedFocus } from './components/focus/StudyRecordEditor';

const ChatGPTBridge = import.meta.env?.MODE === 'mcp' ? React.lazy(() => import('./mcp/Bridge')) : null;

/**
 * Explicit StudyFlow Offline application root.
 * Preserves local-first workspace, Pip assistant, focus recovery, backups, and updater
 * without linking account gates, cloud auth, or calendar sync publishers.
 */
export default function OfflineApp({
  workspace,
  desktopUsage,
  desktopHistory,
}: {
  workspace: WorkspacePersistence;
  desktopUsage?: DesktopUsage;
  desktopHistory?: DesktopHistory;
}) {
  return (
    <ErrorBoundary>
      <AppProvider workspace={workspace}>
        {ChatGPTBridge && <React.Suspense fallback={null}><ChatGPTBridge /></React.Suspense>}
        <BackupSchedule />
        <InterruptedFocus />
        <AssistantProvider desktopUsage={desktopUsage} desktopHistory={desktopHistory}>
          <UpdateProvider>
            <StudyFlowShell showOnboarding={false} />
          </UpdateProvider>
        </AssistantProvider>
      </AppProvider>
    </ErrorBoundary>
  );
}
