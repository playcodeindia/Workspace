
const CACHE_NAME = "playcodex-pwa-v3";

const STATIC_FILES = [
    "/",
    "/index.html",
    "/styles.css?v=20261113",
    "/app-refresh.css?v=20261113",
    "/app.js?v=20261113",
    "/transaction-flow.js?v=20261113",
    "/manifest.json",
    "/icons/icon-192.png",
    "/icons/icon-512.png",
    "/image340.png",
    "/xyz1.jpg"
];

// Install Service Worker
self.addEventListener("install", event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(STATIC_FILES))
            .then(() => self.skipWaiting())
    );
});

// Activate and remove old Playcode caches
self.addEventListener("activate", event => {
    event.waitUntil(
        (async () => {
            const keys = await caches.keys();

            await Promise.all(
                keys.filter(key =>
                    key !== CACHE_NAME &&
                    key.toLowerCase().includes("playcode")
                ).map(key => caches.delete(key))
            );

            await self.clients.claim();
        })()
    );
});

// Handle network requests
self.addEventListener("fetch", event => {
    const request = event.request;
    const url = new URL(request.url);

    // Do not cache POST requests or external services
    if (
        request.method !== "GET" ||
        url.origin !== self.location.origin
    ) {
        return;
    }

    // Always load the latest website
    if (request.mode === "navigate") {
        event.respondWith(
            fetch(request, { cache: "no-store" })
                .catch(() =>
                    caches.match("/index.html")
                )
        );
        return;
    }

    // Cache only approved static files
    if (!STATIC_FILES.includes(url.pathname + url.search)) {
        return;
    }

    // Network first, cache fallback
    event.respondWith(
        (async () => {
            const cache = await caches.open(CACHE_NAME);

            try {
                const response = await fetch(request);

                if (response.ok) {
                    await cache.put(request, response.clone());
                }

                return response;
            } catch {
                return (
                    await cache.match(request) ||
                    Response.error()
                );
            }
        })()
    );
});
