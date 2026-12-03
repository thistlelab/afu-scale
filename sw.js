const CACHE_NAME = 'afu-scale-pwa-v10';
const SHELL = ['./','./index.html','./styles.css','./app.js','./protocol.js','./bodycomp.js','./gitee.js','./manifest.json','./icon.svg','./food.html','./dot-protocol.js','./food.js','./tape.html','./tape.js'];
self.addEventListener('install', event => event.waitUntil((async()=>{
  await (await caches.open(CACHE_NAME)).addAll(SHELL);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async()=>{
  for (const name of await caches.keys()) if (name.startsWith('afu-scale-pwa-') && name !== CACHE_NAME) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event=>{
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async()=>{
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(req)) || fetch(req);
  })());
});
