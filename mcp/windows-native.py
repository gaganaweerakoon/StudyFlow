"""End-to-end native test on an empty hosted Windows VM, using the bundled relay."""
import base64
import hashlib
import json
import os
import re
import secrets
import sqlite3
import subprocess
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from http.client import HTTPConnection
from urllib.parse import urlencode

assert os.name == 'nt' and os.getenv('GITHUB_ACTIONS') == 'true'
assert os.environ['RUNNER_ENVIRONMENT'] == 'github-hosted'
from pywinauto import Desktop
from pywinauto.keyboard import send_keys

profile = Path(os.environ['LOCALAPPDATA']) / 'io.github.gaganaweerakoon.studyflowoffline'
assert not profile.exists(), 'A disposable workspace is required'
host = 'https://studyflow.example'
resource = host + '/mcp'
app = None


def wait_for(fn, label):
    for _ in range(50):
        try:
            value = fn()
            if value:
                return value
        except Exception:
            pass
        time.sleep(.4)
    print('Desktop exit status', app.poll(), flush=True)
    if 'win' in globals() and app.poll() is None:
        from collections import Counter
        controls = win.descendants()
        print('UIA controls', Counter(x.element_info.control_type for x in controls), flush=True)
        for x in controls:
            if x.element_info.control_type in ('Button', 'CheckBox', 'Edit'):
                print(x.element_info.control_type, re.sub(r'[a-zA-Z0-9_-]{16,}', '[redacted]', x.element_info.name[:45]), flush=True)
    raise RuntimeError('Timed out at ' + label)


def start():
    global app, win
    app = subprocess.Popen([os.environ.get('TEST_APP', 'src-tauri/target/release/studyflow.exe')], env={
        **os.environ, 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS': '--force-renderer-accessibility'
    })
    desktop = Desktop(backend='uia')
    win = wait_for(lambda: next(w for w in desktop.windows() if w.process_id() == app.pid and w.window_text()), 'app startup')
    win.set_focus()
    win.maximize()
    find('Settings')


def stop():
    if app and app.poll() is None:
        app.terminate()
        app.wait(timeout=15)
    time.sleep(1)


def find(name, kind=None):
    return wait_for(lambda: next(x for x in win.descendants()
                                 if (not kind or x.element_info.control_type == kind)
                                 and (x.element_info.name.strip() == name or x.element_info.name.strip().startswith(name + ' '))), name)


def click(name):
    item = find(name, 'Button')
    try:
        item.invoke()
    except Exception:
        item.click_input()
    time.sleep(.75)


def fill(item, value):
    item.click_input()
    send_keys('^a')
    send_keys(value, with_spaces=True, pause=.04)
    time.sleep(.7)


def request(path, fields, token=None, headers=None, form=False, expect=200):
    conn = HTTPConnection('127.0.0.1', 43180, timeout=23)
    content_type = 'application/x-www-form-urlencoded' if form else 'application/json'
    h = {'Content-Type': content_type, 'Accept': 'application/json, text/event-stream', **(headers or {})}
    if token:
        h['Authorization'] = 'Bearer ' + token
    conn.request('POST' if fields is not None else 'GET', path,
                 None if fields is None else urlencode(fields) if form else json.dumps(fields), h)
    resp = conn.getresponse()
    data = resp.read().decode()
    assert resp.status == expect, (path.split('?')[0], resp.status)
    conn.close()
    return (data, resp.headers) if path.startswith(('/authorize', '/consent')) else json.loads(data)


