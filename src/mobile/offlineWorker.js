// Injected by the web build. Only immutable app assets and the empty shell
// are cached. Workspace records belong exclusively to IndexedDB.
const files = __PHONE_ASSETS__;
const version = 'studyflow-mobile-' + __PHONE_VERSION__;
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(version).then((cache) => cache.addAll(files)));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('studyflow-mobile-') && name !== version)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = /^\/mobile\/?$/.test(url.pathname) ? '/mobile' : url.pathname;
  if (!files.includes(path)) return;
  event.respondWith(
    caches
      .open(version)
      .then((cache) => cache.match(path))
      .then((hit) => hit || fetch(event.request)),
  );
});
