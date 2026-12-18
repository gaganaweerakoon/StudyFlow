import { Celebration, AchievementGallery, useAchievementGallery } from './components/shell/AchievementGallery';
import {CalendarZoneContext} from './study/calendarZone';
import {validZone} from './study/intervals';
import {getDeviceTimeZone} from './utils/timezones';
import { PublishCompanionCalendar } from './companion/DesktopPairing';
import { NativeCalendarSyncHost, PublisherContext } from './integrations/googleCalendar/NativeCalendarSettingsCard';
import {Onboarding} from './components/shell/Onboarding';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AppProvider, useApp, type WorkspacePersistence } from './context/AppContext';
import { Sidebar } from './components/shell/Sidebar';
import { CommandPalette } from './components/shell/CommandPalette';
import { FloatingMiniTimer } from './components/shell/FloatingMiniTimer';
import { QuickModals } from './components/shell/QuickModals';
import { SessionStartBanner } from './components/shell/SessionStartBanner';
import { DashboardView } from './components/views/DashboardView';
import { PlannerView } from './components/views/PlannerView';
import { FocusTimerView } from './components/views/FocusTimerView';
import { TasksView } from './components/views/TasksView';
import { GoalsView } from './components/views/GoalsView';
import { SubjectsView } from './components/views/SubjectsView';
import { NotesView } from './components/views/NotesView';
import { FlashcardsView } from './components/views/FlashcardsView';
import { PracticeTestsView } from './components/views/PracticeTestsView';
import { ExamsView } from './components/views/ExamsView';
import { AnalyticsView } from './components/views/AnalyticsView';
import { AiAssistantView } from './components/views/AiAssistantView';
import { SettingsView } from './components/views/SettingsView';
import { AssistantProvider, type DesktopHistory, type DesktopUsage } from './assistant/AssistantContext';
import { FloatingAssistant } from './assistant/FloatingAssistant';
import { isTauri } from '@tauri-apps/api/core';
import { AuthProvider, useAuth } from './firebase/AuthContext';
import { AuthProfileBridge } from './firebase/AuthProfileBridge';
import { resolveAuthGateState } from './firebase/authGateLogic';
import { AuthLandingPage, AuthLoadingScreen } from './components/auth/AuthLandingPage';
import { isSitesBuild } from './siteMode';
import { openBrowserWorkspace } from './browserWorkspace';
import { ErrorBoundary } from './components/shell/ErrorBoundary';
import { UpdateProvider, useUpdate } from './updater/UpdateContext';
import { WhatsNewModal } from './updater/WhatsNewModal';

const StudyFlowShell: React.FC = () => {
  const { route, preferences, setRoute, updatePreferences, desktopSession } = useApp();
  const { availableUpdate } = useUpdate();
  const hasGallery = !!useAchievementGallery();
  React.useEffect(() => {
    if (route === 'achievements' && !hasGallery) setRoute('dashboard');
  }, [route, hasGallery, setRoute]);
  const calendar = React.useMemo(() => ({
    zone: preferences.calendarZone ?? getDeviceTimeZone(),
    setZone: (zone:string) => { if (validZone(zone)) updatePreferences({calendarZone:zone}); },
  }), [preferences.calendarZone,updatePreferences]);
  React.useEffect(() => {
    const open = () => {
      if (/^#focus\/history\/[a-zA-Z0-9_-]{1,128}$/.test(window.location.hash)) setRoute('focus');
    };
    open();
    window.addEventListener('hashchange',open);
    return () => {
      window.removeEventListener('hashchange',open);
      if (window.location.hash.startsWith('#focus/history/'))
        window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search);
    };
  },[setRoute,desktopSession]);

  const renderView = () => {
    switch (route) {
      case 'dashboard':
        return <DashboardView />;
      case 'planner':
        return <PlannerView />;
      case 'focus':
        return <FocusTimerView />;
      case 'tasks':
        return <TasksView />;
      case 'goals':
        return <GoalsView />;
      case 'subjects':
        return <SubjectsView />;
      case 'notes':
        return <NotesView />;
      case 'flashcards':
        return <FlashcardsView />;
      case 'practice':
        return <PracticeTestsView />;
      case 'exams':
        return <ExamsView />;
      case 'achievements':
        return hasGallery ? <AchievementGallery /> : <DashboardView />;
      case 'analytics':
        return <AnalyticsView />;
      case 'assistant':
        return <AiAssistantView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <DashboardView />;
    }
  };

  return (
    <CalendarZoneContext.Provider value={calendar}>
    <div
      className="flex h-screen w-screen overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      <Sidebar updateAvailableVersion={availableUpdate?.version ?? null} />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <main
          className={route === 'planner'
            ? 'flex-1 min-h-0 overflow-hidden pt-14 lg:pt-[var(--density-pad)]'
            : 'flex-1 overflow-y-auto pt-14 lg:pt-[var(--density-pad)]'}
          style={{ paddingInline: 'var(--density-pad)', paddingBottom: route === 'planner' ? 'clamp(16px, var(--density-pad), 20px)' : 'var(--density-pad)' }}
        >
          <div className={route === 'planner' ? 'h-full min-w-0' : route === 'assistant' ? 'max-w-[1680px] mx-auto w-full' : 'max-w-[1440px] mx-auto w-full'}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={route}
                className={route === 'planner' ? 'h-full' : undefined}
                initial={preferences.reducedMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={preferences.reducedMotion ? undefined : { opacity: 0, y: -3 }}
                transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              >
                {renderView()}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>

      <CommandPalette />
      <SessionStartBanner />
      <FloatingMiniTimer />
      <FloatingAssistant />
      <Celebration />
      <QuickModals />
      <WhatsNewModal />
      <Onboarding/>
    </div>
    </CalendarZoneContext.Provider>
  );
};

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
}> = ({ desktopUsage, desktopHistory, hasDesktopGoogleAccount = false }) => {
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

  if (gateState === 'locked') {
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
