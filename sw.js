// Guarda o sistema no aparelho para abrir sem internet (exige hospedagem https).
const CACHE = 'boleta-santos-v2';
const LOCAL = ['./', 'index.html', 'boleta-vigilancia-santos-download.html', 'admin.html',
  'equipes.html', 'supabase-config.js', 'database/db-client.js'];
const EXTERNOS = ['https://cdn.tailwindcss.com/',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'];
const HOSTS = ['cdn.tailwindcss.com', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(LOCAL);
    await Promise.all(EXTERNOS.map(async (u) => {
      try { await c.put(u, await fetch(u, { mode: 'no-cors' })); } catch (err) {}
    }));
    await self.skipWaiting();
  }));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Rede primeiro; sem rede, usa a cópia guardada. O banco de dados nunca é guardado aqui.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin !== location.origin && !HOSTS.includes(url.hostname)) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
