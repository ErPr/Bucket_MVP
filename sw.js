/* Service worker: cache-first app shell so the tracker and log work offline.
   The coach endpoint (/api/) is never cached — on failure the app already
   shows "Coach unreachable". Bump CACHE to ship shell updates. */
const CACHE = "training-tracker-shell-v1";
const SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;             // coach POSTs go to network
  if (url.pathname.startsWith("/api/")) return;        // never cache the coach

  // Google Fonts: cache-first after first successful fetch, so typography
  // survives offline once it has loaded at least once.
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ||
          fetch(e.request).then((res) => {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
            return res;
          })
      )
    );
    return;
  }

  if (url.origin !== location.origin) return;

  // App shell: cache-first, fall back to network, and serve index.html for
  // navigations so the installed app opens offline.
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(e.request).catch(() => {
          if (e.request.mode === "navigate") return caches.match("./index.html");
        })
    )
  );
});
