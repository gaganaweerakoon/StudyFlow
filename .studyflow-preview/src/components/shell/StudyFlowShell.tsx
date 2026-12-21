import { PhoneNavigation } from './PhoneNavigation';
import { usePhone } from './usePhone';
import { useWorkspaceAppearance } from './WorkspaceAppearance';
import React from 'react';
import {lazy,Suspense} from 'react';
import { motion } from 'motion/react';
import { useApp } from '../../context/AppContext';
import { getEditionCapabilities } from '../../domain/capabilities';
import { CalendarZoneContext } from '../../study/calendarZone';
import { validZone } from '../../study/intervals';
import { getDeviceTimeZone } from '../../utils/timezones';
import { Celebration, AchievementGallery, useAchievementGallery } from './AchievementGallery';
import { Onboarding } from './Onboarding';
import { Sidebar } from './Sidebar';
import { CommandPalette } from './CommandPalette';
import { FloatingMiniTimer } from './FloatingMiniTimer';
import { QuickModals } from './QuickModals';
import { SessionStartBanner } from './SessionStartBanner';
import { DashboardView } from '../views/DashboardView';
import { PlannerView } from '../views/PlannerView';
import { FocusTimerView } from '../views/FocusTimerView';
import { TasksView } from '../views/TasksView';
import { GoalsView } from '../views/GoalsView';
import { SubjectsView } from '../views/SubjectsView';
import { NotesView } from '../views/NotesView';
import { FlashcardsView } from '../views/FlashcardsView';
import { PracticeTestsView } from '../views/PracticeTestsView';
import { ExamsView } from '../views/ExamsView';
import { AnalyticsView } from '../views/AnalyticsView';
import { AiAssistantView } from '../views/AiAssistantView';
import { SettingsView } from '../views/SettingsView';
import { FloatingAssistant } from '../../assistant/FloatingAssistant';
import { RecoveryDialog } from '../../assistant/recovery/Recovery';
import { useUpdate } from '../../updater/UpdateContext';
import { WhatsNewModal } from '../../updater/WhatsNewModal';

const StudyLab=lazy(()=>import('../views/StudyLabView').then(m=>({default:m.StudyLabView})));

export const StudyFlowShell: React.FC<{ showOnboarding?: boolean }> = ({ showOnboarding }) => {
  const { route, preferences, setRoute, updatePreferences, desktopSession } = useApp();
  const phone = usePhone();
  const appearance = useWorkspaceAppearance();
  const { availableUpdate } = useUpdate();
  const caps = getEditionCapabilities();
  const shouldShowOnboarding = showOnboarding ?? caps.cloudAccount;
  const hasGallery = !!useAchievementGallery();

  React.useEffect(() => {
    if (route === 'achievements' && !hasGallery) setRoute('dashboard');
  }, [route, hasGallery, setRoute]);

  const calendar = React.useMemo(
    () => ({
      zone: preferences.calendarZone ?? getDeviceTimeZone(),
      setZone: (zone: string) => {
        if (validZone(zone)) updatePreferences({ calendarZone: zone });
      },
    }),
    [preferences.calendarZone, updatePreferences],
  );

  React.useEffect(() => {
    const open = () => {
      if (/^#focus\/history\/[a-zA-Z0-9_-]{1,128}$/.test(window.location.hash)) setRoute('focus');
    };
    open();
    window.addEventListener('hashchange', open);
    return () => {
      window.removeEventListener('hashchange', open);
      if (window.location.hash.startsWith('#focus/history/')) {
        window.history.replaceState(
          window.history.state,
          '',
          window.location.pathname + window.location.search,
        );
      }
    };
  }, [setRoute, desktopSession]);

  const main = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [route]);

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
      case 'lab':
        return <Suspense fallback={<p>Opening Study Lab…</p>}><StudyLab/></Suspense>;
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
      <div {...appearance} data-screen={route}>
        {!phone && <Sidebar updateAvailableVersion={availableUpdate?.version ?? null} />}

        <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
          <main ref={main}
            className={
              route === 'planner' || route === 'assistant'
                ? 'flex-1 min-h-0 overflow-hidden pt-14 lg:pt-[var(--density-pad)]'
                : 'flex-1 overflow-y-auto pt-14 lg:pt-[var(--density-pad)]'
            }
            style={{
              paddingInline: 'var(--density-pad)',
              paddingBottom:
                route === 'planner' ? 'clamp(16px, var(--density-pad), 20px)' : 'var(--density-pad)',
            }}
          >
            <div
              className={
                route === 'planner'
                  ? 'h-full min-w-0'
                  : route === 'assistant'
                    ? 'max-w-[1680px] mx-auto w-full h-full'
                    : 'max-w-[1440px] mx-auto w-full'
              }
            >

                <motion.div
                  key={route}
                  className={route === 'planner' || route === 'assistant' ? 'h-full' : undefined}
                  initial={preferences.reducedMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                >
                  {renderView()}
                </motion.div>

            </div>
          </main>
        </div>

        {phone && <PhoneNavigation gallery={hasGallery} />}
        <CommandPalette />
        <SessionStartBanner />
        <FloatingMiniTimer />
        {!phone && <FloatingAssistant />}
        <Celebration />
        <QuickModals />
        {caps.localBackupImport && <RecoveryDialog />}
        <WhatsNewModal />
        {shouldShowOnboarding && <Onboarding />}
      </div>
    </CalendarZoneContext.Provider>
  );
};
