import { usePhone } from '../shell/usePhone';
import {ChevronUp,ChevronDown,Eye,EyeOff,RotateCcw,SlidersHorizontal} from 'lucide-react'
import {Button} from '../ui/button'
import {Popover,PopoverContent,PopoverTrigger} from '../ui/popover'
import {useApp} from '../../context/AppContext'
export function Customize(){
 const phone=usePhone()
 const {dashboardWidgets:widgets,moveDashboardWidget:move,resetDashboardWidgets:reset,toggleDashboardWidget:toggle}=useApp()
 return <Popover><PopoverTrigger asChild>
   <Button variant="outline" size="sm" aria-label="Customize Dashboard" className="customize"><SlidersHorizontal/><span className="hidden sm:inline">Customize Dashboard</span></Button>
   </PopoverTrigger><PopoverContent className="widget-menu" align="end" collisionPadding={12} aria-label="Arrange and toggle widgets">
    <div className="flex justify-between items-center mb-2"><strong>Customize Dashboard</strong>
    <Button size="sm" variant="ghost" onClick={reset}><RotateCcw/>Reset</Button></div>
    {[true,false].map(wide=>{
      const group=widgets.filter(w=>['kpi_strip','planned_actual_chart'].includes(w.id)===wide)
      return <div key={String(wide)} className="widget-section"><h3>{phone?(wide?'Metrics and charts':'Study widgets'):(wide?'Full width':'Two columns')}</h3>
      {group.map((w,index)=>{
        const title=({upcoming_exams:'Upcoming Sessions',recent_notes:'Recent Notes & Tasks Due',ai_insight:'Pip AI Study Overview'} as Record<string,string>)[w.id]??w.label
        return <div key={w.id} className="widget-edit"><span className={w.visible?'':'opacity-60'}>{title}</span>
          <Button size="icon-sm" variant="ghost" aria-label={'Move '+title+' up'} disabled={index===0} onClick={()=>move(w.id,'up')}><ChevronUp/></Button>
          <Button size="icon-sm" variant="ghost" aria-label={'Move '+title+' down'} disabled={index===group.length-1} onClick={()=>move(w.id,'down')}><ChevronDown/></Button>
          <Button variant="ghost" size="icon-sm" aria-label={(w.visible?'Hide ':'Show ')+title} onClick={()=>toggle(w.id)}>{w.visible?<Eye/>:<EyeOff/>}</Button>
        </div>
      })}</div>
    })}
 </PopoverContent></Popover>
}
