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
// Which parts of it are kept is the reader's choice (PARTS): all of them come as the one
// file or a part at a time, by the manifest and its items, a batch at a time.
//
// Cache Storage "local-library" keeps only tiny metadata (/__local/meta for offline.js,
// /__local/sizes for recording sizes) plus temporary 8 MB pieces during a resumable
// first-time download (deleted once unpacked into IndexedDB).
//
// Loaded by the library page only where it's in use (home.js).
window.localLibrary = (() => {
  const CACHE = "local-library", PIECE = 8 << 20, FLAG = "localLibrary", CHOICE = "localLibraryChoice";
  const OLD_CHOICE = "localLibraryParts";  // (from before the Suda was a part of its own)
  const META = "/__local/meta", PENDING = "/__local/pending", SIZES = "/__local/sizes";
  const pieceKey = (version, k) => `/__local/${version}/${k}`;
  const BATCH_BYTES = 4 << 20;  // max bytes requested per /api/compact/items batch
  const BATCH_ITEMS = 2000;     // (and items: the server takes 2048)
  const FULL_THRESHOLD = 0.65;  // fall back to full download if delta exceeds 65% of DB
  const inApp = !!window.nativeApp;
  const listeners = new Set();
  const utf8 = new TextDecoder();
  // {state: none | checking | running {have, size, part} | ready | failed {error},
  //  held: the parts kept whole on this device and their bytes, {parts, size}, or null}
  let status = { state: "none", held: null };
  let held = null;
  const tell = (s) => { status = { ...s, held }; listeners.forEach((f) => f(status)); };

  // The parts the library can be kept in. The texts always (the rest are read with them).
  const PARTS = ["texts", "translations", "words", "suda", "scholia", "grammar"];
  // A choice of parts made good: the texts always, the definitions with the Suda (read on their cards).
  const madeGood = (parts) => PARTS.filter((p) => p === "texts" || parts.includes(p) || (p === "words" && parts.includes("suda")));
  // The parts an item is for: kept only where all of them are. (The Suda is read on the word
  // cards: no use without them. A paraphrase's words' parsing, none without the paraphrase.)
  function blobParts(key) {
    if (key.startsWith("S:") || key === "suda_keys") return ["suda", "words"];
    if (key.startsWith("G:")) return ["grammar"];
    if (/^[LXD]:/.test(key) || key === "lemma_aliases" || key === "lemma_defs_diff") return ["words"];
    return ["texts"];
  }
  function chunkParts(kind) {
    if (kind === "notes") return ["scholia"];
    if (kind.startsWith("pw:")) return ["translations", "words"];
    if (kind.startsWith("tr:") || kind === "translation_passages" || kind === "paraphrase_links") return ["translations"];
    if (kind === "words" || kind === "treebank" || kind === "auto_words") return ["words"];
    return ["texts"];
  }
  const kept = (needs, parts) => needs.every((p) => parts.includes(p));
  // Bytes by the parts they're for, {"texts": n, "scholia+words": n, …}, and those of a choice of parts.
  const addSize = (sizes, needs, n) => { const k = needs.join("+"); sizes[k] = (sizes[k] ?? 0) + n; };
  const sizeOf = (parts, sizes) => Object.entries(sizes).reduce((n, [k, b]) => n + (kept(k.split("+"), parts) ? b : 0), 0);
  function manifestSizes(manifest) {
    const sizes = {};
    for (const [k, , sz] of manifest.blobs) addSize(sizes, blobParts(k), sz);
    for (const [kind, , , , sz] of manifest.chunks) addSize(sizes, chunkParts(kind), sz);
    return sizes;
  }
  const chunkKey = (kind, text, divEnd) => `${kind}\u0000${text}\u0000${divEnd}`;
  const splitKey = (ck) => { const [kind, text, divEnd] = ck.split("\u0000"); return [kind, text, Number(divEnd)]; };

  // The Suda came with the scholia, where the definitions were kept too, before it was a part
  // of its own: whoever had them has it.
  const withSuda = (parts) => PARTS.filter((p) => parts.includes(p)
    || (p === "suda" && parts.includes("scholia") && parts.includes("words")));
  const OLD_SIZE = "scholia+words";  // the Suda's size, as it was kept then
  async function modernised(store, state) {
    if (!state?.done || !state.sizes || !Object.hasOwn(state.sizes, OLD_SIZE)) return state;
    const { [OLD_SIZE]: suda, ...sizes } = state.sizes, { key, ...rest } = state;
    const next = { ...rest, parts: withSuda(state.parts ?? PARTS), sizes: { ...sizes, [blobParts("suda_keys").join("+")]: suda } };
    await store.commitUpdate({ state: next });
    await writeCache(META, next);
    notify();
    return next;
  }

  // The parts asked for (all, where none were chosen; the app comes with them all).
  function chosen() {
    if (inApp) return PARTS;
    try {
      const parts = JSON.parse(localStorage.getItem(CHOICE));
      if (Array.isArray(parts)) return madeGood(parts);
      const old = JSON.parse(localStorage.getItem(OLD_CHOICE));
      if (Array.isArray(old)) return madeGood(withSuda(old));
    } catch {}
    return PARTS;
  }
  function choose(parts) {
    try { localStorage.setItem(CHOICE, JSON.stringify(madeGood(parts))); } catch {}
  }
  // (a library kept before there was a choice has them all)
  const setHeld = (state) => { held = state?.done ? { parts: state.parts ?? PARTS, size: state.size } : null; };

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

  async function serverManifest() {
    const r = await fetch("/api/compact/manifest", { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  // The parts' sizes (sizeOf reads them): the server's, or out of reach, as last kept (null: not known).
  let sizesKnown = null;
  function sizes() {
    sizesKnown ??= serverManifest().then(manifestSizes).catch(async () => {
      sizesKnown = null;
      try { return (await readCache(META))?.sizes ?? null; } catch { return null; }
    });
    return sizesKnown;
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
    const partSizes = {};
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
      addSize(partSizes, blobParts(key), data.length);
      bBatch.push({ key, data: data.slice() });
      if (bBatch.length >= 150) await flush();
    }
    for await (const [, r] of file.scan(file.tables.chunks.root)) {
      const [kind, text, div_end, hash, rows] = r;
      manifestChunks[chunkKey(kind, text, div_end)] = hash;
      addSize(partSizes, chunkParts(kind), rows.length);
      cBatch.push({ kind, text, div_end, rows: rows.slice() });
      if (cBatch.length >= 150) await flush();
    }
    await flush();
    const state = { version, size: sizeOf(PARTS, partSizes), sizes: partSizes, parts: PARTS, store: "idb", done: true };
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

  // Let go of the parts kept no longer (no server needed).
  async function prune(store, state, parts) {
    const manifest = await store.getMeta("manifest");
    if (!manifest) return state;
    const delBlobs = Object.keys(manifest.blobs).filter((k) => !kept(blobParts(k), parts));
    const delChunks = Object.keys(manifest.chunks).filter((ck) => !kept(chunkParts(splitKey(ck)[0]), parts));
    for (const k of delBlobs) delete manifest.blobs[k];
    for (const ck of delChunks) delete manifest.chunks[ck];
    const known = state.sizes ?? await sizes();  // (not in a library kept before there was a choice)
    const left = (state.parts ?? PARTS).filter((p) => parts.includes(p));
    const { key, ...rest } = state;
    const next = { ...rest, parts: left, ...(known ? { sizes: known, size: sizeOf(left, known) } : {}) };
    await store.commitUpdate({ delBlobs, delChunks: delChunks.map(splitKey), manifest, state: next });
    await writeCache(META, next);
    notify();
    return next;
  }

  // Incremental update: diff /api/compact/manifest (the parts asked for) against the IndexedDB
  // manifest, and fetch only the new or changed blobs/chunks in ~4 MB batches. Onto a whole
  // library, they're committed together at the end; into an empty store (staged: read by
  // nothing until it's done), or adding a part to a library of the same version, each batch as
  // it comes, so one cut short goes on where it stopped (part: the one being added, if any). Returns null if a full download should be used instead.
  async function incrementalUpdate(store, localManifest, parts, state, part, signal) {
    const srv = await serverManifest();
    const staged = !state?.done || state.version === srv.version;
    const progress = (have) => tell({ state: "running", part, have, size: deltaBytes });
    const cur = { blobs: { ...localManifest?.blobs }, chunks: { ...localManifest?.chunks } };
    const next = { blobs: {}, chunks: {} };
    const items = [];  // [the store, its key, request, bytes]
    let deltaBytes = 0;
    for (const [k, h, sz] of srv.blobs) {
      if (!kept(blobParts(k), parts)) continue;
      next.blobs[k] = h;
      if (cur.blobs[k] !== h) { items.push(["blobs", k, sz]); deltaBytes += sz; }
    }
    for (const [kind, text, divEnd, h, sz] of srv.chunks) {
      if (!kept(chunkParts(kind), parts)) continue;
      const ck = chunkKey(kind, text, divEnd);
      next.chunks[ck] = h;
      if (cur.chunks[ck] !== h) { items.push(["chunks", ck, sz]); deltaBytes += sz; }
    }
    const delBlobs = Object.keys(cur.blobs).filter((k) => !Object.hasOwn(next.blobs, k));
    const delChunks = Object.keys(cur.chunks).filter((ck) => !Object.hasOwn(next.chunks, ck)).map(splitKey);

    // (the one file is only of use where every part is kept already)
    if (!staged && parts.length === PARTS.length && deltaBytes > srv.size * FULL_THRESHOLD) return null;

    const batches = [];
    for (const [where, k, sz] of items) {
      let b = batches.at(-1);
      if (!b || b.bytes + sz > BATCH_BYTES || b.count >= BATCH_ITEMS) {
        b = { blobs: [], chunks: [], bytes: 0, count: 0 };
        batches.push(b);
      }
      b[where].push(where === "blobs" ? k : splitKey(k));
      b.bytes += sz;
      b.count++;
    }

    const newBlobs = [], newChunks = [];
    let have = 0;
    if (batches.length) progress(0);
    for (const batch of batches) {
      const r = await fetch("/api/compact/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: srv.version, blobs: batch.blobs, chunks: batch.chunks }),
        cache: "no-store",
        signal,
      });
      if (r.status === 409) throw new Error("changed");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const reader = r.body.getReader();
      const received = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received.push(value);
        got += value.length;
        progress(Math.min(deltaBytes, have + got));
      }
      const joined = new Uint8Array(got);
      let at = 0;
      for (const p of received) { joined.set(p, at); at += p.length; }
      const parsed = parseItemsBuffer(joined);
      if (parsed.blobs.length !== batch.blobs.length || parsed.chunks.length !== batch.chunks.length
          || parsed.blobs.some((b) => next.blobs[b.key] !== b.hash)
          || parsed.chunks.some((c) => next.chunks[chunkKey(c.kind, c.text, c.div_end)] !== c.hash)) {
        throw new Error("mismatched library items");
      }
      const blobs = parsed.blobs.map(({ key, data }) => ({ key, data }));
      const chunks = parsed.chunks.map(({ kind, text, div_end, rows }) => ({ kind, text, div_end, rows }));
      if (staged) {
        for (const b of parsed.blobs) cur.blobs[b.key] = b.hash;
        for (const c of parsed.chunks) cur.chunks[chunkKey(c.kind, c.text, c.div_end)] = c.hash;
        await store.commitUpdate({ blobs, chunks, manifest: cur });
      } else {
        newBlobs.push(...blobs);
        newChunks.push(...chunks);
      }
      have += batch.bytes;
      progress(have);
    }

    const partSizes = manifestSizes(srv);
    const done = { version: srv.version, size: sizeOf(parts, partSizes), sizes: partSizes, parts, store: "idb", done: true };
    await store.commitUpdate({ blobs: newBlobs, chunks: newChunks, delBlobs, delChunks, manifest: next, state: done });
    await writeCache(META, done);
    await purgePieces();
    notify();
    return done;
  }

  // Bring the library on this device up to the server's (or, out of reach, to the app's own
  // copy, if there's none yet). One page at a time (a lock).
  // The parts are fetched one after another, the choice looked at again before each: one
  // chosen meanwhile waits its turn, one let go of is stopped.
  let running = null;
  let adding = null;  // {part, controller}: the part being fetched
  function check() {
    if (!enabled()) return Promise.resolve();
    running ??= (async () => {
      let store = null;
      const work = async () => {
        store = await openStore();
        let state = await modernised(store, await store.getMeta("state"));
        const install = async (what, source) => {
          await fullInstall(store, what, source);
          state = await store.getMeta("state");
          setHeld(state);
        };
        // Whether what's kept is what was asked for, no part of it missing.
        const complete = () => !!state?.done && kept(chosen(), state.parts ?? PARTS);
        const letGo = async () => {
          if (state?.done && !kept(state.parts ?? PARTS, chosen())) state = await prune(store, state, chosen());
          setHeld(state);
        };
        await letGo();
        tell({ state: complete() ? "ready" : "checking" });
        const [server, app] = await Promise.all([serverVersion(), bundled()]);

        // The app's bundled copy first, where there's nothing in IndexedDB yet.
        if (!state?.done && app) {
          await install(app, "app");
          tell({ state: "ready" });
        }
        if (server) {
          await refreshSizes();
          notify();
        }
        if (complete() && (!server || state.version === server.version)) return tell({ state: "ready" });
        if (!server) throw new Error("no connection");

        // If the app's bundled copy already matches the server's version, install from app.
        if (app && app.version === server.version) {
          await install(app, "app");
          return tell({ state: "ready" });
        }

        // First what's kept brought up to the server's version, then each part not yet had.
        let want = { ...server };
        for (let tries = 0; enabled();) {
          await letGo();
          const had = state?.done ? state.parts ?? PARTS : [];
          const stale = state?.done && state.version !== want.version;
          const part = stale ? null : chosen().find((p) => !had.includes(p));
          if (!stale && !part) break;
          const controller = new AbortController();
          adding = { part, controller };
          try {
            tell({ state: "running", part, have: 0, size: 0 });
            const updated = await incrementalUpdate(store, await store.getMeta("manifest"),
              PARTS.filter((p) => p === part || had.includes(p)), state, part, controller.signal);
            if (updated) {
              state = updated;
              want.version = state.version;
              setHeld(state);
            } else {
              await install(want, "server");
            }
          } catch (err) {
            if (controller.signal.aborted) {
              if (state?.done) state = await prune(store, state, had);  // (what had come of it)
              continue;
            }
            if (err.message === "changed" && tries++ < 2) {
              const now = await serverVersion();
              if (now) { want = now; continue; }
            }
            throw err;
          } finally {
            adding = null;
          }
        }
        tell({ state: "ready" });
      };
      try {
        await (navigator.locks ? navigator.locks.request("local-library", work) : work());
      } catch (err) {
        const s = store ? await store.getMeta("state").catch(() => null) : null;
        setHeld(s);
        // (an update that failed can wait for the next visit; a part asked for and not had can't go unsaid)
        tell(held && kept(chosen(), held.parts) ? { state: "ready" } : { state: "failed", error: String(err.message ?? err) });
      } finally {
        store?.close();
        running = null;
      }
    })();
    return running;
  }

  // Keep these parts (all, unless said), and no others.
  async function start(parts = PARTS) {
    choose(parts);
    setEnabled(true);
    if (adding?.part && !chosen().includes(adding.part)) adding.controller.abort();
    tell(status);
    if (running) await running;
    // (chosen too late for the check then ending)
    const now = chosen();
    if (status.state !== "failed" && held && kept(now, held.parts) && kept(held.parts, now)) return;
    return check();
  }

  async function remove() {
    if (inApp) return;
    setEnabled(false);
    try { localStorage.removeItem(CHOICE); localStorage.removeItem(OLD_CHOICE); } catch {}
    adding?.controller.abort();
    await running;
    try {
      const store = await openStore();
      await store.clearAll();
      store.close();
    } catch {}
    await caches.delete(CACHE);
    notify();
    if (window.LocalStore) await window.LocalStore.drop().catch(() => {});
    held = null;
    tell({ state: "none" });
  }

  const ready = async () => {
    try {
      const meta = await readCache(META);
      return !!meta?.done;
    } catch { return false; }
  };

  return { PARTS, sizes, sizeOf, chosen, check, start, remove, ready, enabled, inApp, status: () => status, onChange: (f) => listeners.add(f) };
})();
