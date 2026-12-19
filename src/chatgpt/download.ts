import config from './config.json';

export const cacheName = 'studyflow-chatgpt';
export async function verify(bytes: ArrayBuffer, expected: typeof config) {
  if (bytes.byteLength !== expected.size || bytes.byteLength > 256000)
    throw Error('Unexpected download size.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== expected.sha256) throw Error('Download verification failed.');
}

// The digest is shipped in the desktop release. Never execute code on the
// strength of a digest supplied by the download host or the browser cache.
export async function loadAddon() {
  const url = config.origin + '/' + config.sha256 + '.js';
  const cache = await caches.open(cacheName);
  const cached = await cache.match(url);
  let bytes = await cached?.arrayBuffer();
  if (bytes) {
    try {
      await verify(bytes, config);
    } catch {
      await cache.delete(url);
      bytes = undefined;
    }
  }
  if (!bytes) {
    const response = await fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw Error('Download unavailable.');
    bytes = await response.arrayBuffer();
    await verify(bytes, config);
    await cache.put(url, new Response(bytes));
    for (const old of await cache.keys()) if (old.url !== url) await cache.delete(old);
  }
  const blob = URL.createObjectURL(new Blob([bytes], { type: 'application/javascript' }));
  try {
    return new Worker(blob);
  } finally {
    URL.revokeObjectURL(blob);
  }
}
