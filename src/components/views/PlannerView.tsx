import './planner.css';
import { describeTimezone } from '../../utils/timezones';
import { useCalendarZone } from '../../study/calendarZone';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  Calendar as CalendarIcon,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Copy,
  Edit3,
  GripVertical,
  MapPin,
  Moon,
  PanelRight,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { localDay } from '../../assistant/workspaceContext';
import { useApp } from '../../context/AppContext';
import { recurringSeriesTemplate, recurringWeekdays } from '../../desktop/legacy';
import { previewPlannerSeriesEdit, type PlannerSeriesPreview } from '../../study/plannerSeriesPreview';
import { plannerWeekdays, validPlannerSlot } from '../../study/plannerSlot';
import type { StudySession, TaskItem } from '../../types/studyflow';
import { computeAdaptiveHourHeight, layoutCalendarDay } from '../../utils/calendarLayout';
import { plannedBlocksForDay } from '../../utils/workspaceMetrics';
import { formatHourLabel } from '../../utils/studyLogic';
import { scheduledPlannerTaskIds, type TaskPlacement } from '../../utils/taskPlannerLink';
import { CalendarBlockFields, readCalendarBlockFields, RepeatWeekdays } from '../shell/CalendarBlockFields';
import { readSessionTimeFields, SessionTimeFields } from '../shell/SessionTimeFields';

type PlannerMode = 'day' | 'week' | 'month' | 'agenda';
type AgendaStatusFilter = 'all' | 'upcoming' | 'completed' | 'missed';
type DragPayload =
  | { kind: 'session'; session: StudySession; epoch: number | undefined }
  | { kind: 'task'; placement: TaskPlacement; durationHours: number };

const WEEKDAY_SHORT = Array.from({ length: 7 }, (_, day) =>
  new Date(2024, 0, day + 1).toLocaleDateString(undefined, { weekday: 'short' }),
);
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const MIN_HOUR_HEIGHT = 34;
const MAX_HOUR_HEIGHT = 96;
const DEFAULT_HOUR_HEIGHT = 56;

function parseIso(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

function addDays(iso: string, delta: number): string {
  const d = parseIso(iso);
  d.setDate(d.getDate() + delta);
  return localDay(d);
}

function addMonths(iso: string, delta: number): string {
  const d = parseIso(iso);
  const targetDay = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + delta);
  const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(targetDay, maxDay));
  return localDay(d);
}

function getWeekdayIndex(iso: string): number {
  return (parseIso(iso).getDay() + 6) % 7;
}

function getWeekStart(iso: string): string {
  return addDays(iso, -getWeekdayIndex(iso));
}

