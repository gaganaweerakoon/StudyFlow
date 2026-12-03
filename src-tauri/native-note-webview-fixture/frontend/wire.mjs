// Miniature WebView test codec. The authoritative host validates raw JSON;
// this is not the actual Notes/AppProvider's independent TypeScript decoder.
const VERSION = 1;
const ordinary = 'fixture_save_wire_ordinary';
const id = /^[0-9a-f]{32}(?![\s\S])/u;
const op = /^[A-Za-z0-9-]{16,96}(?![\s\S])/u;
const positive = value => Number.isSafeInteger(value) && value > 0;
const plain = value => typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
const keys = (value, expected) => plain(value) &&
  Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
const validBinding = value => keys(value, ['workspaceId', 'generation']) &&
  typeof value.workspaceId === 'string' && id.test(value.workspaceId) && positive(value.generation);
const sameBinding = (a, b) => validBinding(a) && validBinding(b) &&
  a.workspaceId === b.workspaceId && a.generation === b.generation;

export function decodeHead(raw, binding) {
  if (!keys(raw, ['version', 'binding', 'revision', 'snapshotJson', 'pendingOperationId']) ||
      raw.version !== VERSION || !sameBinding(raw.binding, binding) ||
      !positive(raw.revision) || typeof raw.snapshotJson !== 'string' ||
      (raw.pendingOperationId !== null && (typeof raw.pendingOperationId !== 'string' || !op.test(raw.pendingOperationId)))) {
    throw new Error('Invalid versioned fixture head');
  }
  if (raw.snapshotJson.length > 2 * 1024 * 1024) throw new Error('Oversized versioned fixture head');
  let snapshot;
  try { snapshot = JSON.parse(raw.snapshotJson); }
  catch { throw new Error('Invalid fixture snapshot JSON'); }
  if (!plain(snapshot) || !Array.isArray(snapshot.notes) || !Array.isArray(snapshot.subjects) ||
      !Array.isArray(snapshot.tasks)) {
    throw new Error('Invalid fixture snapshot shape');
  }
  return { binding: Object.freeze({ ...raw.binding }), revision: raw.revision,
    pendingOperationId: raw.pendingOperationId, snapshot };
}

export async function readHead(invoke, binding) {
  return decodeHead(await invoke('fixture_read_sqlite_head', { binding }), binding);
}

export function requestAt(head, snapshotJson) {
  return Object.freeze({
    version: VERSION, binding: Object.freeze({ ...head.binding }), revision: head.revision, snapshotJson,
  });
}

export function sameSnapshot(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((part, i) => sameSnapshot(part, b[i]));
  }
  if (plain(a) && plain(b)) {
    return Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every(key => Object.hasOwn(b, key) && sameSnapshot(a[key], b[key]));
  }
  return false;
}

export async function writeAndVerify(invoke, head, desired) {
  if (head.pendingOperationId !== null || !positive(head.revision) || head.revision >= Number.MAX_SAFE_INTEGER) {
    throw new Error('Ordinary fixture write is blocked');
  }
  const request = requestAt(head, JSON.stringify(desired, null, 2));
  const intended = JSON.parse(request.snapshotJson);
  const ack = await invoke(ordinary, { request });
  if (!keys(ack, ['version', 'binding', 'revision']) || ack.version !== VERSION ||
      !sameBinding(ack.binding, request.binding) || ack.revision !== request.revision + 1) {
    throw new Error('Invalid typed ordinary ACK');
  }
  const actual = await readHead(invoke, request.binding);
  if (actual.revision !== ack.revision || actual.pendingOperationId !== null ||
      !sameSnapshot(intended, actual.snapshot)) {
    throw new Error('Ordinary write was not independently verified');
  }
  return actual;
}
