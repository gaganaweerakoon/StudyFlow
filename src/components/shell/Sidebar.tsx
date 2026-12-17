import { plannedProgress, plannedStudyHours, studyChart } from '../../utils/workspaceMetrics';
import React, { useEffect, useRef, useState } from 'react';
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
  Bot,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Search,
  Plus,
  Palette,
  Bell,
  CalendarPlus,
  BookPlus,
  Check,
  ChevronRight,
  Menu,
  UserRound,
  Download,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import { THEME_OPTIONS, ACCENT_PRESETS, USER_AVATAR_URL } from '../../data/mockData';
import type { NavRoute } from '../../types/studyflow';

interface NavItemDef {
  id: NavRoute;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  count?: number;
  dot?: boolean;
}

const ROUTE_META: Record<NavRoute, { group: string; title: string }> = {
  dashboard: { group: 'Workspace', title: 'Dashboard' },
  planner: { group: 'Workspace', title: 'Study Planner' },
  focus: { group: 'Workspace', title: 'Focus Timer' },
  tasks: { group: 'Workspace', title: 'Tasks' },
  goals: { group: 'Workspace', title: 'Goals' },
  subjects: { group: 'Learning', title: 'Subjects' },
  notes: { group: 'Learning', title: 'Notes' },
  flashcards: { group: 'Learning', title: 'Flashcards' },
  practice: { group: 'Learning', title: 'Practice Tests' },
  exams: { group: 'Learning', title: 'Exams' },
  lab: { group: 'Workspace', title: 'Dashboard' },
  analytics: { group: 'Intelligence', title: 'Analytics' },
  assistant: { group: 'Intelligence', title: 'AI Assistant' },
  settings: { group: 'Personal', title: 'Settings' },
};

export interface SidebarProps {
  updateAvailableVersion?: string | null;
}

