// アプリとして追加できるようにする。常に最新を取りに行き、つながらないときだけ保存分を使う。
const CACHE = 'arsabage';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(request);
      if (res.status === 200) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {})); }
      return res;
    } catch (err) {
      const saved = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
      if (saved) return saved;
      throw err;
    }
  })());
});
