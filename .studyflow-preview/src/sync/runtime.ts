import {studyWorkspace} from './workspace.ts'
import type {Session, Sessions} from '../account/session.ts'
import {desktopStore, desktopSync, type DesktopPort} from './desktop.ts'
import {Replica, type Transport, type Trigger} from './replica.ts'

type Host = ReturnType<typeof desktopSync>
type Status = Awaited<ReturnType<Host['open']>>
export interface VerifiedSync {
  port: DesktopPort
  transport: Transport
  peers: Parameters<typeof desktopSync>[3]
  watch: Parameters<typeof desktopSync>[4]
  status: (result: Status) => void
  lifecycle: {events: EventTarget; page: EventTarget & {visibilityState: string}}
}

// Only the enrolled host supplies these capabilities. No browser profile,
// Calendar pairing token or saved credential can construct an owner here.
export function bindSync(sessions: Sessions, owner: Session, handle: string, verified: VerifiedSync, platform:'windows'|'android'='windows') {
  const {port, transport, peers, watch, lifecycle: {events, page}, status} = verified
  const store = desktopStore(sessions, owner, handle, port)
  const changes = new EventTarget()
  let lastStatus: Status | undefined
  const changed = () => changes.dispatchEvent(new Event('change'))
  let started = false
  let generation = 0
  const visible = () => started && !owner.signal.aborted && page.visibilityState === 'visible'
  const report = (value: Status) => {
    if (visible()) {
      lastStatus = value
      changed()
      try { status(value) } catch { /* UI delivery cannot affect a committed exchange. */ }
    }
  }
  const replica = new Replica(sessions, owner, store, transport, {
    onDiagnostic: event => {
      if (event.trigger === 'notification') report(event.status)
    },
  })
  const host = desktopSync(sessions, owner, replica, peers, watch)
  function stop() {
    generation++
    host.stop()
  }
  function run(trigger: Trigger) {
    if (!visible()) return stop()
    const current = ++generation
    void host.open(trigger).then(result => {
      if (current === generation) report(result)
    }, () => {
      if (current === generation) {
        stop()
        report('unavailable')
      }
    })
  }
  function start() {
    sessions.check(owner)
    if (started) return
    started = true
    const options = {signal: owner.signal}
    events.addEventListener('online', () => run('reconnect'), options)
    events.addEventListener('focus', () => run('foreground'), options)
    events.addEventListener('pagehide', stop, options)
    events.addEventListener('pageshow', () => run('foreground'), options)
    page.addEventListener('visibilitychange', () => run('foreground'), options)
    run('startup')
  }
  const study = studyWorkspace(owner,replica,platform,()=>{changed();run('manual')})
  const account: typeof host.account = {
    status:host.account.status,
    async revoke(session,id) {
      try { await host.account.revoke(session,id) }
      finally { changed() }
    },
  }
  return {start, study:{...study,changes,retry:()=>run('manual'),status:()=>lastStatus},
    account, diagnostics: () => replica.diagnostics()}
}
