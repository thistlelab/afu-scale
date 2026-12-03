const CACHE_NAME = 'afu-scale-pwa-v14';
const SHELL = [
  './index.html', './app.js', './settings.html', './settings.js', './food.html', './food.js',
  './food-events.js', './food-sync.js', './tape.html', './tape.js', './app.css', './dot-protocol.js',
  './protocol.js', './bodycomp.js', './gitee.js', './pwa-update.js', './manifest.json', './icon.svg'
];
self.addEventListener('install', event => event.waitUntil((async()=>{
  const files = SHELL.map(path => new Request(new URL(path, self.location.href), {cache: 'reload'}));
  await (await caches.open(CACHE_NAME)).addAll(files);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async()=>{
  for (const name of await caches.keys()) if (name.startsWith('afu-scale-pwa-') && name !== CACHE_NAME) await caches.delete(name);
  await self.clients.claim();
})()));
async function networkFirst(event, url, navigation) {
  const req = event.request;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  let response;
  try {
    response = await fetch(req, {cache: 'reload', signal: controller.signal});
    if (response.ok) {
      // Pages serves the same navigation shell for every personal query string.
      const key = navigation ? url.origin + url.pathname : req;
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(key, copy)).catch(() => {}));
      return response;
    }
  } catch {
    // Offline or timed out. The current shell was fully cached before activation.
  } finally {
    clearTimeout(timeout);
  }
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(req, {ignoreSearch: navigation});
  if (cached) return cached;
  if (navigation) {
    const home = await cache.match('./index.html');
    if (home) return home;
  }
  return response || Response.error();
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const navigation = req.mode === 'navigate';
  if (navigation || /\.(?:js|css|html|json|svg)$/i.test(url.pathname)) {
    event.respondWith(networkFirst(event, url, navigation));
  } else {
    event.respondWith(caches.open(CACHE_NAME).then(async cache => (await cache.match(req)) || fetch(req)));
  }
});
