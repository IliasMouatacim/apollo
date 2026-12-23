const PAGES = 'apollo-999-cache-v7';
const FILES = 'apollo-999-files-v1';
const shell = ['/', '/manifest.json', '/favicon.ico'];
/** The logo and the covers of songs without one. */
const isArtwork = (path) => path.startsWith('/brands/') || /^\/sleeve-\d+\.webp$/.test(path);
/** A build has about 30 files. This keeps the current one and the one before it. */
const MAX_FILES = 80;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(PAGES).then((cache) => cache.addAll(shell)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith('apollo-999-') && name !== PAGES && name !== FILES)
        .map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

/** The newest page, or the last one that loaded when there is no connection. */
async function fromNetwork(request) {
  const cache = await caches.open(PAGES);
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected) await cache.put(request, response.clone()).catch(() => {});
    return response;
  } catch (error) {
    const saved = await cache.match(request, { ignoreVary: true });
    if (saved) return saved;
    throw error;
  }
}

/** Built files have a new name whenever they change, so a saved copy is always right. */
async function fromCache(request) {
  const cache = await caches.open(FILES);
  const saved = await cache.match(request, { ignoreVary: true });
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone()).catch(() => {});
    const names = await cache.keys();
    await Promise.all(names.slice(0, Math.max(0, names.length - MAX_FILES)).map((old) => cache.delete(old)));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // API calls and music go straight to the network.
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('range')) return;
  if (url.pathname.startsWith('/_next/static/')) event.respondWith(fromCache(request));
  else if ((shell.includes(url.pathname) || isArtwork(url.pathname)) && !url.search) event.respondWith(fromNetwork(request));
});
