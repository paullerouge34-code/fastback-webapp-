// Service worker : réseau d'abord (les mises à jour arrivent tout de suite), cache en secours hors ligne.
const CACHE = 'fastback-v16'; // suit APP_VERSION 3.1 (js/version.js)
const SHELL = [
  './', './index.html', './css/app.css', './js/app.js', './js/box.js', './js/ui.js', './js/send.js', './js/db.js', './js/annotate.js', './js/share.js', './js/overlay.js', './js/reorder.js', './js/version.js', './js/backup.js',
  './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  // Fichiers de l'app : toujours vérifier s'il y a du nouveau, pour ne jamais mélanger deux versions.
  const own = new URL(request.url).origin === location.origin;
  e.respondWith(
    fetch(request, own ? { cache: 'no-cache' } : {})
      .then((res) => {
        if (res.ok && (own || request.url.includes('fonts.g'))) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))),
  );
});
