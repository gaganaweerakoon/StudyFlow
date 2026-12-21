import { usePhone } from '../shell/usePhone';
import { revealScroll } from '../ui/quietScroll';
import { DropdownMenu } from 'radix-ui';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Progress } from '../ui/progress';
import { Checkbox } from '../ui/checkbox';
import { ChartContainer } from '../ui/chart';
import { WorkHeader, Modes, Finder, ChoiceSelect, SubjectTag, WorkDialog, tone } from '../work/Controls';
import { ChartColumn, ArrowDownWideNarrow, CalendarDays, ChevronUp, Trophy } from 'lucide-react';
import { formatChartValue } from '../../utils/chartValue';
import {historySlices} from '../../study/history';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  Plus,
  CheckCircle2,
  TrendingUp,
  X,
  Link2,
  Search,
  Trash2,
  ArrowUpRight,
  LayoutGrid,
  List,
  ChevronRight,
  ChevronDown,
  MoreHorizontal,
  Pencil,
  Check,
  ChevronsUpDown,
  RotateCcw,
} from 'lucide-react';
import {
  linkedMilestoneDateInput, LINKED_MILESTONE_INVALID_DATE, LINKED_MILESTONE_STALE,
  type LinkedMilestoneTaskAnchor,
} from '../../utils/linkedMilestoneTaskEdit';
import { useApp } from '../../context/AppContext';
import { localDay } from '../../domain/dateTime';
import { plannedStudyHours } from '../../utils/workspaceMetrics';
import {
  applyMilestoneAdd,
  applyMilestoneRemove,
  applyMilestoneToggle,
  reviewGoalTargetRebase,
} from '../../utils/goalProgress';
import { sortMilestones, type MilestoneOrder } from '../../utils/milestoneSort';
import {
  countGoalsByStatus,
  filterAndSortGoals,
  formatAchievementMilestoneSummary,
  formatGoalDeadline,
  isGoalDeadlineInput,
  getGoalMilestoneCounts,
  getGoalProgressPercent,
  getGoalStatus,
  isGoalCompleted,
  loadGoalViewPreferences,
  normalizeGoalUnitLabel,
  parseGoalDeadlineIso,
  sanitizeGoalViewPreferences,
  saveGoalViewPreferences,
  type GoalSortBy,
  type GoalStatus,
  type GoalStatusFilter,
  type GoalViewMode,
  type GoalViewPreferences,
} from '../../utils/goalFilters';
import type { GoalItem, GoalMilestone, Priority, TaskItem } from '../../types/studyflow';
import {
  formatShortDate,
  STATUS_META,
  STATUS_TABS,
  type ComposerTab,
} from '../goals/goalViewMeta';

