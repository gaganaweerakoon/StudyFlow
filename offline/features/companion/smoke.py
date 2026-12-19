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
    page.locator('.pip-today-toggle').click()
    agenda = page.locator('.sf-local-agenda summary')
    expect(agenda).to_contain_text('Muted')
    agenda.press('Enter')
    page.get_by_role('button', name='Check-in settings').click()
    mute = page.get_by_role('switch', name='Mute all local check-ins')
    expect(mute).to_be_checked()
    mute.click()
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
      w.data.focusClock.timer.elapsedSeconds = 30;
      w.data.focusClock.timer.secondsLeft = w.data.focusClock.timer.totalSeconds - 30;
      sessionStorage.workspace = JSON.stringify(w);
    }""")
    page.reload()
    expect(launcher).to_be_visible()
    expect(card).to_have_count(0)
    page.evaluate("""() => {
      const w = JSON.parse(sessionStorage.workspace);
      w.data.focusClock.timer.running = false;
      w.data.focusClock.timer.elapsedSeconds = 0;
      w.data.focusClock.timer.secondsLeft = w.data.focusClock.timer.totalSeconds;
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
    # The built-in recovery dialog receives the selected class after reload.
    page.evaluate("""() => {
      const w = JSON.parse(sessionStorage.workspace);
      w.data.preferences.localPip = {after:true};
      sessionStorage.workspace = JSON.stringify(w);
    }""")
    page.reload()
    card.get_by_role('button', name='Review missed class').click()
    recovery = page.get_by_role('dialog', name='Recover a missed lesson')
    expect(recovery).to_be_visible()
    expect(recovery.locator('option:checked').first).to_contain_text('Practice class')
    assert not page.evaluate('sessionStorage.unexpected'), page.evaluate('sessionStorage.unexpected')

def check_gallery(page):
    # All portrait features must work offline without a configured provider.
    page.evaluate("sessionStorage.clear(); jump('07:00')")
    page.reload()
    page.set_viewport_size({'width': 1280, 'height': 800})
    def button(name):
        return page.get_by_role('button', name=name, exact=True)
    button('Achievements').click()
    expect(page.locator('.ac-shelf .ac-locked').first).to_be_visible()
    button('Earned').click()
    button('Explore collection').click()
    button('Pip & titles').click()
    expect(page.locator('.ac-reward img')).to_have_count(10)
    button('Preview Steady Pace').click()
    expect(page.locator('.ac-pip')).to_contain_text('Steady Pace')
    button('End preview').click()
    button('Customize Pip').click()
    button('Cloud').click()
    page.get_by_label('Companion name').fill('Dot')
    page.keyboard.press('Escape')
    expect(button('Open Pip chat')).to_be_visible()
    button('Customize Pip').click()
    button('Shuffle').click()
    expect(button('Classic Pip')).to_have_attribute('aria-pressed', 'false')
    page.get_by_label('Companion name').fill('Dot')
    page.set_viewport_size({'width': 390, 'height': 720})
    assert page.locator('.pf-dialog').evaluate('el => el.scrollWidth <= el.clientWidth')
    button('Generate random avatar').click()
    expect(button('Custom avatar 1')).to_be_visible()
    button('Try another').click()
    button('Keep').click()
    expect(button('Custom avatar 2')).to_have_count(0)
    assert not page.evaluate('sessionStorage.unexpected')
    button('Save').click()
    page.wait_for_function('JSON.parse(sessionStorage.workspace).data.preferences.pipProfile?.name === "Dot"')
    page.reload()
    choice = page.evaluate('JSON.parse(sessionStorage.workspace).data.preferences.pipProfile.icon')
    assert choice.startswith('mix-')
    expect(button('Open Dot chat').locator('.pip-portrait svg')).to_be_visible()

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
            check_gallery(page)
            assert not errors, errors
            print('Prepared Pip browser smoke passed')
        except Exception:
            print(errors, page.locator('body').inner_text()[:1200])
            raise
        finally:
            browser.close()
            server.shutdown()
