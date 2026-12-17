"""Run against the prepared production dist. Native IPC is simulated in memory."""
import os
from pathlib import Path
from threading import Thread
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory='dist'))
Thread(target=server.serve_forever, daemon=True).start()
assert Path('dist/index.html').is_file()

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
    page = browser.new_page()
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("""
    window.calls = [];
    const date = new Date(Date.now()-3*86400000).toISOString().slice(0,10);
    const base = {date,status:'missed',dayIndex:1,subjectId:'s',durationHours:1,startHour:8};
    window.data = {subjects:[{id:'s',name:'Test subject',code:'T',color:'#228833',icon:'code',chapters:[],weeklyTargetHours:1}],
      sessions:[{...base,id:'live',title:'Live class',linkedTaskId:'t'},
        {...base,id:'rec',startHour:10,title:'Recording',subjectId:'q'},
        {...base,id:'sleep',title:'Sleep',blockType:'sleep',startHour:23,durationHours:6,countsTowardStudy:false}],
      tasks:[{id:'t',title:'Test task',subjectId:'s',status:'todo',priority:'low',estimatedMinutes:60,description:'',
        dueDate:new Date(Date.now()+10*86400000).toISOString().slice(0,10),dueLabel:'',subtasks:[]}],
      goals:[],notes:[],focusHistory:[]};
    data.subjects.push({...data.subjects[0],id:'q',name:'Test Q'});
    window.__TAURI_INTERNALS__ = {
      metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
      transformCallback:()=>1,unregisterCallback:()=>{},
      invoke:async (cmd,args={})=>{
        calls.push(cmd);
        if(cmd==='load_snapshot') return args.document==='workspace'?{revision:1,data:structuredClone(data)}:null;
        if(cmd==='save_snapshot') {
          if(args.document==='workspace') window.data=structuredClone(args.data);
          return args.revision+1;
        }
        if(cmd==='assistant_saved_providers') return [];
        return 1;
      }
    };
    window.recover=(sessionId,cancelable=true)=>!window.dispatchEvent(
      new CustomEvent('studyflow:pip-recover',{detail:{sessionId},cancelable}));
    """)
    try:
        page.goto(f'http://127.0.0.1:{server.server_port}/')
        page.get_by_text('AI Assistant', exact=True).first.wait_for()
        assert not page.evaluate("recover('absent')")
        assert not page.evaluate("recover('live',false)")
        assert page.evaluate("recover('live')")
        modal = page.get_by_role('dialog',name='Recover a missed lesson')
        def button(name):
            return page.get_by_role('button',name=name,exact=True).first
        def exercise():
            modal.get_by_role('spinbutton').fill('60')
            modal.get_by_role('checkbox').check()
            button('Preview times').click()
            assert page.evaluate('data.sessions.length') == 3
            modal.get_by_role('button',name='Confirm').first.click()
            modal.get_by_text('Scheduled in Planner.',exact=False).wait_for()
        exercise()
        assert page.evaluate("data.sessions.length===4 && data.sessions[3].linkedTaskId==='t' && data.sessions[3].notes==='Replay of: live' && data.sessions[0].status==='missed'")
        button('Undo last recovery').click()
        modal.get_by_text('Recovery undone.').wait_for()
        assert page.evaluate('data.sessions.length===3')
        button('Close').click()
        page.get_by_text('AI Assistant',exact=True).first.click()
        button('Recover a missed lesson').click()
        modal.get_by_role('combobox').first.select_option('rec')
        exercise()
        assert page.evaluate("data.sessions.length===3 && data.sessions[1].status==='upcoming'")
        button('Undo last recovery').click()
        modal.get_by_text('Recovery undone.').wait_for()
        assert page.evaluate("data.sessions[1].status==='missed' && data.sessions[2].durationHours===6 && !calls.includes('assistant_chat')")
        assert not errors, errors
        print('Prepared frontend passed: event handling, Pip button, linked live replay, recording move, both undos, no chat call')
    except Exception:
        print(errors, page.locator('body').inner_text()[-1300:])
        raise
    finally:
        browser.close()
        server.shutdown()
