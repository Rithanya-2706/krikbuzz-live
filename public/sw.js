// Bonus: offline scorecard. Network first, cached copy when offline.
const CACHE = 'kb-v1';
const SHELL = ['/', '/style.css', '/app.js', '/manifest.json', '/icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const cacheable = SHELL.includes(url.pathname) || /^\/api\/matches\/[^/]+$/.test(url.pathname);
  if (e.request.method !== 'GET' || !cacheable) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request)));
});
