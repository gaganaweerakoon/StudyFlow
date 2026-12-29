import { showModal } from '../../motion/showModal';
import { revealScroll } from '../ui/quietScroll';
import { Button } from '../ui/button';
import { Progress } from '../ui/progress';
import { BookOpenCheck } from 'lucide-react';
import './sidebar.css';
import { useAchievementGallery } from '../shell/AchievementGallery';
import { plannedProgress, plannedStudyHours, studyChart } from '../../utils/workspaceMetrics';
import React from 'react';
import {
  LayoutDashboard,
  CalendarDays,
  Timer,
  CheckSquare,
  Target,
  BookOpen,
  FileText,
  Layers,
  ClipboardCheck,
  GraduationCap,
  BarChart3,
  Award,
  Bot,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Search,
  Menu,
  UserRound,
  Download,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import { USER_AVATAR_URL } from '../../data/mockData';
import type { NavRoute } from '../../types/studyflow';

interface NavItemDef {
  id: NavRoute;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  count?: number;
  dot?: boolean;
}

export interface SidebarProps {
  updateAvailableVersion?: string | null;
}

export const Sidebar: React.FC<SidebarProps> = ({ updateAvailableVersion = null }) => {
  const {
    route,
    setRoute,
    setSelectedSubjectId,
    sidebarCollapsed,
    setSidebarCollapsed,
    mobileNavOpen,
    setMobileNavOpen,
    setCommandPaletteOpen,
    preferences,
    demo,
    tasks,
    flashcards,
    focusTimer,
    focusHistory,
    sessions,
  } = useApp();
  const gallery = useAchievementGallery();
  React.useLayoutEffect(() => {
    if (!mobileNavOpen) return;
    const desktop = window.matchMedia('(min-width: 64rem)');
    const closeOnResize = () => { if (desktop.matches) setMobileNavOpen(false); };
    closeOnResize();
    desktop.addEventListener('change', closeOnResize);
    return () => desktop.removeEventListener('change', closeOnResize);
  }, [mobileNavOpen, setMobileNavOpen]);

  const { companionUnreadCount } = useAssistant();
  // Recompute at the day boundary, but not for each timer tick or menu toggle.
  const day = new Date().toDateString();
  const weeklyHours = React.useMemo(() =>
    studyChart('weekly', sessions, focusHistory, { creditCompletedBlocks: false })
      .reduce((sum, entry) => sum + entry.actual, 0), [sessions, focusHistory, day]);
  const weeklyPlan = React.useMemo(() => plannedStudyHours(sessions, 'weekly'), [sessions, day]);
  const pendingTasksCount = React.useMemo(() => tasks.filter(t => t.status !== 'done').length, [tasks]);
  const dueCardsCount = React.useMemo(() => flashcards.filter(c => c.dueToday).length, [flashcards]);
  const avatarSrc = preferences.googleAccount?.photoURL || (demo ? USER_AVATAR_URL : '');

  const groups: { title: string; items: NavItemDef[] }[] = [
    {
      title: 'Workspace',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'planner', label: 'Study Planner', icon: CalendarDays },
        { id: 'focus', label: 'Focus Timer', icon: Timer },
        { id: 'tasks', label: 'Tasks', icon: CheckSquare, count: pendingTasksCount },
        { id: 'goals', label: 'Goals', icon: Target },
      ],
    },
    {
      title: 'Learning',
      items: [
        { id: 'subjects', label: 'Subjects', icon: BookOpen },
        { id: 'notes', label: 'Notes', icon: FileText },
        { id: 'flashcards', label: 'Flashcards', icon: Layers, count: dueCardsCount },
        { id: 'practice', label: 'Practice Tests', icon: ClipboardCheck },
        { id: 'exams', label: 'Exams', icon: GraduationCap },
      ],
    },
    {
      title: 'Intelligence',
      items: [
        { id: 'analytics', label: 'Analytics', icon: BarChart3 },
        ...(gallery ? [{ id: 'achievements' as const, label: 'Achievements', icon: Award }] : []),
        { id: 'assistant', label: 'AI Assistant', icon: Bot, count: companionUnreadCount },
      ],
    },
  ];

  const handleNavigate = (id: NavRoute) => {
    setRoute(id);
    if (id !== 'subjects') {
      setSelectedSubjectId(null);
    }
    setMobileNavOpen(false);
  };

  const renderSidebarInner = (isMobile = false) => {
    const compact = !isMobile && sidebarCollapsed;

    return (
      <div
        data-compact={compact} className="study-nav flex flex-col h-full select-none relative"
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderRight: '1px solid var(--border-subtle)',
        }}
      >
        {/* Brand header & collapse button */}
        <div
          className={`flex items-center shrink-0 px-3 ${compact ? 'flex-col-reverse py-2 gap-1' : 'h-12 justify-between'}`}
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          {!compact && (
            <button
              type="button" aria-label="StudyFlow dashboard"
              onClick={() => handleNavigate('dashboard')}
              className="flex items-center gap-2 px-1 py-1 rounded-lg hover:bg-[var(--bg-surface-hover)] transition-colors whitespace-nowrap min-w-0"
            >
              <span
                className="w-8 h-8 rounded-[10px] flex items-center justify-center text-xs font-bold font-display shrink-0"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <BookOpenCheck size={19}/>
              </span>
              <span className="font-display font-bold text-[17px] tracking-tight text-[var(--text-primary)] truncate">
                StudyFlow
              </span>
            </button>
          )}

          <div className={compact ? 'flex flex-col-reverse gap-1' : 'flex items-center gap-0.5'}>
          {compact&&<button type="button" aria-label="Search workspace (Ctrl+K)" title="Search workspace (Ctrl+K)"
            onClick={() => { setMobileNavOpen(false); setCommandPaletteOpen(true); }}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]">
            <Search size={16} strokeWidth={1.75} />
          </button>}
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSidebarCollapsed((c) => !c);
              }}
              aria-expanded={!compact}
              aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
              title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
            >
              {compact ? (
                <PanelLeftOpen className="w-4 h-4" strokeWidth={1.75} />
              ) : (
                <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
              )}
            </button>
          )}
          </div>
        </div>

        {!compact&&<Button variant="outline" className="nav-search" aria-label="Search workspace (Ctrl+K)"
          onClick={()=>{setMobileNavOpen(false);setCommandPaletteOpen(true)}}>
          <Search/>Search<kbd>Ctrl K</kbd>
        </Button>}
        {/* Navigation groups */}
        <nav
          onScroll={revealScroll} aria-label="Primary navigation"
          className="sf-primary-nav quiet-scroll flex-1 overflow-y-auto py-2.5 px-2 space-y-3.5"
        >
          {groups.map((group) => (
            <div key={group.title}>
              {!compact ? (
                <div className="nav-section px-2.5 mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {group.title}
                </div>
              ) : (
                <div
                  className="mx-2 my-2 h-px"
                  style={{ backgroundColor: 'var(--border-subtle)' }}
                  aria-hidden="true"
                />
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = route === item.id;
                  const showTimerRunning = item.id === 'focus' && focusTimer.running;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      aria-label={compact ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      title={compact ? item.label : undefined}
                      className={`group relative w-full flex items-center rounded-lg text-[13px] font-medium transition-colors duration-150 ${
                        compact ? 'justify-center px-0 py-2' : 'justify-between px-2.5 py-1.5'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 transition-colors ${
                            active ? '' : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                          }`}
                          strokeWidth={active ? 2 : 1.75}
                        />
                        {!compact && (
                          <span
                            className={`truncate ${
                              active ? 'font-semibold' : 'group-hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {item.label}
                          </span>
                        )}
                      </span>

                      {!compact && showTimerRunning && (
                        <span className="text-[11px] font-mono-num text-[var(--accent)]">
                          Active
                        </span>
                      )}

                      {!compact && item.dot && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold"
                          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                        >
                          <Download className="w-2.5 h-2.5" />
                          Update
                        </span>
                      )}

                      {!compact && !showTimerRunning && !item.dot && item.count !== undefined && item.count > 0 && (
                        item.id === 'assistant' ? (
                          <span
                            aria-label={`${item.count} unread Companion messages`}
                            className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded text-[10.5px] font-mono-num font-semibold"
                            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                          >
                            {item.count > 9 ? '9+' : item.count}
                          </span>
                        ) : (
                          <span className="nav-count">
                            {item.count}
                          </span>
                        )
                      )}
                      {compact && ((item.id === 'assistant' && item.count !== undefined && item.count > 0) || item.dot || showTimerRunning) && (
                        <span
                          aria-hidden="true"
                          className="absolute top-1 right-1.5 w-2 h-2 rounded-full"
                          style={{ backgroundColor: 'var(--accent)' }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Footer: Weekly Study Progress + Compact Profile link */}
        <div
          className={`shrink-0 ${compact ? 'p-2 flex flex-col items-center gap-2' : 'p-2.5 space-y-2.5'}`}
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          {!compact && (
            <div className="nav-week">
              <div><strong>Weekly plan</strong><b>{weeklyPlan>0?plannedProgress(weeklyHours,weeklyPlan)+'%':'—'}</b></div>
              <Progress aria-label="Weekly plan" value={plannedProgress(weeklyHours,weeklyPlan)}/>
              <small><strong>{weeklyHours.toFixed(1)}h</strong>{weeklyPlan>0?' of '+weeklyPlan.toFixed(1)+'h planned':' logged'}</small>
            </div>
          )}

          <button
            type="button"
            onClick={() => handleNavigate('settings')}
            title={`${preferences.name || 'StudyFlow Profile'} — Settings${updateAvailableVersion ? ' · Update v'+updateAvailableVersion+' available' : ''}`}
            aria-label="Settings"
            aria-current={route === 'settings' ? 'page' : undefined}
            data-update={updateAvailableVersion ? 'available' : undefined}
            className={`nav-profile w-full flex items-center rounded-lg hover:bg-[var(--bg-surface-hover)] transition-colors ${
              compact ? 'justify-center p-1' : 'gap-2.5 px-1.5 py-1.5 text-left'
            }`}
          >
            {!compact && (avatarSrc ? (
              <img
                src={avatarSrc}
                alt={preferences.name}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover shrink-0"
                style={{ border: '1px solid var(--border-subtle)' }}
              />
            ) : (
              <span
                aria-hidden="true"
                className="grid h-7 w-7 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)] shrink-0"
              >
                <UserRound className="h-3.5 w-3.5" />
              </span>
            ))}
            {!compact && (
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-medium text-[var(--text-primary)] truncate">
                  {preferences.name || 'Student'}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">
                  {preferences.major || 'Local Workspace'}
                </div>
              </div>
            )}
            <Settings size={18} strokeWidth={1.75} aria-hidden="true" className="profile-gear" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Compact mobile drawer trigger (visible only below lg since TopBar was reclaimed) */}
      <button
        type="button"
        onClick={() => setMobileNavOpen(true)}
        aria-label="Open navigation menu"
        aria-haspopup="dialog"
        aria-expanded={mobileNavOpen}
        className="lg:hidden fixed top-3 left-3 z-40 h-9 w-9 rounded-lg flex items-center justify-center shadow-md"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <Menu className="w-4 h-4" strokeWidth={1.75} />
      </button>

      {/* Desktop sidebar */}
      <aside
        className="hidden lg:block shrink-0 h-full z-30"
        style={{ width: sidebarCollapsed ? 60 : 232 }}
      >
        {renderSidebarInner(false)}
      </aside>

      {/* Mobile slide-over sidebar */}
      {mobileNavOpen && (
        <dialog
          ref={showModal}
          aria-label="Navigation menu"
          className="sf-nav-drawer"
          onCancel={event => { event.preventDefault(); setMobileNavOpen(false); }}
          onClick={event => {
            if (event.target === event.currentTarget) setMobileNavOpen(false);
          }}
        >
          {renderSidebarInner(true)}
        </dialog>
      )}
    </>
  );
};
