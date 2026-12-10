const SHELL_CACHE = "np-shell-v1";
const CDN_CACHE = "np-cdn-v1";
const TILE_CACHE = "np-tiles-v1";
const TILE_MAX = 900;
const SHELL = ["./", "./index.html", "./app.js", "./config.js", "./manifest.json", "./icons/icon-192.png", "./icons/icon-512.png"];
const CDN_HOSTS = ["unpkg.com", "esm.sh", "fonts.googleapis.com", "fonts.gstatic.com"];
const TILE_HOSTS = ["tiles.openfreemap.org", "elevation-tiles-prod.s3.amazonaws.com", "gibs.earthdata.nasa.gov"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => {}))))
  );
});

self.addEventListener("activate", (event) => {
  const keep = [SHELL_CACHE, CDN_CACHE, TILE_CACHE];
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("np-") && !keep.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function cacheable(res) {
  return res && (res.ok || res.type === "opaque");
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === "navigate") {
      const page = (await cache.match("./index.html")) || (await cache.match("./"));
      if (page) return page;
    }
    throw e;
  }
}

async function staleWhileRevalidate(request, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  const net = fetch(request)
    .then((res) => {
      if (cacheable(res)) {
        cache.put(request, res.clone()).catch(() => {});
        if (new URL(request.url).hostname === "fonts.googleapis.com" && res.type !== "opaque") cacheFontFiles(res.clone());
      }
      return res;
    })
    .catch(() => null);
  if (hit) return hit;
  const res = await net;
  if (res) return res;
  return Response.error();
}

let trimming = false;
async function trimTiles() {
  if (trimming) return;
  trimming = true;
  try {
    const cache = await caches.open(TILE_CACHE);
    const keys = await cache.keys();
    const extra = keys.length - TILE_MAX;
    for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
  } catch (e) {}
  trimming = false;
}

async function tileFirst(request) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  try {
    const res = await fetch(request);
    if (cacheable(res)) {
      cache.put(request, res.clone()).then(() => trimTiles()).catch(() => {});
    }
    return res;
  } catch (e) {
    return Response.error();
  }
}

async function cacheFontFiles(res) {
  try {
    const css = await res.text();
    const cache = await caches.open(CDN_CACHE);
    const files = [...new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]))];
    await Promise.all(files.map(async (f) => {
      if (await cache.match(f)) return;
      try {
        const r = await fetch(f, { mode: "cors", credentials: "omit" });
        if (r.ok) await cache.put(f, r);
      } catch (e) {}
    }));
  } catch (e) {}
}

async function precache(urls) {
  const shell = await caches.open(SHELL_CACHE);
  const cdn = await caches.open(CDN_CACHE);
  const tiles = await caches.open(TILE_CACHE);
  await Promise.all(urls.map(async (u) => {
    let url;
    try {
      url = new URL(u, self.location.href);
    } catch (e) {
      return;
    }
    const same = url.origin === self.location.origin;
    const tile = TILE_HOSTS.includes(url.hostname);
    if (!same && !tile && !CDN_HOSTS.includes(url.hostname)) return;
    if (same && url.pathname.includes("admin")) return;
    const cache = same ? shell : tile && /\.(pbf|png|jpe?g|webp)$/.test(url.pathname) ? tiles : cdn;
    const hit = await cache.match(url.href);
    if (hit) {
      if (url.hostname === "fonts.googleapis.com" && hit.type !== "opaque") await cacheFontFiles(hit);
      return;
    }
    try {
      let res = await fetch(url.href, { mode: "cors", credentials: "omit" });
      if (!res.ok && !same) res = await fetch(url.href, { mode: "no-cors" });
      if (cacheable(res)) {
        if (url.hostname === "fonts.googleapis.com" && res.type !== "opaque") await cacheFontFiles(res.clone());
        await cache.put(url.href, res);
      }
    } catch (e) {}
  }));
  trimTiles();
}

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "precache" && Array.isArray(data.urls)) event.waitUntil(precache(data.urls.slice(0, 600)));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.includes("admin")) return;
    event.respondWith(networkFirst(request));
    return;
  }
  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(request, CDN_CACHE));
    return;
  }
  if (TILE_HOSTS.includes(url.hostname)) {
    const isTileJson = url.hostname === "tiles.openfreemap.org" && !/\.(pbf|png|jpe?g|webp)$/.test(url.pathname);
    event.respondWith(isTileJson ? staleWhileRevalidate(request, CDN_CACHE) : tileFirst(request));
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: "Nuestro Mapa", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Nuestro Mapa";
  const options = {
    body: data.body || "",
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    vibrate: [80, 40, 80],
    data: { url: data.url || "./" },
    tag: data.tag || "np-notify",
    renotify: true
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "./", self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ("focus" in client) {
          return client.focus().then((c) => (c && "navigate" in c ? c.navigate(url) : c));
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
