import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DEMO_WORKSPACE} from './src/data/demoWorkspace.ts'
const read=p=>readFileSync('src/'+p,'utf8')
const view=read('components/views/DashboardView.tsx')
test('all original dashboard widgets and default order remain available',()=>{
 const ids=DEMO_WORKSPACE.dashboardWidgets.map(w=>w.id)
 assert.equal(ids.length,8)
 assert.deepEqual([...view.matchAll(/case ['"]([a-z_]+)['"]:/g)].map(m=>m[1]),ids)
 assert.ok(view.includes("new Set(['kpi_strip', 'planned_actual_chart'])"))
})
test('dashboard retains original timer commands, linked navigation and time credit policy',()=>{
 for(const action of ['startCurrentSessionFocus','startPlannerFocus','toggleFocusRunning','takeFocusBreak','endFocusBreak','setSelectedSubjectId','setSelectedNoteId','toggleTaskStatus']){
  assert.ok(view.split(action).length>=3,action)
 }
 assert.match(view,/creditCompletedBlocks: false/)
 assert.match(view,/liveFocus: focusTimer/)
 assert.doesNotMatch(view+read('components/dashboard/dashboard.css'),/valley.webp|background-image/)
})
test('browser entry uses isolated storage and the original shell',()=>{
 const main=read('main.tsx')
 assert.ok(main.includes('openSiteWorkspace'))
 assert.ok(main.includes('StudyFlowShell'))
 assert.doesNotMatch(main,/openDesktopWorkspace|firebase\/config|AuthLandingPage/)
})
import {hourBuckets} from './src/utils/hourBuckets.ts'
test('Daily splits minutes across hours and clips day boundaries',()=>{
 const {rows,add}=hourBuckets()
 add('planned',-1,0.5);add('actual',10.75,12.25);add('planned',23.5,25)
 assert.equal(rows.length,24)
 assert.equal(rows[0].planned,30)
 assert.equal(rows[23].planned,30)
 assert.deepEqual(rows.slice(10,13).map(r=>r.actual),[15,60,15])
})
