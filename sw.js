/* INKSiME 离线缓存：只缓存自己的静态文件，绝不碰 GitHub API。
   数据本来就在本机（IndexedDB），断网也能读写，只是同步会等到联网。 */
const CACHE = 'inksime-v3';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './assets/css/app.css',
  './assets/js/app.js',
  './assets/js/utils.js',
  './assets/js/icons.js',
  './assets/js/crypto.js',
  './assets/js/idb.js',
  './assets/js/markdown.js',
  './assets/js/media.js',
  './assets/js/audio.js',
  './assets/js/share.js',
  './assets/js/backend.js',
  './assets/js/demo.js',
  './assets/js/store.js',
  './assets/js/ui.js',
  './assets/js/qr.js',
  './assets/js/sharelink.js',
  './assets/js/fold3d.js',
  './assets/js/lunar.js',
  './assets/js/preview.js',
  './assets/js/mentions.js',
  './assets/js/moment.js',
  './assets/js/board.js',
  './assets/js/look.js',
  './assets/js/insights.js',
  './assets/js/views.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // 字体 / GitHub API 不接管
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))),
  );
});
