/* Las Amazonas Corren · service worker
   Primero intenta la red (para tener siempre la última versión) y, si no hay conexión,
   usa la copia guardada. Así la app abre aunque no haya cobertura al salir a correr. */
var CACHE = 'amazonas-v1';
var SHELL = ['correr.html', 'historial.html', 'index.html', 'css/app.css', 'js/common.js', 'js/tracker.js', 'js/history.js',
  'lib/leaflet/leaflet.js', 'lib/leaflet/leaflet.css', 'img/logo.png', 'img/icon-192.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) { return c.add(u).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;   // mapas y fuentes: directo a la red
  e.respondWith(fetch(req).then(function (res) {
    if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
    return res;
  }).catch(function () {
    return caches.match(req, { ignoreSearch: true }).then(function (r) { return r || caches.match('correr.html'); });
  }));
});