export const Sidebar: React.FC<SidebarProps> = ({ updateAvailableVersion = null }) => {
  const {
    route,
    setRoute,
    selectedSubjectId,
    setSelectedSubjectId,
    subjects,
    sidebarCollapsed,
    setSidebarCollapsed,
    mobileNavOpen,
    setMobileNavOpen,
    setCommandPaletteOpen,
    setActiveModal,
    theme,
    setTheme,
    accentColor,
    setAccentColor,
    density,
    setDensity,
    notifications,
    markAllNotificationsRead,
    markNotificationRead,
    preferences,
    demo,
    tasks,
    flashcards,
    focusTimer,
    focusHistory,
    sessions,
  } = useApp();

  const { companionUnreadCount, openCompanionMessage } = useAssistant();
  const [openMenu, setOpenMenu] = useState<'create' | 'notifications' | 'theme' | 'profile' | null>(null);
  const popoverHostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverHostRef.current && !popoverHostRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const weeklyHours = studyChart('weekly', sessions, focusHistory).reduce((sum, day) => sum + day.actual, 0);
  const weeklyPlan = plannedStudyHours(sessions, 'weekly');
  const pendingTasksCount = tasks.filter((t) => t.status !== 'done').length;
  const dueCardsCount = flashcards.filter((c) => c.dueToday).length;
  const unreadNotifications = notifications.filter((n) => !n.read).length;
  const activeSubject = selectedSubjectId ? subjects.find((s) => s.id === selectedSubjectId) : null;
  const meta = ROUTE_META[route];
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
        { id: 'assistant', label: 'AI Assistant', icon: Bot, count: companionUnreadCount },
      ],
    },
    {
      title: 'Personal',
      items: [
        { id: 'settings', label: 'Settings', icon: Settings, dot: Boolean(updateAvailableVersion) },
      ],
    },
  ];

  const handleNavigate = (id: NavRoute) => {
    setRoute(id);
    if (id !== 'subjects') {
      setSelectedSubjectId(null);
    }
    setOpenMenu(null);
    setMobileNavOpen(false);
  };

  const popoverPanelPosition = sidebarCollapsed
    ? 'left-[calc(100%+10px)] top-0'
    : 'left-2 right-2 top-[calc(100%+6px)]';

  const renderSidebarInner = (isMobile = false) => {
    const compact = !isMobile && sidebarCollapsed;

    return (
      <div
        ref={!isMobile ? popoverHostRef : undefined}
        className="flex flex-col h-full select-none relative"
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderRight: '1px solid var(--border-subtle)',
        }}
      >
        {/* Brand header & collapse button */}
        <div
          className={`flex items-center h-12 shrink-0 px-3 ${compact ? 'justify-center' : 'justify-between'}`}
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          {!compact && (
            <button
              type="button"
              onClick={() => handleNavigate('dashboard')}
              className="flex items-center gap-2 px-1 py-1 rounded-lg hover:bg-[var(--bg-surface-hover)] transition-colors whitespace-nowrap min-w-0"
            >
              <span
                className="w-6 h-6 rounded-md flex items-center justify-center text-xs font-bold font-display shrink-0"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                S
              </span>
              <span className="font-display font-semibold text-[15px] tracking-tight text-[var(--text-primary)] truncate">
                StudyFlow
              </span>
            </button>
          )}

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
                setOpenMenu(null);
                setSidebarCollapsed((c) => !c);
              }}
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

        {/* Context breadcrumb + Global Utilities (reclaimed from TopBar) */}
        <div
          className={`shrink-0 relative ${compact ? 'px-1.5 py-2 space-y-1.5' : 'px-2.5 py-2.5 space-y-2'}`}
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          {!compact && (
            <div
              aria-label="Current location"
              className="flex items-center gap-1 px-1 text-[11px] text-[var(--text-muted)] min-w-0"
            >
              <span className="truncate shrink-0">{meta.group}</span>
              <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
              <button
                type="button"
                onClick={() => {
                  if (route === 'subjects' && selectedSubjectId) setSelectedSubjectId(null);
                }}
                className="font-medium text-[var(--text-primary)] truncate hover:underline"
              >
                {meta.title}
              </button>
              {activeSubject && (
                <>
                  <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
                  <span className="font-semibold text-[var(--accent)] truncate">
                    {activeSubject.code}
                  </span>
                </>
              )}
            </div>
          )}

          {/* Global Search (Ctrl+K) */}
          <button
            type="button"
            onClick={() => {
              setOpenMenu(null);
              setMobileNavOpen(false);
              setCommandPaletteOpen(true);
            }}
            aria-label="Search workspace (Ctrl+K)"
            title="Search workspace (Ctrl+K)"
            className={`w-full flex items-center rounded-lg text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors ${
              compact ? 'justify-center h-9' : 'justify-between gap-2 h-8 px-2.5'
            }`}
            style={{
              backgroundColor: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              {!compact && <span className="truncate">Search…</span>}
            </span>
            {!compact && (
              <kbd
                className="text-[10px] font-mono-num px-1.5 py-0.5 rounded shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                Ctrl K
              </kbd>
            )}
          </button>

          {/* Compact Utility Icons: Quick Create (+), Theme/Appearance, Notifications */}
          <div className={compact ? 'flex flex-col items-center gap-1' : 'grid grid-cols-3 gap-1'}>
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'create' ? null : 'create'))}
              aria-label="Quick create"
              aria-expanded={openMenu === 'create'}
              title="Quick create"
              className={`rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-colors ${
                compact ? 'w-9 h-8' : 'h-8 px-2'
              }`}
              style={{
                backgroundColor: openMenu === 'create' ? 'var(--accent-soft)' : 'var(--bg-surface-subtle)',
                color: openMenu === 'create' ? 'var(--accent)' : 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" strokeWidth={1.9} />
              {!compact && <span className="truncate">New</span>}
            </button>

            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'theme' ? null : 'theme'))}
              aria-label="Theme and appearance"
              aria-expanded={openMenu === 'theme'}
              title="Theme & appearance"
              className={`rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-colors ${
                compact ? 'w-9 h-8' : 'h-8 px-2'
              }`}
              style={{
                backgroundColor: openMenu === 'theme' ? 'var(--accent-soft)' : 'var(--bg-surface-subtle)',
                color: openMenu === 'theme' ? 'var(--accent)' : 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <Palette className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              {!compact && <span className="truncate">Theme</span>}
            </button>

            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'notifications' ? null : 'notifications'))}
              aria-label={`Notifications (${unreadNotifications} unread)`}
              aria-expanded={openMenu === 'notifications'}
              title={`Notifications${unreadNotifications > 0 ? ` (${unreadNotifications} unread)` : ''}`}
              className={`relative rounded-lg flex items-center justify-center gap-1 text-[11.5px] font-medium transition-colors ${
                compact ? 'w-9 h-8' : 'h-8 px-2'
              }`}
              style={{
                backgroundColor: openMenu === 'notifications' ? 'var(--accent-soft)' : 'var(--bg-surface-subtle)',
                color: openMenu === 'notifications' ? 'var(--accent)' : 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <Bell className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              {unreadNotifications > 0 && (
                <span
                  className={
                    compact
                      ? 'absolute top-1 right-1.5 w-2 h-2 rounded-full'
                      : 'inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded text-[10px] font-mono-num font-semibold'
                  }
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {!compact && (unreadNotifications > 9 ? '9+' : unreadNotifications)}
                </span>
              )}
            </button>
          </div>

          {/* Popover: Quick Create */}
          {openMenu === 'create' && (
            <div
              role="menu"
              aria-label="Quick create menu"
              className={`absolute ${compact ? 'left-[calc(100%+8px)] top-2 w-56' : popoverPanelPosition} rounded-xl p-1.5 z-50`}
              style={{
                backgroundColor: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                boxShadow: 'var(--shadow-floating)',
              }}
            >
              <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">
                Quick Create
              </div>
              {[
                { label: 'New Task', icon: CheckSquare, modal: 'create_task' as const },
                { label: 'Schedule Study Block', icon: CalendarPlus, modal: 'create_session' as const },
                { label: 'Add Subject', icon: BookPlus, modal: 'create_subject' as const },
                { label: 'Create Goal', icon: Target, modal: 'create_goal' as const },
                { label: 'Add Flashcard', icon: Layers, modal: 'create_flashcard' as const },
                { label: 'Add Exam', icon: GraduationCap, modal: 'create_exam' as const },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActiveModal(item.modal);
                      setOpenMenu(null);
                      setMobileNavOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors text-left"
                  >
                    <Icon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.75} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Popover: Theme & Appearance */}
          {openMenu === 'theme' && (
            <div
              role="dialog"
              aria-label="Theme and appearance quick switcher"
              className={`absolute ${compact ? 'left-[calc(100%+8px)] top-2 w-72' : 'left-[calc(100%+8px)] top-0 w-72'} rounded-xl p-3 z-50 space-y-3`}
              style={{
                backgroundColor: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                boxShadow: 'var(--shadow-floating)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[var(--text-primary)]">Theme</span>
                <div
                  className="flex items-center p-0.5 rounded-lg text-[11px]"
                  style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
                >
                  {(['compact', 'comfortable'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDensity(d)}
                      className="px-2 py-0.5 rounded-md capitalize transition-colors"
                      style={{
                        backgroundColor: density === d ? 'var(--bg-surface)' : 'transparent',
                        color: density === d ? 'var(--text-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {THEME_OPTIONS.map((t) => {
                  const active = theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      className="flex items-center gap-2 p-2 rounded-lg text-left transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface-subtle)',
                        border: active ? '1px solid var(--accent)' : '1px solid var(--border-subtle)',
                      }}
                    >
                      <span
                        className="w-4 h-4 rounded-full shrink-0 border"
                        style={{ backgroundColor: t.swatches[0], borderColor: t.swatches[2] }}
                      />
                      <span className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                        {t.name}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div>
                <div className="text-[11px] font-medium text-[var(--text-muted)] mb-1.5">Accent Color</div>
                <div className="flex items-center justify-between gap-1.5">
                  {ACCENT_PRESETS.map((a) => (
                    <button
                      key={a.hex}
                      type="button"
                      onClick={() => setAccentColor(a.hex)}
                      aria-label={`Set accent color ${a.name}`}
                      className="w-6 h-6 rounded-full flex items-center justify-center transition-transform hover:scale-110"
                      style={{ backgroundColor: a.hex }}
                    >
                      {accentColor.toLowerCase() === a.hex.toLowerCase() && (
                        <Check className="w-3.5 h-3.5 text-white" strokeWidth={2.5} />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Popover: Notifications */}
          {openMenu === 'notifications' && (
            <div
              role="dialog"
              aria-label="Notifications"
              className="absolute left-[calc(100%+8px)] top-0 w-80 max-w-[calc(100vw-4rem)] rounded-xl overflow-hidden z-50"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                boxShadow: 'var(--shadow-floating)',
              }}
            >
              <div
                className="flex items-center justify-between px-3.5 py-2.5"
                style={{ borderBottom: '1px solid var(--border-subtle)' }}
              >
                <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Notifications
                </span>
                {unreadNotifications > 0 && (
                  <button
                    type="button"
                    onClick={markAllNotificationsRead}
                    className="text-[11.5px] font-medium hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Mark all read
                  </button>
                )}
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                {notifications.length === 0 ? (
                  <p className="px-3.5 py-5 text-center text-[12px] text-[var(--text-muted)]">
                    You’re all caught up.
                  </p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        markNotificationRead(n.id);
                        if (n.companionMessageId) {
                          openCompanionMessage(n.companionMessageId);
                        } else {
                          setRoute(n.route === 'achievements' ? 'dashboard' : n.route);
                        }
                        setOpenMenu(null);
                        setMobileNavOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-[var(--bg-surface-hover)] transition-colors"
                      style={{ backgroundColor: n.read ? 'transparent' : 'var(--accent-soft)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-medium text-[var(--text-primary)] truncate">
                          {n.title}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                          {n.time}
                        </span>
                      </div>
                      <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                        {n.detail}
                      </p>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Navigation groups */}
        <nav
          aria-label="Primary navigation"
          className="flex-1 overflow-y-auto py-2.5 px-2 space-y-3.5"
        >
          {groups.map((group) => (
            <div key={group.title}>
              {!compact ? (
                <div className="px-2.5 mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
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
                      title={
                        item.id === 'settings' && updateAvailableVersion
                          ? `${item.label} (Update v${updateAvailableVersion} ready)`
                          : compact
                            ? item.label
                            : undefined
                      }
                      className={`group relative w-full flex items-center rounded-lg text-[13px] font-medium transition-colors duration-150 ${
                        compact ? 'justify-center px-0 py-2' : 'justify-between px-2.5 py-1.5'
                      }`}
                      style={{
                        backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                        color: active ? 'var(--accent)' : 'var(--text-secondary)',
                      }}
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
                          <span className="text-[11px] font-mono-num text-[var(--text-muted)]">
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
            <div className="px-1">
              <div className="flex items-center justify-between text-[11.5px] mb-1">
                <span className="font-medium text-[var(--text-primary)]">Weekly plan</span>
                <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  {weeklyHours.toFixed(1)}h{weeklyPlan > 0 ? ` / ${weeklyPlan.toFixed(1)}h` : ''}
                </span>
              </div>
              <div
                className="h-1.5 w-full rounded-full overflow-hidden"
                style={{ backgroundColor: 'var(--bg-surface-hover)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${plannedProgress(weeklyHours, weeklyPlan)}%`, backgroundColor: 'var(--accent)' }}
                />
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => handleNavigate('settings')}
            title={`${preferences.name || 'StudyFlow Profile'} — Settings`}
            aria-label="Open profile and settings"
            className={`w-full flex items-center rounded-lg hover:bg-[var(--bg-surface-hover)] transition-colors ${
              compact ? 'justify-center p-1' : 'gap-2.5 px-1.5 py-1.5 text-left'
            }`}
          >
            {avatarSrc ? (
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
            )}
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
        className="hidden lg:block shrink-0 h-full transition-all duration-200 z-30"
        style={{ width: sidebarCollapsed ? 60 : 232 }}
      >
        {renderSidebarInner(false)}
      </aside>

      {/* Mobile slide-over sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full">
            {renderSidebarInner(true)}
          </aside>
        </div>
      )}
    </>
  );
};
