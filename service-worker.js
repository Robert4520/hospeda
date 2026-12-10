const CACHE_NAME = 'hospeda-shell-v21';
const APP_SHELL = ['./', './index.html', './styles.css', './firebase-config.js', './firebase-init.js', './auth.js', './app.js', './rooms.js', './backup.js', './subscription.js', './payments.js', './notifications.js', './manifest.json', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/13.4.0/') && url.pathname.endsWith('.js')) {
      event.respondWith(caches.open(CACHE_NAME).then(async cache => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try { const response = await fetch(request); if (response.ok) await cache.put(request, response.clone()); return response; }
        catch { return new Response('', { status: 503, statusText: 'SDK sin conexión' }); }
      }));
    }
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy)); return response; }).catch(() => caches.match('./index.html')));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => { if (response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy)); } return response; }).catch(() => new Response('', { status: 503, statusText: 'Sin conexión' }))));
});


self.addEventListener('push', event => {
  if (!event.data) return;
  let payload = {}; try { payload = event.data.json(); } catch { payload = { notification: { body: event.data.text() } }; }
  const notification = payload.notification || payload.data || {};
  event.waitUntil(self.registration.showNotification(notification.title || 'Hospeda', { body: notification.body || 'Tienes una notificación nueva.', icon: './icons/icon-192.png', badge: './icons/icon-192.png', data: { url: notification.click_action || payload.data?.url || payload.fcmOptions?.link || './#inicio' } }));
});
self.addEventListener('notificationclick', event => { event.notification.close(); event.waitUntil(clients.openWindow(event.notification.data?.url || './#suscripcion')); });
