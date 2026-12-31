// Service worker: lets the reader be installed and open offline.
//
// The app's files (the pages, scripts and styles) come from the cache at once, and are
// fetched again behind it, so a page opens without waiting on the network and a change
// shows on the load after (a new version, which precaches them all, on the next). The API
// is fetched from the network first and falls back to the cache when offline: books,
// words and scholia already seen stay readable. Fonts (fonts/) never change, so they come
// from the cache once fetched.
//
// Downloads (offline.js, from the library): a text's books, and its recordings in pieces,
// kept in caches of their own that a new version leaves alone. A recording saved whole is
// played from there, the byte ranges the player asks for read out of its pieces; any other
// audio is left to the browser.
//
// The whole library kept on this device (local/manager.js keeps it, where it's asked for,
// and always in the app): the compact library's file (data/library_compact.sqlite), in
// pieces in a cache of its own. The API's books, word cards and notes are then made here,
// from the file (local/library.js, reading only the pages it needs: local/sqlite.js),
// before the network is asked; anything not made here, or failing, goes to the server. Where
// only some parts of it are kept, what would be made without the others is asked of the
// server first, and made here only when it's out of reach.
const VERSION = "v412";
// (Named by the version: a new one never takes a copy of them the browser kept.)
importScripts(`local/idb.js?${VERSION}`, `local/library.js?${VERSION}`);
const SHELL = `shell-${VERSION}`;
const DATA = `data-${VERSION}`;
const FONTS = "fonts";  // kept across versions
const OFFLINE = "offline";  // downloaded texts' books (and their records), kept across versions
const AUDIO = "audio";  // downloaded recordings, in pieces, kept across versions
const LOCAL = "local-library";  // the whole library's metadata/sizes (local/manager.js), kept across versions
const PICTURES = "pictures";  // the words' pictures (local/pictures.js), kept across versions
const SHELL_FILES = ["./", "index.html", "boot.js", "fonts.css", "home.js", "read.html", "grammar.js", "app.js", "refs.html", "refs.js", "i18n.js", "theme.js", "shared.js", "offline.js", "native.js", "style.css", "local/manager.js", "local/pictures.js", "local/idb.js", "local/sqlite.js", "local/morph.json",
                     "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-180.png", "icons/icon-32.png"];

self.addEventListener("install", (e) => {
  // (Fetched afresh: not the browser's own cached copy, which may be older than the deploy.)
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  const keep = new Set([SHELL, DATA, FONTS, OFFLINE, AUDIO, LOCAL, PICTURES]);
  e.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => !keep.has(n)).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

async function networkFirst(request, cacheName, cacheKey = request) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (response.ok) {
      cache.put(cacheKey, response.clone());
      // A downloaded text's book: its saved copy kept up to date too.
      if (cacheName === DATA) {
        const offline = await caches.open(OFFLINE);
        if (await offline.match(cacheKey)) offline.put(cacheKey, response.clone());
      }
    }
    return response;
  } catch (err) {
    const cached = await cache.match(cacheKey) ?? (cacheName === DATA ? await (await caches.open(OFFLINE)).match(cacheKey) : undefined);
    if (cached) return cached;
    // A book of the Iliad downloaded (or seen) before it joined the library: kept as
    // /api/book/N, which the reader can read as well.
    const m = cacheName === DATA && new URL(request.url).pathname.match(/^\/api\/text\/iliad\/(\d+)$/);
    const old = m && await caches.match(new URL(`/api/book/${m[1]}`, request.url).href);
    if (old) return old;
    throw err;
  }
}

// From the cache if it's there, fetched again behind it for next time; else from the network.
// (source: what's fetched, where it isn't the request itself)
function cachedThenRevalidated(e, cacheName, cacheKey = e.request, source = e.request) {
  const fresh = caches.open(cacheName).then(async (cache) => {
    const response = await fetch(source, { cache: "no-cache" });
    const cc = response.headers.get("Cache-Control") ?? "";
    if (response.ok && response.type === "basic" && !/\bno-store\b/i.test(cc)) {
      await cache.put(cacheKey, response.clone());
    }
    return response;
  });
  e.waitUntil(fresh.catch(() => {}));
  return caches.open(cacheName)
    .then((cache) => cache.match(cacheKey))
    .then((cached) => cached ?? fresh);
}