def authorize(pin):
    callback = 'https://chatgpt.com/connector_platform_oauth_redirect'
    client = request('/register', {'redirect_uris': [callback], 'token_endpoint_auth_method': 'none'}, expect=201)
    verifier = secrets.token_urlsafe(32)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    common = dict(client_id=client['client_id'], redirect_uri=callback, resource=resource)
    query = urlencode(dict(**common, response_type='code', state='native', code_challenge_method='S256', code_challenge=challenge))
    page, headers = request('/authorize?' + query, None)
    nonce = re.search('name="nonce" value="([^"]+)"', page)[1]
    _, response = request('/consent', dict(nonce=nonce, pin=pin), form=True, expect=303,
                          headers={'Origin': host, 'Cookie': headers['Set-Cookie'].split(';')[0]})
    params = parse_qs(urlsplit(response['Location']).query)
    assert params['state'] == ['native']
    return request('/token', dict(**common, grant_type='authorization_code', code=params['code'][0],
                                  code_verifier=verifier), form=True)['access_token']


def rpc(method, params):
    result = request('/mcp', dict(jsonrpc='2.0', id=1, method=method, params=params), token)
    return result['result']


def call(name, **args):
    result = rpc('tools/call', {'name': 'studyflow_' + name, 'arguments': args})
    if result.get('isError'):
        raise RuntimeError('MCP failed at ' + name + ': ' + result['content'][0]['text'][:200])
    return json.loads(result['content'][0]['text'])


def note_title():
    return find('Note title', 'Edit')


try:
    start()
    click('Settings')
    click('Advanced')
    print('Advanced page opened', flush=True)
    address = wait_for(lambda: next(x for x in win.descendants(control_type='Edit')
                                    if 'HTTPS' in x.element_info.name or 'study.example' in x.window_text()), 'relay origin')
    fill(address, host)
    click('Connect workspace')
    pin = wait_for(lambda: next(x.window_text() for x in win.descendants()
                                if re.fullmatch('[a-zA-Z0-9_-]{16}', x.window_text())), 'pairing code')
    token = authorize(pin)
    print('Bundled relay authorized via PKCE', flush=True)
    assert len(rpc('tools/list', {})['tools']) >= 9
    for label in ['Private notes', 'Edit study records', 'Bulk changes']:
        switch = wait_for(lambda: next(x for x in win.descendants()
                          if x.element_info.name == label and x.element_info.control_type in ('CheckBox', 'Button', 'Switch')), label)
        try:
            switch.toggle()
        except Exception:
            switch.click_input()
        click('Enable for this connection')
    baseline = call('list', collection='subjects')
    assert not baseline['total']
    created = call('apply', version=baseline['version'], operationId='native-batch-0001', changes=[
        dict(collection='subjects', alias='s', values=dict(name='Physics')),
        dict(collection='units', alias='u', values=dict(subjectId='$s', title='Mechanics')),
        dict(collection='chapters', alias='c', values=dict(subjectId='$s', unitId='$u', title='Dynamics')),
        dict(collection='topics', alias='t', values=dict(subjectId='$s', chapterId='$c', title='Forces')),
        dict(collection='notes', values=dict(subjectId='$s', title='Inertia', content='## Newton', syllabusLinks=dict(chapterIds=['$c'], topicIds=['$t'])))])
    assert created['saved']
    note = created['results'][-1]['id']
    click('Notes')
    assert note_title().get_value() == 'Inertia'
    fill(note_title(), 'Local edit')
    assert call('read', collection='notes', id=note)['record']['title'] == 'Local edit'
    time.sleep(1.5)
    print('Verified live edits in both directions', flush=True)
    stop()
    start()
    click('Notes')
    assert note_title().get_value() == 'Local edit'
    with sqlite3.connect((profile / 'studyflow.sqlite').as_uri()+'?mode=ro', uri=True) as db:
        data = json.loads(db.execute("SELECT data FROM documents WHERE name='workspace'").fetchone()[0])
        assert data['subjects'][0]['chapters'][0]['topics'][0]['title'] == 'Forces'
        assert data['notes'][0]['syllabusLinks']['topicIds'] == [data['subjects'][0]['chapters'][0]['topics'][0]['id']]
        assert data['notes'][0]['id'] == note and data['notes'][0]['content'] == '## Newton'
    print('PASS Windows WebView2, bundled relay, MCP tools, native SQLite and process restart')
finally:
    stop()
