const CACHE_NAME = "ctms-mobile-pwa-v1";
const PRECACHE_PATHS = [
	"",
	"index.html",
	"manifest.json",
	"flutter_bootstrap.js",
	"main.dart.js",
	"vendor/sqljs/sql-wasm.js",
	"vendor/sqljs/sql-wasm.wasm",
];

self.addEventListener("install", (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE_NAME);
			const scope = self.registration.scope;
			await Promise.allSettled(
				PRECACHE_PATHS.map(async (rel) => {
					const url = new URL(rel, scope).href;
					const res = await fetch(url, { cache: "no-cache" });
					if (res?.ok) {
						await cache.put(url, res);
					}
				})
			);
			await self.skipWaiting();
		})()
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			const keys = await caches.keys();
			await Promise.all(
				keys
					.filter((key) => key.startsWith("ctms-mobile-pwa-") && key !== CACHE_NAME)
					.map((key) => caches.delete(key))
			);
			await self.clients.claim();
		})()
	);
});

function isCacheableRequest(request) {
	if (request.method !== "GET") return false;
	const url = new URL(request.url);
	if (url.origin === self.location.origin) {
		// Only cache mobile PWA shell & static assets; never cache /api/, /socket.io/, /uploads/.
		return url.href.startsWith(self.registration.scope);
	}
	// Cache Flutter CanvasKit CDN assets so the PWA renders completely offline on iOS/Android.
	return url.hostname === "www.gstatic.com" && url.pathname.startsWith("/flutter-canvaskit/");
}

self.addEventListener("fetch", (event) => {
	const { request } = event;
	if (!isCacheableRequest(request)) return;

	event.respondWith(
		(async () => {
			const cache = await caches.open(CACHE_NAME);
			try {
				const networkResponse = await fetch(request);
				if (networkResponse && (networkResponse.ok || networkResponse.type === "opaque")) {
					cache.put(request, networkResponse.clone()).catch(() => {});
				}
				return networkResponse;
			} catch (_) {
				const cached = await cache.match(request, { ignoreSearch: request.mode === "navigate" });
				if (cached) return cached;
				if (request.mode === "navigate") {
					const fallback = await cache.match(new URL("index.html", self.registration.scope).href);
					if (fallback) return fallback;
				}
				throw _;
			}
		})()
	);
});
