import test from 'node:test';
import assert from 'node:assert/strict';
import {check} from './ownership.mjs';

const scopes = {
  'pip-intelligence': ['pip','assistant/AssistantContext.tsx','assistant/components/TurnDetails.tsx','assistant/review.ts'],
  'app-motion': ['motion','assistant/AssistantChat.tsx','assistant/components/PipChatPrimitives.tsx','components/ui/pip/Conversation.tsx'],
  'pip-interface': ['window','assistant/PipWindow.tsx','assistant/pipDesktop.ts','reminders/delivery.ts'],
  'bug-fixes': ['bugs','components/focus/PomodoroControls.tsx','context/AppContext.tsx','utils/soundAlert.ts'],
  achievements: ['awards','components/shell/AchievementGallery.tsx','companion/ProgressPanel.tsx']
};
for (const [branch,[lane,...files]] of Object.entries(scopes)) {
  test(branch+' has exclusive ownership across entry points',()=>{
    const paths = ['docs/next/status/'+lane+'.md','tests/next/'+lane+'/test.mjs',
      ...files.flatMap(file=>['src/'+file,'.studyflow-preview/src/'+file])];
    if(lane==='window') paths.push('src-tauri/src/main.rs','src-tauri/src/reminders.rs');
    for(const path of paths) {
      assert.equal(check('work/'+branch,[path]),lane);
      for(const other of Object.keys(scopes)) if(other!==branch) assert.throws(()=>check('work/'+other,[path]));
    }
    for(const path of ['AGENTS.md','package.json','.github/workflows/test.yml','scripts/next/ownership.mjs'])
      assert.throws(()=>check('work/'+branch,[path]));
  });
}
test('reject unassigned branches',()=>{
  for(const ref of ['main','integration/next','work/other','constructor']) assert.throws(()=>check(ref,[]));
});
