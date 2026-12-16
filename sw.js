/* WatchVault offline copy. Only caches named "watchvault-..." are ever touched: the other apps on
   epsilon660.github.io keep theirs. Posters are not cached here; they live in the app's own storage. */
const PREFIX = "watchvault-";
const CACHE = PREFIX + "202612161926";
const FILES = ["./", "app.css", "app.js", "core.js", "icon-180.png", "icon-192.png", "icon-512.png", "index.html", "manifest.webmanifest", "tmdb-logo.svg", "vocab.js"];
const FRESH = /\/(|index\.html|[a-z]+\.js|app\.css|manifest\.webmanifest)$/;   // app files: newest when online

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* If the cache was cleared, quietly put the files back while online. */
async function heal() {
  try {
    const c = await caches.open(CACHE);
    for (const f of FILES) if (!(await c.match(f))) { try { await c.add(new Request(f, { cache: "reload" })); } catch (err) { return; } }
  } catch (err) { /* offline */ }
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const base = new URL("./", self.registration.scope).pathname;
  if (url.origin !== location.origin || !url.pathname.startsWith(base)) return;   // TMDB, AniList: straight to the network
  const nav = req.mode === "navigate";
  const key = nav ? "index.html" : url.pathname.slice(base.length) || "index.html";
  if (nav) e.waitUntil(heal());
  if (nav || FRESH.test(url.pathname)) {
    e.respondWith((async () => {
      try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 3500);
        const r = await fetch(nav ? new URL("index.html", self.registration.scope).href : req.url, { cache: "no-store", signal: ctl.signal });
        clearTimeout(t);
        if (!r.ok) throw new Error(String(r.status));
        (await caches.open(CACHE)).put(key, r.clone());
        return r;
      } catch (err) {
        return (await caches.match(key, { ignoreSearch: true, cacheName: CACHE })) || (await caches.match(req, { ignoreSearch: true, cacheName: CACHE })) || Response.error();
      }
    })());
    return;
  }
  e.respondWith(caches.match(key, { ignoreSearch: true, cacheName: CACHE }).then(hit => hit || fetch(req)));
});
