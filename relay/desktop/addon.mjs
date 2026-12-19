import { project } from './project.ts';
import { valid } from '../tools.mjs';

let socket,
  timer,
  retry,
  tries = 0,
  stopped = false,
  lastSeen = 0;
const pending = new Map();
const status = (state, code, expires) => self.postMessage({ state, code, expires });
function send(id, result) {
  pending.delete(id);
  if (socket?.readyState === 1) {
    const text = JSON.stringify({ id, result });
    socket.send(
      text.length <= 64000
        ? text
        : JSON.stringify({ id, result: { error: 'Narrow your request to one subject.' } }),
    );
  }
}
function connect({ origin, key, write }) {
  if (stopped) return;
  status(tries ? 'reconnecting' : 'connecting');
  const ws = (socket = new WebSocket(origin.replace('https:', 'wss:') + '/desktop', ['studyflow', key]));
  lastSeen = Date.now();
  timer = setInterval(() => {
    if (Date.now() - lastSeen > 100000) ws.close();
    else if (ws.readyState === 1) ws.send('ping');
  }, 45000);
  ws.onclose = () => {
    pending.clear();
    clearInterval(timer);
    if (stopped) return;
    status('reconnecting');
    retry = setTimeout(
      () => connect({ origin, key, write }),
      Math.min(60000, 1000 * 2 ** Math.min(tries++, 6)) + Math.random() * 500,
    );
  };
  ws.onmessage = ({ data }) => {
    lastSeen = Date.now();
    tries = 0;
    if (data === 'pong') return;
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (['pair', 'authorizing', 'linked', 'expired'].includes(msg.status)) {
      status(msg.status, msg.code, msg.expires);
      return;
    }
    const { id, args, name, expires } = msg;
    if (
      !id ||
      pending.has(id) ||
      pending.size >= 4 ||
      !Number.isFinite(expires) ||
      expires <= Date.now() ||
      expires > Date.now() + 30000 ||
      !valid(name, args)
    )
      return;
    if (name === 'create_note' && !write)
      return send(id, { error: 'Creating notes was not enabled on this PC.' });
    pending.set(id, msg);
    setTimeout(() => pending.delete(id), 15000);
    self.postMessage({ id, name, expires, date: args.date });
  };
}

self.onmessage = ({ data }) => {
  if (data.start && !socket) return connect(data.start);
  if (data.disconnect) {
    stopped = true;
    clearTimeout(retry);
    clearInterval(timer);
    if (socket?.readyState === 1) socket.send('disconnect');
    socket?.close();
    self.close();
    return;
  }
  const { id, snapshot, result } = data;
  const task = pending.get(id);
  if (!task || task.expires <= Date.now()) return;
  if (result) return send(id, result);
  try {
    if (task.name === 'study_agenda' && !task.args.date) task.args.date = snapshot.day;
    const value = project(task.name, task.args, snapshot);
    if (task.name === 'create_note') self.postMessage({ id, note: value, expires: task.expires });
    else send(id, value);
  } catch {
    send(id, {
      error: 'Check the subject name and dates. Use a unique active subject and at most 366 days.',
    });
  }
};
