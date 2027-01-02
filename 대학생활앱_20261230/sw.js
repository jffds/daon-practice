// 인터넷이 될 때는 항상 새 파일을 받고, 안 될 때만 저장해 둔 화면을 보여 줘요.
const CACHE = 'campus-life-v5';
const FILES = ['./', 'style.css', 'ui.js', 'universities.js', 'school.js', 'majors.js', 'calendar.js', 'app.js', 'money.js', 'people.js', 'study.js', 'alerts.js', 'sync.js', 'google.js',
  'manifest.webmanifest', 'icon-navy-192.png', 'icon-navy-512.png', 'fonts/PretendardVariable.woff2'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(fetch(event.request)
    .then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
      }
      return response;
    })
    // 예전 버전 저장분이 섞이지 않게 지금 버전의 저장분만 써요.
    .catch(() => caches.open(CACHE).then((cache) => cache.match(event.request)).then((hit) => hit || Response.error())));
});