async function cacheFirst(request) {
  const cache = await caches.open(FONTS);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") cache.put(request, response.clone());
  return response.status === 404 ? (await successor(request.url).catch(() => null)) ?? response : response;
}

// A font's file that's gone from the server: the page's styles, from the cache, are of a
// version since replaced (menologion-slim-0203-400), and it was never fetched while it was
// there. The same font as today's styles name it (menologion-slim-0205-400) does instead.
async function successor(url) {
  const unversioned = (name) => name.replace(/-\d{4}[a-z]?(?=-\d+)/, "");
  const wanted = url.split("/").pop();
  const css = await (await fetch(new URL("fonts.css", self.registration.scope), { cache: "no-cache" })).text();
  const name = [...css.matchAll(/url\(fonts\/([^)]+)\)/g)].map((m) => m[1]).find((n) => n !== wanted && unversioned(n) === unversioned(wanted));
  return name ? cacheFirst(new Request(new URL(`fonts/${name}`, self.registration.scope))) : null;
}

// A downloaded recording: its record ({size, type, piece, pieces, done}) at <url>?offline
// and its pieces at <url>?piece=<k>, as offline.js saves them. The bytes asked for (a
// Range, as the player asks) are read out piece by piece as the player takes them.
async function savedAudio(request) {
  const url = request.url.split(/[?#]/)[0];
  const cache = await caches.open(AUDIO);
  const record = await cache.match(`${url}?offline`);
  if (!record) return null;
  const meta = await record.json();
  if (!meta.done) return null;
  const { size, piece } = meta;
  if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(piece) || piece <= 0) return null;
  let start = 0, end = size - 1, partial = false;
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (m && (m[1] || m[2])) {
    partial = true;
    if (m[1]) {
      start = +m[1];
      if (m[2]) end = Math.min(+m[2], size - 1);
    } else {  // the last N bytes
      start = Math.max(0, size - +m[2]);
    }
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  let at = start;
  const body = new ReadableStream({
    async pull(controller) {
      if (at > end) return controller.close();
      const k = Math.floor(at / piece);
      const saved = await cache.match(`${url}?piece=${k}`);
      if (!saved) return controller.error(new Error("a piece of the recording is missing"));
      const chunk = (await saved.blob()).slice(at - k * piece, Math.min(end + 1, (k + 1) * piece) - k * piece);
      if (!chunk.size) return controller.error(new Error("a piece of the recording is truncated"));
      controller.enqueue(new Uint8Array(await chunk.arrayBuffer()));
      at += chunk.size;
    },
  });
  const type = typeof meta.type === "string" && /^audio\/[a-z0-9.+-]+$/i.test(meta.type) ? meta.type : "audio/mp4";
  const headers = { "Content-Type": type, "Content-Length": String(end - start + 1), "Accept-Ranges": "bytes" };
  if (partial) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  return new Response(body, { status: partial ? 206 : 200, headers });
}

// The whole library on this device, unpacked into IndexedDB by local/manager.js (local/idb.js),
// with the server's recording sizes at /__local/sizes in Cache Storage. Opened once (a page
// messages when it changes) and closed on reload/removal so IndexedDB updates never block.
let local = null;  // Promise of {version, sizesKnown, store, api}, or of null: none kept
function localLibrary() {
  local ??= (async () => {
    if (!LocalApi.hasMorph()) {
      const morphUrl = new URL("local/morph.json", self.registration.scope).href;
      const morphResp = (await (await caches.open(SHELL)).match(morphUrl)) ?? await fetch(morphUrl);
      if (!morphResp?.ok) return null;
      LocalApi.setMorph(await morphResp.json());
    }
    const store = await LocalStore.open();
    const state = await store.getMeta("state");
    if (!state?.done) { store.close(); return null; }
    const sizes = (await caches.has(LOCAL))
      ? await (await (await caches.open(LOCAL)).match("/__local/sizes"))?.json()
      : null;
    return {
      version: state.version,
      sizesKnown: !!sizes,
      store,
      api: new LocalApi(new CompactLibrary(new IdbBackend(store)), sizes, state.parts ?? null),
    };
  })().catch(() => null);
  return local;
}
self.addEventListener("message", (e) => {
  if (e.data?.type === "local-library") {
    const prev = local;
    local = null;
    prev?.then((lib) => lib?.store?.close()).catch(() => {});
  }
});

// The API: made here from the library on this device where it can be, else as before.
async function api(request) {
  let path;
  try {
    path = decodeURIComponent(new URL(request.url).pathname);
  } catch {
    return new Response(null, { status: 400 });
  }
  const local = async () => {
    try {
      const lib = await localLibrary();
      const json = lib && await lib.api.route(path);
      if (json != null) return Response.json(json, { headers: { "X-Local": lib.version } });
    } catch {}
    return null;
  };
  if (!LocalApi.handles(path)) return networkFirst(request, DATA);
  const lib = await localLibrary();
  if (lib && !(lib.sizesKnown && lib.api.whole(path, request.headers.get("X-Suda") === "off" ? "suda" : null))) {
    let response = null;
    try { response = await networkFirst(request, DATA); } catch {}
    if (response && response.status < 500) return response;
    return (await local()) ?? response ?? Response.error();
  }
  return (await local()) ?? networkFirst(request, DATA);
}

async function audio(request) {
  try {
    const saved = await savedAudio(request);
    if (saved) return saved;
  } catch {}
  return fetch(request);
}

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/__app/") || url.pathname.startsWith("/api/compact")
      || url.pathname.startsWith("/api/images/") || url.pathname.startsWith("/api/pictures")
      || url.pathname.startsWith("/api/anki")) {  // (flashcards: made afresh each time, never kept)
    // (The browser handles it: another site; the app's own copy of the library; the
    // library's file and its recordings' sizes, fetched for local/manager.js; the words'
    // pictures: which a book's are, and all of them, fetched for local/pictures.js.)
    return;
  } else if (url.pathname.startsWith("/lemma-images/")) {  // (as downloaded, where they are)
    e.respondWith(caches.match(url.pathname, { cacheName: PICTURES }).catch(() => null).then((kept) => kept ?? fetch(request)));
  } else if (url.pathname.startsWith("/fonts/")) {
    e.respondWith(cacheFirst(request));
  } else if (url.pathname.startsWith("/audio/")) {
    e.respondWith(audio(request));
  } else if (request.mode === "navigate" && (url.pathname === "/" || url.pathname === "/index.html")) {
    e.respondWith(cachedThenRevalidated(e, SHELL, new URL("index.html", self.registration.scope).href));
  } else if (request.mode === "navigate" && (url.pathname === "/read.html" || /^\/[\w-]+(\/\d+)?\/?$/.test(url.pathname))) {
    // The reader is one page whatever the text and book (/iliad/1, or the old
    // read.html?text=…&book=N): one cache key, and fetched as itself.
    const page = new URL("read.html", self.registration.scope).href;
    e.respondWith(cachedThenRevalidated(e, SHELL, page, page));
  } else if (request.mode === "navigate" && url.pathname === "/refs.html") {
    // The references are one page whatever the lemma (?lemma=…): one cache key.
    e.respondWith(cachedThenRevalidated(e, SHELL, new URL("refs.html", self.registration.scope).href));
  } else if (url.pathname === "/welcome.json") {
    e.respondWith(networkFirst(request, DATA));
  } else if (url.pathname.startsWith("/api/")) {
    e.respondWith(api(request));
  } else if (/\.(?:html|js|css|png|svg|ico|webmanifest)$/i.test(url.pathname)) {
    e.respondWith(cachedThenRevalidated(e, SHELL));
  }
});