function formatShortDate(iso: string): string {
  return parseIso(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatFullDate(iso: string): string {
  return parseIso(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatMonthYear(iso: string): string {
  return parseIso(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function formatWeekRange(startIso: string, endIso: string): string {
  const s = parseIso(startIso);
  const e = parseIso(endIso);
  if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) {
    return `${s.toLocaleDateString(undefined, { month: 'short' })} ${s.getDate()} – ${e.getDate()}, ${e.getFullYear()}`;
  }
  return `${s.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${e.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

function formatDurationCompact(hours: number): string {
  const mins = Math.round(hours * 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

function isStudyBlock(ses: StudySession): boolean {
  return ses.countsTowardStudy !== false && ses.blockType !== 'sleep' && ses.blockType !== 'free';
}

export const PlannerView: React.FC = () => {
  const {
    preferences,
    sessions,
    subjects,
    tasks,
    addSession,
    beginPlannerTaskPlacement,
    addPlannerTaskSession,
    openPlannerLinkedTask,
    calendarEventToOpen,
    clearCalendarEventToOpen,
    updateSession,
    updateRecurringSeries,
    getTaskWorkspaceEpoch,
    recurringSeries,
    legacyArchive,
    savedSessions,
    removedOccurrences,
    setCalendarProjectionAnchor,
    deleteSession,
    startPlannerFocus,
    setRoute,
    pushToast,
  } = useApp();

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const {zone,clock} = useCalendarZone();
  const wall = clock(now.getTime());
  const todayIso = wall.slice(0,10);
  const currentHourFloat = Number(wall.slice(11,13)) + Number(wall.slice(14,16)) / 60;

  const [viewMode, setViewMode] = useState<PlannerMode>('week');
  const [anchorDate, setAnchorDate] = useState<string>(todayIso);
  useEffect(() => {
    setCalendarProjectionAnchor?.(anchorDate);
    return () => setCalendarProjectionAnchor?.(null);
  }, [anchorDate, setCalendarProjectionAnchor]);
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [studyOnly, setStudyOnly] = useState<boolean>(false);
  const [agendaQuery, setAgendaQuery] = useState<string>('');
  const [agendaStatus, setAgendaStatus] = useState<AgendaStatusFilter>('all');
  const [agendaScope, setAgendaScope] = useState<'week' | 'all'>('all');

  const [railOpen, setRailOpen] = useState(false);
  const rail = useRef<HTMLElement>(null);
  const railButton = useRef<HTMLButtonElement>(null);
  const [selectedSessionId, selectSession] = useState<string | null>(null);
  const setSelectedSessionId = (id: string | null) => {
    selectSession(id);
    if (id && railButton.current?.offsetWidth) setRailOpen(true);
    if (id) rail.current?.scrollTo(0, 0);
  };
  useEffect(() => {
    if (!calendarEventToOpen) return;
    setAnchorDate(calendarEventToOpen.date);
    setSelectedSessionId(calendarEventToOpen.id);
    setSubjectFilter('all');
    setStudyOnly(false);
    clearCalendarEventToOpen();
  }, [calendarEventToOpen, clearCalendarEventToOpen]);
  useEffect(() => {
    if (!railOpen || !railButton.current?.offsetWidth) return;
    rail.current?.querySelector('button')?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (!railButton.current?.offsetWidth || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (event.key === 'Escape') {
        setRailOpen(false);
        railButton.current?.focus();
      }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [railOpen]);

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const editorBaseline = useRef<{ session: string; series: string; epoch: number | undefined } | null>(null);
  const [seriesReview, setSeriesReview] = useState<PlannerSeriesPreview | null>(null);
  const [editScope, setEditScope] = useState<{ id: string | null; series: boolean }>({
    id: null,
    series: false,
  });

  const [quickCreateDraft, setQuickCreateDraft] = useState<{
    date: string;
    startHour: number;
    durationHours: number;
    title?: string;
    subjectId?: string;
    taskPlacement?: TaskPlacement;
  } | null>(null);
  const [quickRepeat, setQuickRepeat] = useState<'once' | 'daily' | 'weekly'>('once');

  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dragOverCell, setDragOverCell] = useState<{ date: string; hour: number } | null>(null);

  const gridScrollRef = useRef<HTMLDivElement>(null);
  const editDialogRef = useRef<HTMLDialogElement>(null);
  const createDialogRef = useRef<HTMLDialogElement>(null);

  // Sync native modals cleanly
  const editingSession = useMemo(
    () => sessions.find((s) => s.id === editingSessionId) ?? null,
    [sessions, editingSessionId],
  );
  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? null,
    [sessions, selectedSessionId],
  );

  useEffect(() => {
    const dialog = editDialogRef.current;
    if (!dialog) return;
    if (editingSession && !dialog.open) dialog.showModal();
    if (!editingSession && dialog.open) dialog.close();
  }, [editingSession]);

  useEffect(() => {
    const dialog = createDialogRef.current;
    if (!dialog) return;
    if (quickCreateDraft && !dialog.open) dialog.showModal();
    if (!quickCreateDraft && dialog.open) dialog.close();
  }, [quickCreateDraft]);

  const editingSeriesId = /^legacy-series-(\d+)-/.exec(editingSession?.id ?? '')?.[1];
  const editingSeries = recurringSeries.find((row) => row.id === Number(editingSeriesId));
  const editingEntireSeries = editScope.id === editingSessionId && editScope.series;

  const openSessionEditor = (session: StudySession) => {
    const seriesId = /^legacy-series-(\d+)-/.exec(session.id)?.[1];
    editorBaseline.current = {
      epoch: getTaskWorkspaceEpoch(),
      session: JSON.stringify(session),
      series: JSON.stringify(recurringSeries.find(row => row.id === Number(seriesId))) ?? '',
    };
    setEditScope({ id: session.id, series: false });
    setSeriesReview(null);
    setEditingSessionId(session.id);
  };

  const slotAllowed = (slot: Pick<StudySession, 'date' | 'startHour' | 'durationHours'>) => {
    if (validPlannerSlot({ ...slot, zone })) return true;
    pushToast('Choose a valid date, start time and duration.');
    return false;
  };

  // Keep the stored block ID and task link across all one-off schedule edits.
  const updatePlannerSlot = (
    session: StudySession,
    patch: Partial<Omit<StudySession, 'id' | 'linkedTaskId' | 'dayIndex'>>,
  ) => {
    const next = { ...session, ...patch };
    if (!slotAllowed(next)) return false;
    updateSession(session.id, { ...patch, dayIndex: getWeekdayIndex(next.date) });
    return true;
  };

  // Filtered sessions
  const visibleSessions = useMemo(() => {
    return sessions.filter((ses) => {
      if (studyOnly && !isStudyBlock(ses)) return false;
      if (subjectFilter !== 'all') {
        if (!isStudyBlock(ses)) return false;
        if (ses.subjectId !== subjectFilter) return false;
      }
      return true;
    });
  }, [sessions, subjectFilter, studyOnly]);

  // Build visible week days around anchorDate
  const weekStartIso = getWeekStart(anchorDate);
  const weekDays = useMemo(() => {
    return WEEKDAY_SHORT.map((short, index) => {
      const date = addDays(weekStartIso, index);
      const d = parseIso(date);
      return {
        short,
        dayIndex: index,
        num: d.getDate(),
        date,
        isToday: date === todayIso,
      };
    });
  }, [weekStartIso, todayIso]);

  const activeDayObj = useMemo(() => {
    const found = weekDays.find((d) => d.date === anchorDate);
    if (found) return found;
    const d = parseIso(anchorDate);
    return {
      short: WEEKDAY_SHORT[getWeekdayIndex(anchorDate)],
      dayIndex: getWeekdayIndex(anchorDate),
      num: d.getDate(),
      date: anchorDate,
      isToday: anchorDate === todayIso,
    };
  }, [weekDays, anchorDate, todayIso]);

  const displayedDays = viewMode === 'week' ? weekDays : [activeDayObj];

  // Layout map for visible week (for filtered rendering) and full sessions (for accurate workload & conflict checks)
  const filteredBlocksByDate = useMemo(
    () => new Map(weekDays.map((day) => [day.date, layoutCalendarDay(visibleSessions, day.date)])),
    [weekDays, visibleSessions],
  );

  // Smart auto-height adjuster for the active week/day view (uniform 1-hour gaps across the current view)
  const adaptiveHeight = useMemo(() => {
    const dayGroups = displayedDays.map((day) => {
      const blocks = filteredBlocksByDate.get(day.date) ?? layoutCalendarDay(visibleSessions, day.date);
      return blocks.map((b) => ({
        from: b.from,
        to: b.to,
        columns: b.columns,
        isBackground:
          b.session.blockType === 'sleep' ||
          b.session.blockType === 'free' ||
          b.session.countsTowardStudy === false,
      }));
    });
    return computeAdaptiveHourHeight(dayGroups, {
      minHourHeight: MIN_HOUR_HEIGHT,
      maxHourHeight: MAX_HOUR_HEIGHT,
      defaultHourHeight: DEFAULT_HOUR_HEIGHT,
    });
  }, [displayedDays, filteredBlocksByDate, visibleSessions]);

  // Measure the scrollport after toolbar wrapping and the sticky heading.
  // The grid body must not be its own sizing input.
  const headerRef = useRef<HTMLDivElement>(null);
  const [fitHeight, setFitHeight] = useState(0);
  React.useLayoutEffect(() => {
    const viewport = gridScrollRef.current;
    const header = headerRef.current;
    if (!viewport || !header) return;
    const measure = () => {
      const heading = header.getBoundingClientRect().height;
      viewport.style.scrollPaddingTop = Math.ceil(heading) + 'px';
      setFitHeight(Math.max(0, (viewport.clientHeight - heading) / HOURS.length));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(header);
    return () => observer.disconnect();
  }, [viewMode]);
  const targetHourHeight = Math.max(adaptiveHeight.hourHeight, Math.min(MAX_HOUR_HEIGHT, fitHeight));
  const reduceMotion = preferences.reducedMotion || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const hourHeightRef = useRef<number>(targetHourHeight);
  const heightVelocityRef = useRef<number>(0);
  const [hourHeight, setHourHeight] = useState<number>(targetHourHeight);

  // Auto-scroll time grid to working hours (7:00 AM) on initial mount and view switches
  useEffect(() => {
    if (viewMode !== 'week' && viewMode !== 'day') return;
    const el = gridScrollRef.current;
    if (!el) return;
    const targetHour = Math.max(0, Math.min(18, Math.floor(Math.min(7, currentHourFloat - 1))));
    el.scrollTop = targetHour * hourHeightRef.current;
  }, [viewMode]);

  const scrollToNow = () => {
    const el = gridScrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: Math.max(0, (currentHourFloat - 2) * hourHeightRef.current),
      behavior: reduceMotion ? 'instant' : 'smooth',
    });
  };

  // Smooth critically-damped spring transition when switching between weeks/days of different density
  useEffect(() => {
    if (dragPayload) return;
    const toHeight = targetHourHeight;
    if (Math.abs(hourHeightRef.current - toHeight) < 0.1 && Math.abs(heightVelocityRef.current) < 0.1) {
      hourHeightRef.current = toHeight;
      heightVelocityRef.current = 0;
      setHourHeight(toHeight);
      return;
    }

    const syncScrollAroundCenter = (prevHeight: number, nextHeight: number) => {
      const el = gridScrollRef.current;
      if (!el || prevHeight <= 0) return;
      const half = (el.clientHeight - (headerRef.current?.offsetHeight ?? 0)) / 2;
      const centerHour = (el.scrollTop + half) / prevHeight;
      el.scrollTop = Math.max(0, centerHour * nextHeight - half);
    };

    if (reduceMotion) {
      syncScrollAroundCenter(hourHeightRef.current, toHeight);
      hourHeightRef.current = toHeight;
      heightVelocityRef.current = 0;
      setHourHeight(toHeight);
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    const stiffness = 170;
    const damping = 26;

    const step = (nowTs: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (nowTs - lastTs) / 1000));
      lastTs = nowTs;

      const prevHeight = hourHeightRef.current;
      const displacement = prevHeight - toHeight;
      const springForce = -stiffness * displacement;
      const dampingForce = -damping * heightVelocityRef.current;
      const acceleration = springForce + dampingForce;

      const nextVelocity = heightVelocityRef.current + acceleration * dt;
      const nextHeight = prevHeight + nextVelocity * dt;

      const settled =
        Math.abs(toHeight - nextHeight) < 0.08 && Math.abs(nextVelocity) < 0.5;

      if (settled) {
        syncScrollAroundCenter(prevHeight, toHeight);
        hourHeightRef.current = toHeight;
        heightVelocityRef.current = 0;
        setHourHeight(toHeight);
        return;
      }

      syncScrollAroundCenter(prevHeight, nextHeight);
      hourHeightRef.current = nextHeight;
      heightVelocityRef.current = nextVelocity;
      setHourHeight(nextHeight);
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [targetHourHeight, reduceMotion, dragPayload]);

  const getWorkloadForDate = (dateIso: string) =>
    plannedBlocksForDay(sessions, dateIso)
      .reduce((total, block) => total + (block.to - block.from), 0);

  // Weekly metrics & per-subject breakdown for the currently viewed week
  const weekSummary = useMemo(() => {
    let totalStudyHours = 0;
    let completedHours = 0;
    let upcomingCount = 0;
    let completedCount = 0;
    let missedCount = 0;
    const bySubject = new Map<string, number>();
    const countedIds = new Set<string>();

    for (const day of weekDays) {
      const blocks = plannedBlocksForDay(sessions, day.date);
      for (const block of blocks) {
        const hrs = block.to - block.from;
        totalStudyHours += hrs;
        if (block.session.status === 'completed') completedHours += hrs;
        if (block.session.subjectId) {
          bySubject.set(
            block.session.subjectId,
            (bySubject.get(block.session.subjectId) ?? 0) + hrs,
          );
        }
        if (!block.continued && !countedIds.has(block.session.id)) {
          countedIds.add(block.session.id);
          if (block.session.status === 'completed') completedCount += 1;
          else if (block.session.status === 'missed') missedCount += 1;
          else upcomingCount += 1;
        }
      }
    }

    const subjectBreakdown = subjects
      .map((sub) => ({
        subject: sub,
        hours: Number((bySubject.get(sub.id) ?? 0).toFixed(1)),
      }))
      .filter((row) => row.hours > 0)
      .sort((a, b) => b.hours - a.hours);

    return {
      totalStudyHours: Number(totalStudyHours.toFixed(1)),
      completedHours: Number(completedHours.toFixed(1)),
      upcomingCount,
      completedCount,
      missedCount,
      subjectBreakdown,
    };
  }, [weekDays, sessions, subjects]);

  // Month grid cells
  const monthMeta = useMemo(() => {
    const anchor = parseIso(anchorDate);
    const year = anchor.getFullYear();
    const month = anchor.getMonth();
    const firstOfMonth = new Date(year, month, 1, 12);
    const offset = (firstOfMonth.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateIso: string; dayNum: number; isToday: boolean } | null> = [];
    for (let i = 0; i < offset; i++) cells.push(null);
    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dateIso = localDay(new Date(year, month, dayNum, 12));
      cells.push({ dateIso, dayNum, isToday: dateIso === todayIso });
    }
    return { cells, label: formatMonthYear(anchorDate) };
  }, [anchorDate, todayIso]);

  // Conflict-free slot finder starting from a given date
  const findOpenSlot = (
    durationHours: number,
    startFromIso: string,
    maxDays = 7,
  ): { date: string; startHour: number } | null => {
    for (let offset = 0; offset < maxDays; offset++) {
      const dateIso = addDays(startFromIso, offset);
      const blocks = layoutCalendarDay(sessions, dateIso);
      for (let start = 8; start + durationHours <= 22; start += 0.5) {
        if (dateIso === todayIso && start <= currentHourFloat + 0.25) continue;
        const conflict = blocks.some(
          (block) => !(start >= block.to || start + durationHours <= block.from),
        );
        if (!conflict) return { date: dateIso, startHour: start };
      }
    }
    return null;
  };

  // Smart Rescheduling for missed study sessions
  const missedSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.status === 'missed' && isStudyBlock(s) && s.date <= todayIso)
        .sort((a, b) => a.date.localeCompare(b.date) || a.startHour - b.startHour),
    [sessions, todayIso],
  );
  const primaryMissed = missedSessions[0] ?? null;
  const suggestedSlot = useMemo(
    () => (primaryMissed ? findOpenSlot(primaryMissed.durationHours, todayIso, 7) : null),
    [primaryMissed, sessions, todayIso, currentHourFloat],
  );

  const applySmartReschedule = () => {
    if (!primaryMissed || !suggestedSlot) return;
    if (!updatePlannerSlot(primaryMissed, { ...suggestedSlot, status: 'upcoming' })) return;
    setAnchorDate(suggestedSlot.date);
    setSelectedSessionId(primaryMissed.id);
  };

  // Unscheduled open tasks queue (for drag-to-schedule & 1-click auto-slot)
  const unscheduledTasks = useMemo(() => {
    const scheduledTaskIds = scheduledPlannerTaskIds(sessions, now);
    const priorityRank = { high: 0, medium: 1, low: 2 };
    return tasks
      .filter((t) => t.status !== 'done' && !scheduledTaskIds.has(t.id))
      .filter((t) => subjectFilter === 'all' || t.subjectId === subjectFilter)
      .sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority] || a.dueDate.localeCompare(b.dueDate));
  }, [tasks, sessions, subjectFilter, now]);

  // Compare civil dates in the same calendar zone used by the now line.
  const upcoming = useMemo(() => sessions
    .filter(s => s.status === 'upcoming' && isStudyBlock(s) &&
      (s.date > todayIso || (s.date === todayIso && s.startHour > currentHourFloat)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startHour - b.startHour)
    .slice(0, 3), [sessions, todayIso, currentHourFloat]);

  const taskBlockDuration = (task: TaskItem) => Math.max(
    0.5, Math.min(4, Math.round((task.estimatedMinutes / 60) * 2) / 2 || 1),
  );

  const scheduleTaskAt = (placement: TaskPlacement, date: string, startHour: number, durationHours: number) => {
    if (!slotAllowed({ date, startHour, durationHours })) return;
    const id = addPlannerTaskSession(placement, { date, startHour, durationHours });
    if (id) {
      setAnchorDate(date);
      setSelectedSessionId(id);
    }
  };

  const handleAutoSlotTask = (task: TaskItem) => {
    const placement = beginPlannerTaskPlacement(task);
    if (!placement) {
      pushToast('This task changed or is already scheduled. Choose it again in Unscheduled Tasks.');
      return;
    }
    const durationHours = taskBlockDuration(task);
    const slot = findOpenSlot(durationHours, anchorDate >= todayIso ? anchorDate : todayIso, 7);
    if (!slot) {
      openQuickCreate(anchorDate, 14, durationHours, task.title, task.subjectId, placement);
      return;
    }
    scheduleTaskAt(placement, slot.date, slot.startHour, durationHours);
  };

  // Navigation handlers
  const handleStep = (direction: -1 | 1) => {
    if (viewMode === 'day') {
      setAnchorDate((prev) => addDays(prev, direction));
    } else if (viewMode === 'month') {
      setAnchorDate((prev) => addMonths(prev, direction));
    } else {
      setAnchorDate((prev) => addDays(prev, direction * 7));
    }
  };

  const handleJumpToday = () => {
    setAnchorDate(todayIso);
    if (viewMode === 'week' || viewMode === 'day') {
      window.setTimeout(scrollToNow, 30);
    }
  };

  const openQuickCreate = (
    date: string,
    startHour = 14,
    durationHours = 1,
    title = '',
    subjectId?: string,
    taskPlacement?: TaskPlacement,
  ) => {
    setQuickRepeat('once');
    setQuickCreateDraft({ date, startHour, durationHours, title, subjectId, taskPlacement });
  };

  const handleDropOnCell = (dateIso: string, hour: number) => {
    setDragOverCell(null);
    if (!dragPayload) return;
    setDragPayload(null);
    if (dragPayload.kind === 'task') {
      scheduleTaskAt(dragPayload.placement, dateIso, hour, dragPayload.durationHours);
      return;
    }
    const previous = dragPayload.session;
    const current = sessions.find(session => session.id === previous.id);
    if (dragPayload.epoch === undefined || dragPayload.epoch !== getTaskWorkspaceEpoch() || !current || current.date !== previous.date || current.startHour !== previous.startHour ||
        current.durationHours !== previous.durationHours || current.linkedTaskId !== previous.linkedTaskId ||
        current.subjectId !== previous.subjectId || current.status !== previous.status) {
      pushToast('This block changed while you were dragging it. Start the move again.');
      return;
    }
    updatePlannerSlot(current, { date: dateIso, startHour: hour, status: 'upcoming' });
  };

  const handleResizeDuration = (ses: StudySession, delta: number) => {
    const next = Math.max(0.5, Math.min(24, Number((ses.durationHours + delta).toFixed(2))));
    updatePlannerSlot(ses, { durationHours: next });
  };

  const handleDuplicateNextDay = (ses: StudySession) => {
    const nextDate = addDays(ses.date, 1);
    if (!slotAllowed({ ...ses, date: nextDate })) return;
    addSession({
      title: ses.title,
      subjectId: ses.subjectId,
      date: nextDate,
      dayIndex: getWeekdayIndex(nextDate),
      startHour: ses.startHour,
      durationHours: ses.durationHours,
      status: 'upcoming',
      blockType: ses.blockType,
      countsTowardStudy: ses.countsTowardStudy,
      alarms: ses.alarms,
      location: ses.location,
      notes: ses.notes,
    });
  };

  const handleStartFocus = (eventId: string) => {
    const result = startPlannerFocus(eventId);
    if (!result.ok) {
      const message = result.reason === 'busy'
        ? 'Finish, dismiss or reset the current focus session before starting another from Planner.'
        : result.reason === 'not_in_progress'
          ? 'Only in-progress blocks can start a linked timer from Planner. Open Focus to start a manual timer.'
          : 'That study block is no longer available for focus. Choose a current study block in Planner.';
      pushToast(message, 'planner-focus');
      return;
    }
    setRoute('focus');
    pushToast(`Started "${result.timer.taskTitle}"`, 'planner-focus');
  };

  const toggleCompleted = (ses: StudySession) => {
    const nextStatus: StudySession['status'] = ses.status === 'completed' ? 'upcoming' : 'completed';
    updateSession(ses.id, { status: nextStatus });
    pushToast(nextStatus === 'completed' ? 'Marked session completed' : 'Marked session upcoming');
  };

  // Period header label
  const periodLabel = useMemo(() => {
    if (viewMode === 'day') return formatFullDate(activeDayObj.date);
    if (viewMode === 'month') return monthMeta.label;
    return formatWeekRange(weekDays[0].date, weekDays[6].date);
  }, [viewMode, activeDayObj.date, monthMeta.label, weekDays]);

  const timezoneLabel = useMemo(() => describeTimezone(zone, now).offsetLabel, [zone, now]);

  // Agenda grouped sessions
  const agendaGroups = useMemo(() => {
    const q = agendaQuery.trim().toLowerCase();
    const weekStart = weekDays[0].date;
    const weekEnd = weekDays[6].date;

    const filtered = visibleSessions
      .filter((ses) => {
        if (agendaScope === 'week' && (ses.date < weekStart || ses.date > weekEnd)) return false;
        if (agendaStatus !== 'all' && ses.status !== agendaStatus) return false;
        if (q) {
          const sub = subjects.find((s) => s.id === ses.subjectId);
          const hay = `${ses.title} ${sub?.code ?? ''} ${sub?.name ?? ''} ${ses.location ?? ''} ${ses.notes ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.startHour - b.startHour);

    const groups: { date: string; sessions: StudySession[]; studyHours: number }[] = [];
    for (const ses of filtered) {
      let group = groups[groups.length - 1];
      if (!group || group.date !== ses.date) {
        group = { date: ses.date, sessions: [], studyHours: 0 };
        groups.push(group);
      }
      group.sessions.push(ses);
      if (isStudyBlock(ses)) group.studyHours += ses.durationHours;
    }
    return groups;
  }, [visibleSessions, agendaScope, agendaStatus, agendaQuery, weekDays, subjects]);

  const renderSessionBlock = ({
    session: ses,
    from,
    to,
    continued,
    column,
    columns,
  }: ReturnType<typeof layoutCalendarDay>[number]) => {
    const sub = subjects.find((s) => s.id === ses.subjectId);
    const isSelected = ses.id === selectedSessionId;
    const isSleep = ses.blockType === 'sleep';
    const isFree = ses.blockType === 'free' || (!isSleep && ses.countsTowardStudy === false);
    const topPx = from * hourHeight;
    const heightPx = Math.max(20, (to - from) * hourHeight - 2);
    const color = sub?.color ?? 'var(--accent)';
    const hasAlarm = Boolean(
      ses.alarms?.ringAtStart ||
        (ses.alarms?.advanceNoticeMin ?? 0) > 0 ||
        ses.alarms?.wakeAtEnd ||
        ses.alarms?.remindAtBedtime,
    );

    const blockStyle: React.CSSProperties = isSleep
      ? {
          top: topPx,
          left: `calc(${(column * 100) / columns}% + 2px)`,
          width: `calc(${100 / columns}% - 4px)`,
          height: heightPx,
          backgroundColor: 'var(--bg-surface-subtle)',
          border: isSelected ? '1.5px solid var(--accent)' : '1px solid var(--border-strong)',
          opacity: 0.9,
        }
      : isFree
        ? {
            top: topPx,
            left: `calc(${(column * 100) / columns}% + 2px)`,
            width: `calc(${100 / columns}% - 4px)`,
            height: heightPx,
            backgroundColor: 'transparent',
            border: isSelected ? '1.5px solid var(--accent)' : '1px dashed var(--border-strong)',
          }
        : {
            top: topPx,
            left: `calc(${(column * 100) / columns}% + 2px)`,
            width: `calc(${100 / columns}% - 4px)`,
            height: heightPx,
            backgroundColor: ses.status === 'missed' ? 'rgba(225, 29, 72, 0.09)' : `${color}18`,
            border: isSelected
              ? `1.5px solid ${color}`
              : ses.status === 'missed'
                ? '1px solid rgba(225, 29, 72, 0.42)'
                : `1px solid ${color}46`,
          };

    return (
      <div
        key={`${ses.id}-${continued ? 'cont' : 'main'}`}
        draggable={!continued}
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData('text/plain', ses.id);
          e.dataTransfer.effectAllowed = 'move';
          setDragPayload({ kind: 'session', session: ses, epoch: getTaskWorkspaceEpoch() });
        }}
        onDragEnd={() => {
          setDragPayload(null);
          setDragOverCell(null);
        }}
        className="planner-event absolute rounded-lg overflow-hidden transition-shadow hover:shadow-sm group z-[5]"
        style={blockStyle}
      >
        <button type="button" className="absolute inset-0 cursor-pointer rounded-lg"
          onClick={() => setSelectedSessionId(ses.id)}
          onDoubleClick={() => openSessionEditor(ses)}
          aria-label={`${ses.title}, ${formatHourLabel(from)} to ${formatHourLabel(to % 24)}${continued ? ', continued' : ''}`}
          title={`${ses.title} · ${formatHourLabel(from)}–${formatHourLabel(to % 24)} · Click to inspect, double-click to edit`}
        />
        <div aria-hidden="true" className="pointer-events-none px-2 py-1 select-none">
          <div className="flex items-center gap-1 min-w-0">
            {isSleep ? (
              <Moon className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
            ) : isFree ? (
              <Coffee className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
            ) : ses.status === 'completed' ? (
              <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : ses.status === 'missed' ? (
              <AlertCircle className="w-3 h-3 shrink-0 text-rose-600 dark:text-rose-400" />
            ) : (
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: color }}
              />
            )}
            <span
              className={`truncate text-[11.5px] leading-tight font-medium text-[var(--text-primary)] ${
                ses.status === 'completed' ? 'line-through decoration-[var(--text-muted)]' : ''
              }`}
            >
              {ses.title}
            </span>
            {(hasAlarm || ses.recurring) && heightPx >= 26 && (
              <span className="ml-auto flex items-center gap-1 shrink-0 text-[var(--text-muted)]">
                {hasAlarm && <Bell className="w-2.5 h-2.5" />}
                {ses.recurring && <Repeat className="w-2.5 h-2.5" />}
              </span>
            )}
          </div>

          {heightPx >= 34 && (
            <div className="mt-0.5 truncate text-[10.5px] leading-tight font-mono-num text-[var(--text-secondary)]">
              {formatHourLabel(from).replace(/ ([AP]M)$/, (_, suffix) =>
                formatHourLabel(to % 24).endsWith(suffix) ? '' : ' ' + suffix)}–{formatHourLabel(to % 24)}
              {continued ? ' · Cont.' : ''}
              {ses.status === 'missed' ? ' · Missed' : ''}
            </div>
          )}

          {heightPx >= 56 && (
            <div className="mt-0.5 truncate text-[10.5px] leading-tight text-[var(--text-muted)]">
              {isSleep
                ? 'Sleep block'
                : isFree
                  ? 'Free time'
                  : [sub?.code, ses.location].filter(Boolean).join(' · ') || 'Study session'}
            </div>
          )}
        </div>

        {/* Bottom resize handle (+30m on click) */}
        {!continued && (
          <button
            type="button"
            className="absolute bottom-0 inset-x-0 h-2.5 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              handleResizeDuration(ses, 0.5);
            }}
            aria-label={`Extend ${ses.title} by 30 minutes`}
            title="Click bottom edge to extend +30m"
          >
            <span
              className="w-7 h-0.5 rounded-full"
              style={{ backgroundColor: isSleep || isFree ? 'var(--text-muted)' : color }}
            />
          </button>
        )}
      </div>
    );
  };

  const weeklyGoalPct = weekSummary.totalStudyHours > 0 ? Math.min(100, Math.round((weekSummary.completedHours / weekSummary.totalStudyHours) * 100)) : 0;

  return (
    <div className="planner" data-reduced-motion={reduceMotion}>
      {/* Top Toolbar */}
      <div className="planner-toolbar flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <h1 className="font-display text-[19px] font-semibold text-[var(--text-primary)] tracking-tight">
              Study Planner
            </h1>
            <span className="text-[13px] font-medium text-[var(--text-secondary)] font-mono-num">
              {periodLabel}
            </span>
          </div>
          <p className="text-[12px] text-[var(--text-muted)] mt-0.5 tabular-nums">
            {weekSummary.totalStudyHours}h planned this week · {weekSummary.completedCount} completed
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Date Navigator */}
          <div
            className="inline-flex items-center rounded-lg p-0.5 text-[12px]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <button
              type="button"
              onClick={() => handleStep(-1)}
              aria-label={`Previous ${viewMode}`}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleJumpToday}
              className="px-2.5 py-1 rounded-md font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors whitespace-nowrap"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handleStep(1)}
              aria-label={`Next ${viewMode}`}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* View Mode Segmented Control */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg text-[12px]"
            style={{
              backgroundColor: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
            role="tablist"
            aria-label="Calendar view mode"
          >
            {(['day', 'week', 'month', 'agenda'] as PlannerMode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="tab" aria-controls="planner-panel"
                aria-selected={viewMode === m}
                tabIndex={viewMode === m ? 0 : -1}
                onKeyDown={event => {
                  const tabs = Array.from(event.currentTarget.parentElement!.querySelectorAll('button'));
                  const index = tabs.indexOf(event.currentTarget);
                  const next = {ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1}[event.key];
                  if (next === undefined) return;
                  event.preventDefault();
                  const tab = tabs[(next + tabs.length) % tabs.length];
                  tab.focus();
                  tab.click();
                }}
                onClick={() => setViewMode(m)}
                className="px-2.5 py-1 rounded-md capitalize font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: viewMode === m ? 'var(--bg-surface)' : 'transparent',
                  color: viewMode === m ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: viewMode === m ? 'var(--shadow-subtle)' : 'none',
                }}
              >
                {m}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => openQuickCreate(anchorDate, 14, 1.5)}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-opacity hover:opacity-95"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Plus className="w-3.5 h-3.5" /> Schedule Block
          </button>
          <button ref={railButton} type="button" aria-label="Study load and tasks" aria-controls="planner-rail"
            aria-expanded={railOpen} onClick={() => setRailOpen(!railOpen)}
            className="planner-toggle h-8 items-center gap-1 rounded-lg px-2 text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <PanelRight size={15} /> Tasks
          </button>
        </div>
      </div>

      {/* Interactive Filter Strip */}
      <div className="planner-filters flex items-center justify-between gap-2">
        <div
          className="flex items-center gap-1 overflow-x-auto"
          role="group"
          aria-label="Filter by subject"
        >
          <button
            type="button"
            aria-pressed={subjectFilter === 'all'}
            onClick={() => setSubjectFilter('all')}
            className="px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor:
                subjectFilter === 'all' ? 'var(--bg-surface)' : 'transparent',
              color:
                subjectFilter === 'all' ? 'var(--text-primary)' : 'var(--text-muted)',
              border:
                subjectFilter === 'all'
                  ? '1px solid var(--border-strong)'
                  : '1px solid transparent',
            }}
          >
            All Subjects
          </button>
          {subjects.map((sub) => {
            const active = subjectFilter === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                aria-pressed={active}
                  onClick={() => setSubjectFilter(active ? 'all' : sub.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: active ? `${sub.color}1C` : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  border: active ? `1px solid ${sub.color}55` : '1px solid transparent',
                }}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: sub.color }}
                />
                <span>{sub.code}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setStudyOnly((v) => !v)}
            aria-pressed={studyOnly}
            className="px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor: studyOnly ? 'var(--accent-soft)' : 'var(--bg-surface)',
              color: studyOnly ? 'var(--accent)' : 'var(--text-secondary)',
              border: studyOnly ? '1px solid var(--accent-border)' : '1px solid var(--border-subtle)',
            }}
          >
            Study blocks only
          </button>
          {(viewMode === 'week' || viewMode === 'day') && (
            <button
              type="button"
              onClick={scrollToNow}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors whitespace-nowrap"
              style={{ border: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            >
              <Clock className="w-3 h-3" /> Current time
            </button>
          )}
        </div>
      </div>

      {/* Main Split: Calendar Workspace + Right Inspector & Planning Rail */}
      <div className="planner-split">
        {/* Calendar Container */}
        <div
          id="planner-panel" role="tabpanel" aria-label={viewMode + ' calendar'}
          className="planner-calendar min-w-0 min-h-0 rounded-xl overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {/* Week or Day Time-Grid */}
          {(viewMode === 'week' || viewMode === 'day') && (
            <div ref={gridScrollRef} tabIndex={0} role="region" aria-label="Calendar hours" className="h-full overflow-auto overscroll-contain">
              <div className={viewMode === 'week' ? 'min-w-[714px]' : 'min-w-[340px]'}>
                {/* Sticky Day Headers + Daily Workload Indicator */}
                <div
                  ref={headerRef} className="sticky top-0 z-20 grid"
                  style={{
                    gridTemplateColumns:
                      viewMode === 'week' ? '60px repeat(7, minmax(0, 1fr))' : '60px 1fr',
                    borderBottom: '1px solid var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface-subtle)',
                  }}
                >
                  <div className="sticky left-0 bg-[var(--bg-surface-subtle)] z-10 px-1 text-[11px] font-mono-num text-[var(--text-secondary)] text-center self-center" title={zone}>
                    <span className="inline-block max-w-full [overflow-wrap:anywhere]">UTC<wbr />{timezoneLabel.slice(3)}</span>
                  </div>
                  {displayedDays.map((d) => {
                    const loadHrs = getWorkloadForDate(d.date);
                    const completedHrs = plannedBlocksForDay(sessions, d.date).filter(block => block.session.status === 'completed').reduce((sum, block) => sum + block.to - block.from, 0);
                    const loadPct = loadHrs > 0 ? Math.min(100, Math.round(completedHrs / loadHrs * 100)) : 0;
                    const isFocusedDay = d.date === anchorDate;

                    return (
                      <div
                        key={d.date}
                        className="p-2 transition-colors"
                        style={{
                          borderLeft: '1px solid var(--border-subtle)',
                          backgroundColor:
                            isFocusedDay && viewMode === 'week'
                              ? 'var(--bg-surface)'
                              : 'transparent',
                        }}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => setAnchorDate(d.date)}
                            onDoubleClick={() => {
                              setAnchorDate(d.date);
                              setViewMode('day');
                            }}
                            title="Click to select day, double-click for Day view"
                            className="flex items-center gap-1.5 text-left group"
                          >
                            <span className="text-[11px] font-medium text-[var(--text-muted)] group-hover:text-[var(--text-primary)]">
                              {d.short}
                            </span>
                            <span
                              className="font-mono-num text-[12px] font-semibold px-1.5 py-0.5 rounded-md"
                              style={{
                                backgroundColor: d.isToday ? 'var(--accent)' : 'transparent',
                                color: d.isToday ? 'var(--accent-fg)' : 'var(--text-primary)',
                              }}
                            >
                              {d.num}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openQuickCreate(d.date, 10, 1)}
                            aria-label={`Add block on ${d.short} ${d.num}`}
                            title={`Schedule on ${d.short} ${d.num}`}
                            className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        {/* Completed scheduled blocks vs planned study time */}
                        <div
                          className="mt-1.5 flex items-center gap-1.5"
                          title={`${completedHrs.toFixed(1)}h completed / ${loadHrs.toFixed(1)}h planned`}
                        >
                          <div
                            className="flex-1 h-1 rounded-full overflow-hidden"
                            style={{ backgroundColor: 'var(--border-subtle)' }}
                          >
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${loadPct}%`,
                                backgroundColor: 'var(--accent)',
                              }}
                            />
                          </div>
                          <span className="font-mono-num text-[10px] text-[var(--text-muted)] tabular-nums">
                            {loadHrs.toFixed(1)}h
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Time grid body */}
                <div
                  className="grid relative"
                  style={{
                    gridTemplateColumns:
                      viewMode === 'week' ? '60px repeat(7, minmax(0, 1fr))' : '60px 1fr',
                    height: HOURS.length * hourHeight,
                  }}
                >
                  {/* Hour Labels */}
                  <div className="sticky left-0 z-[11] bg-[var(--bg-surface)] select-none">
                    {HOURS.map((h) => (
                      <div
                        key={h}
                        className="pr-2.5 text-right text-[10.5px] font-mono-num text-[var(--text-muted)]"
                        style={{ height: hourHeight, paddingTop: 3 }}
                      >
                        {h === 0 ? '12 AM' : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`}
                      </div>
                    ))}
                  </div>

                  {/* Day Columns */}
                  {displayedDays.map((d) => {
                    const dayBlocks =
                      filteredBlocksByDate.get(d.date) ?? layoutCalendarDay(visibleSessions, d.date);

                    return (
                      <div
                        key={d.date}
                        className="relative"
                        style={{
                          borderLeft: '1px solid var(--border-subtle)',
                          backgroundColor: d.isToday ? 'var(--accent-soft)' : 'transparent',
                        }}
                      >
                        {/* Interactive Hour Cells (Click to schedule / Drop target) */}
                        {HOURS.map((h) => {
                          const isDropTarget =
                            dragOverCell?.date === d.date && dragOverCell.hour === h;

                          return (
                            <div
                              key={h}
                              data-planner-cell={`${d.date}/${h}`}
                              onClick={() => openQuickCreate(d.date, h, 1)}
                              onDragOver={(e) => {
                                e.preventDefault();
                                if (dragOverCell?.date !== d.date || dragOverCell?.hour !== h) {
                                  setDragOverCell({ date: d.date, hour: h });
                                }
                              }}
                              onDragLeave={() => {
                                if (dragOverCell?.date === d.date && dragOverCell?.hour === h) {
                                  setDragOverCell(null);
                                }
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                handleDropOnCell(d.date, h);
                              }}
                              className="relative group/cell cursor-pointer transition-colors"
                              style={{
                                height: hourHeight,
                                borderBottom: '1px solid var(--border-subtle)',
                                backgroundColor: isDropTarget ? 'var(--accent-soft)' : undefined,
                                outline: isDropTarget ? '1.5px dashed var(--accent)' : undefined,
                                outlineOffset: -2,
                              }}
                            >
                              {/* Subtle half-hour guide line */}
                              <div
                                className="absolute left-0 right-0 pointer-events-none"
                                style={{
                                  top: hourHeight / 2,
                                  borderTop: '1px dashed var(--chart-grid)',
                                  opacity: hourHeight < 42 ? 0.45 : 1,
                                }}
                              />
                              {isDropTarget ? (
                                <span
                                  className="absolute inset-x-1.5 top-1 text-[10.5px] font-medium font-mono-num pointer-events-none truncate"
                                  style={{ color: 'var(--accent)' }}
                                >
                                  Drop · {formatHourLabel(h)}
                                </span>
                              ) : (
                                <span className="absolute right-1.5 top-1 text-[10px] font-mono-num text-[var(--text-muted)] opacity-0 group-hover/cell:opacity-75 transition-opacity pointer-events-none">
                                  + {formatHourLabel(h)}
                                </span>
                              )}
                            </div>
                          );
                        })}

                        {/* Current Time Line */}
                        {d.isToday && (
                          <div
                            className="absolute left-0 right-0 z-[9] -translate-y-1/2 pointer-events-none flex items-center"
                            style={{ top: currentHourFloat * hourHeight }}
                          >
                            <span
                              className="w-2 h-2 rounded-full -ml-1 shrink-0"
                              style={{ backgroundColor: '#E11D48' }}
                            />
                            <div className="flex-1 h-[1.5px]" style={{ backgroundColor: '#E11D48' }} />
                            <span
                              className="mr-1 px-1 py-px rounded text-[9.5px] font-mono-num font-semibold text-white shrink-0"
                              style={{ backgroundColor: '#E11D48' }}
                            >
                              {formatHourLabel(currentHourFloat)}
                            </span>
                          </div>
                        )}

                        {dayBlocks.map((entry) => renderSessionBlock(entry))}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Month View */}
          {viewMode === 'month' && (
            <div tabIndex={0} role="region" aria-label="Month dates" className="planner-month h-full overflow-auto px-3 pb-3">
              <div className="sticky top-0 z-10 bg-[var(--bg-surface)] py-2 grid grid-cols-7 gap-2 text-[11.5px] font-medium text-[var(--text-muted)] text-center">
                {WEEKDAY_SHORT.map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5 auto-rows-fr">
                {monthMeta.cells.map((cell, idx) => {
                  if (!cell) {
                    return <div aria-hidden="true" key={`blank-${idx}`} className="min-h-[96px]" />;
                  }
                  const dayBlocks = layoutCalendarDay(visibleSessions, cell.dateIso);
                  const studyHrs = layoutCalendarDay(sessions, cell.dateIso)
                    .filter((b) => isStudyBlock(b.session))
                    .reduce((sum, b) => sum + (b.to - b.from), 0);

                  return (
                    <div
                      key={cell.dateIso}
                      className="min-h-[96px] rounded-lg p-1.5 flex flex-col group/month transition-colors"
                      style={{
                        backgroundColor: cell.isToday
                          ? 'var(--accent-soft)'
                          : 'var(--bg-surface-subtle)',
                        border: cell.isToday
                          ? '1px solid var(--accent)'
                          : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono-num mb-1">
                        <button
                          type="button"
                          onClick={() => {
                            setAnchorDate(cell.dateIso);
                            setViewMode('day');
                          }}
                          className={`px-1 rounded hover:underline ${
                            cell.isToday
                              ? 'font-bold text-[var(--accent)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                          title="Open in Day view"
                        >
                          {cell.dayNum}
                        </button>
                        <div className="flex items-center gap-1">
                          {studyHrs > 0 && (
                            <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                              {Number(studyHrs.toFixed(1))}h
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => openQuickCreate(cell.dateIso, 14, 1)}
                            aria-label={`Schedule on ${cell.dateIso}`}
                            className="p-0.5 rounded opacity-0 group-hover/month:opacity-100 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-opacity"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1 flex-1">
                        {dayBlocks.slice(0, 3).map((block) => {
                          const ses = block.session;
                          const sub = subjects.find((s) => s.id === ses.subjectId);
                          const color = sub?.color ?? 'var(--accent)';
                          return (
                            <button
                              key={`${ses.id}-${block.continued ? 'c' : 'm'}`}
                              type="button"
                              onClick={() => setSelectedSessionId(ses.id)}
                              className="w-full text-left text-[10.5px] px-1.5 py-0.5 rounded truncate font-medium flex items-center gap-1 transition-colors hover:brightness-95"
                              style={{
                                backgroundColor: isStudyBlock(ses)
                                  ? `${color}22`
                                  : 'var(--bg-surface)',
                                color: 'var(--text-primary)',
                                border:
                                  selectedSessionId === ses.id
                                    ? `1px solid ${color}`
                                    : '1px solid transparent',
                              }}
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor: isStudyBlock(ses) ? color : 'var(--text-muted)',
                                }}
                              />
                              <span className="truncate">{ses.title}</span>
                            </button>
                          );
                        })}
                        {dayBlocks.length > 3 && (
                          <button
                            type="button"
                            onClick={() => {
                              setAnchorDate(cell.dateIso);
                              setViewMode('day');
                            }}
                            className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] px-1"
                          >
                            +{dayBlocks.length - 3} more
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Agenda View */}
          {viewMode === 'agenda' && (
            <div className="h-full flex flex-col">
              {/* Agenda Toolbar */}
              <div
                className="planner-agenda-controls px-4 py-3 flex flex-wrap items-center justify-between gap-2.5"
                style={{ borderBottom: '1px solid var(--border-subtle)' }}
              >
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={agendaQuery}
                    onChange={(e) => setAgendaQuery(e.target.value)}
                    placeholder="Search sessions, subjects, rooms..."
                    aria-label="Search scheduled sessions"
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg text-[12.5px]"
                    style={{
                      backgroundColor: 'var(--bg-surface-subtle)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex items-center p-0.5 rounded-lg text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--bg-surface-subtle)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    {(['all', 'week'] as const).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => setAgendaScope(sc)}
                        className="px-2 py-1 rounded-md font-medium whitespace-nowrap transition-colors"
                        style={{
                          backgroundColor: agendaScope === sc ? 'var(--bg-surface)' : 'transparent',
                          color: agendaScope === sc ? 'var(--text-primary)' : 'var(--text-muted)',
                        }}
                      >
                        {sc === 'all' ? 'All Dates' : 'This Week'}
                      </button>
                    ))}
                  </div>

                  <div
                    className="inline-flex items-center p-0.5 rounded-lg text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--bg-surface-subtle)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    {(['all', 'upcoming', 'completed', 'missed'] as AgendaStatusFilter[]).map(
                      (st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setAgendaStatus(st)}
                          className="px-2 py-1 rounded-md capitalize font-medium whitespace-nowrap transition-colors"
                          style={{
                            backgroundColor:
                              agendaStatus === st ? 'var(--bg-surface)' : 'transparent',
                            color:
                              agendaStatus === st ? 'var(--text-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {st}
                        </button>
                      ),
                    )}
                  </div>
                </div>
              </div>

              {agendaGroups.length === 0 ? (
                <div className="px-6 py-10 overflow-auto text-center space-y-2.5">
                  <p className="text-[13.5px] font-medium text-[var(--text-primary)]">
                    No sessions match your current filters
                  </p>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Try clearing the search query or schedule a new study block.
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    {(agendaQuery || agendaStatus !== 'all' || subjectFilter !== 'all' || studyOnly) && (
                      <button
                        type="button"
                        onClick={() => {
                          setAgendaQuery('');
                          setAgendaStatus('all');
                          setSubjectFilter('all');
                          setStudyOnly(false);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                        style={{ border: '1px solid var(--border-subtle)' }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Reset Filters
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openQuickCreate(anchorDate, 14, 1.5)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      <Plus className="w-3.5 h-3.5" /> Schedule Block
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-auto divide-y divide-[var(--border-subtle)]">
                  {agendaGroups.map((group) => {
                    const isGroupToday = group.date === todayIso;
                    return (
                      <div key={group.date}>
                        <div
                          className="px-4 py-2 flex items-center justify-between text-[11.5px] font-medium"
                          style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
                        >
                          <span
                            className={
                              isGroupToday
                                ? 'font-semibold text-[var(--accent)]'
                                : 'text-[var(--text-secondary)]'
                            }
                          >
                            {isGroupToday ? 'Today · ' : ''}
                            {formatFullDate(group.date)}
                          </span>
                          <span className="font-mono-num text-[var(--text-muted)] tabular-nums">
                            {group.sessions.length} block{group.sessions.length === 1 ? '' : 's'} ·{' '}
                            {Number(group.studyHours.toFixed(1))}h study
                          </span>
                        </div>
                        <div className="divide-y divide-[var(--border-subtle)]">
                          {group.sessions.map((ses) => {
                            const sub = subjects.find((s) => s.id === ses.subjectId);
                            const endHour = (ses.startHour + ses.durationHours) % 24;
                            const study = isStudyBlock(ses);
                            return (
                              <div
                                key={ses.id}
                                className="planner-agenda-row px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                                style={{
                                  backgroundColor:
                                    selectedSessionId === ses.id
                                      ? 'var(--accent-soft)'
                                      : undefined,
                                }}
                              >
                                <button type="button" onClick={() => setSelectedSessionId(ses.id)} className="flex flex-1 items-center gap-3 min-w-0 text-left">
                                  <span className="font-mono-num text-[11.5px] text-[var(--text-secondary)] w-[132px] shrink-0 tabular-nums">
                                    {formatHourLabel(ses.startHour)} – {formatHourLabel(endHour)}
                                  </span>
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{
                                      backgroundColor: study
                                        ? sub?.color ?? 'var(--accent)'
                                        : 'var(--text-muted)',
                                    }}
                                  />
                                  <div className="min-w-0">
                                    <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                                      {ses.title}
                                    </div>
                                    <div className="text-[11.5px] text-[var(--text-muted)] truncate">
                                      {[
                                        study
                                          ? sub?.code ?? 'Unassigned'
                                          : ses.blockType === 'sleep'
                                            ? 'Sleep'
                                            : 'Free time',
                                        formatDurationCompact(ses.durationHours),
                                        ses.location,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                  </div>
                                </button>

                                <div className="flex items-center gap-2 shrink-0">
                                  <span
                                    className={`text-[11.5px] font-medium capitalize ${
                                      ses.status === 'completed'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : ses.status === 'missed'
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : 'text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {ses.status}
                                  </span>
                                  {study && ses.status !== 'completed' && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleStartFocus(ses.id);
                                      }}
                                      aria-label={`Start focus for ${ses.title}`}
                                      title="Start Focus Timer"
                                      className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)] transition-colors"
                                    >
                                      <Play className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedSessionId(ses.id);
                                      openSessionEditor(ses);
                                    }}
                                    aria-label={`Edit ${ses.title}`}
                                    title="Edit session"
                                    className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Inspector + Smart Rescheduling + Weekly Load + Unscheduled Tasks */}
        <aside id="planner-rail" aria-label="Planning tools" ref={rail} tabIndex={-1}
          onBlur={event => {
            const next = event.relatedTarget;
            if (next instanceof HTMLElement && !event.currentTarget.contains(next) &&
                !next.closest('dialog') && next !== railButton.current && !dragPayload) setRailOpen(false);
          }}
          className="planner-rail" data-open={railOpen} data-dragging={dragPayload?.kind === 'task'}>
          <button type="button" aria-label="Close planning tools"
            onClick={() => { setRailOpen(false); railButton.current?.focus(); }}
            className="planner-toggle items-center justify-center gap-1 text-xs py-1">
            <X size={14} /> Close panel
          </button>
          {/* Selected Session Quick Inspector */}
          {selectedSession && (
            <section
              aria-label="Selected session details"
              className="rounded-xl p-4 space-y-3"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-strong)',
              }}
            >
              {(() => {
                const sub = subjects.find((s) => s.id === selectedSession.subjectId);
                const linkedTaskId = selectedSession.linkedTaskId;
                const study = isStudyBlock(selectedSession);
                const endHour = (selectedSession.startHour + selectedSession.durationHours) % 24;
                const alarmSummary = [
                  selectedSession.alarms?.advanceNoticeMin
                    ? `${selectedSession.alarms.advanceNoticeMin}m before`
                    : '',
                  selectedSession.alarms?.ringAtStart ? 'Start alarm' : '',
                  selectedSession.alarms?.remindAtBedtime ? 'Bedtime reminder' : '',
                  selectedSession.alarms?.wakeAtEnd ? 'Wake alarm' : '',
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-muted)]">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: study
                                ? sub?.color ?? 'var(--accent)'
                                : 'var(--text-muted)',
                            }}
                          />
                          <span className="truncate">
                            {study
                              ? sub
                                ? `${sub.code} · ${sub.name}`
                                : 'Study Session'
                              : selectedSession.blockType === 'sleep'
                                ? 'Sleep Block'
                                : 'Free Time'}
                          </span>
                        </div>
                        <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)] mt-1 leading-snug">
                          {selectedSession.title}
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedSessionId(null)}
                        aria-label="Close session inspector"
                        className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="space-y-1.5 text-[12px] text-[var(--text-secondary)]">
                      <div className="flex items-center gap-2">
                        <CalendarIcon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                        <span>{formatFullDate(selectedSession.date)}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                        <span className="font-mono-num tabular-nums">
                          {formatHourLabel(selectedSession.startHour)} – {formatHourLabel(endHour)} ·{' '}
                          {formatDurationCompact(selectedSession.durationHours)}
                        </span>
                      </div>
                      {selectedSession.location && (
                        <div className="flex items-center gap-2">
                          <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          <span className="truncate">{selectedSession.location}</span>
                        </div>
                      )}
                      {alarmSummary && (
                        <div className="flex items-center gap-2">
                          <Bell className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          <span>{alarmSummary}</span>
                        </div>
                      )}
                    </div>

                    {linkedTaskId && tasks.some(task => task.id === linkedTaskId) && (
                      <button
                        type="button"
                        onClick={() => openPlannerLinkedTask(selectedSession.id, linkedTaskId)}
                        className="text-[12px] text-[var(--accent)] hover:underline"
                      >
                        Open task
                      </button>
                    )}

                    {selectedSession.notes && (
                      <p
                        className="text-[12px] text-[var(--text-secondary)] p-2.5 rounded-lg leading-relaxed"
                        style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
                      >
                        {selectedSession.notes}
                      </p>
                    )}

                    {/* Primary Focus Action for study sessions */}
                    {study && (
                      <button
                        type="button"
                        onClick={() => handleStartFocus(selectedSession.id)}
                        className="w-full py-2 rounded-lg text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-95"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        <Play className="w-3.5 h-3.5" /> Start Focus Session
                      </button>
                    )}

                    {/* Quick Inspector Controls */}
                    <div
                      className="pt-1.5"
                      style={{ borderTop: '1px solid var(--border-subtle)' }}
                    >
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-[var(--text-muted)]">Duration</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleResizeDuration(selectedSession, -0.5)}
                            className="px-2 py-0.5 rounded text-[11.5px] font-mono-num hover:bg-[var(--bg-surface-hover)]"
                            style={{ border: '1px solid var(--border-subtle)' }}
                          >
                            −30m
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResizeDuration(selectedSession, 0.5)}
                            className="px-2 py-0.5 rounded text-[11.5px] font-mono-num hover:bg-[var(--bg-surface-hover)]"
                            style={{ border: '1px solid var(--border-subtle)' }}
                          >
                            +30m
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => toggleCompleted(selectedSession)}
                          className="py-1.5 px-2 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                          style={{ border: '1px solid var(--border-subtle)' }}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          {selectedSession.status === 'completed' ? 'Reopen' : 'Complete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openSessionEditor(selectedSession)}
                          className="py-1.5 px-2 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                          style={{ border: '1px solid var(--border-subtle)' }}
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateNextDay(selectedSession)}
                          className="py-1.5 px-2 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                          style={{ border: '1px solid var(--border-subtle)' }}
                        >
                          <Copy className="w-3.5 h-3.5" /> Copy +1d
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            deleteSession(selectedSession.id);
                            setSelectedSessionId(null);
                          }}
                          className="py-1.5 px-2 rounded-lg text-[12px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center justify-center gap-1.5 transition-colors"
                          style={{ border: '1px solid var(--border-subtle)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Remove
                        </button>
                      </div>
                    </div>
                  </>
                );
              })()}
            </section>
          )}

          {/* Smart Rescheduling Suggestion Panel */}
          {primaryMissed && suggestedSlot && (
            <section
              aria-label="Smart rescheduling"
              className="rounded-xl p-4 space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--accent-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <div
                  className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                  style={{ color: 'var(--accent)' }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Smart Rescheduling
                </div>
                <span className="text-[11px] font-mono-num text-[var(--text-muted)]">
                  {missedSessions.length} missed
                </span>
              </div>

              <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                Missed: <strong className="text-[var(--text-primary)]">{primaryMissed.title}</strong>{' '}
                ({formatShortDate(primaryMissed.date)} · {formatHourLabel(primaryMissed.startHour)}).
              </p>

              <div
                className="p-2.5 rounded-lg text-[12px]"
                style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
              >
                <div className="font-medium text-[var(--text-primary)] font-mono-num">
                  Open Slot: {formatShortDate(suggestedSlot.date)} ·{' '}
                  {formatHourLabel(suggestedSlot.startHour)}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                  {Math.round(primaryMissed.durationHours * 60)} min conflict-free window
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={applySmartReschedule}
                  className="flex-1 py-1.5 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  Apply Slot <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateSession(primaryMissed.id, { status: 'completed' });
                    pushToast('Marked missed session completed');
                  }}
                  title="Mark completed instead"
                  className="px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  style={{ border: '1px solid var(--border-subtle)' }}
                >
                  Done
                </button>
              </div>
            </section>
          )}

          {/* Weekly Study Load & Subject Allocation */}
          <section
            aria-label="Weekly study load"
            className="planner-load rounded-xl p-3.5 space-y-2"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                Weekly Study Load
              </h2>
              <span className="font-mono-num text-[12px] text-[var(--text-secondary)] tabular-nums">
                {weeklyGoalPct}%
              </span>
            </div>

            <div className="space-y-1.5">
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${weeklyGoalPct}%`, backgroundColor: 'var(--accent)' }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                <span className="font-medium text-[var(--text-secondary)]">{weekSummary.completedHours}h completed</span>
                <span>{weekSummary.totalStudyHours}h planned</span>
              </div>
            </div>

            {weekSummary.subjectBreakdown.length > 0 ? (
              <div
                className="pt-2.5 space-y-2"
                style={{ borderTop: '1px solid var(--border-subtle)' }}
              >
                {weekSummary.subjectBreakdown.map(({ subject, hours }) => {
                  const pct =
                    weekSummary.totalStudyHours > 0
                      ? Math.round((hours / weekSummary.totalStudyHours) * 100)
                      : 0;
                  const active = subjectFilter === subject.id;
                  return (
                    <button
                      key={subject.id}
                      type="button"
                      aria-pressed={active}
                  onClick={() => setSubjectFilter(active ? 'all' : subject.id)}
                      className="w-full text-left group space-y-1 rounded-md p-1 -mx-1 hover:bg-[var(--bg-surface-hover)] transition-colors"
                    >
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="flex items-center gap-1.5 text-[var(--text-primary)] font-medium truncate">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: subject.color }}
                          />
                          <span className="truncate">{subject.code}</span>
                        </span>
                        <span className="font-mono-num text-[11px] text-[var(--text-muted)] tabular-nums">
                          {hours}h · {pct}%
                        </span>
                      </div>
                      <div
                        className="h-1 rounded-full overflow-hidden"
                        style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${pct}%`, backgroundColor: subject.color }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[12px] text-[var(--text-muted)] pt-1">
                No study blocks scheduled for this week yet.
              </p>
            )}
          </section>

          {/* Unscheduled Tasks Queue (Drag onto Grid or Auto-Slot) */}
          <section
            aria-label="Unscheduled tasks"
            data-count={unscheduledTasks.length === 0 ? 'empty' : unscheduledTasks.length <= 2 ? 'few' : 'many'}
            className="planner-tasks rounded-xl p-3.5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                Unscheduled Tasks
              </h2>
              <span className="text-[11px] text-[var(--text-secondary)]">{unscheduledTasks.length}</span>
            </div>

            {unscheduledTasks.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)]">
                <CheckCircle2 className="float-left mr-2 text-[var(--accent)]" size={16} />
                <p className="font-semibold">All caught up</p>
                <p className="mt-1">No tasks left to schedule{subjectFilter !== 'all' ? ' for this subject' : ''}.</p>
              </div>
            ) : (
              <div className="space-y-2 min-h-0 overflow-auto" tabIndex={0} role="region" aria-label="Tasks to schedule">
                {unscheduledTasks.map((task) => {
                  const sub = subjects.find((s) => s.id === task.subjectId);
                  return (
                    <div
                      key={task.id}
                      draggable
                      onDragStart={(e) => {
                        const placement = beginPlannerTaskPlacement(task);
                        if (!placement) {
                          e.preventDefault();
                          return;
                        }
                        e.dataTransfer.setData('text/plain', task.id);
                        e.dataTransfer.effectAllowed = 'copy';
                        setDragPayload({ kind: 'task', placement, durationHours: taskBlockDuration(task) });
                      }}
                      onDragEnd={() => {
                        setDragPayload(null);
                        setDragOverCell(null);
                      }}
                      className="p-2 rounded-lg flex items-start gap-2 cursor-grab active:cursor-grabbing hover:bg-[var(--bg-surface-hover)] transition-colors"
                      style={{
                        backgroundColor: 'var(--bg-surface-subtle)',
                        borderInlineStart: '3px solid ' + (sub?.color || 'var(--border-strong)'),
                      }}
                    >
                      <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div title={task.title} className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                          {task.title}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                          {sub?.code ?? 'General'} · {task.estimatedMinutes}m · {task.dueDate ? 'Due ' + task.dueDate : task.dueLabel}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="grid size-7 shrink-0 place-items-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                        title="Choose date and time"
                        aria-label={`Schedule ${task.title} at a specific time`}
                        onClick={() => {
                          const placement = beginPlannerTaskPlacement(task);
                          if (!placement) return pushToast('This task changed. Choose it again.');
                          openQuickCreate(anchorDate, 14, taskBlockDuration(task), task.title, task.subjectId, placement);
                        }}
                      >
                        <Clock size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAutoSlotTask(task)}
                        aria-label={`Auto-schedule ${task.title}${sub ? ' · ' + sub.name : ''}`}
                        title="Find next open slot and schedule"
                        className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)] shrink-0 transition-colors"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          {upcoming.length > 0 && unscheduledTasks.length <= 2 && !selectedSession && !primaryMissed && (
            <section className="planner-next rounded-xl p-3.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <h2 className="font-display text-[13.5px] font-semibold mb-1">Up Next</h2>
              {upcoming.map(session => {
                const sub = subjects.find(item => item.id === session.subjectId);
                const minutes = Math.round((session.startHour - currentHourFloat) * 60);
                const when = session.date !== todayIso
                  ? parseIso(session.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                  : minutes < 60 ? `in ${minutes} min` : `in ${formatDurationCompact(minutes / 60)}`;
                return (
                  <button key={session.id} type="button" title={session.title}
                    onClick={() => { setAnchorDate(session.date); setSelectedSessionId(session.id); }}
                    className="w-full flex gap-2 py-2 items-center rounded-md text-left hover:bg-[var(--bg-surface-hover)]">
                    <span className="size-2 rounded-full shrink-0" style={{ background: sub?.color || 'var(--accent)' }} />
                    <span className="flex-1 min-w-0">
                      <span className="block truncate font-medium text-xs">{session.title}</span>
                      <span className="block truncate text-[11px] text-[var(--text-secondary)]">
                        {sub?.code} · {formatHourLabel(session.startHour)} · {formatDurationCompact(session.durationHours)} · {when}
                      </span>
                    </span>
                    <ChevronRight size={14} />
                  </button>
                );
              })}
            </section>
          )}
        </aside>
      </div>

      {/* Edit Session Modal */}
      <dialog
        ref={editDialogRef}
        aria-labelledby="session-editor-title"
        onClose={() => setEditingSessionId(null)}
        className="m-auto max-h-[90dvh] w-[min(460px,calc(100vw-2rem))] overflow-auto rounded-2xl border border-[var(--border-subtle)] p-0 text-[var(--text-primary)] backdrop:bg-black/45"
        style={{ backgroundColor: 'var(--bg-elevated)', boxShadow: 'var(--shadow-floating)' }}
      >
        {editingSession && (() => {
          const formSession =
            editingSeries && editingEntireSeries
              ? recurringSeriesTemplate(editingSeries, editingSession)
              : editingSession;

          return (
            <div>
              <div
                className="flex items-center justify-between px-5 py-3.5"
                style={{ borderBottom: '1px solid var(--border-subtle)' }}
              >
                <h2
                  id="session-editor-title"
                  className="font-display text-[15px] font-semibold text-[var(--text-primary)]"
                >
                  Edit Scheduled Block
                </h2>
                <button
                  type="button"
                  onClick={() => setEditingSessionId(null)}
                  aria-label="Close edit dialog"
                  className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form
                key={`${editingSession.id}-${editingEntireSeries}`}
                className="p-5 space-y-3.5 text-[12px]"
                onChange={() => setSeriesReview(null)}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (editorBaseline.current?.epoch === undefined || editorBaseline.current.epoch !== getTaskWorkspaceEpoch() ||
                      editorBaseline.current.session !== JSON.stringify(editingSession)) {
                    pushToast('This block changed while you were editing it. Reopen the editor to review it.');
                    return;
                  }
                  const data = new FormData(e.currentTarget);
                  const title = String(data.get('title') ?? '').trim();
                  if (!title) {
                    pushToast('Enter a block title.');
                    return;
                  }
                  const date = String(data.get('date') ?? '');
                  const timing = readSessionTimeFields(data);
                  const slot = { date, ...timing, zone };
                  if (!slotAllowed(slot)) return;

                  const fields = readCalendarBlockFields(data);
                  // Preserve explicitly excluded study blocks and the subject on exact task links.
                  if (formSession.blockType === 'study' && formSession.countsTowardStudy === false &&
                    fields.blockType === 'study') fields.countsTowardStudy = false;
                  const subjectId = editingSession.linkedTaskId ? editingSession.subjectId :
                    fields.blockType === 'study' ? String(data.get('subject') ?? '') : '';
                  if (editingEntireSeries) {
                    if (!editingSeries || !updateRecurringSeries || !legacyArchive ||
                        editorBaseline.current?.series !== JSON.stringify(editingSeries)) {
                      pushToast('The series changed while you were editing it. Reopen the editor to review it.');
                      return;
                    }
                    const weekdays = plannerWeekdays(data.getAll('repeat-day').map(Number));
                    if (!weekdays) {
                      pushToast('Choose at least one weekday.');
                      return;
                    }
                    const preview = previewPlannerSeriesEdit(legacyArchive, savedSessions, removedOccurrences,
                      editingSession.id, { ...slot, ...fields, title, subjectId, weekdays });
                    if (!preview) {
                      pushToast('This recurring series is no longer available.');
                      return;
                    }
                    if (seriesReview?.fingerprint !== preview.fingerprint) {
                      setSeriesReview(preview);
                      return;
                    }
                    updateRecurringSeries(preview.seriesId, title, timing.startHour, timing.durationHours,
                      fields, subjectId, weekdays);
                  } else {
                    const location = String(data.get('location') ?? '').trim() || undefined;
                    const notes = String(data.get('notes') ?? '').trim() || undefined;
                    if (!updatePlannerSlot(editingSession, { title, date, ...timing, ...fields, subjectId, location, notes })) return;
                  }
                  setSeriesReview(null);
                  setEditingSessionId(null);
                }}
              >
                {editingSeries && updateRecurringSeries && (
                  <label className="grid gap-1">
                    <span className="font-medium text-[var(--text-secondary)]">Apply changes to</span>
                    <select
                      name="scope"
                      value={editingEntireSeries ? 'series' : 'one'}
                      onChange={(event) => {
                        setSeriesReview(null);
                        setEditScope({ id: editingSessionId, series: event.target.value === 'series' });
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)]"
                    >
                      <option value="one">This occurrence only</option>
                      <option value="series">Entire recurring series</option>
                    </select>
                  </label>
                )}

                <label className="grid gap-1">
                  <span className="font-medium text-[var(--text-secondary)]">Title</span>
                  <input
                    name="title"
                    required
                    defaultValue={formSession.title}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[13px] text-[var(--text-primary)]"
                  />
                </label>

                <label className="grid gap-1">
                  <span className="font-medium text-[var(--text-secondary)]">Date</span>
                  <input
                    name="date"
                    type="date"
                    required
                    defaultValue={formSession.date}
                    readOnly={editingEntireSeries}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-[13px] text-[var(--text-primary)]"
                  />
                </label>

                <SessionTimeFields
                  startHour={formSession.startHour}
                  durationHours={formSession.durationHours}
                />

                <CalendarBlockFields session={formSession} subjects={subjects}
                  lockedTaskStudy={Boolean(formSession.linkedTaskId)} />

                {editingSeries && editingEntireSeries && (
                  <RepeatWeekdays selected={recurringWeekdays(editingSeries)} />
                )}

                {editingEntireSeries && seriesReview && (
                  <section aria-label="Recurring series preview" className="grid gap-2 rounded-lg border border-[var(--border-subtle)] p-3">
                    <p role="status">Affected dates from {formatShortDate(seriesReview.from)} to {formatShortDate(seriesReview.through)}</p>
                    {seriesReview.affected.length ? (
                      <ul className="grid max-h-40 gap-1 overflow-auto">
                        {seriesReview.affected.map(item => (
                          <li key={item.id}>
                            {formatFullDate(item.date)} · {item.change}
                            {item.previousStart !== undefined && ` · ${formatHourLabel(item.previousStart)}`}
                            {item.nextStart !== undefined &&
                              ` ${item.previousStart !== undefined ? '→ ' : '· '}${formatHourLabel(item.nextStart)}`}
                          </li>
                        ))}
                      </ul>
                    ) : <p>No changes during these four weeks.</p>}
                    <p>The whole series will be updated. Moved dates and removed occurrences are preserved.</p>
                  </section>
                )}

                {!editingEntireSeries && (
                  <div className="grid gap-3 pt-1 border-t border-[var(--border-subtle)]">
                    <label className="grid gap-1">
                      <span className="font-medium text-[var(--text-secondary)]">
                        Location (optional)
                      </span>
                      <input
                        name="location"
                        defaultValue={editingSession.location ?? ''}
                        placeholder="e.g., Science Library · Desk 4B"
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-[12.5px] text-[var(--text-primary)]"
                      />
                    </label>
                    <label className="grid gap-1">
                      <span className="font-medium text-[var(--text-secondary)]">
                        Session notes (optional)
                      </span>
                      <textarea
                        name="notes"
                        rows={2}
                        defaultValue={editingSession.notes ?? ''}
                        placeholder="Key problem numbers or focus goals..."
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-[12.5px] text-[var(--text-primary)] resize-none"
                      />
                    </label>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    disabled={editingEntireSeries}
                    onClick={() => {
                      if (editorBaseline.current?.epoch === undefined || editorBaseline.current.epoch !== getTaskWorkspaceEpoch() ||
                      editorBaseline.current.session !== JSON.stringify(editingSession)) {
                        pushToast('This block changed while you were editing it. Reopen the editor to review it.');
                        return;
                      }
                      deleteSession(editingSession.id);
                      setEditingSessionId(null);
                      setSelectedSessionId(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:invisible"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingSessionId(null)}
                      className="px-3.5 py-1.5 rounded-lg text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg text-[12.5px] font-medium"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      {editingEntireSeries ? (seriesReview ? 'Apply to series' : 'Preview changes') : 'Save Changes'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          );
        })()}
      </dialog>

      {/* Quick-Create Session Modal (pre-filled from clicked slot or Schedule Block button) */}
      <dialog
        ref={createDialogRef}
        aria-labelledby="quick-create-title"
        onClose={() => setQuickCreateDraft(null)}
        className="m-auto max-h-[90dvh] w-[min(460px,calc(100vw-2rem))] overflow-auto rounded-2xl border border-[var(--border-subtle)] p-0 text-[var(--text-primary)] backdrop:bg-black/45"
        style={{ backgroundColor: 'var(--bg-elevated)', boxShadow: 'var(--shadow-floating)' }}
      >
        {quickCreateDraft && (
          <div>
            <div
              className="flex items-center justify-between px-5 py-3.5"
              style={{ borderBottom: '1px solid var(--border-subtle)' }}
            >
              <h2
                id="quick-create-title"
                className="font-display text-[15px] font-semibold text-[var(--text-primary)]"
              >
                Schedule Block
              </h2>
              <button
                type="button"
                onClick={() => setQuickCreateDraft(null)}
                aria-label="Close schedule modal"
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              key={`${quickCreateDraft.date}-${quickCreateDraft.startHour}-${quickCreateDraft.durationHours}`}
              className="p-5 space-y-3.5 text-[12px]"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const title = String(data.get('title') ?? '').trim();
                if (!title) {
                  pushToast('Enter a block title.');
                  return;
                }
                const date = String(data.get('date') ?? '');
                const timing = readSessionTimeFields(data);
                if (!slotAllowed({ date, ...timing })) return;
                if (quickCreateDraft.taskPlacement) {
                  const id = addPlannerTaskSession(quickCreateDraft.taskPlacement, {
                    title, date, ...timing,
                    location: String(data.get('location') ?? '').trim(),
                    alarms: readCalendarBlockFields(data).alarms,
                  });
                  if (id) {
                    setAnchorDate(date);
                    setSelectedSessionId(id);
                    setQuickCreateDraft(null);
                  }
                  return;
                }
                const dayIndex = getWeekdayIndex(date);
                const weekdays =
                  quickRepeat === 'daily'
                    ? [0, 1, 2, 3, 4, 5, 6]
                    : quickRepeat === 'weekly'
                      ? plannerWeekdays(data.getAll('repeat-day').map(Number))
                      : [];
                if (!weekdays) {
                  pushToast('Choose at least one weekday to repeat.');
                  return;
                }
                const fields = readCalendarBlockFields(data);
                const location = String(data.get('location') ?? '').trim();
                addSession(
                  {
                    ...fields,
                    title,
                    subjectId:
                      fields.blockType === 'study' ? String(data.get('subject') ?? '') : '',
                    dayIndex,
                    date,
                    ...timing,
                    status: 'upcoming',
                    recurring: weekdays.length > 0,
                    location:
                      location || (fields.blockType === 'study' ? 'Study Workspace' : undefined),
                  },
                  weekdays,
                );
                setAnchorDate(date);
                setQuickCreateDraft(null);
              }}
            >
              <label className="grid gap-1">
                <span className="font-medium text-[var(--text-secondary)]">Block title</span>
                <input
                  name="title"
                  required
                  autoFocus
                  defaultValue={quickCreateDraft.title ?? ''}
                  placeholder="e.g., Vector Calculus Problem Set"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[13px] text-[var(--text-primary)]"
                />
              </label>

              <label className="grid gap-1">
                <span className="font-medium text-[var(--text-secondary)]">Date</span>
                <input
                  name="date"
                  type="date"
                  required
                  defaultValue={quickCreateDraft.date}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-[13px] text-[var(--text-primary)]"
                />
              </label>

              <SessionTimeFields
                startHour={quickCreateDraft.startHour}
                durationHours={quickCreateDraft.durationHours}
              />

              <CalendarBlockFields
                session={
                  quickCreateDraft.subjectId
                    ? ({ subjectId: quickCreateDraft.subjectId } as StudySession)
                    : undefined
                }
                subjects={subjects}
                lockedTaskStudy={Boolean(quickCreateDraft.taskPlacement)}
              />

              {quickCreateDraft.taskPlacement ? (
                <p className="text-[var(--text-secondary)]">This task is scheduled as one study block. It does not repeat.</p>
              ) : <label className="grid gap-1">
                <span className="font-medium text-[var(--text-secondary)]">Repeat</span>
                <select
                  value={quickRepeat}
                  onChange={(e) => setQuickRepeat(e.target.value as typeof quickRepeat)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)]"
                >
                  <option value="once">Does not repeat</option>
                  <option value="daily">Every day</option>
                  <option value="weekly">Selected weekdays</option>
                </select>
              </label>}

              {!quickCreateDraft.taskPlacement && quickRepeat === 'weekly' && (
                <RepeatWeekdays selected={[getWeekdayIndex(quickCreateDraft.date)]} />
              )}

              <label className="grid gap-1">
                <span className="font-medium text-[var(--text-secondary)]">
                  Location (optional)
                </span>
                <input
                  name="location"
                  placeholder="e.g., Science Library"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-[12.5px] text-[var(--text-primary)]"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickCreateDraft(null)}
                  className="px-3.5 py-1.5 rounded-lg text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg text-[12.5px] font-medium"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  Schedule Block
                </button>
              </div>
            </form>
          </div>
        )}
      </dialog>
    </div>
  );
};
