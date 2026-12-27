// The words' pictures kept on this device: all of them (/api/pictures), with whose they are,
// a batch at a time into a cache of their own ("pictures"), which a new version leaves alone.
// sw.js answers for the pictures from it, and app.js finds a word's own there when the server
// is out of reach. Apart from the library's texts and notes (local/manager.js): files, not in
// its database, and not among what "Download all" brings.
//
// Loaded by the library page (home.js), which shows and works the download.
window.pictureStore = (() => {
  const CACHE = "pictures", FLAG = "picturesKept";
  const RECORD = "/__local/pictures", INDEX = "/__local/pictures-index";  // (app.js reads the index)
  const BATCH_BYTES = 2 << 20, BATCH_FILES = 500;
  const listeners = new Set();
  let status = { state: "none", have: 0, size: 0 };  // state: none | queued | running | failed {error} | done
  const tell = (s) => { status = { ...status, ...s }; listeners.forEach((f) => f(status)); };
  const asked = () => { try { return localStorage.getItem(FLAG) === "1"; } catch { return false; } };
  const ask = (on) => { try { on ? localStorage.setItem(FLAG, "1") : localStorage.removeItem(FLAG); } catch {} };
  // {version, size, files: {file: hash}, done}: what's kept
  const record = async () => (await caches.match(RECORD, { cacheName: CACHE }))?.json() ?? null;
  const src = (file) => `/lemma-images/${file}`;

  async function ok(url, init) {
    const r = await fetch(url, { cache: "no-store", ...init });
    if (r.status === 409) throw new Error("changed");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r;
  }

  // The size of them all, before they're downloaded (0: not known, or the library has none).
  async function info() {
    if (!status.size) {
      try { tell({ size: (await (await ok("/api/pictures/info", { signal: AbortSignal.timeout(8000) })).json()).size }); } catch {}
    }
    return status.size;
  }

  // Bring what's kept up to the server's; one cut short goes on where it stopped.
  async function bring(signal) {
    let kept = await record();
    if (kept?.done) {
      tell({ state: "done", have: kept.size, size: kept.size });
      const now = await (await ok("/api/pictures/info", { signal })).json();
      if (now.version === kept.version) return;
    }
    const index = await (await ok("/api/pictures", { signal })).json();
    const cache = await caches.open(CACHE);
    const files = { ...kept?.files };
    const missing = index.files.map((f, i) => [i, ...f]).filter(([, file, , hash]) => files[file] !== hash);
    let have = index.size - missing.reduce((n, [, , size]) => n + size, 0);
    // (An update of what's kept is quiet: they can be seen meanwhile.)
    if (!kept?.done) tell({ state: "running", have, size: index.size });
    while (missing.length) {
      const batch = [];
      for (let bytes = 0; missing.length && batch.length < BATCH_FILES && (!batch.length || bytes + missing[0][2] <= BATCH_BYTES);) {
        bytes += missing[0][2];
        batch.push(missing.shift());
      }
      const r = await ok("/api/pictures/items", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal,
        body: JSON.stringify({ version: index.version, files: batch.map(([i]) => i) }),
      });
      const data = await r.arrayBuffer();
      if (data.byteLength !== batch.reduce((n, [, , size]) => n + size, 0)) throw new Error("the server sent the wrong pictures");
      let at = 0;
      await Promise.all(batch.map(([, file, size, hash]) => {
        const bytes = data.slice(at, at += size);
        files[file] = hash;
        return cache.put(src(file), new Response(bytes, { headers: { "Content-Type": "image/webp" } }));
      }));
      signal.throwIfAborted();
      have += data.byteLength;
      if (!kept?.done) await cache.put(RECORD, Response.json({ version: index.version, size: index.size, files, done: false }));
      if (!kept?.done) tell({ have });
    }
    const wanted = new Set(index.files.map(([file]) => file));
    for (const file of Object.keys(files)) {
      if (!wanted.has(file)) { await cache.delete(src(file)); delete files[file]; }
    }
    await cache.put(INDEX, Response.json({ files: index.files.map(([file]) => file), lemmas: index.lemmas, words: index.words, sources: index.sources }));
    await cache.put(RECORD, Response.json({ version: index.version, size: index.size, files, done: true }));
    tell({ state: "done", have: index.size, size: index.size });
  }

  // One page at a time (a lock).
  let running = null, controller = null;
  function check() {
    if (!asked()) return Promise.resolve();
    running ??= (async () => {
      controller = new AbortController();
      const { signal } = controller;
      if (status.state !== "done") tell({ state: "queued" });
      const work = async () => {
        for (let tries = 0; ; tries++) {
          try { return await bring(signal); } catch (err) {
            if (err.message !== "changed" || tries === 2) throw err;
          }
        }
      };
      try {
        await (navigator.locks ? navigator.locks.request("pictures", { signal }, work) : work());
      } catch (err) {
        // (an update that failed can wait for the next visit)
        if (!signal.aborted && status.state !== "done") tell({ state: "failed", error: String(err.message ?? err) });
      } finally {
        running = controller = null;
      }
    })();
    return running;
  }
  function start() {
    navigator.storage?.persist?.().catch(() => {});
    ask(true);
    return check();
  }
  async function remove() {
    ask(false);
    controller?.abort();
    await running;
    await caches.delete(CACHE);
    tell({ state: "none", have: 0 });
  }
  return { info, check, start, remove, asked, status: () => status, onChange: (f) => listeners.add(f) };
})();
