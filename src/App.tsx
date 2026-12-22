import React from 'react';
import { PublishCompanionCalendar } from './companion/DesktopPairing';
import { NativeCalendarSyncHost, PublisherContext } from './integrations/googleCalendar/NativeCalendarSettingsCard';
import { AppProvider, useApp, type WorkspacePersistence } from './context/AppContext';
import { AssistantProvider, type DesktopHistory, type DesktopUsage } from './assistant/AssistantContext';
import { isTauri } from '@tauri-apps/api/core';
import { AuthProvider, useAuth } from './firebase/AuthContext';
import { AuthProfileBridge } from './firebase/AuthProfileBridge';
import { resolveAuthGateState } from './firebase/authGateLogic';
import { AuthLandingPage, AuthLoadingScreen } from './components/auth/AuthLandingPage';
import { isSitesBuild } from './siteMode';
import { openBrowserWorkspace } from './browserWorkspace';
import { ErrorBoundary } from './components/shell/ErrorBoundary';
import { StudyFlowShell } from './components/shell/StudyFlowShell';
import { UpdateProvider } from './updater/UpdateContext';

function AccountWorkspace({ uid }: { uid: string }) {
  const [workspace, setWorkspace] = React.useState<WorkspacePersistence>();
  const [failure, setFailure] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let active = true;
    let close: (() => void) | undefined;
    void openBrowserWorkspace(uid).then((opened) => {
      if (!active) {
        opened.close();
        return;
      }
      close = () => { void opened.writer.flush().finally(opened.close).catch(() => {}); };
      setWorkspace(opened);
    }, () => { if (active) setFailure(true); });
    return () => {
      active = false;
      close?.();
    };
  }, [uid, attempt]);

  if (failure) return (
    <div className="space-y-3 p-5" role="alert">
      <p>StudyFlow could not open browser storage.</p>
      <button type="button" className="underline" onClick={() => {
        setFailure(false);
        setAttempt(previous => previous + 1);
      }}>Try again</button>
    </div>
  );
  if (!workspace) return <AuthLoadingScreen />;
  return (
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProfileBridge />
      <PublishCompanionCalendar />
      <AssistantProvider>
        <UpdateProvider>
          <StudyFlowShell />
        </UpdateProvider>
      </AssistantProvider>
    </AppProvider>
  );
}

const AuthenticatedAppGate: React.FC<{
  desktopUsage?: DesktopUsage;
  desktopHistory?: DesktopHistory;
  hasDesktopGoogleAccount?: boolean;
  localDesktop?: boolean;
}> = ({ desktopUsage, desktopHistory, hasDesktopGoogleAccount = false, localDesktop = false }) => {
  const { user, authReady } = useAuth();
  const desktop = isTauri();
  const [demoMode, setDemoMode] = React.useState(
    () =>
      !isTauri() &&
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('demo') === '1',
  );

  const gateState = resolveAuthGateState({
    desktopMode: desktop,
    authReady,
    hasFirebaseUser: Boolean(user),
    hasDesktopGoogleAccount,
  });

  if (demoMode) {
    return (
      <AppProvider demo>
        <AssistantProvider browserScope="synthetic-demo">
          <UpdateProvider>
            <StudyFlowShell />
          </UpdateProvider>
        </AssistantProvider>
      </AppProvider>
    );
  }

  if (gateState === 'loading') {
    return <AuthLoadingScreen />;
  }

  if (gateState === 'locked' && !(desktop && localDesktop)) {
    const landing = <AuthLandingPage onEnterDemo={() => {
      const url = new URL(window.location.href);
      url.searchParams.set('demo', '1');
      window.history.replaceState(window.history.state, '', url);
      setDemoMode(true);
    }} />;
    return landing;
  }

  if (!desktop && user) return <AccountWorkspace key={user.uid} uid={user.uid} />;

  return (
    <>
      <PublishCompanionCalendar />
      <NativeCalendarSyncHost />
      <AssistantProvider desktopUsage={desktopUsage} desktopHistory={desktopHistory}>
        <UpdateProvider>
          <StudyFlowShell />
        </UpdateProvider>
      </AssistantProvider>
    </>
  );
};

function DesktopAppGate({ desktopUsage, desktopHistory }: { desktopUsage?: DesktopUsage; desktopHistory?: DesktopHistory }) {
  const { preferences } = useApp();
  return <AuthenticatedAppGate
    desktopUsage={desktopUsage}
    desktopHistory={desktopHistory}
    hasDesktopGoogleAccount={Boolean(preferences.googleAccount)}
    localDesktop={preferences.localDesktop === true}
  />;
}

export default function App({ workspace, desktopUsage, desktopHistory }: { workspace?: WorkspacePersistence; desktopUsage?: DesktopUsage; desktopHistory?: DesktopHistory }) {
  const signal = workspace?.desktopSession?.session.signal;
  const locked = React.useSyncExternalStore(listener => {
    signal?.addEventListener('abort', listener);
    return () => signal?.removeEventListener('abort', listener);
  }, () => signal?.aborted ?? false);
  if (locked) return <main role="status" className="p-5">Workspace locked. Reopen with the verified account.</main>;
  if (isSitesBuild) return (
    <ErrorBoundary>
      <AppProvider workspace={workspace} browserUserId="private-site">
        <AuthProvider>
          <AssistantProvider browserScope="private-site">
            <UpdateProvider>
              <StudyFlowShell />
            </UpdateProvider>
          </AssistantProvider>
        </AuthProvider>
      </AppProvider>
    </ErrorBoundary>
  );
  return (
    <ErrorBoundary>
      <PublisherContext.Provider value={workspace?.desktopSession?.publisher}>
      <AppProvider key={workspace?.desktopSession?.session.generation} workspace={workspace}>
        <AuthProvider>
          {isTauri()
            ? <DesktopAppGate desktopUsage={desktopUsage} desktopHistory={desktopHistory} />
            : <AuthenticatedAppGate />}
        </AuthProvider>
      </AppProvider>
      </PublisherContext.Provider>
    </ErrorBoundary>
  );
}
