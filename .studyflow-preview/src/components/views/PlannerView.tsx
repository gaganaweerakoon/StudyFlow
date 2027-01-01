import { validSeriesEnd, endHint } from '../../study/seriesEnd';
import { RemoveBlock } from '../shell/RemoveBlock';
import { occurrenceKey, type Scope } from '../../study/seriesChange';
import {PlannerNavigator} from '../planner/PlannerNavigator'
import {PlannerSubjects} from '../planner/PlannerSubjects'
import {Button} from '../ui/button'
import {Tabs,TabsList,TabsTrigger} from '../ui/tabs'
import {Badge} from '../ui/badge'
import './planner.css';
import '../planner/plannerViews.css'
import {DayEvent,DaySummary,MonthGrid,Agenda} from '../planner/PlannerViews'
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
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

import { useApp } from '../../context/AppContext';
import { recurringSeriesTemplate, recurringWeekdays } from '../../desktop/legacy';
import { previewPlannerSeriesEdit, type PlannerSeriesPreview } from '../../study/plannerSeriesPreview';
import { plannerWeekdays, validPlannerSlot } from '../../study/plannerSlot';
import type { StudySession, TaskItem } from '../../types/studyflow';
import { layoutCalendarDay } from '../../utils/calendarLayout';
import { plannedBlocksForDay } from '../../utils/workspaceMetrics';
import { formatHourLabel } from '../../utils/studyLogic';
import { scheduledPlannerTaskIds, type TaskPlacement } from '../../utils/taskPlannerLink';
import { CalendarBlockFields, readCalendarBlockFields, RepeatWeekdays, RepeatEnd } from '../shell/CalendarBlockFields';
import { readSessionTimeFields, SessionTimeFields } from '../shell/SessionTimeFields';
import {
  addDays,
  addMonths,
  DEFAULT_HOUR_HEIGHT,
  formatDurationCompact,
  formatFullDate,
  formatMonthYear,
  formatShortDate,
  formatWeekRange,
  getWeekdayIndex,
  getWeekStart,
  HOURS,
  isStudyBlock,
  MAX_HOUR_HEIGHT,
  parseIso,
  WEEKDAY_SHORT,
  type AgendaStatusFilter,
  type DragPayload,
  type PlannerMode,
} from '../planner/plannerHelpers';

