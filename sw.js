/* 球赛一站通 PWA Service Worker
   缓存名由构建脚本注入内容哈希（__FMH_BUILD__ → 8 位 hash）。
   为什么必须随构建变化：
   - /css/* 与 /js/* 走 Cache-First 且靠 ?v=<hash> 区分版本，每次部署 URL 都不同，
     如果 CACHE_NAME 固定不变，旧版本资源会永久堆在同一个 cache 里（每次部署 +274KB 且永不回收）。
   - 内容哈希变了 → 新 cache 名 → activate 里自动删掉所有旧 cache，体积不增长。
   若未经过构建（本地直接开 index.html），__FMH_BUILD__ 保持原样也不影响功能，只会少清理。 */
const BUILD = '__FMH_BUILD__'
const CACHE_NAME = `fmh-shell-${BUILD}`
const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // add() 是原子的：任一 URL 404 会整批失败，所以逐个 add 并各自兜错
      .then((cache) => Promise.all(PRECACHE_URLS.map((u) => cache.add(u).catch(() => {}))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('fmh-shell-') && k !== CACHE_NAME).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // API 请求永远直连网络，不走 SW 缓存
  if (url.pathname.startsWith('/api/')) return

  // 带内容哈希 query 的静态资源与图标：Cache-First
  // 注意 caches.match 默认把 query 计入 key，所以 ?v=<hash> 天然实现版本隔离
  if (
    url.pathname.startsWith('/css/') ||
    url.pathname.startsWith('/js/') ||
    url.pathname.startsWith('/icons/')
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {})
          }
          return res
        })
      }),
    )
    return
  }

  // HTML 页面与数据快照：Network-First，离线时分别回退缓存
  const isHtml = req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html'
  const isData = url.pathname.startsWith('/data/')
  if (isHtml || isData) {
    event.respondWith(
      fetch(isData ? new Request(req, { cache: 'no-cache' }) : req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {})
          }
          return res
        })
        .catch(() => caches.match(req).then((cached) => cached || (isHtml ? caches.match('/') : Response.error()))),
    )
  }
})
