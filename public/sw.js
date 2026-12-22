const CACHE_NAME = 'pocket-finance-v2';
const APP_SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-180.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
function saveToCache(request, response) {
  if (response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy)); }
  return response;
}
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  // Pages: network first, so a new deploy shows up as soon as the user is online.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => saveToCache(request, response))
      .catch(() => caches.match(request).then(cached => cached || caches.match('./index.html'))));
    return;
  }
  // Other files (hashed JS/CSS, icons): cache first.
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => saveToCache(request, response))));
});
