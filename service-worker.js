const CACHE_NAME = "ksgc-static-v1";
const STATIC_ASSETS = [
    "/style.css",
    "/script.js",
    "/image/ksgc-logo.png",
    "/icons/icon-192.png",
    "/icons/icon-512.png",
    "/manifest.json"
];

self.addEventListener("install", event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(STATIC_ASSETS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", event => {
    event.waitUntil(
        caches.keys()
            .then(cacheNames => Promise.all(
                cacheNames
                    .filter(name =>
                        name.startsWith("ksgc-static-") &&
                        name !== CACHE_NAME
                    )
                    .map(name => caches.delete(name))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", event => {
    const request = event.request;
    const url = new URL(request.url);

    if (
        request.method !== "GET" ||
        url.origin !== self.location.origin ||
        url.search ||
        !STATIC_ASSETS.includes(url.pathname)
    ) {
        return;
    }

    event.respondWith(
        fetch(request)
            .then(response => {
                if (response.ok && response.type === "basic") {
                    const responseToCache = response.clone();
                    event.waitUntil(
                        caches.open(CACHE_NAME)
                            .then(cache => cache.put(request, responseToCache))
                    );
                }
                return response;
            })
            .catch(async () => {
                const cachedResponse = await caches.match(request);
                return cachedResponse || Response.error();
            })
    );
});