function initialMode(): PlannerMode {
  const tab=location.hash.split('/')[1]
  return tab==='day'||tab==='month'||tab==='agenda'?tab:'week'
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

  const [viewMode, setViewMode] = useState<PlannerMode>(()=>initialMode());
  useEffect(()=>{
    const sync=()=>{if(location.hash.startsWith('#planner')) setViewMode(initialMode())}
    window.addEventListener('hashchange',sync)
    return ()=>window.removeEventListener('hashchange',sync)
  },[])
  const [anchorDate, setAnchorDate] = useState<string>(todayIso);
  useEffect(() => {
    setCalendarProjectionAnchor?.(anchorDate);
    return () => setCalendarProjectionAnchor?.(null);
  }, [anchorDate, setCalendarProjectionAnchor]);
  const [hidden, setHidden] = useState<Set<string>>(()=>new Set());
  const [studyOnly, setStudyOnly] = useState<boolean>(false);
  const [agendaQuery, setAgendaQuery] = useState<string>('');
  const [agendaStatus, setAgendaStatus] = useState<AgendaStatusFilter>('all');
  const [agendaScope, setAgendaScope] = useState<'week' | 'all'>('all');

  const [collapsed,setCollapsed] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const rail = useRef<HTMLElement>(null);
  const railButton = useRef<HTMLButtonElement>(null);
  const [selectedSessionId, selectSession] = useState<string | null>(null);
  const setSelectedSessionId = (id: string | null) => {
    selectSession(id);
    if (id) setCollapsed(false);
    if (id && railButton.current?.offsetWidth) setRailOpen(true);
    if (id) rail.current?.scrollTo(0, 0);
  };
  useEffect(() => {
    if (!calendarEventToOpen) return;
    setAnchorDate(calendarEventToOpen.date);
    setSelectedSessionId(calendarEventToOpen.id);
    setHidden(new Set());
    setStudyOnly(false);
    clearCalendarEventToOpen();
  }, [calendarEventToOpen, clearCalendarEventToOpen]);
  React.useLayoutEffect(() => {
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
  const [editScope, setEditScope] = useState<Scope>('one');
  const [removal, setRemoval] = useState<{session: StudySession; initial: Scope} | null>(null);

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

  React.useLayoutEffect(() => {
    const dialog = editDialogRef.current;
    if (!dialog) return;
    if (editingSession && !dialog.open) dialog.showModal();
    if (!editingSession && dialog.open) dialog.close();
  }, [editingSession]);

  React.useLayoutEffect(() => {
    const dialog = createDialogRef.current;
    if (!dialog) return;
    if (quickCreateDraft && !dialog.open) dialog.showModal();
    if (!quickCreateDraft && dialog.open) dialog.close();
  }, [quickCreateDraft]);

  const editingSeriesId = /^legacy-series-(\d+)-/.exec(editingSession?.id ?? '')?.[1];
  const editingSeries = recurringSeries.find((row) => row.id === Number(editingSeriesId));
  const editingEntireSeries = editScope !== 'one';

  const openSessionEditor = (session: StudySession) => {
    const seriesId = /^legacy-series-(\d+)-/.exec(session.id)?.[1];
    editorBaseline.current = {
      epoch: getTaskWorkspaceEpoch(),
      session: JSON.stringify(session),
      series: JSON.stringify(recurringSeries.find(row => row.id === Number(seriesId))) ?? '',
    };
    setEditScope('one');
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

  // Keep the original subject-only behavior when a subset is selected.
  // Do not filter the source used for conflict detection or weekly totals.
  const included = useMemo(()=>hidden.size
    ? new Set(subjects.filter(s=>!hidden.has(s.id)).map(s=>s.id))
    : null,[subjects,hidden])
  const visibleSessions = useMemo(() => {
    return sessions.filter((ses) => {
      if ((studyOnly || included) && !isStudyBlock(ses)) return false;
      if (included && !included.has(ses.subjectId)) return false;
      return true;
    });
  }, [sessions, included, studyOnly]);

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
      setFitHeight(Math.max(24, (viewport.clientHeight - heading) / HOURS.length));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(header);
    return () => observer.disconnect();
  }, [viewMode]);
  const [scale, setScale] = useState(1);
  const hourHeight = (fitHeight || DEFAULT_HOUR_HEIGHT) * scale;
  const anchor = useRef<{hour:number, y:number} | null>(null);
  React.useLayoutEffect(() => {
    const el = gridScrollRef.current;
    if (!el) return;
    if (scale === 1) el.scrollTop = 0;
    else if (anchor.current) el.scrollTop = anchor.current.hour * hourHeight - anchor.current.y;
    anchor.current = null;
  }, [hourHeight, scale, viewMode]);

  React.useLayoutEffect(() => {
    const el = gridScrollRef.current;
    if (!el || !fitHeight) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
          !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const y = Math.max(0, event.clientY - el.getBoundingClientRect().top - (headerRef.current?.offsetHeight ?? 0));
      anchor.current = {hour:(el.scrollTop+y)/hourHeight, y};
      const delta = event.deltaY * (event.deltaMode === 1 ? 30 : event.deltaMode === 2 ? 120 : 1);
      setScale(prev => Math.max(1, Math.min(MAX_HOUR_HEIGHT / fitHeight,
        prev * Math.exp(Math.max(-0.25, Math.min(0.25, -delta * 0.002))))));
    };
    el.addEventListener('wheel', wheel, {passive:false});
    return () => el.removeEventListener('wheel', wheel);
  }, [viewMode, fitHeight, hourHeight]);
  const sizingHint = 'Ctrl + scroll to zoom. Middle-click or press 0 to fit.';
  const motionQuery = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)'), []);
  const [systemReduced, setSystemReduced] = useState(motionQuery.matches);
  useEffect(() => {
    const update = () => setSystemReduced(motionQuery.matches);
    motionQuery.addEventListener('change', update);
    update();
    return () => motionQuery.removeEventListener('change', update);
  }, [motionQuery]);
  const reduceMotion = preferences.reducedMotion || systemReduced;
  React.useLayoutEffect(() => {
    // Stop a smooth jump already in flight without moving the reading position.
    const el = gridScrollRef.current;
    if (reduceMotion && el) el.scrollTo({ top: el.scrollTop, behavior: 'instant' });
  }, [reduceMotion]);
  React.useLayoutEffect(()=>{
    const viewport=gridScrollRef.current
    const day=headerRef.current?.querySelector<HTMLElement>('[data-anchor="true"]')
    if(viewMode!=='week'||!viewport||!day) return
    const left=day.getBoundingClientRect().left-viewport.getBoundingClientRect().left
    const axis=headerRef.current?.firstElementChild?.clientWidth??60
    if(left<axis||left+day.offsetWidth>viewport.clientWidth){
      viewport.scrollLeft+=left-(viewport.clientWidth+axis-day.offsetWidth)/2
    }
  },[viewMode,anchorDate])

  const scrollToNow = () => {
    const el = gridScrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: Math.max(0, (currentHourFloat - 2) * hourHeight),
      behavior: reduceMotion ? 'instant' : 'smooth',
    });
  };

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
      .filter((t) => !included || included.has(t.subjectId))
      .sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority] || a.dueDate.localeCompare(b.dueDate));
  }, [tasks, sessions, included, now]);

  // Compare civil dates in the same calendar zone used by the now line.
  const upcoming = useMemo(() => visibleSessions
    .filter(s => s.status === 'upcoming' && isStudyBlock(s) &&
      (s.date > todayIso || (s.date === todayIso && s.startHour > currentHourFloat)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startHour - b.startHour)
    .slice(0, 3), [visibleSessions, todayIso, currentHourFloat]);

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
    if(viewMode==='agenda')setAgendaScope('week')
    if (viewMode === 'day') {
      setAnchorDate((prev) => addDays(prev, direction));
    } else if (viewMode === 'month') {
      setAnchorDate((prev) => addMonths(prev, direction));
    } else {
      setAnchorDate((prev) => addDays(prev, direction * 7));
    }
  };

  const [navigatorReset,resetNavigator]=useState(0)
  function navigateTo(iso:string){
    setAnchorDate(iso)
    setSelectedSessionId(null)
    if(viewMode==='agenda') setAgendaScope('week')
    if(railButton.current?.offsetWidth){
      setRailOpen(false)
      railButton.current.focus()
    }
  }
  const handleJumpToday = () => {
    resetNavigator(v=>v+1)
    if(viewMode==='agenda')setAgendaScope('week')
    setAnchorDate(todayIso);
    if (viewMode === 'week' || viewMode === 'day') {
      scrollToNow();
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
    if (viewMode === 'month') return formatMonthYear(anchorDate);
    if (viewMode === 'agenda' && agendaScope==='all') return 'All scheduled sessions';
    return formatWeekRange(weekDays[0].date, weekDays[6].date);
  }, [viewMode, activeDayObj.date, anchorDate, agendaScope, weekDays]);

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

  const commonProps={
    anchor:anchorDate,today:todayIso,subjects,selected:selectedSessionId,inspect:setSelectedSessionId
  }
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
    const heightPx = Math.max(4, (to - from) * hourHeight - 2);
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
        data-study={!isFree && !isSleep} data-selected={isSelected} data-tall={heightPx>=72} data-short={heightPx<34} data-deep={heightPx>=101}
        style={{...blockStyle,'--course':ses.status==='missed'?'#e11d48':color} as React.CSSProperties}
      >
        <button type="button" className="absolute inset-0 cursor-pointer rounded-lg"
          onClick={() => setSelectedSessionId(ses.id)}
          onDoubleClick={() => openSessionEditor(ses)}
          aria-label={`${ses.title}, ${formatHourLabel(from)} to ${formatHourLabel(to % 24)}${continued ? ', continued' : ''}`}
          title={`${ses.title} · ${formatHourLabel(from)}–${formatHourLabel(to % 24)}${ses.location?' · '+ses.location:''} · ${ses.status} · Click to inspect, double-click to edit`}
        />
        {viewMode==='day' ? <DayEvent session={ses} subject={sub} from={from} to={to}
          height={heightPx} continued={continued} alarm={hasAlarm}/> :
        <div aria-hidden="true" className="pointer-events-none px-2 py-1 select-none">
          <div className="flex items-center gap-1 min-w-0">
            {isSleep ? (
              <Moon className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
            ) : isFree ? (
              <Coffee className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
            ) : ses.status === 'completed' && heightPx<56 ? (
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
              className="truncate text-[11.5px] leading-tight font-medium text-[var(--text-primary)]"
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
              {formatHourLabel(from).replace(':00 ', ' ').replace(/ ([AP]M)$/, (_, suffix) =>
                formatHourLabel(to % 24).endsWith(suffix) ? '' : ' ' + suffix)}–{formatHourLabel(to % 24).replace(':00 ', ' ')}
              {continued ? ' · Cont.' : ''}
              {ses.status === 'missed' ? ' · Missed' : ''}
            </div>
          )}

          {heightPx >= 56 && (
            <div className="pl-event-info">
              {ses.status==='completed' && <CheckCircle2 size={12}/>}
              <span>{ses.blockType==='class'?'Class · '+(sub?.code||'Unassigned'):isSleep?'Sleep block':isFree?'Free time':sub?.code||'Study'}</span>
              {ses.location && !isSleep && !isFree && <span className="pl-location"> · {ses.location}</span>}
            </div>
          )}
        </div>}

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
      <div className="planner-toolbar">
        <div className="pl-title">
          <h1>Study Planner</h1>
          <p><b>{weekSummary.totalStudyHours}h</b> planned this week · <b>{weekSummary.completedCount}</b> completed</p>
        </div>
        <div className="pl-tools">
          <div className="pl-step">
            <Button variant="ghost" size="icon-sm" aria-label={`Previous ${viewMode}`} onClick={()=>handleStep(-1)}><ChevronLeft/></Button>
            <Button variant="ghost" size="sm" onClick={handleJumpToday}>Today</Button>
            <Button variant="ghost" size="icon-sm" aria-label={`Next ${viewMode}`} onClick={()=>handleStep(1)}><ChevronRight/></Button>
          </div>
          <Tabs value={viewMode} onValueChange={v=>setViewMode(v as PlannerMode)}>
            <TabsList aria-label="Calendar view mode">
              {(['day','week','month','agenda'] as const).map(mode=>
                <TabsTrigger key={mode} value={mode} aria-controls="planner-panel" className="capitalize">{mode}</TabsTrigger>)}
            </TabsList>
          </Tabs>
          <Button className="pl-create" onClick={()=>openQuickCreate(anchorDate,14,1.5)}>
            <Plus/>Schedule Block
          </Button>
          <Button ref={railButton} variant="outline" aria-label="Calendar, subject filters and tasks" aria-controls="planner-rail"
            aria-expanded={railOpen} onClick={()=>setRailOpen(!railOpen)} className="planner-toggle">
            <PanelRight size={15}/> Tools{hidden.size>0 && ' •'}
          </Button>
        </div>
      </div>
      {/* Main Split: Calendar Workspace + Right Inspector & Planning Rail */}
      <div className="planner-split" data-collapsed={collapsed}>
        {/* Calendar Container */}
        <div
          id="planner-panel" data-mode={viewMode} role="tabpanel" aria-label={viewMode + ' calendar'}
          className="planner-calendar min-w-0 min-h-0 rounded-xl overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="pl-period">
            <CalendarIcon size={17}/><h2 aria-live="polite">{periodLabel}</h2>
            {hidden.size>0 && <Button size="sm" variant="ghost" className="pl-reset" onClick={()=>setHidden(new Set())}
              aria-label="Reset subject filters">{subjects.length-hidden.size}/{subjects.length} subjects <X/></Button>}
            {(viewMode==='day'||viewMode==='week') && <Button variant="ghost" size="sm" onClick={scrollToNow}
              title="Scroll to current time" aria-label="Current time"><Clock/><span>Current time</span></Button>}
            <Button variant="ghost" size="icon-sm" className="pl-desktop-toggle"
              aria-controls="planner-rail" aria-expanded={!collapsed}
              title={collapsed?'Show planning tools':'Hide planning tools'}
              aria-label={collapsed?'Show planning tools':'Hide planning tools'}
              onClick={()=>setCollapsed(value=>!value)}><PanelRight/></Button>
          </div>
          {/* Week or Day Time-Grid */}
          {(viewMode === 'week' || viewMode === 'day') && (
            <div ref={gridScrollRef} tabIndex={0} role="region" aria-label="Calendar hours"
              title={sizingHint} aria-description={sizingHint}
              onMouseDown={e=>{if(e.button===1){e.preventDefault();setScale(1)}}}
              onKeyDown={e=>{if(e.key==='0'&&!e.ctrlKey&&!e.metaKey){e.preventDefault();setScale(1)}}}
              className="h-full overflow-auto overscroll-contain">
              <div className={viewMode === 'week' ? 'min-w-[588px]' : 'min-w-[340px]'}>
                {/* Sticky Day Headers + Daily Workload Indicator */}
                <div
                  ref={headerRef} className="pl-days sticky top-0 z-20 grid"
                  style={{
                    gridTemplateColumns:
                      viewMode === 'week' ? 'var(--pl-axis) repeat(7, minmax(0, 1fr))' : '72px 1fr',
                    borderBottom: '1px solid var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface-subtle)',
                  }}
                >
                  <div className="sticky left-0 bg-[var(--bg-surface-subtle)] z-10 px-1 text-[11px] font-mono-num text-[var(--text-secondary)] text-center self-center" title={zone}>
                    UTC<span className="block whitespace-nowrap">{timezoneLabel.slice(3)}</span>
                  </div>
                  {displayedDays.map((d) => {
                    const loadHrs = getWorkloadForDate(d.date);
                    const completedHrs = plannedBlocksForDay(sessions, d.date).filter(block => block.session.status === 'completed').reduce((sum, block) => sum + block.to - block.from, 0);
                    const loadPct = loadHrs > 0 ? Math.min(100, Math.round(completedHrs / loadHrs * 100)) : 0;
                    if(viewMode==='day')return <DaySummary key={d.date} planned={loadHrs} completed={completedHrs}
                      count={layoutCalendarDay(sessions,d.date).length} add={()=>openQuickCreate(d.date,10,1)}
                      label={`Add block on ${d.short} ${d.num}`}/>
                    const isFocusedDay = d.date === anchorDate;

                    return (
                      <div
                        key={d.date}
                        className="p-2 transition-colors" data-anchor={isFocusedDay}
                        style={{
                          borderLeft: '1px solid var(--border-subtle)',
                          backgroundColor:
                            isFocusedDay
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
                            className="flex min-h-6 items-center gap-1.5 text-left group rounded-md focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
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
                            className="grid size-6 shrink-0 place-items-center rounded-md text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] transition-colors"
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
                              className="sf-progress h-full origin-left rounded-full"
                              style={{
                                transform: `scaleX(${loadPct / 100})`,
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
                      viewMode === 'week' ? 'var(--pl-axis) repeat(7, minmax(0, 1fr))' : '72px 1fr',
                    height: HOURS.length * hourHeight,
                  }}
                >
                  {/* Hour Labels */}
                  <div className="sticky left-0 z-[11] bg-[var(--bg-surface)] select-none">
                    {displayedDays.some(day => day.isToday) && (
                      <span className="absolute inset-x-0 z-10 text-center text-white rounded text-[10px] leading-4 bg-rose-600 pointer-events-none"
                        style={{top: Math.max(0, Math.min(HOURS.length * hourHeight - 16, currentHourFloat * hourHeight - 8))}}>
                        {formatHourLabel(currentHourFloat)}
                      </span>
                    )}
                    {HOURS.map((h) => (
                      <div
                        key={h}
                        className="pr-2.5 text-right text-[10.5px] font-mono-num text-[var(--text-muted)]"
                        style={{ height: hourHeight, paddingTop: hourHeight < 20 ? 0 : 3, overflow:"hidden", lineHeight:"14px" }}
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

          {viewMode==='month' && <MonthGrid {...commonProps} sessions={sessions} visible={visibleSessions}
            create={date=>openQuickCreate(date,14,1)}
            openDay={date=>{setAnchorDate(date);setViewMode('day')}}/>}
          {viewMode==='agenda' && <Agenda {...commonProps} groups={agendaGroups}
            query={agendaQuery} search={setAgendaQuery} scope={agendaScope} setScope={setAgendaScope}
            status={agendaStatus} setStatus={setAgendaStatus} start={handleStartFocus}
            reset={()=>{setAgendaQuery('');setAgendaStatus('all');setAgendaScope('all');setHidden(new Set());setStudyOnly(false)}}
            create={date=>openQuickCreate(date,14,1.5)}
            edit={session=>{setSelectedSessionId(session.id);openSessionEditor(session)}}/>}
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
                            {selectedSession.blockType === 'class' ? 'Class · ' + (sub?.name || 'Unassigned') : study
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
                            setRemoval({ session: selectedSession, initial: 'one' });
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

          <PlannerNavigator key={navigatorReset} anchor={anchorDate} today={todayIso}
            showWeek={viewMode==='week'||viewMode==='agenda'&&agendaScope==='week'} pick={navigateTo}/>
          <PlannerSubjects subjects={subjects} hidden={hidden} change={next=>{
            setHidden(next)
            if(selectedSession && next.has(selectedSession.subjectId)) setSelectedSessionId(null)
          }} studyOnly={studyOnly} setStudyOnly={setStudyOnly} progress={weeklyGoalPct} summary={weekSummary}/>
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
              <Badge variant="secondary">{unscheduledTasks.length}</Badge>
            </div>

            {unscheduledTasks.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)]">
                <CheckCircle2 className="float-left mr-2 text-[var(--accent)]" size={16} />
                <p className="font-semibold">All caught up</p>
                <p className="mt-1">No tasks left to schedule{hidden.size ? ' for these subjects' : ''}.</p>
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
      {removal && <RemoveBlock {...removal} close={scope => {
        setRemoval(null);
        if (scope) {
          setEditingSessionId(null);
          setSelectedSessionId(null);
        }
      }}/>}
      <dialog
        ref={editDialogRef}
        aria-labelledby="session-editor-title"
        onClose={event => { if (!event.currentTarget.open) setEditingSessionId(null); }}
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
                key={editingSession.id + (editingEntireSeries && savedSessions.some(row => row.id === editingSession.id) ? "-template" : "")}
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
                    (fields.blockType === 'study' || fields.blockType === 'class') ? String(data.get('subject') ?? '') : '';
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
                    const endDate = String(data.get('repeat-end') ?? '');
                    const first = editScope === 'future' ? date : String(editingSeries.valid_from || '');
                    if (!validSeriesEnd(first, weekdays, endDate)) { pushToast(endHint); return; }
                    const details = { location: String(data.get('location') ?? '').trim(), notes: String(data.get('notes') ?? '').trim() };
                    const preview = previewPlannerSeriesEdit(legacyArchive, savedSessions, removedOccurrences,
                      editingSession.id, { ...slot, ...fields, ...details, title, subjectId, weekdays, endDate });
                    if (!preview) {
                      pushToast('This recurring series is no longer available.');
                      return;
                    }
                    if (seriesReview?.fingerprint !== preview.fingerprint) {
                      setSeriesReview(preview);
                      return;
                    }
                    updateRecurringSeries(preview.seriesId, title, timing.startHour, timing.durationHours,
                      fields, subjectId, weekdays, editScope === 'future' ? editingSession.id : undefined,
                      details, endDate);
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
                      value={editScope}
                      onChange={(event) => {
                        setSeriesReview(null);
                        setEditScope(event.target.value as Scope);
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)]"
                    >
                      <option value="one">This occurrence only</option>
                      <option value="future">This and future occurrences</option>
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
                    defaultValue={editingEntireSeries ? occurrenceKey(editingSession.id)?.[2] : formSession.date}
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
                  <>
                    <RepeatWeekdays selected={recurringWeekdays(editingSeries)} />
                    <RepeatEnd value={editingSeries.valid_until}
                      min={editScope === 'future' ? occurrenceKey(editingSession.id)?.[2] : String(editingSeries.valid_from || '')} />
                  </>
                )}

                {editingEntireSeries && seriesReview && (
                  <section aria-label="Recurring series preview" className="grid gap-2 rounded-lg border border-[var(--border-subtle)] p-3">
                    <strong>{seriesReview.endDate ? 'Repeats through ' + formatFullDate(seriesReview.endDate) : 'No end date'}</strong>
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
                    <p>{editScope === 'future' ? 'Updates repeats from ' + occurrenceKey(editingSession.id)?.[2] + ' onward.' : 'Updates the entire series, including past dates.'} This four-week preview excludes individually edited and removed blocks.</p>
                  </section>
                )}

                <div className="grid gap-3 pt-1 border-t border-[var(--border-subtle)]">
                    <label className="grid gap-1">
                      <span className="font-medium text-[var(--text-secondary)]">
                        Location (optional)
                      </span>
                      <input
                        name="location"
                        defaultValue={formSession.location ?? ''}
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
                        defaultValue={formSession.notes ?? ''}
                        placeholder="Key problem numbers or focus goals..."
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-[12.5px] text-[var(--text-primary)] resize-none"
                      />
                    </label>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (editorBaseline.current?.epoch === undefined || editorBaseline.current.epoch !== getTaskWorkspaceEpoch() ||
                      editorBaseline.current.session !== JSON.stringify(editingSession)) {
                        pushToast('This block changed while you were editing it. Reopen the editor to review it.');
                        return;
                      }
                      setRemoval({session: editingSession, initial: editScope});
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
        onClose={event => { if (!event.currentTarget.open) setQuickCreateDraft(null); }}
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
                const endDate = String(data.get('repeat-end') ?? '');
                if (!validSeriesEnd(date, weekdays, endDate)) { pushToast(endHint); return; }
                const fields = readCalendarBlockFields(data);
                const location = String(data.get('location') ?? '').trim();
                addSession(
                  {
                    ...fields,
                    title,
                    subjectId:
                      (fields.blockType === 'study' || fields.blockType === 'class') ? String(data.get('subject') ?? '') : '',
                    dayIndex,
                    date,
                    ...timing,
                    status: 'upcoming',
                    recurring: weekdays.length > 0,
                    location:
                      location || (fields.blockType === 'study' ? 'Study Workspace' : undefined),
                  },
                  weekdays, false, endDate,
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

              {!quickCreateDraft.taskPlacement && quickRepeat !== 'once' && <RepeatEnd />}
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
