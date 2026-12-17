"""Run on a prepared production dist. Requires Python Playwright and Chromium.
The real frontend uses a synthetic in-memory Tauri bridge backed by sessionStorage.
"""
import functools
import http.server
import os
import threading
from playwright.sync_api import sync_playwright, expect

BRIDGE = """
window.isTauri = true;
const RealDate = Date;
window.jump = clock => {
  const date = '2032-03-12T' + clock + ':00';
  sessionStorage.clock = date;
  window.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [date])); }
    static now() { return RealDate.parse(date); }
  };
  window.dispatchEvent(new Event('focus'));
};
jump(sessionStorage.clock?.slice(11,16) || '08:50');
const session = { id:'example', subjectId:'subject', title:'Practice class',
  date:'2032-03-12', dayIndex:4, startHour:9, durationHours:1, status:'upcoming',
  linkedTaskId:'task', blockType:'study' };
const sample = { revision:1, data:{
  theme:'dark', sessions:[session],
  subjects:[], goals:[], notes:[], tasks:[{id:'task', subjectId:'subject', title:'Sample worksheet',
    status:'todo', priority:'medium', subtasks:[], dueLabel:'Today', dueDate:session.date, description:'', estimatedMinutes:20}],
  focusHistory:[{ id:'h', subjectId:'subject', calendarSessionId:session.id, mode:'Custom',
    durationMinutes:12, taskTitle:'Practice', completedAt:session.date, qualityRating:0 }],
  preferences:{name:'Student', desktopNotifications:true, pomodoroFocusMin:25, pomodoroBreakMin:5,
    pipCheckIns:{enabled:true,phoneDelivery:true}, localPip:{before:true,after:true,recap:true}}
}};
window.__TAURI_INTERNALS__ = {
  metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
  transformCallback: () => 1,
  invoke: async (cmd, args={}) => {
    const {document,revision,data} = args;
    if (cmd==='load_snapshot') return JSON.parse(sessionStorage[document] || 'null')
      ?? (document==='workspace' ? sample : null);
    if (cmd==='save_snapshot') {
      sessionStorage[document] = JSON.stringify({revision:revision+1,data});
      return revision+1;
    }
    if (cmd==='assistant_saved_providers') return [];
    if (cmd==='assistant_chat' || cmd==='pip_relay') sessionStorage.unexpected = cmd;
    return null;
  }
};
"""

def check(page):
    card = page.get_by_role('region', name='Pip check-in')
    expect(card).to_contain_text('Sample worksheet')
    expect(card).to_contain_text('12m logged in Focus')
    expect(card).to_contain_text('09:00–10:00')
    card.get_by_role('button', name='Snooze 5 min').press('Enter')
    expect(card).to_have_count(0)
    page.wait_for_function('JSON.parse(sessionStorage.workspace || "null")?.data.preferences.localPip.snooze')
    page.reload()
    launcher = page.get_by_role('button', name='Open Pip chat')
    expect(launcher).to_be_visible()
    expect(card).to_have_count(0)
    page.evaluate("jump('08:55')")
    expect(card).to_be_visible()
    card.get_by_role('button', name='Dismiss').press('Escape')
    expect(launcher).to_be_focused()
    page.reload()
    expect(launcher).to_be_visible()
    expect(card).to_have_count(0)
    page.evaluate("jump('10:01')")
    expect(card).to_contain_text('How did it go?')
    card.get_by_role('button', name='Dismiss').click()
    page.evaluate("jump('20:30')")
    expect(card).to_contain_text('0 of 1 marked complete')
    card.get_by_role('button', name='Mute').click()
    expect(card).to_have_count(0)
    launcher.press('Enter')
    page.get_by_role('tab', name='Companion').click()
    page.get_by_text('Today on this PC · Muted').press('Enter')
    page.get_by_role('button', name='Check-in settings').click()
    expect(page.get_by_label('Mute all local check-ins')).to_be_checked()
    page.get_by_label('Mute all local check-ins').uncheck()
    page.wait_for_function('JSON.parse(sessionStorage.workspace).data.preferences.localPip.muted === false')
    assert page.evaluate('JSON.parse(sessionStorage.workspace).data.sessions[0].status') == 'upcoming'

    # Simulate a separate imported workspace, including the same session ID.
    page.evaluate("""() => {
      const w = JSON.parse(sessionStorage.workspace);
      w.data.sessions[0].status = 'missed';
      w.data.preferences.localPip = {after:true};
      w.data.preferences.desktopNotifications = false;
      w.data.theme = 'light';
      sessionStorage.workspace = JSON.stringify(w);
      jump('10:02');
    }""")
    page.reload()
    expect(launcher).to_be_visible()
    expect(card).to_have_count(0)
    page.evaluate("""() => {
      const w = JSON.parse(sessionStorage.workspace);
      w.data.preferences.desktopNotifications = true;
      w.data.focusClock.at = Date.now();
      w.data.focusClock.timer.running = true;
      sessionStorage.workspace = JSON.stringify(w);
    }""")
    page.reload()
    expect(launcher).to_be_visible()
    expect(card).to_have_count(0)
    page.evaluate("""() => {
      const w = JSON.parse(sessionStorage.workspace);
      w.data.focusClock.timer.running = false;
      sessionStorage.workspace = JSON.stringify(w);
    }""")
    page.reload()
    expect(card).to_be_visible()
    page.evaluate("""() => window.addEventListener('studyflow:pip-recover', event => {
      window.recovered = event.detail;
      event.preventDefault();
    })""")
    card.get_by_role('button', name='Review missed class').click()
    assert page.evaluate('window.recovered') == {'sessionId':'example'}
    expect(card).to_have_count(0)
    # A new fixture with no listener must open the selected Planner block.
    page.evaluate("""() => {
      const w = JSON.parse(sessionStorage.workspace);
      w.data.preferences.localPip = {after:true};
      sessionStorage.workspace = JSON.stringify(w);
    }""")
    page.reload()
    card.get_by_role('button', name='Review missed class').click()
    expect(page.get_by_role('heading', name='Study Planner')).to_be_visible()
    expect(page.get_by_role('heading', name='Practice class')).to_be_visible()
    assert not page.evaluate('sessionStorage.unexpected')

if __name__ == '__main__':
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory='dist')
    with http.server.ThreadingHTTPServer(('127.0.0.1',0), handler) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or None)
        page = browser.new_page(viewport={'width':1000,'height':720})
        page.set_default_timeout(7000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.add_init_script(BRIDGE)
        origin = f'http://127.0.0.1:{server.server_port}'
        page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        page.goto(origin)
        try:
            check(page)
            assert not errors, errors
            print('Prepared Pip browser smoke passed')
        except Exception:
            print(errors, page.locator('body').inner_text()[:1200])
            raise
        finally:
            browser.close()
            server.shutdown()
