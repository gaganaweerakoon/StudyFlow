import { formatSessionDurationCompact } from '../../utils/calendarLayout';
import {useApp} from '../../context/AppContext'
import { CalendarRange, CircleCheckBig, Timer, ChevronRight } from 'lucide-react'
import { Card } from '../ui/card'
import { Button } from '../ui/button'
import { Progress } from '../ui/progress'
import { StudyStreak } from './StudyStreak'
import type { FocusHistoryItem } from '../../types/studyflow'
import { formatHoursMinutesCompact } from '../../utils/focusTimerLogic'

interface MetricsProps {
  minutes: number
  dailyPlan: number
  dailyGoalPct: number
  weekly: {totalPlanned:number; totalActual:number}
  weeklyProgress: number
  history: FocusHistoryItem[]
  today: string
  zone: string
  active: boolean
  completed: number
  pending: number
  openTasks: () => void
}

export function Metrics({minutes,dailyPlan,dailyGoalPct,weekly,weeklyProgress,history,today,zone,active,completed,pending,openTasks}:MetricsProps){
  const streak=useApp().preferences.showFocusStreak!==false
  const remaining = Math.max(0, Math.round(dailyPlan * 60) - minutes)
  return <section aria-label="Study metrics summary" className={'metrics grid grid-cols-1 sm:grid-cols-2 gap-3 '+(streak?'xl:grid-cols-4':'xl:grid-cols-3')}>
    <Card className="metric metric-today">
      <div className="metric-inner">
        <div className="metric-caption"><Timer/>Focus time today</div>
        <div className="metric-number">{minutes ? formatHoursMinutesCompact(minutes * 60) : '0m'}
          {dailyPlan>0 && <small>/ {formatSessionDurationCompact(dailyPlan)}</small>}
        </div>
        <div className="metric-foot">{dailyPlan>0? <>
          <span className="daily-percent">{dailyGoalPct}% of today’s plan</span>
          <span className="daily-left">{remaining ? formatHoursMinutesCompact(remaining * 60)+' left today' : 'Daily plan reached'}</span>
        </>:'No study blocks planned today'}</div>
      </div>
      <div className="daily-ring" aria-hidden="true">
        <svg viewBox="0 0 64 64" fill="none" strokeWidth="5.5" stroke="currentColor">
          <circle cx="32" cy="32" r="27" opacity=".23"/>
          <circle cx="32" cy="32" r="27" pathLength="100" strokeLinecap="round"
            strokeDasharray={dailyGoalPct+' 100'} opacity={dailyGoalPct?1:0} transform="rotate(-90 32 32)"/>
        </svg>
        <span>{dailyPlan>0?dailyGoalPct+'%':'—'}</span>
      </div>
    </Card>
    <Card className="metric metric-week">
      <div className="metric-inner">
        <div className="metric-caption"><CalendarRange/>Weekly focus time</div>
        <div className="metric-number">{weekly.totalActual.toFixed(1)}h
          <small>{weekly.totalPlanned>0?<>of <b>{weekly.totalPlanned.toFixed(1)}h</b> planned</>:'No study time planned'}</small>
        </div>
        <div className="metric-foot week-progress">
          <Progress value={weeklyProgress} aria-label="Weekly focus time"/>
          <span>{weeklyProgress}%</span>
        </div>
      </div>
    </Card>
    {streak&&<Card className="metric metric-streak">
      <div className="metric-inner"><StudyStreak history={history} today={today} zone={zone} active={active}/></div>
    </Card>}
    <Card className="metric metric-tasks">
      <div className="metric-inner">
        <div className="metric-caption"><CircleCheckBig/>Task status</div>
        <div className="metric-number">{completed}<small>completed · {pending} pending</small></div>
        <Button className="metric-foot queue" variant="link" onClick={openTasks}>Open task queue<ChevronRight/></Button>
      </div>
    </Card>
  </section>
}
