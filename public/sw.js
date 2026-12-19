// v2: static files are network-first so a deploy (or dev rebuild) is never
// masked by an old cached copy; the cache is only an offline fallback.
const CACHE = "bincheck-shell-v2";
self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      let upgraded = false;
      for (const name of await caches.keys())
        if (name.startsWith("bincheck-shell-") && name !== CACHE) {
          await caches.delete(name);
          upgraded = true;
        }
      await self.clients.claim();
      // Pages still running code from the old cache reload onto fresh files.
      if (upgraded)
        for (const client of await self.clients.matchAll({ type: "window" }))
          client.navigate(client.url).catch(() => undefined);
    })(),
  );
});
self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_SHELL") return;
  const urls = event.data.urls.filter((url) => {
    const parsed = new URL(url, self.location.origin);
    return (
      parsed.origin === self.location.origin &&
      (parsed.pathname === "/" || parsed.pathname.startsWith("/_next/static/"))
    );
  });
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.allSettled(
        urls.map(async (url) => {
          const res = await fetch(url, { credentials: "same-origin" });
          if (res.ok) await cache.put(url, res);
        }),
      );
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (req.mode === "navigate" && url.pathname === "/") {
    event.respondWith(
      fetch(req).catch(
        async () =>
          (await caches.match("/")) ??
          new Response("Open BinCheck once online to enable offline capture.", {
            status: 503,
          }),
      ),
    );
    return;
  }
  if (url.pathname.startsWith("/_next/static/"))
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const response = await fetch(req);
          if (response.ok) await cache.put(req, response.clone());
          return response;
        } catch (err) {
          const found = await cache.match(req);
          if (found) return found;
          throw err;
        }
      })(),
    );
});