export const GoalsView: React.FC = () => {
  const {
    goals,
    updateGoal,
    deleteGoal,
    setActiveModal,
    subjects,
    tasks,
    addTask,
    updateLinkedMilestoneTask,
    getTaskWorkspaceEpoch,
    toggleTaskStatus,
    setRoute, setTaskDueView,
    focusHistory,
    sessions,
    preferences,
    updatePreferences,
    pushToast,
  } = useApp();

  const initialPrefs = useMemo(
    () => sanitizeGoalViewPreferences(preferences.goalsPrefs ?? loadGoalViewPreferences()),
    // Hydrate once on mount; sync effect below handles persistence and async snapshot hydration
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const phone = usePhone();
  const [filtersOpen,setFiltersOpen] = useState(false);
  const [viewMode, setViewMode] = useState<GoalViewMode>(initialPrefs.viewMode);
  const [categoryFilter, setCategoryFilter] = useState<string>(initialPrefs.categoryFilter);
  const [subjectFilter, setSubjectFilter] = useState<string>(initialPrefs.subjectFilter);
  const [statusFilter, setStatusFilter] = useState<GoalStatusFilter>(initialPrefs.statusFilter);
  const [searchQuery, setSearchQuery] = useState<string>(initialPrefs.searchQuery);
  const [sortBy, setSortBy] = useState<GoalSortBy>(initialPrefs.sortBy);
  const [milestoneOrders, setMilestoneOrders] = useState<Record<string, MilestoneOrder>>(
    initialPrefs.milestoneOrders,
  );

  // List view expanded rows & quick action menu
  const [expandedGoalIds, setExpandedGoalIds] = useState<string[]>([]);
  const [openMenuGoalId, setOpenMenuGoalId] = useState<string | null>(null);


  // Inline milestone editing state
  const [editingMilestone, setEditingMilestone] = useState<{
    goalId: string;
    milestoneId: string;
    label: string;
    date: string;
    linked?:LinkedMilestoneTaskAnchor;
    error?:string;
    pending?:boolean;
  } | null>(null);

  // Edit Goal modal state
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editGoalTitle, setEditGoalTitle] = useState('');
  const [editGoalCategory, setEditGoalCategory] = useState<GoalItem['category']>('weekly');
  const [editGoalSubject, setEditGoalSubject] = useState('');
  const [editGoalTarget, setEditGoalTarget] = useState(1);
  const [editGoalUnit, setEditGoalUnit] = useState('milestones');
  const [editGoalDeadline, setEditGoalDeadline] = useState('');
  const [editGoalDeadlineBaseline, setEditGoalDeadlineBaseline] = useState({ raw:'', input:'' });
  const [editGoalError, setEditGoalError] = useState('');
  const [editGoalWorkspaceEpoch, setEditGoalWorkspaceEpoch] = useState<number | undefined>();
  const [editGoalRebaseKey, setEditGoalRebaseKey] = useState<string | null>(null);

  // Add Milestone / Task modal state
  const [composerGoalId, setComposerGoalId] = useState<string | null>(null);
  const [composerTab, setComposerTab] = useState<ComposerTab>('milestone');

  const defaultDateIso = localDay();
  const [msLabel, setMsLabel] = useState('');
  const [msDate, setMsDate] = useState(defaultDateIso);
  const [taskSearch, setTaskSearch] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskSubject, setNewTaskSubject] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<Priority>('medium');
  const [newTaskDue, setNewTaskDue] = useState(defaultDateIso);
  const [newTaskMinutes, setNewTaskMinutes] = useState(45);

  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  // Apply async desktop SQLite preferences snapshot once if loaded after mount
  const hydratedPrefsRef = useRef(Boolean(preferences.goalsPrefs));
  useEffect(() => {
    if (!hydratedPrefsRef.current && preferences.goalsPrefs) {
      hydratedPrefsRef.current = true;
      const clean = sanitizeGoalViewPreferences(preferences.goalsPrefs);
      setViewMode(clean.viewMode);
      setCategoryFilter(clean.categoryFilter);
      setSubjectFilter(clean.subjectFilter);
      setStatusFilter(clean.statusFilter);
      setSearchQuery(clean.searchQuery);
      setSortBy(clean.sortBy);
      setMilestoneOrders(clean.milestoneOrders);
      saveGoalViewPreferences(clean);
    }
  }, [preferences.goalsPrefs]);

  // Persist user's view, filter, and sort preferences across restarts
  const currentPrefs: GoalViewPreferences = useMemo(
    () => ({
      viewMode,
      categoryFilter,
      subjectFilter,
      statusFilter,
      searchQuery,
      sortBy,
      milestoneOrders,
    }),
    [viewMode, categoryFilter, subjectFilter, statusFilter, searchQuery, sortBy, milestoneOrders],
  );

  useEffect(() => {
    saveGoalViewPreferences(currentPrefs);
    const serializedNext = JSON.stringify(currentPrefs);
    const serializedStored = preferences.goalsPrefs ? JSON.stringify(preferences.goalsPrefs) : '';
    if (serializedNext !== serializedStored) {
      updatePreferences({ goalsPrefs: currentPrefs });
    }
  }, [currentPrefs, preferences.goalsPrefs, updatePreferences]);

  // Reset subject filter safely if selected subject was removed
  useEffect(() => {
    if (
      subjectFilter !== 'all' &&
      subjectFilter !== 'general' &&
      !subjectById.has(subjectFilter)
    ) {
      setSubjectFilter('all');
    }
  }, [subjectFilter, subjectById]);

  const composerGoal = useMemo(
    () => goals.find((g) => g.id === composerGoalId) ?? null,
    [goals, composerGoalId],
  );
  const editingGoal = useMemo(
    () => goals.find((g) => g.id === editingGoalId) ?? null,
    [goals, editingGoalId],
  );

  // Close overlays / inline edit on Escape
  useEffect(() => {
    if (!composerGoalId && !editingGoalId && !openMenuGoalId && !editingMilestone) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setComposerGoalId(null);
        setEditingGoalId(null);
        setOpenMenuGoalId(null);
        setEditingMilestone(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [composerGoalId, editingGoalId, openMenuGoalId, editingMilestone]);

  const todayIso = localDay();

  // Compute live status tab counts scoped to active subject/category/search filters
  const statusCounts = useMemo(() => {
    const preStatusGoals = filterAndSortGoals(
      goals,
      {
        categoryFilter,
        subjectFilter,
        statusFilter: 'all',
        searchQuery,
        sortBy,
      },
      taskById,
      todayIso,
    );
    return countGoalsByStatus(preStatusGoals, taskById, todayIso);
  }, [goals, categoryFilter, subjectFilter, searchQuery, sortBy, taskById, todayIso]);

  const filteredGoals = useMemo(
    () =>
      filterAndSortGoals(
        goals,
        {
          categoryFilter,
          subjectFilter,
          statusFilter,
          searchQuery,
          sortBy,
        },
        taskById,
        todayIso,
      ),
    [goals, categoryFilter, subjectFilter, statusFilter, searchQuery, sortBy, taskById, todayIso],
  );

  const hasActiveFilters =
    categoryFilter !== 'all' ||
    subjectFilter !== 'all' ||
    statusFilter !== 'all' ||
    searchQuery.trim() !== '';

  const clearAllFilters = () => {
    setCategoryFilter('all');
    setSubjectFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
  };

  const hasUnassignedGoals = useMemo(() => goals.some((g) => !g.subjectId), [goals]);

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-subtle)',
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface-subtle)',
    border: '1px solid var(--border-subtle)',
    color: 'var(--text-primary)',
  };

  const openComposer = (goal: GoalItem, tab: ComposerTab = 'milestone') => {
    setOpenMenuGoalId(null);
    setComposerGoalId(goal.id);
    setComposerTab(tab);
    setMsLabel('');
    setMsDate(defaultDateIso);
    setTaskSearch('');
    setNewTaskTitle('');
    setNewTaskSubject(goal.subjectId ?? subjects[0]?.id ?? '');
    setNewTaskPriority('medium');
    setNewTaskDue(defaultDateIso);
    setNewTaskMinutes(45);
  };

  const editGoalTargetPatch = {
    category:editGoalCategory, target:editGoalTarget,
    unit:normalizeGoalUnitLabel(editGoalUnit) || 'milestones',
  };
  const editGoalRebase = editingGoal && editGoalWorkspaceEpoch !== undefined &&
    getTaskWorkspaceEpoch() === editGoalWorkspaceEpoch
      ? reviewGoalTargetRebase(editingGoal, editGoalTargetPatch, todayIso) : undefined;

  const openEditGoalModal = (goal: GoalItem) => {
    const epoch = getTaskWorkspaceEpoch();
    if (epoch === undefined || goals.filter(item => item.id === goal.id).length !== 1) {
      pushToast('This goal cannot be edited right now. Reopen it from Goals and try again.');
      return;
    }
    setEditGoalWorkspaceEpoch(epoch);
    setEditGoalError('');
    setEditGoalRebaseKey(null);
    setOpenMenuGoalId(null);
    setEditingGoalId(goal.id);
    setEditGoalTitle(goal.title);
    setEditGoalCategory(goal.category);
    setEditGoalSubject(goal.subjectId ?? '');
    setEditGoalTarget(goal.target);
    setEditGoalUnit(normalizeGoalUnitLabel(goal.unit));
    const input = parseGoalDeadlineIso(goal.deadline, todayIso) ?? '';
    setEditGoalDeadline(input);
    setEditGoalDeadlineBaseline({ raw:goal.deadline, input });
  };

  const handleSaveGoalEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGoal) return;
    const nextTitle = editGoalTitle.trim();
    if (!nextTitle || editGoalTarget <= 0) return;

    const deadlineChanged = editGoalDeadline !== editGoalDeadlineBaseline.input;
    if (editGoalWorkspaceEpoch === undefined || getTaskWorkspaceEpoch() !== editGoalWorkspaceEpoch ||
        goals.filter(item => item.id === editingGoal.id).length !== 1 ||
        (deadlineChanged && editingGoal.deadline !== editGoalDeadlineBaseline.raw)) {
      setEditGoalError('This goal changed while you were editing it. Reopen it and try again.');
      return;
    }
    if (!isGoalDeadlineInput(editGoalDeadline)) {
      setEditGoalError('Choose a valid goal deadline or leave it blank.');
      return;
    }
    const intent = editGoalRebase && editGoalRebaseKey === editGoalRebase.key &&
      editGoalWorkspaceEpoch !== undefined
      ? { review:editGoalRebase, workspaceEpoch:editGoalWorkspaceEpoch } : undefined;

    updateGoal(editingGoal.id, {
      ...editGoalTargetPatch,
      title: nextTitle,
      subjectId: editGoalSubject || undefined,
      ...(deadlineChanged ? { deadline:editGoalDeadline } : {}),
    }, intent);
    setEditingGoalId(null);
    pushToast('Goal updated');
  };

  const toggleGoalExpanded = (goalId: string) => {
    setExpandedGoalIds((prev) =>
      prev.includes(goalId) ? prev.filter((id) => id !== goalId) : [...prev, goalId],
    );
  };

  const expandAllVisible = () => {
    setExpandedGoalIds(filteredGoals.map((g) => g.id));
  };

  const collapseAll = () => {
    setExpandedGoalIds([]);
  };

  const handleLogProgress = (goalId: string, current: number, target: number, unit: string) => {
    const step = unit === 'hrs' ? 0.5 : unit === 'cards' ? 10 : 1;
    const next = Math.min(target, Number((current + step).toFixed(1)));
    updateGoal(goalId, { current: next });
    pushToast(`Logged +${step} ${normalizeGoalUnitLabel(unit)} toward goal`);
  };

  const handleToggleGoalCompletion = (goal: GoalItem) => {
    setOpenMenuGoalId(null);
    if (isGoalCompleted(goal)) {
      const nextCurrent =
        goal.target > 1 ? Math.max(0, Number((goal.target - 1).toFixed(1))) : 0;
      updateGoal(goal.id, { current: nextCurrent });
      pushToast(`Reopened "${goal.title}"`);
    } else {
      updateGoal(goal.id, { current: Math.max(1, goal.target) });
      pushToast(`Marked "${goal.title}" as completed`);
    }
  };

  const handleToggleMilestone = (goal: GoalItem, milestone: GoalMilestone) => {
    const linkedTask = milestone.taskId ? taskById.get(milestone.taskId) : undefined;
    if (linkedTask) {
      toggleTaskStatus(linkedTask.id);
      return;
    }

    const updated = applyMilestoneToggle(goal, milestone.id, !milestone.done);
    updateGoal(goal.id, {
      milestones: updated.milestones,
      current: updated.current,
    });
  };

  const handleRemoveMilestone = (goal: GoalItem, milestoneId: string) => {
    if (
      editingMilestone &&
      editingMilestone.goalId === goal.id &&
      editingMilestone.milestoneId === milestoneId
    ) {
      setEditingMilestone(null);
    }
    const updated = applyMilestoneRemove(goal, milestoneId);
    updateGoal(goal.id, {
      milestones: updated.milestones,
      current: updated.current,
    });
    pushToast('Milestone removed from goal');
  };

  const startEditingMilestone = (
    goal: GoalItem,
    ms: GoalMilestone,
    resolvedLabel: string,
    resolvedDate: string,
  ) => {
    if (editingMilestone?.pending) return;
    const basic={goalId:goal.id,milestoneId:ms.id,label:resolvedLabel,date:resolvedDate};
    if (!ms.taskId) {
      setEditingMilestone(basic);
      return;
    }
    const matches=tasks.filter(task=>task.id===ms.taskId);
    const workspaceEpoch=getTaskWorkspaceEpoch();
    if (matches.length!==1 || workspaceEpoch===undefined) {
      pushToast(LINKED_MILESTONE_STALE);
      return;
    }
    const task=matches[0];
    setEditingMilestone({
      ...basic,label:task.title,date:linkedMilestoneDateInput(task),
      linked:{goalId:goal.id,milestone:ms,task,workspaceEpoch},
    });
  };

  const handleSaveMilestoneEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMilestone || editingMilestone.pending) return;
    const nextLabel = editingMilestone.label.trim();
    if (!nextLabel) return;
    if (editingMilestone.linked) {
      const anchor=editingMilestone.linked;
      setEditingMilestone(previous=>previous?.linked===anchor ? {...previous,pending:true,error:undefined} : previous);
      void updateLinkedMilestoneTask(anchor,{title:nextLabel,date:editingMilestone.date}).then(result=>{
        setEditingMilestone(previous=>{
          if (previous?.linked!==anchor || !previous.pending) return previous;
          if (result==='invalid-date' || result==='stale') return {...previous,pending:false,error:
            result==='invalid-date' ? LINKED_MILESTONE_INVALID_DATE : LINKED_MILESTONE_STALE};
          return null;
        });
      });
      return;
    }
    const goal = goals.find((g) => g.id === editingMilestone.goalId);
    if (!goal) {
      setEditingMilestone(null);
      return;
    }
    const targetMs = goal.milestones.find((m) => m.id === editingMilestone.milestoneId);
    if (!targetMs) {
      setEditingMilestone(null);
      return;
    }

    const rawDate = editingMilestone.date.trim();
    const displayDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? formatShortDate(rawDate)
      : rawDate || targetMs.date;

    if (targetMs.taskId) {
      setEditingMilestone(previous=>previous && ({...previous,error:LINKED_MILESTONE_STALE}));
      return;
    }

    updateGoal(goal.id, {
      milestones: goal.milestones.map((m) =>
        m.id === targetMs.id ? { ...m, label: nextLabel, date: displayDate } : m,
      ),
    });
    setEditingMilestone(null);
    pushToast('Milestone updated');
  };

  const handleMoveManualMilestone = (goal: GoalItem, milestoneId: string, delta: -1 | 1) => {
    const next = [...goal.milestones];
    const from = next.findIndex((m) => m.id === milestoneId);
    if (from < 0 || from + delta < 0 || from + delta >= next.length) return;
    [next[from], next[from + delta]] = [next[from + delta], next[from]];
    updateGoal(goal.id, { milestones: next });
  };

  const appendMilestone = (goal: GoalItem, milestone: GoalMilestone) => {
    const updated = applyMilestoneAdd(goal, milestone);
    // updateGoal derives completion from the new progress, together with the append.
    updateGoal(goal.id, { milestones: updated.milestones, current: updated.current });
  };

  const handleAddStandaloneMilestone = (e: React.FormEvent, goal: GoalItem) => {
    e.preventDefault();
    const label = msLabel.trim();
    if (!label) return;
    const nextMilestone: GoalMilestone = {
      id: `ms-${crypto.randomUUID()}`,
      label,
      done: false,
      date: formatShortDate(msDate),
    };
    appendMilestone(goal, nextMilestone);
    setMsLabel('');
    pushToast(`Added milestone to "${goal.title}"`);
  };

  const handleLinkExistingTask = (goal: GoalItem, task: TaskItem) => {
    if (goal.milestones.some((m) => m.taskId === task.id)) {
      pushToast('Task is already linked to this goal');
      return;
    }
    const nextMilestone: GoalMilestone = {
      id: `ms-${crypto.randomUUID()}`,
      label: task.title,
      done: task.status === 'done',
      date: task.dueLabel || formatShortDate(task.dueDate),
      taskId: task.id,
    };
    appendMilestone(goal, nextMilestone);
    pushToast(
      task.status === 'done'
        ? `Linked completed task "${task.title}" and updated progress`
        : `Linked task "${task.title}"`,
    );
  };

  const handleCreateTaskAndAttach = (e: React.FormEvent, goal: GoalItem) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title) return;
    const dueLabel = formatShortDate(newTaskDue);
    const createdTaskId = addTask({
      title,
      subjectId: newTaskSubject || goal.subjectId || subjects[0]?.id || '',
      dueDate: newTaskDue,
      dueLabel,
      priority: newTaskPriority,
      status: 'todo',
      estimatedMinutes: Math.max(5, newTaskMinutes || 30),
      description: `Linked to goal: ${goal.title}`,
      subtasks: [],
    });
    const nextMilestone: GoalMilestone = {
      id: `ms-${crypto.randomUUID()}`,
      label: title,
      done: false,
      date: dueLabel,
      taskId: createdTaskId,
    };
    appendMilestone(goal, nextMilestone);
    setNewTaskTitle('');
    setComposerGoalId(null);
  };

  const availableTasksForPopup = useMemo(() => {
    if (!composerGoal) return [];
    const linkedTaskIds = new Set(
      composerGoal.milestones.map((m) => m.taskId).filter((id): id is string => Boolean(id)),
    );
    const q = taskSearch.trim().toLowerCase();
    return tasks
      .filter((t) => !linkedTaskIds.has(t.id))
      .filter((t) => {
        if (!q) return true;
        const s = subjectById.get(t.subjectId);
        return `${t.title} ${s?.code ?? ''} ${s?.name ?? ''}`.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const aMatch = composerGoal.subjectId && a.subjectId === composerGoal.subjectId ? 0 : 1;
        const bMatch = composerGoal.subjectId && b.subjectId === composerGoal.subjectId ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        const aDone = a.status === 'done' ? 1 : 0;
        const bDone = b.status === 'done' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return a.dueDate.localeCompare(b.dueDate);
      });
  }, [composerGoal, tasks, taskSearch, subjectById]);

  const today = new Date();
  const monday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - ((today.getDay() + 6) % 7),
  );
  const weekStart = localDay(monday);
  const weekEnd = localDay(today);
  const weeklyMinutes = new Map<string, number>();
  for (const {day:date,log:session,ms} of historySlices(focusHistory)) {
    if (date >= weekStart && date <= weekEnd) {
      weeklyMinutes.set(
        session.subjectId,
        (weeklyMinutes.get(session.subjectId) ?? 0) + ms/60000,
      );
    }
  }
  const chartData = subjects.map((subject) => ({
    subject: subject.code || subject.name,
    target: plannedStudyHours(sessions, 'weekly', today, subject.id),
    actual: Number(((weeklyMinutes.get(subject.id) ?? 0) / 60).toFixed(2)),
  }));
  const achievedHistory = goals
    .filter((goal) => goal.target > 0 && goal.current >= goal.target)
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));

  const resolveGoalMilestones = (goal: GoalItem) => {
    const milestoneOrder = milestoneOrders[goal.id] ?? 'due-asc';
    const sortedMilestones = sortMilestones(
      goal.milestones,
      taskById,
      milestoneOrder,
      goal.deadline,
    );
    const resolvedMilestones = sortedMilestones.map((ms) => {
      const linkedTask = ms.taskId ? taskById.get(ms.taskId) : undefined;
      const linkedSub = linkedTask ? subjectById.get(linkedTask.subjectId) : undefined;
      return {
        ms,
        linkedTask,
        linkedSub,
        done: linkedTask ? linkedTask.status === 'done' : ms.done,
        label: linkedTask ? linkedTask.title : ms.label,
        date: linkedTask ? linkedTask.dueLabel || formatShortDate(linkedTask.dueDate) : ms.date,
      };
    });
    return { milestoneOrder, sortedMilestones, resolvedMilestones };
  };

  const renderMilestoneItem = (
    goal: GoalItem,
    entry: ReturnType<typeof resolveGoalMilestones>['resolvedMilestones'][number],
    index: number,
    totalCount: number,
    milestoneOrder: MilestoneOrder,
    inListView = false,
  ) => {
    const { ms, linkedTask, linkedSub, done, label, date } = entry;
    const isEditing =
      editingMilestone?.goalId === goal.id && editingMilestone?.milestoneId === ms.id;

    if (isEditing && editingMilestone) {
      return (
        <form
          key={ms.id}
          onSubmit={handleSaveMilestoneEdit}
          className="gl-inline"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--accent-border)',
          }}
        >
          <input
            type="text"
            value={editingMilestone.label}
            onChange={(e) =>
              setEditingMilestone((prev) => (prev ? { ...prev, label: e.target.value } : prev))
            }
            aria-label="Edit milestone title"
            disabled={editingMilestone.pending}
            autoFocus
            className="flex-1 min-w-[140px] px-2 py-1 rounded text-[12px]"
            style={inputStyle}
          />
          <input
            type="text"
            value={editingMilestone.date}
            onChange={(e) =>
              setEditingMilestone((prev) => (prev ? { ...prev, date: e.target.value } : prev))
            }
            placeholder={editingMilestone.linked ? 'YYYY-MM-DD' : 'Due date'}
            aria-label="Edit milestone date"
            disabled={editingMilestone.pending}
            aria-invalid={editingMilestone.error === LINKED_MILESTONE_INVALID_DATE || undefined}
            className="w-28 px-2 py-1 rounded text-[11.5px] font-mono-num"
            style={inputStyle}
          />
          <button
            type="submit"
            disabled={editingMilestone.pending || !editingMilestone.label.trim()}
            aria-label="Save milestone edit"
            title="Save changes"
            className="p-1 rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-40"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setEditingMilestone(null)}
            aria-label="Cancel milestone edit"
            disabled={editingMilestone.pending}
            title="Cancel"
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
          {editingMilestone.error && (
            <p role="alert" className="w-full text-rose-700 dark:text-rose-300 text-[11px]">{editingMilestone.error}</p>
          )}
        </form>
      );
    }

      return <div key={ms.id} className="gl-step" data-list={inListView} data-done={done}>
      <label title={label}>
        <Checkbox checked={done} aria-label={label} onCheckedChange={()=>handleToggleMilestone(goal,ms)}/>
        <span><span>{label}</span>{linkedTask && <small><Link2 size={12}/>Task {linkedSub?'· '+linkedSub.code:''} · {linkedTask.estimatedMinutes}m</small>}</span>
      </label>
      <div className="gl-tools">
        {milestoneOrder==='manual' && ([-1,1] as const).map(delta=>
          <Button key={delta} size="icon-xs" variant="ghost" disabled={index+delta<0||index+delta>=totalCount}
            aria-label={'Move '+label+(delta<0?' up':' down')} onClick={()=>handleMoveManualMilestone(goal,ms.id,delta)}>
            {delta<0?<ChevronUp/>:<ChevronDown/>}
          </Button>)}
        <time title={date}>{/^\d{4}-\d\d-\d\d$/.test(date)?formatShortDate(date):date}</time>
        <Button size="icon-xs" variant="ghost" title="Edit milestone" aria-label={'Edit '+label}
          onClick={()=>startEditingMilestone(goal,ms,label,date)}><Pencil/></Button>
        {linkedTask && <Button size="icon-xs" variant="ghost" title="View in Tasks" aria-label={'Open '+label+' in Tasks'}
          onClick={()=>{setTaskDueView({scope:'all',taskId:linkedTask.id});setRoute('tasks')}}><ArrowUpRight/></Button>}
        <Button size="icon-xs" variant="ghost" className="work-danger" title={linkedTask?'Unlink task from goal':'Delete milestone'}
          aria-label={'Remove '+label} onClick={()=>confirmRemoval({goalId:goal.id,id:ms.id,label,linked:!!linkedTask})}><Trash2/></Button>
      </div>
    </div>;
  };

  function milestones(goal:GoalItem,list=false){
    const {milestoneOrder,resolvedMilestones:steps}=resolveGoalMilestones(goal);
    return <div className="gl-steps">
      <div className="gl-steps-head">
        <h3>Milestones {steps.length>0&&<b>{steps.filter(m=>m.done).length}/{steps.length}</b>}
          {list&&<small> · {goal.current} / {goal.target} {normalizeGoalUnitLabel(goal.unit)}</small>}</h3>
        <div>
          {steps.length>0&&<ChoiceSelect label={'Sort milestones for '+goal.title} className="gl-order" value={milestoneOrder}
            onChange={v=>setMilestoneOrders(prev=>({...prev,[goal.id]:v as MilestoneOrder}))}>
            <option value="due-asc">Due date ↑</option><option value="due-desc">Due date ↓</option>
            <option value="title">Title A–Z</option><option value="incomplete">Incomplete first</option>
            <option value="completed">Completed first</option><option value="manual">Manual order</option>
          </ChoiceSelect>}
          <Button size="sm" variant="ghost" onClick={()=>openComposer(goal,'milestone')}><Plus/>Add milestone</Button>
        </div>
      </div>
      <div className="gl-step-list quiet-scroll" onScroll={revealScroll} role="group" aria-label={goal.title+" milestones"} tabIndex={list?undefined:0}>
        {steps.length===0?<p>Add a milestone or link a task to track progress.</p>:
          steps.map((entry,i)=>renderMilestoneItem(goal,entry,i,steps.length,milestoneOrder,list))}
      </div>
    </div>;
  }

  const allVisibleExpanded=filteredGoals.length>0 && filteredGoals.every(g=>expandedGoalIds.includes(g.id));
  const log=(goal:GoalItem)=>handleLogProgress(goal.id,goal.current,goal.target,goal.unit);
  const analyticsRef=useRef<HTMLDivElement>(null);
  function showAnalytics(){
    const section=analyticsRef.current;
    if(!section)return;
    section.focus({preventScroll:true});
    section.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  const statusBadge=(status:GoalStatus)=><Badge className="gl-status" data-status={status}>{STATUS_META[status].label}</Badge>;
  const progress=(goal:GoalItem,pct:number)=><Progress aria-label={goal.title+' progress'} value={pct}/>;

  const [removal,confirmRemoval]=useState<{goalId:string;id:string;label:string;linked:boolean}|null>(null);
  const [pendingDelete,setPendingDelete]=useState<string|null>(null);
  return (<div className="work work-goals">
    {removal && <WorkDialog label="Remove milestone" onDismiss={()=>confirmRemoval(null)}>
      <section className="p-5 space-y-4">
        <h2>{removal.linked?'Unlink task from goal?':'Remove milestone?'}</h2>
        <p>Remove “{removal.label}” from this goal? {removal.linked?'The task will stay in Tasks.':'This cannot be undone.'}</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" autoFocus onClick={()=>confirmRemoval(null)}>Cancel</Button>
          <Button variant="destructive" onClick={()=>{
            const goal=goals.find(g=>g.id===removal.goalId);
            if(goal)handleRemoveMilestone(goal,removal.id);
            confirmRemoval(null);
          }}>{removal.linked?'Unlink':'Remove'}</Button>
        </div>
      </section>
    </WorkDialog>}
    {pendingDelete && <WorkDialog label="Delete goal" onDismiss={()=>setPendingDelete(null)}>
      <section className="p-5 space-y-4">
        <h2>Delete goal?</h2>
        <p>Remove “{goals.find(g=>g.id===pendingDelete)?.title}” and its milestones? This cannot be undone.</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" autoFocus onClick={()=>setPendingDelete(null)}>Cancel</Button>
          <Button variant="destructive" onClick={()=>{deleteGoal(pendingDelete);setPendingDelete(null)}}>Delete goal</Button>
        </div>
      </section>
    </WorkDialog>}
    <WorkHeader kind="goals" title="Goals & Targets" summary={<><b>{goals.length-achievedHistory.length}</b> active <span>·</span> <b>{achievedHistory.length}</b> completed</>}
      action="New goal" onCreate={()=>setActiveModal('create_goal')}>
      <Modes label="Goals view mode" choices={[['cards','Cards',LayoutGrid],['list','List',List]]}
        value={viewMode} onChange={v=>setViewMode(v as GoalViewMode)}/>
      <Button variant="outline" onClick={showAnalytics} aria-controls="goal-analytics"><ChartColumn/>Analytics</Button>
    </WorkHeader>
    {phone && <Button className="phone-filter" variant="outline" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
      {filtersOpen?'Hide filters':hasActiveFilters?'Edit active filters':'Search and filter'} · {filteredGoals.length} of {goals.length} goals
    </Button>}
    {(!phone || filtersOpen) && <div className="work-filter">
      <div className="work-scope">
        <div role="group" aria-label="Filter goals by status">
          {STATUS_TABS.map(tab=><Button key={tab.id} variant="ghost" aria-pressed={statusFilter===tab.id}
            onClick={()=>setStatusFilter(tab.id)}>{tab.label}<span>{statusCounts[tab.id]}</span></Button>)}
        </div>
        <small>Showing {filteredGoals.length} of {goals.length} goals</small>
      </div>
      <div className="work-controls">
        <Finder label="Search goals by name" placeholder="Search goals…" value={searchQuery} onChange={setSearchQuery}/>
        <ChoiceSelect label="Filter goals by subject" value={subjectFilter} onChange={setSubjectFilter}>
          <option value="all">All subjects</option>
          {hasUnassignedGoals&&<option value="general">General (no subject)</option>}
          {subjects.map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
        </ChoiceSelect>
        <ChoiceSelect label="Filter goals by category" value={categoryFilter} onChange={setCategoryFilter}>
          <option value="all">All categories</option>
          <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="subject">Subject</option>
          <option value="syllabus">Syllabus</option><option value="revision">Revision</option><option value="tasks">Tasks</option>
        </ChoiceSelect>
        <ChoiceSelect label="Sort goals" className="work-sort" value={sortBy} icon={ArrowDownWideNarrow} onChange={v=>setSortBy(v as GoalSortBy)}>
          <option value="due-asc">Due date (earliest)</option><option value="due-desc">Due date (latest)</option>
          <option value="title-asc">Alphabetical (A–Z)</option><option value="title-desc">Alphabetical (Z–A)</option>
          <option value="created-desc">Date created (newest)</option><option value="created-asc">Date created (oldest)</option>
          <option value="progress-desc">Completion % (high–low)</option><option value="progress-asc">Completion % (low–high)</option>
          <option value="remaining-asc">Remaining milestones (fewest)</option><option value="remaining-desc">Remaining milestones (most)</option>
        </ChoiceSelect>
        {hasActiveFilters&&<Button size="sm" variant="ghost" onClick={clearAllFilters}><X/>Clear filters</Button>}
      </div>
    </div>}
    {!filteredGoals.length?<Card className="work-empty">
      <Trophy/><strong>{goals.length?'No goals match your filters':'No goals yet'}</strong>
      <p>{goals.length?'Try another subject or category.':'Create a study target and add milestones or linked tasks.'}</p>
      <div>{hasActiveFilters&&<Button variant="outline" onClick={clearAllFilters}>Show all goals</Button>}
        <Button onClick={()=>setActiveModal('create_goal')}><Plus/>New goal</Button></div>
    </Card>:viewMode==='cards'?<div className="gl-cards">
      {filteredGoals.map(goal=>{
        const pct=getGoalProgressPercent(goal,taskById);
        const sub=subjectById.get(goal.subjectId??'');
        const status=getGoalStatus(goal,taskById,todayIso);
        return <Card key={goal.id} className="gl-card" style={tone(sub?.color)}>
          <div className="gl-top">
            <div><SubjectTag subject={sub}/><span>{goal.category} goal</span></div>
            <div className="gl-tools">
              {statusBadge(status)}
              <Button variant="outline" size="sm" disabled={goal.current>=goal.target} onClick={()=>log(goal)}><Plus/>Log</Button>
              <Button variant="ghost" size="icon-sm" title="Edit goal" aria-label={'Edit goal '+goal.title} onClick={()=>openEditGoalModal(goal)}><Pencil/></Button>
              <Button variant="ghost" size="icon-sm" className="work-danger" title="Delete goal" aria-label={'Delete goal '+goal.title} onClick={()=>setPendingDelete(goal.id)}><Trash2/></Button>
            </div>
          </div>
          <h2 title={goal.title}>{goal.title}</h2>
          <div className="gl-date" data-status={status}><CalendarDays size={14}/>{formatGoalDeadline(goal.deadline)}</div>
          <div className="gl-meter">
          <div className="gl-progress"><div><strong>{goal.current}</strong> / {goal.target} {normalizeGoalUnitLabel(goal.unit)}</div>
            <b>{pct}%</b></div>
          {progress(goal,pct)}
          </div>
          {milestones(goal)}
        </Card>;
      })}
    </div>:<Card className="gl-list" role="region" aria-label="Goals list view">
      <div className="gl-strip"><span>Expand a goal to manage its milestones</span>
        <Button variant="outline" size="sm" disabled={allVisibleExpanded} onClick={expandAllVisible}><ChevronsUpDown/>Expand all</Button>
        <Button variant="outline" size="sm" disabled={!expandedGoalIds.length} onClick={collapseAll}>Collapse all</Button>
      </div>
      <div className="gl-row gl-heading">{['Goal','Subject','Progress','Milestones','Due date','Status','Actions'].map(h=><span key={h}>{h}</span>)}</div>
      {filteredGoals.map(goal=>{
        const pct=getGoalProgressPercent(goal,taskById),sub=subjectById.get(goal.subjectId??'');
        const status=getGoalStatus(goal,taskById,todayIso);
        const expanded=expandedGoalIds.includes(goal.id),done=isGoalCompleted(goal);
        const counts=getGoalMilestoneCounts(goal,taskById);
        return <div className="gl-entry" data-expanded={expanded} key={goal.id} style={tone(sub?.color)}>
          <div className="gl-row" onClick={()=>toggleGoalExpanded(goal.id)}>
            <button aria-expanded={expanded} aria-label={(expanded?'Collapse ':'Expand ')+goal.title}
              onClick={e=>{e.stopPropagation();toggleGoalExpanded(goal.id)}}>
              {expanded?<ChevronDown/>:<ChevronRight/>}<span><strong title={goal.title}>{goal.title}</strong><small>{goal.category} goal</small></span>
            </button>
            <SubjectTag subject={sub}/>
            <div className="gl-small-progress">{progress(goal,pct)}<b>{pct}%</b></div>
            <span className="gl-count">{counts.completed}/{counts.total}<span> milestones</span></span>
            <span className="gl-date" data-status={status}>{formatGoalDeadline(goal.deadline)}</span>
            {statusBadge(status)}
            <div className="gl-menu" onClick={e=>e.stopPropagation()}>
              <DropdownMenu.Root modal={false} open={openMenuGoalId===goal.id} onOpenChange={v=>setOpenMenuGoalId(v?goal.id:null)}>
                <DropdownMenu.Trigger asChild><Button variant="ghost" size="icon-sm" aria-label={'Quick actions for '+goal.title}><MoreHorizontal/></Button></DropdownMenu.Trigger>
                <DropdownMenu.Content align="end" sideOffset={3} collisionPadding={10} aria-label={'Actions for '+goal.title}>
                  <DropdownMenu.Item onSelect={()=>openEditGoalModal(goal)}><Pencil/>Edit goal</DropdownMenu.Item>
                  <DropdownMenu.Item disabled={goal.current>=goal.target} onSelect={()=>log(goal)}><TrendingUp/>Log progress ({goal.current}/{goal.target})</DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={()=>openComposer(goal,'milestone')}><Plus/>Add milestone</DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={()=>handleToggleGoalCompletion(goal)}>{done?<><RotateCcw/>Reopen goal</>:<><CheckCircle2/>Mark completed</>}</DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={()=>toggleGoalExpanded(goal.id)}>{expanded?<><ChevronDown/>Collapse milestones</>:<><ChevronRight/>Expand milestones</>}</DropdownMenu.Item>
                  <DropdownMenu.Separator/>
                  <DropdownMenu.Item className="work-danger" onSelect={()=>setPendingDelete(goal.id)}><Trash2/>Delete goal</DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            </div>
          </div>
          {expanded&&milestones(goal,true)}
        </div>;
      })}
    </Card>}
      {/* Bottom Row: Target vs Actual Comparison + Achievement History */}
      <div id="goal-analytics" ref={analyticsRef} tabIndex={-1} role="region" aria-label="Goal analytics" className="gl-results grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-xl p-4" style={surfaceStyle}>
          <div className="flex flex-wrap gap-2 items-center justify-between mb-3">
            <div>
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Weekly Target vs Actual by Subject
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">
                Hours logged against planned subject targets
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-[var(--text-secondary)]">
              <span className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-sm"
                  style={{ backgroundColor: 'var(--chart-planned)' }}
                />
                Target
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-sm"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
                Actual
              </span>
            </div>
          </div>
          {chartData.length === 0 ? (
            <p className="py-8 text-[12px] text-[var(--text-muted)]">
              Add a subject to track its weekly study target.
            </p>
          ) : (
            <div className="h-56 w-full">
              <ChartContainer className="h-full w-full aspect-auto" config={{target:{label:"Target",color:"var(--chart-planned)"},actual:{label:"Actual",color:"var(--accent)"}}}>
                <BarChart maxBarSize={44} data={chartData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="subject"
                    tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }}
                    axisLine={false}
                    tickLine={false}
                    unit="h"
                  />
                  <Tooltip cursor={{ fill: 'var(--chart-grid)', stroke: 'none' }}
                    formatter={formatChartValue}
                    contentStyle={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="target"
                    name="Target (h)"
                    fill="var(--chart-planned)"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="actual"
                    name="Actual (h)"
                    fill="var(--accent)"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ChartContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-xl p-4" style={surfaceStyle}>
          <div className="flex items-center gap-2 mb-3">
            <Trophy className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
              Goal Achievement History
            </h2>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {achievedHistory.length === 0 && (
              <p className="py-4 text-[12px] text-[var(--text-muted)]">No completed goals yet.</p>
            )}
            {achievedHistory.map((item) => {
              const summaryLabel = formatAchievementMilestoneSummary(item, taskById);
              const normalizedUnit = normalizeGoalUnitLabel(item.unit);
              const completedDate = item.completedAt
                ? new Date(item.completedAt).toLocaleDateString()
                : '';

              return (
                <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                      {item.title}
                    </div>
                    <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                      {[
                        completedDate,
                        item.milestones.length > 0
                          ? `${item.current} / ${item.target} ${normalizedUnit}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <span className="font-mono-num text-[11.5px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                    {summaryLabel}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Edit Goal Modal */}
      {editingGoal && (
<WorkDialog label="Edit goal" onDismiss={()=>setEditingGoalId(null)}>
<div>
            <div
              className="flex items-start justify-between gap-3 px-5 py-3.5"
              style={{ borderBottom: '1px solid var(--border-subtle)' }}
            >
              <div className="min-w-0">
                <h2
                  id="edit-goal-modal-title"
                  className="font-display font-semibold text-[15px] text-[var(--text-primary)]"
                >
                  Edit Goal
                </h2>
                <p className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
                  Update target, subject, or deadline while keeping milestones intact
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingGoalId(null)}
                aria-label="Close edit goal modal"
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveGoalEdit} className="p-5 space-y-3.5">
              <div>
                <label htmlFor="work-editGoalTitle" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  Goal Title
                </label>
                <input
                  type="text"
                  id="work-editGoalTitle" value={editGoalTitle}
                  onChange={(e) => setEditGoalTitle(e.target.value)}
                  autoFocus
                  className="w-full px-3 py-2 rounded-lg text-[13px]"
                  style={inputStyle}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="work-editGoalCategory" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    Category
                  </label>
                  <select
                    id="work-editGoalCategory" value={editGoalCategory}
                    onChange={(e) => { setEditGoalRebaseKey(null); setEditGoalCategory(e.target.value as GoalItem['category']); }}
                    className="w-full px-2.5 py-2 rounded-lg text-[12.5px]"
                    style={inputStyle}
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="subject">Subject</option>
                    <option value="syllabus">Syllabus</option>
                    <option value="revision">Revision</option>
                    <option value="tasks">Tasks</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="work-editGoalSubject" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    Subject
                  </label>
                  <select
                    id="work-editGoalSubject" value={editGoalSubject}
                    onChange={(e) => setEditGoalSubject(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg text-[12.5px]"
                    style={inputStyle}
                  >
                    <option value="">General</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} · {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="work-editGoalTarget" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    Target
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="0.5"
                    id="work-editGoalTarget" value={editGoalTarget}
                    onChange={(e) => { setEditGoalRebaseKey(null); setEditGoalTarget(Number(e.target.value)); }}
                    className="w-full px-2.5 py-2 rounded-lg text-[12.5px] font-mono-num"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label htmlFor="work-editGoalUnit" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    Unit
                  </label>
                  <input
                    type="text"
                    id="work-editGoalUnit" value={editGoalUnit}
                    onChange={(e) => { setEditGoalRebaseKey(null); setEditGoalUnit(e.target.value); }}
                    className="w-full px-2.5 py-2 rounded-lg text-[12.5px]"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label htmlFor="work-editGoalDeadline" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    aria-label="Goal deadline"
                    id="work-editGoalDeadline" value={editGoalDeadline}
                    onChange={(e) => { setEditGoalError(''); setEditGoalDeadline(e.target.value); }}
                    className="w-full px-2 py-2 rounded-lg text-[12px]"
                    style={inputStyle}
                  />
                </div>
              </div>

              {editGoalError && <p role="alert" className="text-[12px] text-rose-600">{editGoalError}</p>}
              {editGoalRebase && (
                <div className="space-y-1 rounded-lg border border-[var(--border-subtle)] p-2.5 text-[12px]">
                  <label className="flex cursor-pointer items-start gap-2 font-medium text-[var(--text-primary)]">
                    <input type="checkbox" className="mt-0.5 accent-[var(--accent)]"
                      checked={editGoalRebaseKey === editGoalRebase.key}
                      onChange={e => setEditGoalRebaseKey(e.target.checked ? editGoalRebase.key : null)}
                    />
                    <span>Scale recorded progress from {editingGoal.current} / {editingGoal.target} to{' '}
                      {editGoalRebase.current} / {editGoalRebase.target} {editGoalTargetPatch.unit}</span>
                  </label>
                  <p className="text-[var(--text-muted)]">
                    The new amount is based on completed milestones. Leave unchecked to keep your recorded progress,
                    including manual progress. If the preview becomes stale, the edit saves without scaling.
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingGoalId(null)}
                  className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!editGoalTitle.trim() || editGoalTarget <= 0}
                  className="px-4 py-1.5 rounded-lg text-[13px] font-medium disabled:opacity-40"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
</WorkDialog>      )}

      {/* Add Milestone / Task Popup Modal */}
      {composerGoal && (
<WorkDialog label="Add milestone" onDismiss={()=>setComposerGoalId(null)}>
<div>
            <div
              className="flex items-start justify-between gap-3 px-5 py-3.5"
              style={{ borderBottom: '1px solid var(--border-subtle)' }}
            >
              <div className="min-w-0">
                <h2
                  id="add-milestone-modal-title"
                  className="font-display font-semibold text-[15px] text-[var(--text-primary)]"
                >
                  Add Milestone
                </h2>
                <p className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
                  {composerGoal.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposerGoalId(null)}
                aria-label="Close add milestone popup"
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
<Modes label="Milestone type" value={composerTab} onChange={v=>setComposerTab(v as ComposerTab)}
  choices={[[ 'milestone','Milestone'],['existing_task','Existing task'],['new_task','New task']]}/>
              {/* Tab 1: Standalone Milestone */}
              {composerTab === 'milestone' && (
                <form
                  onSubmit={(e) => {
                    handleAddStandaloneMilestone(e, composerGoal);
                    setComposerGoalId(null);
                  }}
                  className="space-y-3.5"
                >
                  <div>
                    <label htmlFor="work-msLabel" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                      Milestone Title
                    </label>
                    <input
                      type="text"
                      id="work-msLabel" value={msLabel}
                      onChange={(e) => setMsLabel(e.target.value)}
                      placeholder="e.g., Complete Chapter 4 problem review"
                      autoFocus
                      className="w-full px-3 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label htmlFor="work-msDate" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                      Target Date
                    </label>
                    <input
                      type="date"
                      id="work-msDate" value={msDate}
                      onChange={(e) => setMsDate(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setComposerGoalId(null)}
                      className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!msLabel.trim()}
                      className="px-4 py-1.5 rounded-lg text-[13px] font-medium disabled:opacity-40"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      Add Milestone
                    </button>
                  </div>
                </form>
              )}

              {/* Tab 2: Link Existing Task */}
              {composerTab === 'existing_task' && (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={taskSearch}
                      onChange={(e) => setTaskSearch(e.target.value)}
                      placeholder="Search existing tasks..."
                      aria-label="Search existing tasks"
                      autoFocus
                      className="w-full pl-8 pr-3 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>

                  {availableTasksForPopup.length === 0 ? (
                    <div className="py-6 text-center space-y-1.5">
                      <p className="text-[12.5px] text-[var(--text-muted)]">
                        {tasks.length === 0
                          ? 'No tasks created yet.'
                          : 'No matching unlinked tasks.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setComposerTab('new_task')}
                        className="text-[12px] font-medium hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        Create a new task instead
                      </button>
                    </div>
                  ) : (
                    <div
                      className="max-h-60 overflow-y-auto scrollbar-none divide-y divide-[var(--border-subtle)] rounded-xl"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      {availableTasksForPopup.map((task) => {
                        const taskSub = subjectById.get(task.subjectId);
                        return (
                          <button
                            key={task.id}
                            type="button"
                            onClick={() => handleLinkExistingTask(composerGoal, task)}
                            className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-surface-hover)] transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-medium text-[var(--text-primary)] truncate">
                                {task.title}
                              </div>
                              <div className="text-[11.5px] text-[var(--text-muted)] truncate tabular-nums">
                                {[
                                  taskSub?.code,
                                  task.dueLabel,
                                  `${task.estimatedMinutes}m`,
                                  task.status === 'done' ? 'Done' : task.priority,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            </div>
                            <span
                              className="inline-flex items-center gap-1 text-[12px] font-medium shrink-0"
                              style={{ color: 'var(--accent)' }}
                            >
                              <Link2 className="w-3.5 h-3.5" /> Link
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => setComposerGoalId(null)}
                      className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}

              {/* Tab 3: Create New Task & Attach as Milestone */}
              {composerTab === 'new_task' && (
                <form
                  onSubmit={(e) => handleCreateTaskAndAttach(e, composerGoal)}
                  className="space-y-3"
                >
                  <div>
                    <label htmlFor="work-newTaskTitle" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                      Task Title
                    </label>
                    <input
                      type="text"
                      id="work-newTaskTitle" value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      placeholder="Also added to Tasks and linked here..."
                      autoFocus
                      className="w-full px-3 py-2 rounded-lg text-[13px]"
                      style={inputStyle}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="work-newTaskSubject" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                        Subject
                      </label>
                      <select
                        id="work-newTaskSubject" value={newTaskSubject}
                        onChange={(e) => setNewTaskSubject(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg text-[12.5px]"
                        style={inputStyle}
                      >
                        <option value="">General</option>
                        {subjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.code} · {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="work-newTaskPriority" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                        Priority
                      </label>
                      <select
                        id="work-newTaskPriority" value={newTaskPriority}
                        onChange={(e) => setNewTaskPriority(e.target.value as Priority)}
                        className="w-full px-2.5 py-2 rounded-lg text-[12.5px]"
                        style={inputStyle}
                      >
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="work-newTaskDue" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                        Due Date
                      </label>
                      <input
                        type="date"
                        id="work-newTaskDue" value={newTaskDue}
                        onChange={(e) => setNewTaskDue(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg text-[12.5px]"
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label htmlFor="work-newTaskMinutes" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                        Est. Minutes
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={300}
                        id="work-newTaskMinutes" value={newTaskMinutes}
                        onChange={(e) => setNewTaskMinutes(Number(e.target.value))}
                        className="w-full px-2.5 py-2 rounded-lg text-[12.5px] font-mono-num"
                        style={inputStyle}
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setComposerGoalId(null)}
                      className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!newTaskTitle.trim()}
                      className="px-4 py-1.5 rounded-lg text-[13px] font-medium disabled:opacity-40"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      Create & Link Task
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
</WorkDialog>      )}
    </div>
  );
};
