const cache = "rich-4",
  assets = [
    "/",
    "index.html",
    "app.js",
    "style.css",
    "schema.json",
    "storage.js",
    "icons.json",
    "192.png",
    "512.png",
    "leaflet/leaflet.js",
    "leaflet/leaflet.css",
    "interior.jpg",
    "manrope.ttf",
    "app.webmanifest",
  ].map((x) => (x === "/" ? x : "/static/" + x));
self.addEventListener("install", (e) =>
  e.waitUntil(
    caches
      .open(cache)
      .then((c) => c.addAll(assets))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("rich-") && k !== cache)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin === location.origin && assets.includes(u.pathname))
    e.respondWith(fetch(e.request).catch(() => caches.match(u.pathname)));
});
self.addEventListener("push", (e) =>
  e.waitUntil(
    self.registration.showNotification("Напоминание", {
      body: "Проверьте уведомления в приложении",
      icon: "/static/192.png",
      tag: "rich",
    }),
  ),
);
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(clients.openWindow("/#tasks"));
});
