import { formatSessionDurationCompact } from '../../utils/calendarLayout';
import React, { useMemo } from 'react';
import {
  ArrowRight,
  CalendarPlus,
  Loader2,
  RefreshCw,
  Sparkles,
  Target,
  Clock,
} from 'lucide-react';
import {Button} from '../ui/button';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import { computeWorkspaceDiagnostics } from '../../assistant/workspaceDiagnostics';
import { requestClock } from '../../assistant/workspaceContext';
import type { DashboardAiOverview, DashboardAdviceItem } from '../../assistant/protocol';

export const DashboardAiOverviewCard: React.FC = () => {
  const {
    subjects,
    tasks,
    sessions,
    exams,
    goals,
    notes,
    decks,
    flashcards,
    quizzes,
    focusHistory,
    preferences,
    setRoute,
    setFocusMode,
    setFocusContext,
    applyPhoneFocusAction,
  } = useApp();

  const {
    dashboardOverview: providerOverview,
    dashboardOverviewLoading,
    dashboardOverviewError,
    refreshDashboardOverview,
    askPip,
    settings,
  } = useAssistant();

  const diagnostics = useMemo(() => {
    const clock = requestClock(settings.timezone);
    const [h, m] = clock.time.split(':').map(Number);
    const currentHour = (Number.isFinite(h) ? h : 9) + (Number.isFinite(m) ? m : 0) / 60;
    return computeWorkspaceDiagnostics(
      {
        subjects,
        tasks,
        sessions,
        exams,
        goals,
        notes,
        decks,
        flashcards,
        quizzes,
        focusHistory,
        dailyGoalHours: preferences.dailyGoalHours,
        weeklyGoalHours: preferences.weeklyGoalHours,
      },
      clock.date,
      currentHour,
    );
  }, [
    subjects,
    tasks,
    sessions,
    exams,
    goals,
    notes,
    decks,
    flashcards,
    quizzes,
    focusHistory,
    preferences.dailyGoalHours,
    preferences.weeklyGoalHours,
    settings.timezone,
  ]);

  const [review,setReview] = React.useState<DashboardAiOverview>()
  const dashboardOverview=review??providerOverview
  function reviewLocally(){
    const next=diagnostics.openSlotsToday[0]?.label
    setReview({
      headline:'Local study review',
      summary:diagnostics.instantSummary,
      focusPriority:diagnostics.instantRecommendation,
      scheduleTip:next?'Your next opening is '+next+'.':'Check the planner before scheduling more work.',
      generatedAt:new Date().toISOString(),
      advice:[{title:'Task queue',detail:diagnostics.openTasksCount+' tasks left',impact:'high',actionType:'open_tasks',actionLabel:'View tasks'},
      {title:'Review cards',detail:diagnostics.dueFlashcardsCount+' cards due',impact:'quick',actionType:'open_flashcards',actionLabel:'Review'}]
    })
  }
  const executeAdviceAction = (item: DashboardAdviceItem) => {
    switch (item.actionType) {
      case 'open_planner':
        setRoute('planner');
        break;
      case 'open_flashcards':
        setRoute('flashcards');
        break;
      case 'open_practice':
        setRoute('practice');
        break;
      case 'open_tasks':
        setRoute('tasks');
        break;
      case 'open_notes':
        setRoute('notes');
        break;
      case 'start_focus': {
        const topTask = diagnostics.overdueTasks[0] ?? diagnostics.highPriorityTasks[0];
        setFocusMode('Pomodoro');
        if (topTask) setFocusContext('', topTask.title);
        applyPhoneFocusAction({ action: 'start' });
        setRoute('focus');
        break;
      }
      case 'ask_pip':
      default:
        askPip(
          item.prompt ||
            `Help me act on this study recommendation: ${item.title}. ${item.detail}`,
          { openFloating: true },
        );
        break;
    }
  };

  const generatedLabel = dashboardOverview?.generatedAt
    ? new Date(dashboardOverview.generatedAt).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;

  return (
    <section
      className="pip-review rounded-xl p-4"
      style={{
        backgroundColor: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        boxShadow: 'var(--shadow-subtle)',
      }}
      aria-label="Pip AI Study Overview"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)] truncate">
            Pip AI Study Overview
          </h2>
        </div>

        <Button size="sm" variant="ghost"
          type="button"
          onClick={() => import.meta.env.MODE === "sites" ? reviewLocally() : void refreshDashboardOverview()}
          disabled={dashboardOverviewLoading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors disabled:opacity-50"
          style={{
            backgroundColor: dashboardOverview ? 'var(--bg-surface-subtle)' : 'var(--accent)',
            color: dashboardOverview ? 'var(--text-primary)' : 'var(--accent-fg)',
            border: dashboardOverview ? '1px solid var(--border-subtle)' : '1px solid transparent',
          }}
        >
          {dashboardOverviewLoading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Analyzing…
            </>
          ) : (
            <>
              <RefreshCw className="w-3.5 h-3.5" />
              {dashboardOverview ? 'Refresh overview' : 'Analyze with Pip'}
            </>
          )}
        </Button>
      </div>

      <dl className="pip-stats">
        <div><dt>Planned today</dt><dd>{formatSessionDurationCompact(diagnostics.todayPlannedHours)}</dd></div>
        <div><dt>Open tasks</dt><dd>{diagnostics.openTasksCount}
          {diagnostics.overdueTasksCount > 0 && <small> {diagnostics.overdueTasksCount} overdue</small>}
        </dd></div>
        <div><dt>Cards due</dt><dd>{diagnostics.dueFlashcardsCount}</dd></div>
        {diagnostics.upcomingExams[0] && <div><dt>Next exam</dt><dd>{diagnostics.upcomingExams[0].daysUntil}d</dd></div>}
      </dl>

      {dashboardOverviewError && (
        <div
          role="alert"
          className="rounded-lg px-3 py-2 text-[12px] text-rose-600 dark:text-rose-400"
          style={{
            backgroundColor: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {dashboardOverviewError}
        </div>
      )}

      {/* Main Content: Live Gemini Overview OR Instant Grounded Summary */}
      {dashboardOverview ? (
        <div className="space-y-3">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                {dashboardOverview.headline}
              </h3>
              {generatedLabel && (
                <span className="text-[11px] text-[var(--text-muted)] shrink-0 font-mono-num">
                  Updated {generatedLabel}
                </span>
              )}
            </div>
            <p className="text-[12.5px] text-[var(--text-secondary)] leading-relaxed mt-1">
              {dashboardOverview.summary}
            </p>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-lg p-3"
            style={{
              backgroundColor: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wide">
                <Target className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                Top Focus Priority
              </div>
              <p className="text-[12.5px] font-medium text-[var(--text-primary)] leading-snug">
                {dashboardOverview.focusPriority}
              </p>
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wide">
                <Clock className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                Schedule Advice
              </div>
              <p className="text-[12.5px] text-[var(--text-secondary)] leading-snug">
                {dashboardOverview.scheduleTip}
              </p>
            </div>
          </div>

          {dashboardOverview.advice.length > 0 && (
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {dashboardOverview.advice.map((item, idx) => (
                <div key={idx} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                      {item.title}
                    </div>
                    {item.detail && (
                      <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                        {item.detail}
                      </p>
                    )}
                  </div>
                  <Button size="sm" variant="ghost"
                    type="button"
                    onClick={() => executeAdviceAction(item)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{
                      color: 'var(--accent)',
                      backgroundColor: 'var(--accent-soft)',
                    }}
                  >
                    {item.actionLabel}
                    <ArrowRight className="w-3 h-3" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="pip-tip">
          <h3><Target size={15}/>Suggested next step</h3>
          <p>{diagnostics.instantRecommendation}</p>
          {diagnostics.openSlotsToday.length > 0 && <div className="pip-open">
            <Clock size={14}/>Open today
            <span>{diagnostics.openSlotsToday.map(s=>s.label).join(' · ')}</span>
          </div>}
          <details><summary>Study summary</summary><p>{diagnostics.instantSummary}</p></details>
        </div>
      )}

      {/* Quick Action Bar */}
      <div
        className="pip-actions"
        style={{ borderTop: '1px solid var(--border-subtle)' }}
      >
        <Button size="sm" variant="ghost"
          type="button"
          onClick={() =>
            askPip(
              'Analyze my workload, upcoming exams, overdue tasks, and open calendar slots today, then give me a prioritized study plan and schedule my top priority session.',
              { openFullPage: true },
            )
          }
          className="inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap hover:underline"
          style={{ color: 'var(--accent)' }}
        >
          Ask Pip to rebalance week <ArrowRight className="w-3.5 h-3.5" />
        </Button>

        <Button size="sm" variant="ghost"
          type="button"
          onClick={() =>
            askPip(
              diagnostics.openSlotsToday[0]
                ? `Schedule a 1-hour study session for my highest priority subject during my open ${diagnostics.openSlotsToday[0].label} slot today.`
                : 'Schedule a 1-hour study session for my highest priority subject today.',
              { openFloating: true },
            )
          }
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
          style={{ border: '1px solid var(--border-subtle)' }}
        >
          <CalendarPlus className="w-3.5 h-3.5" />
          Schedule Slot
        </Button>
      </div>
      {import.meta.env.MODE === "sites" && <small className="pip-local">Using local study records · Online AI is off</small>}
    </section>
  );
};
