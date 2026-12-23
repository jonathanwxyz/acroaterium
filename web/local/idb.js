// IndexedDB store for the compact library (v2) kept on the device:
//   meta    keyPath "key"                        ("state", "manifest")
//   blobs   keyPath "key"                        {key, data: Uint8Array}
//   chunks  keyPath ["kind", "text", "div_end"]  {kind, text, div_end, rows: Uint8Array}
//
// Shared by web/sw.js (reads via IdbBackend) and web/local/manager.js (full unpack on first
// install, and atomic incremental delta updates from /api/compact/manifest + /api/compact/items).
(function (root) {
  const DB_NAME = "acroaterium-local";
  const DB_VERSION = 1;

  function req(r) {
    return new Promise((ok, fail) => {
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  }

  function txDone(tx) {
    return new Promise((ok, fail) => {
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error ?? new Error("IndexedDB transaction failed"));
      tx.onabort = () => fail(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
  }

  class LocalStore {
    constructor(db) {
      this.db = db;
      this.closed = false;
      db.onversionchange = () => { this.close(); };
    }

    static open() {
      return new Promise((ok, fail) => {
        const r = indexedDB.open(DB_NAME, DB_VERSION);
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
          if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "key" });
          if (!db.objectStoreNames.contains("chunks")) db.createObjectStore("chunks", { keyPath: ["kind", "text", "div_end"] });
        };
        r.onsuccess = () => ok(new LocalStore(r.result));
        r.onerror = () => fail(r.error);
      });
    }

    close() {
      if (!this.closed) {
        this.closed = true;
        this.db.close();
      }
    }

    async getMeta(key = "state") {
      const tx = this.db.transaction("meta", "readonly");
      const rec = await req(tx.objectStore("meta").get(key));
      return rec ?? null;
    }

    async getBlob(key) {
      const tx = this.db.transaction("blobs", "readonly");
      const rec = await req(tx.objectStore("blobs").get(key));
      return rec ? rec.data : null;
    }

    // First chunk with matching (kind, text) and div_end >= div.
    async seekChunk(kind, text, div) {
      const tx = this.db.transaction("chunks", "readonly");
      const range = IDBKeyRange.bound([kind, text, div], [kind, text, Number.MAX_SAFE_INTEGER]);
      const cursor = await req(tx.objectStore("chunks").openCursor(range));
      return cursor ? { divEnd: cursor.value.div_end, rows: cursor.value.rows } : null;
    }

    async hasChunk(kind, text) {
      const tx = this.db.transaction("chunks", "readonly");
      const range = IDBKeyRange.bound([kind, text, -Number.MAX_SAFE_INTEGER], [kind, text, Number.MAX_SAFE_INTEGER]);
      const cursor = await req(tx.objectStore("chunks").openKeyCursor(range));
      return !!cursor;
    }

    // Write a batch of blobs and/or chunks (used during streaming initial unpack).
    async putItems(blobs, chunks) {
      const stores = [];
      if (blobs.length) stores.push("blobs");
      if (chunks.length) stores.push("chunks");
      if (!stores.length) return;
      const tx = this.db.transaction(stores, "readwrite");
      if (blobs.length) {
        const bs = tx.objectStore("blobs");
        for (const item of blobs) bs.put(item);
      }
      if (chunks.length) {
        const cs = tx.objectStore("chunks");
        for (const item of chunks) cs.put(item);
      }
      await txDone(tx);
    }

    // Atomically apply puts, deletions, manifest, and state in one transaction.
    async commitUpdate({ blobs = [], chunks = [], delBlobs = [], delChunks = [], manifest, state }) {
      const tx = this.db.transaction(["meta", "blobs", "chunks"], "readwrite");
      const ms = tx.objectStore("meta");
      const bs = tx.objectStore("blobs");
      const cs = tx.objectStore("chunks");
      for (const k of delBlobs) bs.delete(k);
      for (const k of delChunks) cs.delete(k);
      for (const item of blobs) bs.put(item);
      for (const item of chunks) cs.put(item);
      if (manifest) ms.put({ key: "manifest", ...manifest });
      if (state) ms.put({ key: "state", ...state });
      await txDone(tx);
    }

    async clearAll() {
      const tx = this.db.transaction(["meta", "blobs", "chunks"], "readwrite");
      tx.objectStore("meta").clear();
      tx.objectStore("blobs").clear();
      tx.objectStore("chunks").clear();
      await txDone(tx);
    }

    static drop() {
      return new Promise((ok, fail) => {
        const r = indexedDB.deleteDatabase(DB_NAME);
        r.onsuccess = () => ok();
        r.onerror = () => fail(r.error);
        r.onblocked = () => ok();  // (clearAll already emptied it; DB drops once handles close)
      });
    }
  }

  root.LocalStore = LocalStore;
  if (typeof module !== "undefined") module.exports = { LocalStore };
})(typeof self !== "undefined" ? self : globalThis);
