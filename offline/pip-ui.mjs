// Offline Windows build only. Run after prepare.mjs in a disposable checkout.
import {readFileSync, writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

if (process.env.GITHUB_ACTIONS !== 'true' && process.env.STUDYFLOW_DISPOSABLE !== '1')
  throw Error('Use a disposable checkout for the Windows build')

const chatFile = 'src/assistant/AssistantChat.tsx'
const settingsFile = 'src/assistant/AssistantSettings.tsx'
const load = file => readFileSync(file, 'utf8').replaceAll('\r','')
const replace = (source, start, end, replacement) => {
  const i = source.indexOf(start), j = source.indexOf(end,i+start.length)
  assert(i >= 0 && j > i && source.lastIndexOf(start) === i, 'Check Pip UI anchor '+start)
  return source.slice(0,i)+replacement+source.slice(j)
}

// A stored credential is not evidence of a successful connection.
// This indicator uses only the existing OS signal and request history.
function pipState(assistant, configured) {
  if (!assistant.available) return ['Pip unavailable','Restart the Windows app to reconnect Pip. Your planner is available locally.']
  if (assistant.keyStorage === 'loading') return ['Checking key…','Checking this PC for a saved Gemini API key.']
  if (!configured) return ['Set up Gemini','Your planner works offline. For online replies, add a Gemini API key in AI & Usage.']
  if (!assistant.online) return ['No network','Your planner and notes still work. Reconnect to use Gemini.']
  if (assistant.geminiHealth === 'failed') return ['Request failed','Check your connection, key and usage limits in AI & Usage, then retry.']
  if (assistant.geminiHealth === 'responded') return ['Gemini replied','Your last Gemini request succeeded.']
  return ['Key configured','Pip uses Gemini online. Attach study material or choose a suggestion below.']
}
const test = {available:true, online:true, keyStorage:'windows'}
assert.equal(pipState(test,false)[0],'Set up Gemini')
assert.equal(pipState(test,true)[0],'Key configured')
assert.equal(pipState({...test,online:false,geminiHealth:'responded'},true)[0],'No network')
assert.equal(pipState({...test,geminiHealth:'failed'},true)[0],'Request failed')

let chat = load(chatFile)
const marker = 'export function AssistantChat('
assert(chat.includes(marker))
chat = chat.replace(marker, pipState.toString().replace('(assistant, configured)', '(assistant: ReturnType<typeof useAssistant>, configured: boolean)')+'\n\n'+marker)
const keyLine = 'const configured = assistant.configured.includes(assistant.settings.provider);'
assert(chat.includes(keyLine))
chat = chat.replace(keyLine,keyLine+'\n  const [pipStatus, pipGuidance] = pipState(assistant, configured);')
chat = replace(chat,'                      Attach PDFs, Word docs, lecture slides,','                    <div className="pip-starter-wrap">',`                      {assistant.geminiHealth === 'responded' && assistant.online && configured && assistant.available
                        ? 'Your workspace is local. Pip sends your questions and selected material to Gemini online.'
                        : pipGuidance}
                    </p>
                  </div>

                  {!assistant.available || assistant.keyStorage === 'loading' ? null : !configured ? (
                    <button type="button" className="pip-connect-btn" onClick={assistant.openSettings}>
                      Add Gemini API key
                    </button>
                  ) : !assistant.online ? null : (
`)
chat = replace(chat,'                    <span role="status" className="pip-muted">','                    {assistant.previousAttachments.length',`                    <span role="status" className="pip-muted" title={pipGuidance}>
                      {pipStatus}
                    </span>
                    {assistant.available && assistant.keyStorage !== 'loading' && (!configured || assistant.geminiHealth === 'failed') && (
                      <button type="button" className="pip-reuse-btn" onClick={assistant.openSettings}>
                        {configured ? 'Check settings' : 'Add key'}
                      </button>
                    )}
`)
let settings = load(settingsFile)
settings = replace(settings,'            {desktop\n              ? assistant.keyStorage', '          {assistant.keyStorageError && (',`            StudyFlow saves your workspace on this PC. Pip uses Gemini online for AI replies.
            Messages, selected workspace context and attachments go to Gemini.
          </p>
          <p className="text-[12.5px] text-[var(--text-secondary)] mt-1 leading-relaxed">
            {assistant.keyStorage === 'loading'
              ? 'Checking this PC for a saved key…'
              : !assistant.configured.includes(settings.provider)
                ? 'Create a Gemini API key in Google AI Studio, paste it below and select Save settings.'
                : assistant.keyStorage === 'windows'
                  ? 'Your key is saved in Windows Credential Manager.'
                  : 'Your key is held in memory for this session.'}
          </p>
`)
settings = settings.replace('Key saved for this tab.', 'Key saved for this session.').replace('Set for this tab · paste to replace','Set for this session · paste to replace')
writeFileSync(chatFile,chat)
writeFileSync(settingsFile,settings)
