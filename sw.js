// Mạng trước, bộ nhớ đệm sau: luôn lấy bản mới khi có mạng, vẫn mở được khi mất mạng.
const CACHE = 'troly766-v10';
const W = ['400', '500', '600', '700', '800'], SUB = ['vietnamese', 'latin', 'latin-ext'];
const SHELL = ['./', 'index.html', 'styles.css?v=10', 'app.js?v=10', 'fonts/fonts.css?v=10', 'icon.svg', 'icon-192.png', 'manifest.webmanifest',
  ...W.flatMap(w => SUB.map(s => `fonts/bevietnampro-${w}-${s}.woff2`))];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
