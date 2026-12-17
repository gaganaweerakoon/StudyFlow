"""Run from the prepared root after vite build. Requires Chromium and Python Playwright."""
import os
import sys
import subprocess
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from shutil import which
from playwright.sync_api import sync_playwright, expect

class Assets(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

MOCK = """
window.isTauri = true;
window.requests = [];
const state = {
  subjects:[{id:'TARGET_X67',name:'Synthetic subject',code:'SUB',units:[],chapters:[]}],
  notes:['NOTE_C81','UNRELATED_Q73'].map((content,i) => ({
    id:'n'+i,title:'Source '+i,content,tags:[],updatedAt:'',driveFileId:'DRIVE_Z42'
  })),
  tasks:[{id:'task-a',title:'STUDY_B62',description:'UNSENT_D13',status:'todo',
    dueLabel:'',subtasks:[],subjectId:'',priority:'medium',estimatedMinutes:10}],
  preferences:{name:'Fixture',email:'',pipMemory:{general:'MEMORY_H31'},pipMemoryEnabled:true,uid:'ACCOUNT_J58',
    dailyGoalHours:2, weeklyGoalHours:8, pomodoroFocusMin:25}
};
window.__TAURI_INTERNALS__ = {
  metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
  transformCallback:()=>1, unregisterCallback:()=>{},
  invoke:async(cmd,args={})=>{
    if(cmd==='assistant_saved_providers') return ['gemini'];
    if(cmd==='load_snapshot') return args.document==='workspace'?{revision:1,data:state}:null;
    if(cmd==='save_snapshot') return args.revision+1;
    if(cmd==='assistant_chat') {
      if(args.key) throw Error('Unexpected credential');
      const {request,events} = args;
      requests.push(JSON.stringify(request));
      const intent = request.studyGeneration==='turn_intent';
      if(window.rejectOnce && !intent) {
        window.rejectOnce=false;
        events.onmessage({type:'error',status:400,message:'Mock failure'});
        return;
      }
      if(window.failOnce && !intent){
        window.failOnce=false;
        events.onmessage({type:'error',status:503,retryAfter:'1',message:'Busy'});
        return;
      }
      if(intent && request.prompt.includes('TOOL_F45')) {
        events.onmessage({type:'text',text:JSON.stringify({routingText:'Create note in Synthetic subject',
          reminder:'none',detailed:false,explicitWrite:true,tool:'create_note'})});
        events.onmessage({type:'done'});
        return;
      }
      if (!intent && request.prompt.includes('QUESTION_T36')) {
        events.onmessage({type:'action',action:'create_task',arguments:{title:'INJECTED_TOOL_P91'}});
      }
      const text = intent ? JSON.stringify({routingText:'explain',reminder:'none',detailed:true,explicitWrite:false})
        : window.diagramOnce ? '```pip-interactive\\n{}\\n```' : 'ANSWER_P47';
      if(!intent) window.diagramOnce=false;
      events.onmessage({type:'text',text});
      events.onmessage({type:'done'});
      return;
    }
    return 1;
  }
};
"""

def check(page):
    page.set_default_timeout(5000)
    page.add_init_script(MOCK)
    page.goto(url)
    page.get_by_text("AI Assistant", exact=True).first.click()
    box = page.get_by_label("Message Pip",exact=True)
    dialog = page.get_by_role("dialog",name="What Pip will send")
    send = dialog.get_by_role("button",name="Send to Gemini")
    def ask(prompt):
        box.fill(prompt)
        box.press("Enter")
    def requests():
        return page.evaluate("requests")
    ask("/tasks")
    expect(page.get_by_text("Pip · Local only").first).to_be_visible()
    assert not requests()
    ask("HISTORY_A24")
    expect(dialog).to_be_visible()
    assert not requests()
    dialog.get_by_text("Cancel",exact=True).click()
    expect(box).to_have_value("HISTORY_A24")
    assert not requests()
    box.press("Enter")
    send.click()
    expect(page.get_by_text("ANSWER_P47").first).to_be_visible()
    expect(page.get_by_text("Pip · Gemini online").first).to_be_visible()
    intent, reply = map(json.loads,requests())
    assert intent["studyGeneration"]=="turn_intent" and intent["context"]=="" and not intent["history"]
    assert 'MEMORY_H31' in reply["context"]
    assert all('UNRELATED_Q73' not in body for body in requests())
    page.locator('input[type=file][multiple]').first.set_input_files(
        {"name":"FILE_K82.txt","mimeType":"text/plain","buffer":b"DOCUMENT_U31"})
    expect(page.get_by_text('FILE_K82.txt',exact=False).first).to_be_visible()
    ask("Explain #tasks #notes QUESTION_T36")
    expect(dialog).to_be_visible()
    preview = dialog.text_content()
    for marker in ['HISTORY_A24','MEMORY_H31','FILE_K82.txt','text/plain','bytes','NOTE_C81','STUDY_B62']:
        assert marker in preview, marker
    assert all(s not in preview for s in ['ACCOUNT_J58','DRIVE_Z42','UNRELATED_Q73','UNSENT_D13','turn_intent'])
    for name in ['Recent chat','Persistent memory','Study data','Selected notes','Attachments']:
        dialog.get_by_label('Include '+name).uncheck()
    page.evaluate("window.failOnce = window.diagramOnce = true")
    send.click()
    page.wait_for_function("requests.length === 5")
    expect(page.locator('dialog.pip-review')).to_have_count(0)
    sent = requests()[2:]
    assert len(sent)==3 and sent[0]==sent[1]
    for body in sent:
        assert 'QUESTION_T36' in body
        for marker in ['HISTORY_A24','ANSWER_P47','STUDY_B62','NOTE_C81','MEMORY_H31',
                       'DRIVE_Z42','UNRELATED_Q73','ACCOUNT_J58','FILE_K82','DOCUMENT_U31','UNSENT_D13']:
            assert marker not in body, marker
        parsed=json.loads(body)
        assert not parsed['history'] and not parsed['context'] and not parsed['allowedTools']
    assert 'Regenerate the requested interactive' in sent[-1]
    # Summary defaults are per turn. A manual retry must not reset them or consume a canceled retry.
    box.fill('/summarize Explain SUMMARY_V95')
    page.get_by_label('Pip study source').select_option('n0')
    box.press("Enter")
    expect(dialog).to_be_visible()
    assert 'NOTE_C81' in dialog.text_content() and 'UNRELATED_Q73' not in dialog.text_content()
    for name in ['Selected notes','Persistent memory']:
        dialog.get_by_label('Include '+name).uncheck()
    page.evaluate("window.rejectOnce = true")
    send.click()
    retry = page.get_by_role('button',name='Retry',exact=True)
    retry.click()
    expect(dialog.get_by_label('Include Selected notes')).not_to_be_checked()
    dialog.get_by_text('Cancel',exact=True).click()
    assert len(requests()) == 6
    retry.click()
    expect(dialog.get_by_label('Include Persistent memory')).not_to_be_checked()
    send.click()
    page.wait_for_function("requests.length === 7")
    for body in requests()[5:]:
        assert 'SUMMARY_V95' in body
        assert all(marker not in body for marker in ['NOTE_C81','MEMORY_H31','HISTORY_A24','UNRELATED_Q73','FILE_K82'])
    ask('/progress')
    page.get_by_role('button',name='Generate review').click()
    expect(dialog).to_be_visible()
    assert 'totalTasks' in dialog.text_content()
    page.keyboard.press('Escape')
    expect(dialog).not_to_be_visible()
    assert len(requests()) == 7
    page.get_by_role('button',name='Generate review').click()
    send.click()
    page.wait_for_function("requests.length === 8")
    assert 'totalTasks' in requests()[-1] and 'STUDY_B62' not in requests()[-1]
    assert all('UNRELATED_Q73' not in body and 'DRIVE_Z42' not in body for body in requests())
    # Positive inclusion control, then a distinct destination discovered by the interpreter.
    page.locator('input[type=file][multiple]').first.set_input_files(
        {"name":"FILE_K82.txt","mimeType":"text/plain","buffer":b"DOCUMENT_U31"})
    expect(page.get_by_text('FILE_K82.txt',exact=False).first).to_be_visible()
    ask('Explain #tasks #notes ALL_F97')
    send.click()
    page.wait_for_function("requests.length === 10")
    for value in ['STUDY_B62','NOTE_C81','FILE_K82','DOCUMENT_U31','MEMORY_H31','HISTORY_A24']:
        assert value in requests()[9] and value not in requests()[8], value
    ask('Create a note TOOL_F45')
    send.click()
    skip = dialog.get_by_role('button',name='Skip follow-up')
    expect(skip).to_be_visible()
    assert 'TARGET_X67' in dialog.text_content() and 'TARGET_X67' not in requests()[-1]
    skip.click()
    assert len(requests()) == 11
    box.press('Enter')
    send.click()
    dialog.get_by_role('button',name='Allow follow-up').click()
    page.wait_for_function("requests.length === 13")
    assert json.loads(requests()[-1])['allowedTools'] == ['create_note']
    assert all('INJECTED_TOOL_P91' not in body for body in requests())
    print('Prepared Study Chat passed local, cancel, classifier, reply, exclusion, 503 retry, repair, summary, manual retry, progress, inclusion and tool permission checks')

with ThreadingHTTPServer(('127.0.0.1',0),partial(Assets,directory='dist')) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever,daemon=True).start()
    url = 'http://127.0.0.1:'+str(server.server_port)
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or which('chromium'))
    page = browser.new_page(viewport={"width":1360,"height":880})
    page.route('**/*',lambda route: route.continue_() if route.request.url.startswith(url+'/') else route.abort())
    check(page)
    if '--native' in sys.argv:
        assert os.environ.get('STUDYFLOW_DISPOSABLE') == '1'
        test = Path('src-tauri/assistant/tests/context_wire.rs')
        test.parent.mkdir(exist_ok=True)
        with TemporaryDirectory() as tmp:
            payloads = Path(tmp) / 'turns.json'
            payloads.write_text(json.dumps(page.evaluate('requests')), encoding='utf-8')
            with test.open('x',encoding='utf-8') as file:
                file.write(Path(__file__).with_name('native.rs').read_text(encoding='utf-8'))
            try:
                subprocess.run(['cargo','test','--locked','--manifest-path','src-tauri/Cargo.toml',
                                '-p','studyflow-assistant','--test','context_wire','approved_browser_turns'],
                               env={**os.environ,'STUDYFLOW_MOCK_TURNS':str(payloads)},check=True)
            finally:
                test.unlink()
    browser.close()
    server.shutdown()
