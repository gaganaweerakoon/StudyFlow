import { DurableObject } from 'cloudflare:workers';

// Desktop rooms never persist study records. Separate review-only objects
// store disposable sample notes until the session alarm.
// Only the keyed desktop can attach a socket. OAuth receives a separate random grant.
export class Room extends DurableObject {
  pending = new Map();

  async fetch(request) {
    const code = request.headers.get('X-Code');
    const saved = this.ctx.storage.kv;
    let state = saved.get('state');
    if (state?.revoked) return new Response(null, { status: 403 });
    if (!state) {
      state = { expires: Date.now() + 300000 };
      saved.put('state', state);
      await this.ctx.storage.setAlarm(state.expires + 60000);
    }
    const pair = new WebSocketPair();
    for (const old of this.ctx.getWebSockets()) old.close(1000, 'Reconnected');
    this.ctx.acceptWebSocket(pair[1]);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    pair[1].send(
      JSON.stringify(
        state.linked
          ? { status: 'linked' }
          : state.grant
            ? { status: 'authorizing' }
            : state.expires > Date.now()
              ? { status: 'pair', code, expires: state.expires }
              : { status: 'expired' },
      ),
    );
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { 'Sec-WebSocket-Protocol': 'studyflow' },
    });
  }

  async saveReviewNote(expires, draft) {
    const kv = this.ctx.storage.kv;
    if (kv.get('state') || !Number.isSafeInteger(expires) || expires <= Date.now())
      return { error: 'Inactive demo.' };
    // Schedule cleanup before persisting anything. Never extend the original deadline.
    await this.ctx.storage.setAlarm(expires);
    const demo = kv.get('demo') ?? { expires, notes: [] };
    if (demo.expires !== expires || Date.now() >= expires) return { error: 'Demo ended.' };
    if (
      demo.notes.some(
        (n) => n.subjectId === draft.subjectId && n.title === draft.title && n.content === draft.content,
      )
    )
      return { saved: true, duplicate: true };
    if (demo.notes.length >= 12) return { error: 'Demo full. Reconnect to reset it.' };
    demo.notes.push(draft);
    if (JSON.stringify(demo.notes).length > 100000) return { error: 'Demo full. Reconnect to reset it.' };
    kv.put('demo', demo);
    return { saved: true, duplicate: false };
  }

  async alarm() {
    if (!this.ctx.storage.kv.get('state')) {
      await this.ctx.storage.deleteAll();
      return;
    }
    if (!this.ctx.storage.kv.get('state')?.linked) {
      for (const socket of this.ctx.getWebSockets()) socket.send(JSON.stringify({ status: 'expired' }));
      this.ctx.storage.kv.put('state', { expired: true });
    }
  }

  claim() {
    const state = this.ctx.storage.kv.get('state');
    const socket = this.ctx.getWebSockets().find((ws) => ws.readyState === 1);
    if (!socket || !state || state.grant || state.revoked || !(state.expires > Date.now())) return null;
    const grant = crypto.randomUUID();
    this.ctx.storage.kv.put('state', { grant });
    socket.send(JSON.stringify({ status: 'authorizing' }));
    return grant;
  }

  activate(grant) {
    const state = this.ctx.storage.kv.get('state');
    if (!grant || state?.grant !== grant) return false;
    if (!state.linked) {
      this.ctx.storage.kv.put('state', { grant, linked: true });
      for (const socket of this.ctx.getWebSockets()) {
        if (socket.readyState === 1) socket.send(JSON.stringify({ status: 'linked' }));
      }
    }
    return true;
  }

  async run(grant, name, args) {
    const state = this.ctx.storage.kv.get('state');
    const socket = this.ctx.getWebSockets().find((ws) => ws.readyState === 1);
    if (!grant || !state?.linked || state.grant !== grant || !socket)
      return { error: 'Open StudyFlow on your linked PC and check the connection in Settings → Pip.' };
    if (this.pending.size >= 4) return { error: 'StudyFlow is busy. Try again shortly.' };
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => this.finish(id, { error: 'No confirmation from the PC. Check StudyFlow before retrying.' }),
        13000,
      );
      this.pending.set(id, { socket, resolve, timer });
      try {
        socket.send(JSON.stringify({ id, name, args, expires: Date.now() + 11000 }));
      } catch {
        this.finish(id, { error: 'Desktop went offline.' });
      }
    });
  }

  finish(id, result) {
    const task = this.pending.get(id);
    if (!task) return;
    this.pending.delete(id);
    clearTimeout(task.timer);
    task.resolve(result);
  }

  webSocketMessage(socket, message) {
    if (typeof message !== 'string' || message.length > 64000) return;
    if (message === 'disconnect') {
      if (socket.readyState !== 1) return;
      this.ctx.storage.kv.put('state', { revoked: true });
      socket.close(1000, 'Disconnected');
      return;
    }
    try {
      const { id, result } = JSON.parse(message);
      if (this.pending.get(id)?.socket === socket && result && typeof result === 'object')
        this.finish(id, result);
    } catch {
      socket.close(1003, 'Bad reply');
    }
  }

  webSocketClose(socket) {
    for (const [id, task] of this.pending)
      if (task.socket === socket) this.finish(id, { error: 'Desktop disconnected. Save status unknown.' });
    socket.close();
  }
  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}
