const CACHE_NAME = 'control-optico-v26';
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
  './module-access.js?v=13',
  './patient-filters.js?v=10',
  './theme.js?v=11',
  './theme.css?v=18',
  './auth-client.js?v=10',
  './control-optico-config.js?v=10',
  'https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&family=Red+Hat+Text:wght@400;500;600;700&family=Source+Code+Pro:wght@400;500;600&display=swap',
  './style.css',
  './icon.svg',
  'https://cdn.tailwindcss.com',
  'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap',
  'https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@24,400,0,0',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(urlsToCache)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.map(key => key !== CACHE_NAME && caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then(response => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      return response;
    }).catch(() => caches.match(event.request).then(match => match || caches.match('./login.html'))));
    return;
  }
  event.respondWith(caches.match(event.request).then(match => match || fetch(event.request).then(response => {
    const copy = response.clone();
    caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
    return response;
  })));
});
