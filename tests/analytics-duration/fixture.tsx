import { FocusTimerView } from '../../src/components/views/FocusTimerView';
import { projectHistory } from '../../src/utils/focusCredits';
import pilot from '../../contracts/sync/v1/pilot.json';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AnalyticsView } from '../../src/components/views/AnalyticsView';
import { INITIAL_DASHBOARD_WIDGETS, INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { FocusHistoryItem } from '../../src/types/studyflow';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import '../../src/index.css';

const subjects = [
  { ...INITIAL_SUBJECTS[0], id: 'si', name: 'රසායන විද්‍යාව සහ විශ්ලේෂණය දිගු විෂය නාමය', code: 'CHEM', units: [], chapters: [] },
  { ...INITIAL_SUBJECTS[0], id: 'en', name: 'LongLatinSubjectNameWithNoWhitespaceAndNoWrappingHint', code: 'CHEM', units: [], chapters: [] },
];
const split = new URLSearchParams(location.search).has('split');
const rows = split ? [[246, 'si'], [973, 'si'], [2471, 'si']] : [[300, 'si'], [3900, 'en']];
const focusHistory: FocusHistoryItem[] = rows.map(([seconds, subjectId], i) => ({
  id: String(i), subjectId: String(subjectId), taskTitle: 'Synthetic session', mode: 'Stopwatch',
  completedAt: '2026-12-06', durationMinutes: Number(seconds) / 60, qualityRating: 3,
}));
const overnight = new URLSearchParams(location.search).has('overnight');
if(overnight){
  const {changedFields,entityId}=pilot.operations.past;
  focusHistory.push(projectHistory({id:entityId,versions:[{...changedFields,source:'pc'}]},'Overnight study')!);
}
const initial: WorkspaceSnapshot = {
  theme:'light',accentColor:'#4f46e5',density:'comfortable',
  dashboardWidgets:INITIAL_DASHBOARD_WIDGETS, subjects, focusHistory,
  sessions:[],tasks:[],goals:[],folders:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],
  challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Synthetic learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,
    showFocusStreak:false,localBackupAuto:false},
};
async function start(){
  const uid=overnight ? 'test-overnight' : split ? 'test-analytics-split' : 'test-analytics-mix';
  const workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    location.reload();
    return;
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}><div style={{ padding: 8 }}>{location.hash.startsWith('#focus/history/') ? <FocusTimerView /> : <AnalyticsView />}</div></AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
