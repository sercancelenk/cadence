/* Cadence PWA service worker.
 *
 * Strategy:
 *  - Cache the app shell (HTML + manifest + icons) on install
 *  - Navigation requests inside the scope are answered with the app shell
 *    (index.html), network-first so a freshly deployed build is picked up as
 *    soon as the device is online; falls back to the cached shell offline
 *  - "Stale-while-revalidate" for build assets (hashed JS/CSS chunks)
 *  - Bumping CACHE_VERSION wipes old caches on activate. Vite hashes assets
 *    already, so we usually just bump this if we change the SW logic itself.
 *  - The activate handler deletes any cache whose name doesn't match the
 *    current one — that means the old `leeadman-*` caches from before the
 *    Cadence rename are cleaned up automatically on first activation.
 *
 * Note: The Electron host never registers this SW, only the deployed web build
 * does (main.tsx checks CADENCE_PWA flag + presence of `serviceWorker` API).
 */

// v32: navigations are answered with the app shell and only an OK shell is
// cached. The bump drops v31 caches that may hold a 404 page as index.html.
// v33: route chunks are cached in the background after activation (from the
// build's asset-manifest.json); reminder clicks open in-scope URLs.
// v34: old chunks are dropped only after the shell of the new build is cached,
// so the cached shell never points at deleted chunks; no precache on Save-Data.
const CACHE_VERSION = 'v34-route-precache-shell';
const CACHE_NAME = `cadence-${CACHE_VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './favicon-32.png',
  './icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      // Not returned: activation must not wait for (or fail on) the downloads.
      .then(() => {
        precacheRouteAssets();
      }),
  );
});

/* Route chunks: the web build lists every built JS/CSS file in
 * asset-manifest.json. After activation (never during install, so a failed
 * download cannot block the worker) they are cached in the background, one by
 * one, skipping files already cached and files that fail. Then a page that was
 * never opened online still opens offline. The manifest is re-checked once per
 * worker start, so a new deploy (same sw.js, new hashed chunks) is picked up.
 * When every file of a manifest is cached AND the current shell (index.html)
 * was fetched and cached, chunks of older builds are dropped; chunks the cached
 * shell references are always kept. Without that order an open tab of the old
 * build could restart the worker, lose its chunks while the cached shell is
 * still the old index.html, and open blank offline. Skipped on Save-Data. */
const ASSET_MANIFEST_URL = new URL('./asset-manifest.json', self.registration.scope).href;
let routePrecache = null;

function precacheRouteAssets() {
  if (!routePrecache) routePrecache = runRoutePrecache().catch(() => undefined);
  return routePrecache;
}

function saveDataOn() {
  const connection = self.navigator && self.navigator.connection;
  return !!(connection && connection.saveData);
}

/** `assets/...` URLs an HTML shell loads (script src, link href). */
function shellAssetUrls(html) {
  const out = new Set();
  const re = /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    try {
      const u = new URL(m[1], SHELL_URL);
      if (u.origin === self.location.origin && isAsset(u)) out.add(u.href);
    } catch {
      /* not a URL */
    }
  }
  return out;
}

/** Fetches and caches the current shell; returns its HTML, or null when that failed. */
async function refreshShell(cache) {
  try {
    const res = await fetch(SHELL_URL, { cache: 'no-cache', credentials: 'same-origin' });
    if (!isOkHtml(res)) return null;
    const html = await res.clone().text();
    // Both keys the shell is looked up by (see cachedShell), so neither stays on the old build.
    await cache.put(self.registration.scope, res.clone());
    await cache.put(SHELL_URL, res);
    return html;
  } catch {
    return null;
  }
}

async function runRoutePrecache() {
  if (saveDataOn()) return;
  let manifestText;
  try {
    const res = await fetch(ASSET_MANIFEST_URL, { cache: 'no-cache', credentials: 'same-origin' });
    if (!res.ok) return;
    manifestText = await res.text();
  } catch {
    return;
  }
  const cache = await caches.open(CACHE_NAME);
  const done = await cache.match(ASSET_MANIFEST_URL);
  if (done && (await done.text()) === manifestText) return;

  let assets;
  try {
    assets = JSON.parse(manifestText).assets;
  } catch {
    return;
  }
  if (!Array.isArray(assets)) return;
  const urls = assets
    .filter((a) => typeof a === 'string')
    .map((a) => new URL(a, self.registration.scope))
    .filter((u) => u.origin === self.location.origin && u.href.startsWith(self.registration.scope) && isAsset(u))
    .map((u) => u.href);

  let complete = true;
  for (const href of urls) {
    if (await cache.match(href)) continue;
    try {
      const res = await fetch(href, { credentials: 'same-origin' });
      if (res.ok) await cache.put(href, res);
      else complete = false;
    } catch {
      complete = false;
    }
  }
  if (!complete) return;

  // Only prune once the shell of this build is the cached one.
  const shellHtml = await refreshShell(cache);
  if (shellHtml === null) return;
  const keep = new Set(urls);
  for (const href of shellAssetUrls(shellHtml)) keep.add(href);
  for (const req of await cache.keys()) {
    const u = new URL(req.url);
    if (/\.(js|css)$/i.test(u.pathname) && isAsset(u) && !keep.has(u.href)) await cache.delete(req);
  }
  await cache.put(ASSET_MANIFEST_URL, new Response(manifestText, { headers: { 'Content-Type': 'application/json' } }));
}

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'REMINDER_SYNC') {
    event.waitUntil(syncReminderSlots(event.data.slots || []));
  }
  if (event.data?.type === 'REMINDER_CANCEL_ITEM') {
    event.waitUntil(cancelReminderTagsForItem(event.data.itemId));
  }
});

const REMINDER_TAG_PREFIX = 'cadence:';

function reminderTag(slotKey) {
  return REMINDER_TAG_PREFIX + String(slotKey).replace(/\u0001/g, '|');
}

function reminderPath(slot) {
  if (slot.source === 'team-item') return null;
  return `/todos?focus=${encodeURIComponent(slot.itemId)}`;
}

/** Reminder paths are app routes (`/todos?...`); open them under the SW scope, never at the origin root. */
function notificationTargetUrl(path) {
  const scope = self.registration.scope;
  if (typeof path !== 'string' || !path) return scope;
  try {
    const url = new URL(path.replace(/^\/+/, ''), scope);
    return url.href.startsWith(scope) ? url.href : scope;
  } catch {
    return scope;
  }
}

async function cancelReminderTagsForItem(itemId) {
  if (!itemId || typeof itemId !== 'string') return;
  const prefix = `${REMINDER_TAG_PREFIX}${itemId}|`;
  const existing = await self.registration.getNotifications();
  for (const n of existing) {
    if (n.tag && n.tag.startsWith(prefix)) n.close();
  }
}

async function syncReminderSlots(slots) {
  if (!('showTrigger' in Notification.prototype)) return;
  if (Notification.permission !== 'granted') return;

  const desiredTags = new Set(slots.map((s) => reminderTag(s.slotKey)));
  const existing = await self.registration.getNotifications();
  const existingByTag = new Map(
    existing.filter((n) => n.tag && n.tag.startsWith(REMINDER_TAG_PREFIX)).map((n) => [n.tag, n]),
  );

  for (const n of existing) {
    if (n.tag && n.tag.startsWith(REMINDER_TAG_PREFIX) && !desiredTags.has(n.tag)) {
      n.close();
    }
  }

  const now = Date.now();

  for (const slot of slots) {
    const tag = reminderTag(slot.slotKey);
    const path = slot.deepLinkPath || reminderPath(slot);
    const title = slot.title || 'Reminder';
    const body = slot.body || '';
    const prev = existingByTag.get(tag);
    if (prev) {
      const d = prev.data || {};
      if (d.title === title && d.body === body && d.path === path) continue;
      prev.close();
    }
    const fireAt = Date.parse(slot.remindAt);
    if (Number.isNaN(fireAt) || fireAt <= now + 1000) continue;
    await self.registration.showNotification(title, {
      body,
      tag,
      data: { slotKey: slot.slotKey, itemId: slot.itemId, source: slot.source, path, title, body },
      showTrigger: new TimestampTrigger(fireAt),
    });
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data?.path;
  const target = notificationTargetUrl(path);
  event.waitUntil(
    (async () => {
      const scope = self.registration.scope;
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Only a window of this app; another page on the origin (landing, other sites) is left alone.
      const client = clients.find((c) => typeof c.url === 'string' && c.url.startsWith(scope) && 'focus' in c);
      if (client) {
        if (path) {
          try {
            const navigated = await client.navigate(target);
            if (navigated) return navigated.focus();
          } catch {
            /* uncontrolled window: navigate() rejects; open a new one instead */
            return self.clients.openWindow(target);
          }
        }
        return client.focus();
      }
      return self.clients.openWindow(target);
    })(),
  );
});

function isAsset(url) {
  return /\/assets\/.+\.(js|css|woff2?|png|jpg|jpeg|svg|gif|ico)$/i.test(url.pathname);
}

function isStaticFile(url) {
  return /\.(js|mjs|css|json|webmanifest|png|jpe?g|gif|svg|ico|webp|txt|xml|map|woff2?)$/i.test(url.pathname);
}

const SHELL_URL = new URL('./index.html', self.registration.scope).href;

function isOkHtml(res) {
  return (
    !!res &&
    res.ok &&
    !res.redirected &&
    (res.headers.get('content-type') || '').toLowerCase().includes('text/html')
  );
}

async function cachedShell() {
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match(SHELL_URL)) || (await cache.match(self.registration.scope));
}

async function serveShell() {
  let res;
  try {
    // `no-cache` revalidates with the host (cheap 304) so a new deploy wins.
    res = await fetch(SHELL_URL, { cache: 'no-cache', credentials: 'same-origin' });
  } catch {
    return (await cachedShell()) || Response.error();
  }
  if (isOkHtml(res)) {
    const copy = res.clone();
    const cache = await caches.open(CACHE_NAME);
    await cache.put(SHELL_URL, copy);
    return res;
  }
  // The host answered but not with the shell (5xx, captive portal, 404
  // during a deploy): prefer the last good shell over a broken page.
  return (await cachedShell()) || res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Keeps the worker alive until the background route-chunk caching started
  // at activation (or at this worker start) has finished.
  event.waitUntil(precacheRouteAssets());

  // Navigations to a static file in scope (sw.js, the manifest, an icon) get
  // the real file. Every other navigation is an app route.
  if (req.mode === 'navigate' && isStaticFile(url)) {
    event.respondWith(fetch(req));
    return;
  }

  // App-route navigations: answer with the app shell, whatever the path. The
  // static host has no file at /app/todos (it answers 404), so fetching the
  // requested URL would hand the router a 404 page. Network-first so a new
  // deploy is picked up online; only an OK HTML shell is cached, and offline
  // the cached shell is served. The document keeps the requested URL, so the
  // router still opens the right page.
  if (req.mode === 'navigate') {
    event.respondWith(serveShell());
    return;
  }

  // Hashed build assets: stale-while-revalidate.
  if (isAsset(url)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const fetchPromise = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      }),
    );
    return;
  }

  // Everything else: cache-first.
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      });
    }),
  );
});
