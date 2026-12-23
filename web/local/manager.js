// The whole library kept on this device, to read offline: unpacked from the compact
// library (data/library_compact.sqlite, served at /api/compact, or bundled in the Android
// app at /__app/library-compact.sqlite) into IndexedDB (local/idb.js), from which the
// service worker makes the API's books, word cards and notes (sw.js, local/library.js).
//
// Subsequent updates are incremental: /api/compact/manifest (~20 KB gzipped) lists the
// content hash of every blob and chunk; only changed/added items are fetched in batched
// binary streams from /api/compact/items and committed atomically into IndexedDB. When
// more than 65% of the library changed (e.g. a major repack), a full download is used.
//
// Cache Storage "local-library" keeps only tiny metadata (/__local/meta for offline.js,
// /__local/sizes for recording sizes) plus temporary 8 MB pieces during a resumable
// first-time download (deleted once unpacked into IndexedDB).
//
// Loaded by the library page only where it's in use (home.js).
window.localLibrary = (() => {
  const CACHE = "local-library", PIECE = 8 << 20, FLAG = "localLibrary";
  const META = "/__local/meta", PENDING = "/__local/pending", SIZES = "/__local/sizes";
  const pieceKey = (version, k) => `/__local/${version}/${k}`;
  const BATCH_BYTES = 4 << 20;  // max bytes requested per /api/compact/items batch
  const FULL_THRESHOLD = 0.65;  // fall back to full download if delta exceeds 65% of DB
  const inApp = !!window.nativeApp;
  const listeners = new Set();
  const utf8 = new TextDecoder();
  let status = { state: "none" };  // none | checking | running {have, size} | ready {size} | failed {error}
  const tell = (s) => { status = s; listeners.forEach((f) => f(s)); };

  const openCache = () => caches.open(CACHE);
  const readCache = async (key) => (await caches.match(key, { cacheName: CACHE }))?.json() ?? null;
  const writeCache = async (key, value) => (await openCache()).put(key, Response.json(value));
  const notify = () => navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({ type: "local-library" })).catch(() => {});

  const enabled = () => {
    if (inApp) return true;
    try { return localStorage.getItem(FLAG) === "1"; } catch { return false; }
  };
  const setEnabled = (on) => { try { on ? localStorage.setItem(FLAG, "1") : localStorage.removeItem(FLAG); } catch {} };

  // Dynamically load a sibling script (local/idb.js, local/sqlite.js) once.
  const loaded = new Map();
  function loadScript(src) {
    if (!loaded.has(src)) {
      loaded.set(src, new Promise((ok, fail) => {
        const s = document.createElement("script");
        s.src = src;
        s.onload = ok;
        s.onerror = () => { loaded.delete(src); fail(new Error(`failed to load ${src}`)); };
        document.head.append(s);
      }));
    }
    return loaded.get(src);
  }

  async function openStore() {
    if (!window.LocalStore) await loadScript("/local/idb.js");
    return window.LocalStore.open();
  }

  // The server's version and size (null: out of reach).
  async function serverVersion() {
    try {
      const r = await fetch("/api/compact", { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!r.ok) return null;
      const version = r.headers.get("X-Version");
      const size = Number(r.headers.get("Content-Length"));
      if (!version || !/^[0-9a-f]+$/i.test(version) || !Number.isFinite(size) || size <= 0) return null;
      return { version, size };
    } catch { return null; }
  }

  // The app's own copy ({version, size}; null: none, or not the app).
  async function bundled() {
    if (!inApp) return null;
    try {
      const r = await fetch("/__app/library.json", { cache: "no-store" });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }

  async function refreshSizes() {
    try {
      const r = await fetch("/api/compact/sizes", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (r.ok) await writeCache(SIZES, await r.json());
    } catch {}
  }

  // Delete all temporary / legacy SQLite pieces in Cache Storage (keeping /__local/meta & sizes).
  async function purgePieces() {
    if (!(await caches.has(CACHE))) return;
    const cache = await openCache();
    await cache.delete(PENDING);
    for (const req of await cache.keys()) {
      if (/\/__local\/[0-9a-f]+\/\d+$/.test(req.url)) await cache.delete(req);
    }
  }

  // Unpack a v2 SQLite compact file (given readAt(at, len) and size) into IndexedDB.
  async function unpackSqliteIntoStore(store, readAt, size, version) {
    if (!window.SqliteFile) await loadScript("/local/sqlite.js");
    const file = await window.SqliteFile.open(readAt, size);
    if (!file.tables.blobs || !file.tables.chunks) throw new Error("unexpected compact library format");
    await store.clearAll();
    const manifestBlobs = {};
    const manifestChunks = {};
    let bBatch = [], cBatch = [];
    const flush = async () => {
      if (!bBatch.length && !cBatch.length) return;
      await store.putItems(bBatch, cBatch);
      bBatch = [];
      cBatch = [];
    };
    for await (const [, r] of file.scan(file.tables.blobs.root)) {
      const [key, hash, data] = r;
      manifestBlobs[key] = hash;
      bBatch.push({ key, data: data.slice() });
      if (bBatch.length >= 150) await flush();
    }
    for await (const [, r] of file.scan(file.tables.chunks.root)) {
      const [kind, text, div_end, hash, rows] = r;
      manifestChunks[`${kind}\u0000${text}\u0000${div_end}`] = hash;
      cBatch.push({ kind, text, div_end, rows: rows.slice() });
      if (cBatch.length >= 150) await flush();
    }
    await flush();
    const state = { version, size, store: "idb", done: true };
    await store.commitUpdate({ manifest: { blobs: manifestBlobs, chunks: manifestChunks }, state });
    await writeCache(META, state);
    await purgePieces();
    notify();
  }

  // Full download (from the app's bundled file, or resumable 8 MB byte-ranges from server)
  // followed by unpacking into IndexedDB.
  async function fullInstall(store, { version, size }, source) {
    if (source === "app") {
      tell({ state: "running", have: 0, size });
      const r = await fetch("/__app/library-compact.sqlite", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const pieces = Math.ceil(size / PIECE);
      const bufs = [];
      const reader = r.body.getReader();
      let k = 0, buf = new Uint8Array(Math.min(PIECE, size)), at = 0, have = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (let off = 0; off < value.length;) {
          const n = Math.min(value.length - off, buf.length - at);
          buf.set(value.subarray(off, off + n), at);
          at += n; off += n; have += n;
          if (at === buf.length) {
            bufs.push(buf);
            tell({ state: "running", have: Math.min(size, have), size });
            k++; at = 0;
            if (k < pieces) buf = new Uint8Array(Math.min(PIECE, size - k * PIECE));
            else if (off < value.length) throw new Error("the app's copy of the library is longer than it says");
          }
        }
      }
      if (k !== pieces) throw new Error("the app's copy of the library is incomplete");
      const readAt = async (pos, len) => {
        if (pos < 0 || len < 0 || pos + len > size) throw new Error("read out of bounds");
        const idx = Math.floor(pos / PIECE), from = pos - idx * PIECE;
        if (from + len <= bufs[idx].length) return bufs[idx].subarray(from, from + len);
        const out = new Uint8Array(len);
        for (let written = 0, p = pos; written < len;) {
          const i = Math.floor(p / PIECE), off = p - i * PIECE;
          const take = Math.min(len - written, bufs[i].length - off);
          out.set(bufs[i].subarray(off, off + take), written);
          written += take; p += take;
        }
        return out;
      };
      await unpackSqliteIntoStore(store, readAt, size, version);
      return;
    }

    // Resumable 8 MB byte-range download from /api/compact into temporary Cache Storage pieces.
    const cache = await openCache();
    const pieces = Math.ceil(size / PIECE);
    await writeCache(PENDING, { version, size, piece: PIECE, pieces });
    let have = 0;
    const missing = [];
    for (let k = 0; k < pieces; k++) {
      if (await cache.match(pieceKey(version, k))) have += Math.min(PIECE, size - k * PIECE);
      else missing.push(k);
    }
    tell({ state: "running", have, size });
    for (const k of missing) {
      const from = k * PIECE, to = Math.min(size, from + PIECE) - 1;
      const r = await fetch("/api/compact", { headers: { Range: `bytes=${from}-${to}` }, cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (r.headers.get("X-Version") !== version) throw new Error("changed");
      const blob = await r.blob();
      if (blob.size !== to - from + 1) throw new Error("the server sent the wrong part of the library");
      await cache.put(pieceKey(version, k), new Response(blob));
      have += blob.size;
      tell({ state: "running", have, size });
    }
    const saved = await Promise.all(Array.from({ length: pieces },
      async (_, k) => (await cache.match(pieceKey(version, k)))?.blob()));
    if (saved.some((b) => !b)) throw new Error("a downloaded piece is missing");
    const readAt = async (pos, len) => {
      if (pos < 0 || len < 0 || pos + len > size) throw new Error("read out of bounds");
      const idx = Math.floor(pos / PIECE), from = pos - idx * PIECE;
      if (from + len <= saved[idx].size) return new Uint8Array(await saved[idx].slice(from, from + len).arrayBuffer());
      const out = new Uint8Array(len);
      for (let written = 0, p = pos; written < len;) {
        const i = Math.floor(p / PIECE), off = p - i * PIECE;
        const take = Math.min(len - written, saved[i].size - off);
        out.set(new Uint8Array(await saved[i].slice(off, off + take).arrayBuffer()), written);
        written += take; p += take;
      }
      return out;
    };
    await unpackSqliteIntoStore(store, readAt, size, version);
  }

  // Parse the length-prefixed binary stream from POST /api/compact/items.
  function parseItemsBuffer(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const blobs = [], chunks = [];
    let p = 0;
    while (p < bytes.length) {
      if (p + 4 > bytes.length) throw new Error("truncated items header length");
      const hlen = view.getUint32(p); p += 4;
      if (p + hlen > bytes.length) throw new Error("truncated items header");
      const hdr = JSON.parse(utf8.decode(bytes.subarray(p, p + hlen))); p += hlen;
      if (!Array.isArray(hdr)) throw new Error("malformed item header");
      if (p + 4 > bytes.length) throw new Error("truncated item data length");
      const dlen = view.getUint32(p); p += 4;
      if (p + dlen > bytes.length) throw new Error("truncated item data");
      const data = bytes.slice(p, p + dlen); p += dlen;
      if (hdr[0] === "b" && hdr.length === 3) blobs.push({ key: hdr[1], hash: hdr[2], data });
      else if (hdr[0] === "c" && hdr.length === 5) chunks.push({ kind: hdr[1], text: hdr[2], div_end: hdr[3], hash: hdr[4], rows: data });
      else throw new Error("unknown item record");
    }
    return { blobs, chunks };
  }

  // Incremental update: diff /api/compact/manifest against IndexedDB manifest, fetch only
  // changed blobs/chunks in ~4 MB batches, and commit atomically. Returns false if a full
  // download should be used instead.
  async function incrementalUpdate(store, localManifest) {
    const mr = await fetch("/api/compact/manifest", { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!mr.ok) return false;
    const srv = await mr.json();
    const curBlobs = localManifest.blobs ?? {};
    const curChunks = localManifest.chunks ?? {};

    const srvBlobKeys = new Set();
    const needBlobs = [];
    let deltaBytes = 0;
    for (const [k, h, sz] of srv.blobs) {
      srvBlobKeys.add(k);
      if (curBlobs[k] !== h) { needBlobs.push([k, sz]); deltaBytes += sz; }
    }
    const delBlobs = Object.keys(curBlobs).filter((k) => !srvBlobKeys.has(k));

    const srvChunkKeys = new Set();
    const needChunks = [];
    for (const [kind, text, divEnd, h, sz] of srv.chunks) {
      const ck = `${kind}\u0000${text}\u0000${divEnd}`;
      srvChunkKeys.add(ck);
      if (curChunks[ck] !== h) { needChunks.push([kind, text, divEnd, sz]); deltaBytes += sz; }
    }
    const delChunks = [];
    for (const ck of Object.keys(curChunks)) {
      if (!srvChunkKeys.has(ck)) {
        const [kind, text, divEnd] = ck.split("\u0000");
        delChunks.push([kind, text, Number(divEnd)]);
      }
    }

    if (deltaBytes > srv.size * FULL_THRESHOLD) return false;

    const newBlobs = [], newChunks = [];
    if (deltaBytes > 0) {
      // Group requests into ~4 MB batches.
      const batches = [];
      let cur = { blobs: [], chunks: [], bytes: 0 };
      const pushBatch = () => { if (cur.blobs.length || cur.chunks.length) batches.push(cur); cur = { blobs: [], chunks: [], bytes: 0 }; };
      for (const [k, sz] of needBlobs) {
        if (cur.bytes && cur.bytes + sz > BATCH_BYTES) pushBatch();
        cur.blobs.push(k); cur.bytes += sz;
      }
      for (const [kind, text, divEnd, sz] of needChunks) {
        if (cur.bytes && cur.bytes + sz > BATCH_BYTES) pushBatch();
        cur.chunks.push([kind, text, divEnd]); cur.bytes += sz;
      }
      pushBatch();

      let have = 0;
      tell({ state: "running", have: 0, size: deltaBytes });
      for (const batch of batches) {
        const r = await fetch("/api/compact/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: srv.version, blobs: batch.blobs, chunks: batch.chunks }),
          cache: "no-store",
        });
        if (r.status === 409) throw new Error("changed");
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const reader = r.body.getReader();
        const parts = [];
        let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value);
          got += value.length;
          tell({ state: "running", have: Math.min(deltaBytes, have + got), size: deltaBytes });
        }
        const joined = new Uint8Array(got);
        let at = 0;
        for (const p of parts) { joined.set(p, at); at += p.length; }
        const parsed = parseItemsBuffer(joined);
        if (parsed.blobs.length !== batch.blobs.length || parsed.chunks.length !== batch.chunks.length) {
          throw new Error("incomplete items batch");
        }
        for (const b of parsed.blobs) newBlobs.push({ key: b.key, data: b.data });
        for (const c of parsed.chunks) newChunks.push({ kind: c.kind, text: c.text, div_end: c.div_end, rows: c.rows });
        have += batch.bytes;
        tell({ state: "running", have: Math.min(deltaBytes, have), size: deltaBytes });
      }
      const expectedBlobs = new Map(srv.blobs.map(([k, h]) => [k, h]));
      const expectedChunks = new Map(srv.chunks.map(([kind, text, divEnd, h]) => [`${kind}\u0000${text}\u0000${divEnd}`, h]));
      if (newBlobs.length !== needBlobs.length || newChunks.length !== needChunks.length
          || newBlobs.some((b) => !expectedBlobs.has(b.key))
          || newChunks.some((c) => !expectedChunks.has(`${c.kind}\u0000${c.text}\u0000${c.div_end}`))) {
        throw new Error("mismatched incremental update items");
      }
    }

    const nextManifest = {
      blobs: Object.fromEntries(srv.blobs.map(([k, h]) => [k, h])),
      chunks: Object.fromEntries(srv.chunks.map(([kind, text, divEnd, h]) => [`${kind}\u0000${text}\u0000${divEnd}`, h])),
    };
    const state = { version: srv.version, size: srv.size, store: "idb", done: true };
    await store.commitUpdate({ blobs: newBlobs, chunks: newChunks, delBlobs, delChunks, manifest: nextManifest, state });
    await writeCache(META, state);
    await purgePieces();
    notify();
    return state;
  }

  // Bring the library on this device up to the server's (or, out of reach, to the app's own
  // copy, if there's none yet). One page at a time (a lock).
  let running = null;
  function check() {
    if (!enabled()) return Promise.resolve();
    running ??= (async () => {
      let store = null;
      const work = async () => {
        store = await openStore();
        let state = await store.getMeta("state");
        tell(state?.done ? { state: "ready", size: state.size } : { state: "checking" });
        const [server, app] = await Promise.all([serverVersion(), bundled()]);

        // The app's bundled copy first, where there's nothing in IndexedDB yet.
        if (!state?.done && app) {
          await fullInstall(store, app, "app");
          state = await store.getMeta("state");
          tell({ state: "ready", size: state.size });
        }
        if (server) {
          await refreshSizes();
          notify();
        }
        if (!server || state?.version === server.version) {
          tell(state?.done ? { state: "ready", size: state.size } : { state: "none" });
          return;
        }

        // If the app's bundled copy already matches the server's version, install from app.
        if (app && app.version === server.version) {
          await fullInstall(store, app, "app");
          state = await store.getMeta("state");
          tell({ state: "ready", size: state.size });
          return;
        }

        // Update from server: incremental if we already have a complete IndexedDB store.
        let want = { ...server };
        for (let tries = 0; ; tries++) {
          try {
            const localManifest = state?.done ? await store.getMeta("manifest") : null;
            if (localManifest) {
              const updated = await incrementalUpdate(store, localManifest);
              if (updated) {
                state = updated;
                break;
              }
            }
            await fullInstall(store, want, "server");
            state = await store.getMeta("state");
            break;
          } catch (err) {
            if (err.message === "changed" && tries < 2) {
              const now = await serverVersion();
              if (now) { want = now; continue; }
            }
            throw err;
          }
        }
        tell({ state: "ready", size: state.size });
      };
      try {
        await (navigator.locks ? navigator.locks.request("local-library", work) : work());
      } catch (err) {
        const s = store ? await store.getMeta("state").catch(() => null) : null;
        tell(s?.done ? { state: "ready", size: s.size } : { state: "failed", error: String(err.message ?? err) });
      } finally {
        store?.close();
        running = null;
      }
    })();
    return running;
  }

  function start() {
    setEnabled(true);
    return check();
  }

  async function remove() {
    if (inApp) return;
    setEnabled(false);
    try {
      const store = await openStore();
      await store.clearAll();
      store.close();
    } catch {}
    await caches.delete(CACHE);
    notify();
    if (window.LocalStore) await window.LocalStore.drop().catch(() => {});
    tell({ state: "none" });
  }

  const ready = async () => {
    try {
      const meta = await readCache(META);
      return !!meta?.done;
    } catch { return false; }
  };

  return { check, start, remove, ready, enabled, inApp, status: () => status, onChange: (f) => listeners.add(f) };
})();
