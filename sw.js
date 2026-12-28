const CACHE_NAME = 'control-optico-v58';
const urlsToCache = [
  './',
  './login.html',
  './dashboard.html',
  './gestion_paciente.html',
  './historia_clinica.html',
  './agenda-citas.html',
  './nueva-cita.html',
  './receta-oftalmologica.html',
  './ordenes_laboratorio.html',
  './config.html',
  './ventas.html',
  './inventario.html',
  './finanzas.html',
  './usuarios.html',
  './herramientas.html',
  './module-access.js?v=18',
  './patient-filters.js?v=10',
  './registry-lookup.js?v=4',
  './notifications.js?v=1',
  './prefetch.js?v=1',
  './tailwind.compiled.css?v=1',
  './theme.js?v=12',
  './theme.css?v=32',
  './auth-client.js?v=18',
  './control-optico-config.js?v=12',
  './control-optico-logo.png',
  './icon.svg',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.allSettled(urlsToCache.map(url => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.map(key => key !== CACHE_NAME && caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request, { cache: 'no-store' }).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      }
      return response;
    }).catch(() => caches.match(event.request, { ignoreSearch: true }).then(match => match || caches.match('./login.html'))));
    return;
  }
  event.respondWith(caches.match(event.request).then(match => match || fetch(event.request).then(response => {
    if (response.ok && new URL(event.request.url).origin === self.location.origin) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
    }
    return response;
  })));
});
