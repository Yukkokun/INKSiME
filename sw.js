/* INKSiME 离线缓存。
   规则只有一条：**联网时永远先问网络，离线才用缓存。**
   以前是"缓存优先、永不更新"：部署一次之后，浏览器可能拿着旧的 views.js
   去配新的 relgraph.js，模块对不上，整站白屏（openRelationGraph 那个报错就是这么来的）。
   现在改成网络优先 + 部署戳：index.html 的 ETag 一变，缓存桶名就变，旧桶整体丢掉，
   所以同一个桶里永远是同一版的文件，不会再串版本。
   另外只接管自己的静态文件，绝不碰 GitHub API 和字体。 */
const BUILD = '2026-12-11';              // 兜底版本号，只在服务器不给 ETag 时用
const PREFIX = 'inksime-';
const NET_TIMEOUT = 2600;                // 导航等网络的上限，超时就用缓存顶上

const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './assets/css/app.css',
  './assets/js/app.js',
  './assets/js/audio.js',
  './assets/js/backend.js',
  './assets/js/board.js',
  './assets/js/bridge.js',
  './assets/js/codehl.js',
  './assets/js/crypto.js',
  './assets/js/demo.js',
  './assets/js/exportdoc.js',
  './assets/js/findbar.js',
  './assets/js/fluidseg.js',
  './assets/js/focus.js',
  './assets/js/fold3d.js',
  './assets/js/icons.js',
  './assets/js/idb.js',
  './assets/js/imgresize.js',
  './assets/js/insights.js',
  './assets/js/look.js',
  './assets/js/lunar.js',
  './assets/js/markdown.js',
  './assets/js/mdedit.js',
  './assets/js/media.js',
  './assets/js/mentions.js',
  './assets/js/moment.js',
  './assets/js/paste.js',
  './assets/js/preview.js',
  './assets/js/qr.js',
  './assets/js/relgraph.js',
  './assets/js/revs.js',
  './assets/js/richtags.js',
  './assets/js/share.js',
  './assets/js/sharelink.js',
  './assets/js/store.js',
  './assets/js/ui.js',
  './assets/js/utils.js',
  './assets/js/views.js',
];

let CACHE = PREFIX + BUILD;

/** 用 index.html 的 ETag / Last-Modified 当部署戳：每次部署自动换桶，不用手动改版本号。 */
async function stamp() {
  try {
    const res = await fetch(new Request('./index.html', { cache: 'reload' }));
    if (!res.ok) return;
    const tag = res.headers.get('etag') || res.headers.get('last-modified') || '';
    const id = tag.replace(/[^a-z0-9]/gi, '').slice(-20);
    if (id) CACHE = PREFIX + id;
  } catch (e) { /* 拿不到就用 BUILD 兜底 */ }
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    await stamp();
    const cache = await caches.open(CACHE);
    // 逐个装，坏一个不连累整批；cache:'reload' 绕开 HTTP 缓存，装进来的就是最新那份
    await Promise.all(CORE.map(async (u) => {
      try {
        const res = await fetch(new Request(u, { cache: 'reload' }));
        if (res && res.ok) await cache.put(u, res);
      } catch (err) { /* 单文件失败就跳过，联网时会补上 */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING' || (e.data && e.data.type === 'SKIP_WAITING')) self.skipWaiting();
});

function withTimeout(p, ms) {
  if (!ms) return p;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('net-timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (err) => { clearTimeout(t); reject(err); });
  });
}

async function fresh(req, cache, ms) {
  // cache:'no-cache' = 走一次条件请求：文件没变就是 304，几乎不花流量，但保证内容是最新的
  const res = await withTimeout(fetch(req, { cache: 'no-cache' }), ms);
  // 带查询串的页面请求不落缓存，否则每次 ?_r=xxx 都会多出一个键
  const skip = req.mode === 'navigate' && new URL(req.url).search;
  if (res && res.ok && res.type === 'basic' && !skip) cache.put(req, res.clone()).catch(() => {});
  return res;
}

/** 查缓存：先按完整 URL 找，找不到再按 pathname 找（页面里带 ?v= 的 css / js 也能命中离线副本） */
async function hit(cache, req) {
  const direct = await cache.match(req);
  if (direct) return direct;
  const u = new URL(req.url);
  if (!u.search) return null;
  return (await cache.match(u.origin + u.pathname)) || (await cache.match(u.pathname));
}

async function serve(req) {
  const cache = await caches.open(CACHE);
  if (req.mode === 'navigate') {
    try {
      return await fresh(req, cache, NET_TIMEOUT);
    } catch (err) {
      const hitPage = (await cache.match('./index.html')) || (await hit(cache, req));
      return hitPage || new Response('离线，且没有缓存。', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  }
  try {
    return await fresh(req, cache, 0);
  } catch (err) {
    const saved = await hit(cache, req);
    if (saved) return saved;
    return new Response('', { status: 504, statusText: 'offline' });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;      // 字体 / GitHub API 一律不接管
  if (url.pathname.endsWith('/sw.js')) return;          // 别拦自己的更新检查
  if (req.headers.get('range')) return;                 // 断点续传交给浏览器
  e.respondWith(serve(req));
});
