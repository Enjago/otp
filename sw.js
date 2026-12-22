// sw.js – shrani aplikacijo za delo brez povezave. Ob vsaki novi verziji povečaj CACHE.
const PREFIX = 'poraba-';
const CACHE = `${PREFIX}v3.1.0`;
const FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './dom.js',
  './db.js',
  './parser.js',
  './categorize.js',
  './insights.js',
  './uvidi.js',
  './uvidi-ui.js',
  './analitika.js',
  './analitika-ui.js',
  './uvoz.js',
  './layout.js',
  './pdfload.js',
  './analiza.html',
  './analiza.js',
  './pdf.min.js',
  './pdf.worker.min.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // Brišemo samo svoje stare predpomnilnike: na istem naslovu (github.io) so lahko tudi druge aplikacije.
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true }).then((hit) => hit
      || fetch(req).catch((err) => (req.mode === 'navigate' ? c.match('./index.html') : Promise.reject(err))))),
  );
});
