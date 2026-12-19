"""Build the review ZIP deterministically from an explicit allowlist. No private settings."""
import json
import re
import struct
import zipfile
from pathlib import Path

here = Path(__file__).resolve().parent
root = here.parents[1]
manifest = json.loads((here/'plugin.json').read_text())
servers = json.loads((here/'mcp.json').read_text())
base = json.loads((root/'src/chatgpt/config.json').read_text())['origin']
server = servers['mcpServers']['studyflow']
auth = server['extensions']['com.openai']['auth']
assert server['url'] == base + '/mcp' and manifest['mcpServers'] == './.mcp.json'
assert auth == dict(type='oauth', authorizationUrl=base+'/authorize', tokenUrl=base+'/token',
                    registrationUrl=base+'/register', client=dict(mode='dcr'))
listing = manifest['interface']
assert all(0 < len(listing[k]) <= 30 for k in ['displayName','shortDescription'])
assert len(listing['longDescription']) <= 4000
assert len(listing['defaultPrompt']) <= 3 and all(len(s)<=128 and '@' not in s for s in listing['defaultPrompt'])
for key in ['websiteURL','supportURL','privacyPolicyURL','termsOfServiceURL']:
    assert listing[key].startswith('https://github.com/gaganaweerakoon/StudyFlow')
review = manifest['extensions']['com.openai']['review']
match = re.fullmatch(r'https://raw\.githubusercontent\.com/gaganaweerakoon/StudyFlow/([a-f0-9]{40})/relay/submission/walkthrough\.mp4',
                     review['demo_recording_url'])
assert match and (here/'walkthrough.mp4').is_file()
for key,name in [('privacyPolicyURL', 'PRIVACY.md'), ('termsOfServiceURL', 'TERMS.md')]:
    assert listing[key].endswith('/blob/' + match[1] + '/relay/' + name)
assert listing['privacyPolicyURL'] in (here.parent/'worker.mjs').read_text()
assert set(server) == {'url','extensions'} and set(servers['mcpServers']) == {'studyflow'}
assert set(review) == {'test_cases','demo_recording_url','commerce','commerce_description'}
cases = review['test_cases']
assert len(cases['negative']) == 3 and len(cases['positive']) == 5
assert {x['tools_triggered'] for x in cases['positive']} == {
    'study_overview','study_tasks','study_focus','study_agenda','create_note'}
icon = (root/'src-tauri/icons/icon.png').read_bytes()
width, height = struct.unpack('>II', icon[16:24])
assert 48 <= width == height <= 4096 and len(icon) < 5*1024*1024
assert listing['composerIcon'] == listing['logo'] == './assets/icon.png'
files = {'.codex-plugin/plugin.json': (here/'plugin.json').read_bytes(),
         '.mcp.json': (here/'mcp.json').read_bytes(), 'assets/icon.png': icon}
out = here/'studyflow-offline.zip'
with zipfile.ZipFile(out, 'w') as archive:
    for name,data in files.items():
        info = zipfile.ZipInfo(name)
        info.external_attr = 0o100644 << 16
        archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
with zipfile.ZipFile(out) as archive:
    assert archive.testzip() is None and set(archive.namelist()) == set(files)
print('Checked listing, eight cases, OAuth, icon and ZIP contents.')
