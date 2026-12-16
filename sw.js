// sw.js – shrani aplikacijo za delo brez povezave. Ob vsaki novi verziji povečaj CACHE.
const CACHE = 'poraba-v2.6.0';
const FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './db.js',
  './parser.js',
  './categorize.js',
  './insights.js',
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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).catch(() => caches.match('./index.html'))),
  );
});
