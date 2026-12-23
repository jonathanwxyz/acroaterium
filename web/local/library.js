// The reader's API made on the device, from the compact library (data/library_compact.sqlite,
// written by scripts/compact_library.py, whose docstring gives the format; sqlite.js reads
// the file): what scripts/serve.py gives for /api/library, /api/text, /api/lexword,
// /api/notes, /api/words, /api/offline and the Iliad's older /api/book, /api/word and
// /api/scholia, made the same way (its functions are ported here one for one, and a check
// compares the two). What needs the server's own data stays with the server: bookmarks,
// plans, the lectionary, the recordings. The server says which recordings it has, and their
// sizes (/api/compact/sizes); they're given here (sizes: {file: bytes}).
(function (root) {
  const KEEP_BUCKETS = 48;  // bucket chunks kept decoded (a book is read a while, and its neighbours)
  const KEEP_BLOCKS = 128;  // lookup blocks (L:, S:, D:, X:) kept decoded
  const SUDA_SHOWN = 3;
  const utf8Enc = new TextEncoder();

  async function inflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
    return JSON.parse(await new Response(stream).text());
  }

  // 32-bit FNV-1a of UTF-8 bytes (matches compact_read.py's fnv1a_32 for L:<bucket>).
  function fnv1a32(s) {
    let h = 0x811c9dc5;
    for (const b of utf8Enc.encode(s)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    return h;
  }

  // Compare two strings by Unicode code point (matching Python's str order).
  function compareCodePoints(a, b) {
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      const ca = a.codePointAt(i), cb = b.codePointAt(j);
      if (ca !== cb) return ca - cb;
      i += ca > 0xffff ? 2 : 1;
      j += cb > 0xffff ? 2 : 1;
    }
    return a.length - b.length;
  }

  function undelta(arr) {
    const out = new Array(arr.length);
    let acc = 0;
    for (let i = 0; i < arr.length; i++) { acc += arr[i]; out[i] = acc; }
    return out;
  }

  function unsparse(pairs) {
    if (!pairs) return null;
    const m = new Map();
    let idx = 0;
    for (let i = 0; i < pairs.length; i++) { idx += pairs[i][0]; m.set(idx, pairs[i][1]); }
    return m;
  }

  function unsparseFlags(deltas) {
    if (!deltas) return null;
    const s = new Set();
    let idx = 0;
    for (let i = 0; i < deltas.length; i++) { idx += deltas[i]; s.add(idx); }
    return s;
  }

  // Backend reading directly from an SQLite file (used by Node verification).
  class SqliteBackend {
    constructor(file) {
      if (!file.tables.blobs) throw new Error("compact library is an older format");
      this.file = file;
    }

    async readBlob(key) {
      const f = this.file;
      const e = await f.find(f.tables.sqlite_autoindex_blobs_1.root, [key]);
      if (!e) return null;
      const row = await f.row(f.tables.blobs.root, e[e.length - 1]);
      return row[row.length - 1];  // (data is the last column: [key, hash, data])
    }

    async seekChunk(kind, text, div) {
      const f = this.file;
      const e = await f.seek(f.tables.sqlite_autoindex_chunks_1.root, [kind, text, div]);
      if (!e || e[0] !== kind || e[1] !== text) return null;
      const row = await f.row(f.tables.chunks.root, e[e.length - 1]);
      return { divEnd: e[2], rows: row[row.length - 1] };  // (rows is the last column)
    }

    async hasChunk(kind, text) {
      const f = this.file;
      const e = await f.seek(f.tables.sqlite_autoindex_chunks_1.root, [kind, text]);
      return !!e && e[0] === kind && e[1] === text;
    }
  }

  // Backend reading from IndexedDB (LocalStore in web/local/idb.js, used by web/sw.js).
  class IdbBackend {
    constructor(store) {
      this.store = store;
    }

    readBlob(key) { return this.store.getBlob(key); }
    seekChunk(kind, text, div) { return this.store.seekChunk(kind, text, div); }
    hasChunk(kind, text) { return this.store.hasChunk(kind, text); }
  }

  // The compact library (v2): metadata & block-compressed lookup tables in blobs, and
  // size-bucketed columnar chunks in chunks. Accepts either a backend ({readBlob, seekChunk,
  // hasChunk}) or a SqliteFile directly.
  class CompactLibrary {
    constructor(source) {
      this.backend = typeof source.readBlob === "function" ? source : new SqliteBackend(source);
      this.small = new Map();    // table name -> Promise of rows
      this.pinned = new Map();   // small whole blobs (meta, aliases, defs_diff, suda_keys) -> Promise
      this.blocks = new Map();   // LRU of block blobs (L:, S:, D:, X:) -> Promise
      this.buckets = new Map();  // LRU of chunk buckets ("kind/text/div_end") -> Promise
      this.present = new Map();  // "kind/text" -> whether the text has chunks of that kind
    }

    async _readBlob(key) {
      const bytes = await this.backend.readBlob(key);
      return bytes ? inflate(bytes) : null;
    }

    pinnedBlob(key) {
      let p = this.pinned.get(key);
      if (!p) {
        p = this._readBlob(key);
        p.catch(() => this.pinned.delete(key));
        this.pinned.set(key, p);
      }
      return p;
    }

    blockBlob(key) {
      let p = this.blocks.get(key);
      if (p) {
        this.blocks.delete(key);
      } else {
        p = this._readBlob(key);
        p.catch(() => this.blocks.delete(key));
      }
      this.blocks.set(key, p);
      if (this.blocks.size > KEEP_BLOCKS) this.blocks.delete(this.blocks.keys().next().value);
      return p;
    }

    async meta() {
      const m = await this.pinnedBlob("meta");
      if (!m || m.format !== 2) throw new Error("unsupported compact library format");
      return m;
    }

    table(name) {
      if (!this.small.has(name)) {
        const p = (async () => {
          const raw = await this.pinnedBlob(`t:${name}`);
          if (!raw) return [];
          if (name === "recordings") {
            const [files, credits, rows] = raw;
            return rows.map(([text, div, fi, ci]) => ({
              text, div, file: files[fi], credit: ci == null ? null : credits[ci],
            }));
          }
          const [cols, rows] = raw;
          return rows.map((r) => {
            const o = {};
            for (let i = 0; i < cols.length; i++) o[cols[i]] = r[i];
            return o;
          });
        })();
        p.catch(() => this.small.delete(name));
        this.small.set(name, p);
      }
      return this.small.get(name);
    }

    async dict(kind, id) {
      const bsize = (await this.meta()).block.dicts;
      const blk = await this.blockBlob(`D:${kind}:${Math.floor(id / bsize)}`);
      return blk ? blk[id % bsize] : null;
    }

    async lexicon(strongs) {
      if (strongs == null) return null;
      const bsize = (await this.meta()).block.lexicon;
      const blk = await this.blockBlob(`X:${Math.floor(strongs / bsize)}`);
      const v = blk?.[String(strongs)];
      return v ? { strongs, lemma: v[0], gloss: v[1], definition: v[2] } : null;
    }

    async _lemmaByCanonical(name) {
      const buckets = (await this.meta()).block.lemmas;
      const blk = await this.blockBlob(`L:${fnv1a32(name) % buckets}`);
      if (!blk) return null;
      let lo = 0, hi = blk.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const c = compareCodePoints(blk[mid][0], name);
        if (c === 0) {
          const r = blk[mid], flags = r[3];
          const notes = r.length > 4 || (flags & 6) ? {
            homer: r.length > 4 ? r[4] : null,
            bible: r.length > 4 ? r[5] : null,
            homer_n: r.length > 4 ? r[6] : 0,
            bible_n: r.length > 4 ? r[7] : 0,
            ours: (flags >> 1) & 1,
            epic: (flags >> 2) & 1,
          } : null;
          return { lemma: r[0], n: r[1], definition: r[2], inForms: !!(flags & 1), notes };
        }
        if (c < 0) lo = mid + 1; else hi = mid - 1;
      }
      return null;
    }

    async lemma(form) {
      if (form == null) return null;
      const aliases = (await this.pinnedBlob("lemma_aliases")) ?? {};
      if (Object.hasOwn(aliases, form)) return this._lemmaByCanonical(aliases[form]);
      const rec = await this._lemmaByCanonical(form);
      return rec && rec.inForms ? rec : null;
    }

    async lemmaDef(lemma) {
      if (lemma == null) return null;
      const diff = (await this.pinnedBlob("lemma_defs_diff")) ?? {};
      if (Object.hasOwn(diff, lemma)) return diff[lemma];
      return (await this.lemma(lemma))?.definition ?? null;
    }

    async sudaEntries(word, lemma) {
      const keys = await this.pinnedBlob("suda_keys");
      if (!keys) return [];
      const m = await this.meta();
      const bsize = m.block.suda, translators = m.suda_translators;
      const found = [], seen = new Set();
      for (const [k, form] of [[word && sudaKey(word), true], [lemma && sudaKey(lemma), false]]) {
        if (!k || !Object.hasOwn(keys, k)) continue;
        for (const idx of keys[k]) {
          if (seen.has(idx)) continue;
          seen.add(idx);
          const blk = await this.blockBlob(`S:${Math.floor(idx / bsize)}`);
          const [adler, headword, greek, english, ti] = blk[idx % bsize];
          found.push({
            adler, headword, greek, english: english ?? null,
            translator: ti == null ? null : translators[ti],
            ...(form ? { form: true } : {}),
          });
        }
      }
      return found.slice(0, SUDA_SHOWN);
    }

    // A book's raw columnar payload for a kind (null: none).
    async raw(kind, text, div) {
      const found = await this.backend.seekChunk(kind, text, div);
      if (!found) return null;
      const { divEnd, rows } = found;
      const key = `${kind}\u0000${text}\u0000${divEnd}`;
      let p = this.buckets.get(key);
      if (p) {
        this.buckets.delete(key);
      } else {
        p = inflate(rows);
        p.catch(() => this.buckets.delete(key));
      }
      this.buckets.set(key, p);
      if (this.buckets.size > KEEP_BUCKETS) this.buckets.delete(this.buckets.keys().next().value);
      const bucket = await p;
      return Object.hasOwn(bucket, String(div)) ? bucket[String(div)] : null;
    }

    // A book's rows of a kind, decoded into objects.
    async rows(kind, text, div) {
      if (kind === "translations") {
        const langs = (await this.meta()).text_langs[text] ?? [];
        const out = [];
        for (const lang of langs) out.push(...await this.rows(`tr:${lang}`, text, div));
        return out;
      }
      const p = await this.raw(kind, text, div);
      if (!p) return [];
      if (kind === "segments") {
        const [dseq, refs, contents, speakers, paras] = p;
        const seqs = undelta(dseq);
        return seqs.map((seq, i) => ({
          seq, ref: refs[i], content: contents[i],
          speaker: speakers ? speakers[i] : null,
          para: paras ? paras[i] : 0,
        }));
      }
      if (kind.startsWith("tr:")) {
        const lang = kind.slice(3);
        const [dseq, contents] = p;
        const seqs = undelta(dseq);
        return seqs.map((seq, i) => ({ seq, lang, content: contents[i] }));
      }
      if (kind === "translation_passages") {
        const [dsf, spans, langs, contents, wts] = p;
        const sfs = undelta(dsf);
        return sfs.map((sf, i) => ({
          seq_from: sf, seq_to: sf + spans[i], lang: langs[i], content: contents[i],
          word_to: wts ? wts[i] : null,
        }));
      }
      if (kind === "notes") {
        const out = [];
        for (const [source, dpf, spans, seqs, bodies] of p) {
          const pfs = undelta(dpf);
          for (let i = 0; i < pfs.length; i++) {
            const bp = bodies[i], isParts = Array.isArray(bp);
            out.push({
              pos_from: pfs[i], pos_to: pfs[i] + spans[i], source, seq: seqs[i],
              body: isParts ? null : bp, parts: isParts ? bp : null,
            });
          }
        }
        return out;
      }
      if (kind === "paraphrase_links") {
        const [dseq, wis, dpseq, pis, ovSp] = p;
        const seqs = undelta(dseq), ovs = unsparse(ovSp);
        const paraToks = new Map();
        for (const r of await this.rows("tr:paraphrase", text, div)) paraToks.set(r.seq, pySplit(r.content));
        return seqs.map((seq, i) => {
          const pseq = seq + dpseq[i], pi = pis[i];
          const pw = ovs?.has(i) ? ovs.get(i) : (paraToks.get(pseq)?.[pi] ?? "");
          return { seq, word_index: wis[i], para_seq: pseq, para_index: pi, para_word: pw };
        });
      }
      if (kind === "units") {
        const [dseq, pieces, ds, dse, de, cutSp, contSp] = p;
        const seqs = undelta(dseq), cuts = unsparseFlags(cutSp), conts = unsparse(contSp);
        let segMap = null;
        const out = [];
        let pe = 0;
        for (let i = 0; i < seqs.length; i++) {
          const s0 = pe + ds[i], s1 = s0 + dse[i], s2 = s1 + de[i];
          pe = s2;
          let content = conts?.has(i) ? conts.get(i) : null;
          if (content === null) {
            segMap ??= new Map((await this.rows("segments", text, div)).map((s) => [s.seq, s.content]));
            content = segMap.get(seqs[i]) ?? null;
          }
          out.push({
            seq: seqs[i], piece: pieces ? pieces[i] : 0, content,
            start: s0 / 100, speech_end: s1 / 100, end: s2 / 100,
            cut: cuts?.has(i) ? 1 : 0,
          });
        }
        return out;
      }
      throw new Error(`rows() not implemented for ${kind}`);
    }

    // One word's rows of a kind (by seq and word_index), resolved; a card looks up one word.
    async word(kind, text, div, seq, index) {
      const p = await this.raw(kind, text, div);
      if (!p) return [];
      const dseq = p[0], wis = p[1];
      const hits = [];
      let cur = 0;
      for (let i = 0; i < dseq.length; i++) {
        cur += dseq[i];
        if (cur === seq && wis[i] === index) hits.push(i);
      }
      if (!hits.length) return [];
      if (kind === "words") {
        const [, , strongs, mids, lids] = p;
        const out = [];
        for (const i of hits) {
          const [lemma, gloss] = await this.dict("words.lemma", lids[i]);
          out.push({
            seq, word_index: index, strongs: strongs[i],
            morph: await this.dict("words.morph", mids[i]),
            lemma, gloss,
          });
        }
        return out;
      }
      if (kind === "treebank") {
        const [, , partsSp, lids, pids, rids, hids, matches, formsSp] = p;
        const parts = unsparse(partsSp), forms = unsparse(formsSp);
        const mnames = (await this.meta()).match_names;
        let segWord = undefined;
        const out = [];
        for (const i of hits) {
          let form = forms?.has(i) ? forms.get(i) : null;
          if (form === null) {
            if (segWord === undefined) {
              const seg = await this.segment(text, div, seq);
              segWord = seg ? pySplit(seg.content)[index] ?? null : null;
            }
            form = segWord;
          }
          out.push({
            seq, word_index: index,
            part: parts?.get(i) ?? 0,
            lemma: await this.dict("treebank.lemma", lids[i]),
            postag: await this.dict("treebank.postag", pids[i]),
            relation: await this.dict("treebank.relation", rids[i]),
            head: await this.dict("treebank.head", hids[i]),
            form,
            match: matches ? mnames[matches[i]] : null,
          });
        }
        return out;
      }
      if (kind === "auto_words" || kind.startsWith("pw:")) {
        const [, , lids, mids, alsoIds, altsSp] = p;
        const alts = unsparse(altsSp);
        const out = [];
        for (const i of hits) {
          const [lem, hwRaw, defRaw] = await this.dict("auto.lemma", lids[i]);
          const hw = hwRaw === 0 ? lem : hwRaw;
          const defn = defRaw === 0 ? (await this.lemma(lem))?.definition ?? null : defRaw;
          const [pos, morph] = await this.dict("auto.morph", mids[i]);
          const aid = alsoIds ? alsoIds[i] : 0;
          const also = aid ? await this.dict("para.also", aid - 1) : null;
          out.push({
            seq, word_index: index, lemma: lem, headword: hw, definition: defn,
            pos, morph, also, alt: alts?.get(i) ?? null,
          });
        }
        return out;
      }
      if (kind === "paraphrase_links") {
        const [, , dpseq, pis, ovSp] = p;
        const ovs = unsparse(ovSp);
        const paraToks = new Map();
        for (const r of await this.rows("tr:paraphrase", text, div)) paraToks.set(r.seq, pySplit(r.content));
        return hits.map((i) => {
          const pseq = seq + dpseq[i], pi = pis[i];
          const pw = ovs?.has(i) ? ovs.get(i) : (paraToks.get(pseq)?.[pi] ?? "");
          return { seq, word_index: index, para_seq: pseq, para_index: pi, para_word: pw };
        });
      }
      throw new Error(`word() not implemented for ${kind}`);
    }

    async segment(text, div, seq) {
      const p = await this.raw("segments", text, div);
      if (!p) return null;
      const [dseq, refs, contents, speakers, paras] = p;
      let cur = 0;
      for (let i = 0; i < dseq.length; i++) {
        cur += dseq[i];
        if (cur === seq) {
          return {
            seq, ref: refs[i], content: contents[i],
            speaker: speakers ? speakers[i] : null,
            para: paras ? paras[i] : 0,
          };
        }
      }
      return null;
    }

    // Whether a text has chunks of a kind (any book).
    async has(kind, text) {
      const key = `${kind}\u0000${text}`;
      if (!this.present.has(key)) {
        this.present.set(key, await this.backend.hasChunk(kind, text));
      }
      return this.present.get(key);
    }
  }

  // ---- Python's ways, as serve.py relies on them ----
  // str.split(): on runs of whitespace (str.isspace's), none at either end.
  const PY_SPACE = new RegExp(`[${[0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680,
    0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f,
    0x205f, 0x3000].map((c) => `\\u${c.toString(16).padStart(4, "0")}`).join("")}]+`);
  const pySplit = (s) => s.split(PY_SPACE).filter((w) => w !== "");
  // urllib.parse.quote: all but letters, digits, "_.-~" and "/" percent-encoded.
  function pyQuote(s) {
    let out = "";
    for (const b of new TextEncoder().encode(s)) {
      const c = String.fromCharCode(b);
      out += /[A-Za-z0-9_.\-~/]/.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
    }
    return out;
  }
  const round2 = (x) => Number(x.toFixed(2));
  const truthy = (v) => v != null && v !== "" && v !== 0 && v !== false;
  const rstripDigits = (s) => s.replace(/[0-9]+$/, "");
  const bySeq = (k = "seq") => (a, b) => a[k] - b[k];
  // Punctuation and editorial brackets around a paraphrase word, dropped in glosses.
  const edgePunct = (s) => s.replace(/^[^\p{L}\p{N}_’']+|[^\p{L}\p{N}_’']+$/gu, "");
  // "μῆνιν] παρὰ τὸ μένω …": the lemma (the words commented on) and the note.
  const LEMMA = /^([^\]]{1,90})\]\s*([\s\S]*)$/;
  // A word's letters, without accents or breathings, lowercase: Δαυίδ and Δαυιδ alike.
  const letters = (w) => w.toLowerCase().normalize("NFD").replace(/[^\p{L}]/gu, "");

  // A word card's definition for the text it's read in, as the server's compose_definition
  // (scripts/serve.py): its main line from the source of that text's Greek, then the others,
  // always Classical, Biblical, Homeric, each where the lemma is read there and it adds a word.
  const NOTE_MIN = 3;
  const CONTENT_STOP = new Set("the with from into its his her their being thing things".split(" "));
  const contentWords = (s) => new Set(((s ?? "").toLowerCase().match(/[a-z]{3,}/g) ?? [])
    .filter((w) => !CONTENT_STOP.has(w)).map((w) => w.slice(0, 5)));
  const PERIOD_LABELS = { classical: "Classical", bible: "Biblical", homer: "Homeric" };
  // A word as the Suda's headwords are looked up (import_suda.py's suda_key): small letters,
  // grave as acute, σ for ς, only letters and their marks.
  function sudaKey(word) {
    const s = word.toLowerCase().normalize("NFD").replace(/\u0300/g, "\u0301");
    return [...s].filter((c) => /[\p{L}\p{M}]/u.test(c)).join("").replace(/ς/g, "σ").normalize("NFC");
  }

  function composeDefinition(token, period, classical, notes) {
    const homer = notes?.homer ?? null, bible = notes?.bible ?? null;
    const own = token.definition ?? null;
    let main, key;
    if (period === "homer") [main, key] = truthy(homer) ? [homer, "homer"] : [truthy(own) ? own : classical, "classical"];
    else if (period === "classical") [main, key] = [truthy(classical) ? classical : own, "classical"];
    else if (period === "bible") {
      [main, key] = token.strongs != null && truthy(own) ? [own, "bible"] : truthy(bible) ? [bible, "bible"]
        : [truthy(own) ? own : classical, "own"];
    } else {
      [main, key] = notes?.ours && truthy(classical) ? [classical, "classical"] : truthy(bible) ? [bible, "bible"]
        : [truthy(classical) ? classical : own, "classical"];
    }
    const texts = { bible: (notes?.bible_n ?? 0) >= NOTE_MIN ? bible : null, classical,
                    homer: (notes?.homer_n ?? 0) >= NOTE_MIN ? homer : null };
    const seen = contentWords(main), periods = [];
    for (const k of ["classical", "bible", "homer"]) {
      const text = texts[k];
      if (k === key || !truthy(text) || text === main) continue;
      const words = contentWords(text);
      if ([...words].some((w) => !seen.has(w))) {
        periods.push([PERIOD_LABELS[k], text]);
        words.forEach((w) => seen.add(w));
      }
    }
    // (a line that says all the main one says and more takes its place)
    const mainWords = contentWords(main);
    const k = mainWords.size ? periods.findIndex(([, text]) => { const w = contentWords(text); return [...mainWords].every((x) => w.has(x)); }) : -1;
    if (k >= 0) main = periods.splice(k, 1)[0][1];
    token.definition = main;
    if (periods.length) token.periods = periods;
    if (notes?.epic) token.register = "Homeric";  // (a Homeric word: Homer's sense its only one, said so)
  }

  const ILIAD_FEATURES = ["audio", "paraphrase", "modern", "translation", "scholia", "words"];

  const PARAPHRASE_PERIOD = "classical";  // (as serve.py's)

  const LOCAL_ROUTES = [
    [/^\/api\/library$/, (api) => api.libraryJson()],
    [/^\/api\/text\/([\w-]+)\/(\d+)$/, (api, m) => api.textJson(m[1], Number(m[2]))],
    [/^\/api\/notes\/([\w-]+)\/(\d+)\/(\d+)-(\d+)$/, (api, m) => api.notesJson(m[1], Number(m[2]), Number(m[3]), Number(m[4]))],
    [/^\/api\/book\/(\d+)$/, (api, m) => api.bookJson(Number(m[1]))],
    [/^\/api\/lexword\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)$/, (api, m) => api.lexwordJson(m[1], Number(m[2]), Number(m[3]), Number(m[4]))],
    [/^\/api\/paraword\/([\w-]+)\/(\d+)\/([\w-]+)\/(\d+)\/(\d+)$/, (api, m) => api.parawordJson(m[1], Number(m[2]), m[3], Number(m[4]), Number(m[5]))],
    [/^\/api\/word\/(\d+)\/(\d+)\/(\d+)$/, (api, m) => api.lexwordJson("iliad", Number(m[1]), Number(m[2]), Number(m[3]))],
    [/^\/api\/scholia\/(\d+)\/(\d+)$/, (api, m) => api.scholiaJson(Number(m[1]), Number(m[2]))],
    [/^\/api\/words\/([\w-]+)\/(\d+)$/, (api, m) => api.wordsJson(m[1], Number(m[2]))],
    [/^\/api\/offline\/([\w-]+)\/(\d+)$/, (api, m) => api.offlineJson(m[1], Number(m[2]))],
  ];

  class LocalApi {
    constructor(lib, sizes) {
      this.db = lib;
      this.sizes = Object.assign(Object.create(null), sizes ?? {});  // recordings the server has: {file under recordings/: bytes}
    }

    static handles(path) {
      return LOCAL_ROUTES.some(([re]) => re.test(path));
    }

    // A path's JSON (null: not found, as the server's 404).
    route(path) {
      for (const [re, fn] of LOCAL_ROUTES) {
        const m = re.exec(path);
        if (m) return fn(this, m);
      }
      throw new Error(`not made here: ${path}`);
    }

    // ---- The Iliad's routes from before it joined the library ----
    async bookJson(book) {
      const d = await this.textJson("iliad", book);
      if (!d) return null;
      const credits = {};
      for (const r of await this.db.table("translation_credits")) if (r.text === "iliad") credits[r.lang] = r.credit;
      const verses = d.verses.map((v) => {
        const o = { line: v.line, text: v.text, paraphrase: v.paraphrase ?? null, english: v.english ?? null, modern: v.modern ?? null };
        for (const k of ["scholia", "start", "speechEnd", "end", "glosses", "groups"]) if (k in v) o[k] = v[k];
        return o;
      });
      return {
        book, audio: d.audio, verses, translation: d.translation, text: "iliad", title: d.title, author: d.author,
        eyebrow: d.eyebrow, form: d.form, cite: d.cite, features: ILIAD_FEATURES, books: d.books,
        credits: [{ id: "translation-credit", text: credits.en ?? null }, { id: "modern-credit", text: credits.el ?? null }],
        notesCredit: d.notesCredit, ...("download" in d ? { download: d.download } : {}),
      };
    }

    async scholiaJson(book, line) {
      const d = await this.notesJson("iliad", book, line, line);
      if (!d) return null;
      for (const src of d.sources) {
        for (const note of src.notes) {
          if ("from" in note) { note.from = parseInt(note.from, 10); note.to = parseInt(note.to, 10); }
        }
      }
      return { book, line, ...d };
    }

    // ---- The library ----
    async libraryJson() {
      const books = Object.create(null);
      const divisions = [...await this.db.table("divisions")].sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : a.n - b.n));
      for (const r of divisions) (books[r.text] ??= []).push({ n: r.n, label: r.label });
      const texts = Object.create(null), collections = Object.create(null);
      const downloads = await this.downloadsOf();
      const all = (await this.db.table("texts")).filter((r) => r.hidden !== 1);
      for (const r of [...all].sort(bySeq("sort"))) {
        const t = { slug: r.slug, title: r.title, author: r.author, reader: r.reader, books: books[r.slug] ?? [] };
        if (r.slug in downloads) t.downloads = downloads[r.slug].map((i) => ({ n: i.n, size: i.size }));
        if (r.collection != null && r.collection !== "") {
          const key = `${r.category}\u0000${r.collection}`;
          if (!collections[key]) {
            collections[key] = { collection: r.collection, title: r.collection, texts: [] };
            (texts[r.category] ??= []).push(collections[key]);
          }
          collections[key].texts.push(t);
        } else {
          (texts[r.category] ??= []).push(t);
        }
      }
      const cats = [...await this.db.table("categories")].sort(bySeq("sort")).map((r) => ({ name: r.name, texts: texts[r.name] ?? [] }));
      const lectionary = await this.setting("lectionary");
      return { categories: cats, ...(lectionary != null ? { lectionary: { category: lectionary.category, title: lectionary.title } } : {}) };
    }

    async setting(key) {
      const r = (await this.db.table("settings")).find((s) => s.key === key);
      return r ? JSON.parse(r.value) : null;
    }

    // What each text can be downloaded in, a recording at a time with the books it's for,
    // in book order; recordings the server has.
    async downloadsOf(slug = null) {
      const out = Object.create(null);
      const recs = (await this.db.table("recordings")).filter((r) => slug == null || r.text === slug)
        .sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : a.div - b.div));
      for (const r of recs) {
        const size = this.sizes[r.file];
        if (size == null) continue;
        const items = (out[r.text] ??= []);
        const item = items.find((i) => i.file === r.file);
        if (item) item.divs.push(r.div);
        else items.push({ n: r.div, divs: [r.div], file: r.file, size });
      }
      return out;
    }

    async downloadOf(slug, n) {
      const item = ((await this.downloadsOf(slug))[slug] ?? []).find((i) => i.divs.includes(n));
      return item ? { download: { n: item.n, size: item.size, books: item.divs.length } } : {};
    }

    // Every word card of a book (or chapter), {"line/index": card}.
    async wordsJson(slug, n) {
      const out = {};
      for (const s of await this.db.rows("segments", slug, n)) {
        if (s.seq <= 0) continue;
        const count = pySplit(s.content).length;
        for (let i = 0; i < count; i++) {
          const card = await this.lexwordJson(slug, n, s.seq, i);
          if (card && (card.tokens.length || "gloss" in card)) out[`${s.seq}/${i}`] = card;
        }
      }
      return out;
    }

    async offlineJson(slug, n) {
      if (!(await this.db.table("texts")).some((t) => t.slug === slug)) return null;
      const item = ((await this.downloadsOf(slug))[slug] ?? []).find((i) => i.n === n);
      if (!item) return null;
      const q = pyQuote(slug);
      return {
        slug, n,
        pages: [...item.divs.map((d) => `/api/text/${q}/${d}`), ...item.divs.map((d) => `/api/words/${q}/${d}`)],
        audio: [{ url: `/audio/${pyQuote(item.file)}`, size: item.size }],
        size: item.size,
      };
    }

    // ---- Notes ----
    async notesJson(slug, n, a, b) {
      const sources = (await this.db.table("note_sources")).filter((s) => s.text === slug).sort(bySeq("sort"));
      const ref = new Map((await this.db.rows("segments", slug, n)).map((s) => [s.seq, s.ref]));
      const rows = (await this.db.rows("notes", slug, n)).filter((r) => r.pos_from <= b && r.pos_to >= a).sort(bySeq());
      const notes = Object.create(null);
      for (const r of rows) {
        const fa = ref.has(r.pos_from) ? ref.get(r.pos_from) : String(r.pos_from);
        const fb = ref.has(r.pos_to) ? ref.get(r.pos_to) : String(r.pos_to);
        const span = fa !== fb ? { from: fa, to: fb } : {};
        const list = (notes[r.source] ??= []);
        if (r.parts) {
          list.push({ parts: r.parts, ...span });
        } else {
          const m = LEMMA.exec(r.body);
          list.push({ lemma: m ? m[1].trim() : null, text: m ? m[2] : r.body, ...span });
        }
      }
      return {
        sources: sources.filter((s) => s.id in notes)
          .map((s) => ({ id: s.id, siglum: s.siglum, name: s.name, lang: s.lang, notes: notes[s.id] })),
      };
    }

    // ---- A book of a text ----
    async textJson(slug, n) {
      const t = (await this.db.table("texts")).find((r) => r.slug === slug && r.reader === "text");
      if (!t) return null;
      const rows = [...await this.db.rows("segments", slug, n)].sort(bySeq());
      if (!rows.length) return null;
      const books = (await this.db.table("divisions")).filter((r) => r.text === slug).sort((x, y) => x.n - y.n)
        .map((r) => ({ n: r.n, label: r.label }));
      // How many notes each segment has (a note covering several counts for each).
      const notes = new Map();
      const minSeq = rows[0].seq, maxSeq = rows[rows.length - 1].seq;
      for (const r of await this.db.rows("notes", slug, n)) {
        const lo = Math.max(minSeq, r.pos_from), hi = Math.min(maxSeq, r.pos_to);
        for (let seq = lo; seq <= hi; seq++) notes.set(seq, (notes.get(seq) ?? 0) + 1);
      }
      const hasNotes = (await this.db.table("note_sources")).some((s) => s.text === slug);
      const hasWords = (await this.db.has("words", slug)) || (await this.db.has("treebank", slug)) || (await this.db.has("auto_words", slug));
      const translated = Object.assign(Object.create(null), { en: new Map(), el: new Map(), paraphrase: new Map() });
      for (const r of await this.db.rows("translations", slug, n)) (translated[r.lang] ??= new Map()).set(r.seq, r.content);
      const translationCredits = Object.create(null);
      for (const r of await this.db.table("translation_credits")) if (r.text === slug) translationCredits[r.lang] = r.credit;
      const passageRows = await this.db.rows("translation_passages", slug, n);
      // (in the server's order: by last line, one ending within it first, by its word)
      const passages = passageRows.filter((r) => r.lang === "en")
        .sort((a, b) => a.seq_to - b.seq_to || (a.word_to == null) - (b.word_to == null) || (a.word_to ?? 0) - (b.word_to ?? 0))
        .map((r) => ({ from: r.seq_from, to: r.seq_to, text: r.content, ...(r.word_to != null ? { wordTo: r.word_to } : {}) }));
      // A paraphrase in passages of lines (Doukas's Odyssey), each after its last line.
      // (beside a paraphrase line by line, passages under a toggle of their own: the Iliad's Doukas)
      const doukas = !!translated.paraphrase?.size && !passageRows.some((r) => r.lang === "paraphrase")
        && passageRows.some((r) => r.lang === "doukas");
      const paraPassages = passageRows.filter((r) => r.lang === (doukas ? "doukas" : "paraphrase")).sort(bySeq("seq_from"))
        .map((r) => ({ from: r.seq_from, to: r.seq_to, text: r.content }));
      // (its summary of the book)
      const argument = passageRows.find((r) => r.lang === (doukas ? "doukas-argument" : "argument"))?.content;
      const { en: english, el: modern, paraphrase } = translated, latin = translated.la ?? new Map();
      const psellos = translated.psellos ?? new Map();  // (the Iliad's second paraphrase)
      // An edition's column where a segment begins (Migne's): a table a compact file made before it hasn't.
      const marks = new Map();
      try {
        for (const r of await this.db.table("ref_marks")) if (r.text === slug && r.div === n) marks.set(r.seq, r.mark);
      } catch { /* (none) */ }
      // A part's label in English, beside the Greek (the prayers: "cite": label).
      const refLabels = new Map();
      try {
        for (const r of await this.db.table("ref_labels")) if (r.text === slug && r.lang === "en") refLabels.set(r.ref, r.label);
      } catch { /* (none) */ }
      const [glosses, groups] = await this.paraphraseGlosses(slug, n);
      const [recording, timed] = await this.libraryAudio(slug, n);
      const verses = rows.map((r) => {
        const seq = r.seq;
        const v = { line: seq, ref: r.ref, text: r.content };
        if (truthy(r.speaker)) v.speaker = r.speaker;
        if (Number(r.para) === 1) v.para = true;
        else if (Number(r.para) === 2) v.br = true;  // (a new line in the paragraph)
        if (notes.has(seq)) v.scholia = notes.get(seq);
        if (marks.has(seq)) v.mark = marks.get(seq);
        if (english.has(seq)) v.english = english.get(seq);
        if (modern.has(seq)) v.modern = modern.get(seq);
        if (latin.has(seq)) v.latin = latin.get(seq);
        if (paraphrase.has(seq)) v.paraphrase = paraphrase.get(seq);
        if (psellos.has(seq)) v.psellos = psellos.get(seq);
        if (glosses.has(seq)) v.glosses = glosses.get(seq);
        if (groups.has(seq)) v.groups = groups.get(seq);
        const pieces = timed.get(seq);
        if (pieces?.length && t.form === "verse") Object.assign(v, pieces[0][1]);
        else if (pieces?.length) v.parts = pieces.map(([text, times]) => ({ text, ...times }));
        return v;
      });
      const credits = truthy(t.credit) ? [{ text: t.credit }] : [];
      if (doukas && truthy(translationCredits.doukas)) {
        credits.push({ text: translationCredits.doukas, id: "doukas-credit" });
      } else if (paraPassages.length && truthy(translationCredits.paraphrase)) {
        credits.push({ text: translationCredits.paraphrase, id: "paraphrase-credit" });
      }
      if (psellos.size && truthy(translationCredits.psellos)) credits.push({ text: translationCredits.psellos, id: "psellos-credit" });
      if (modern.size && truthy(translationCredits.el)) credits.push({ text: translationCredits.el, id: "modern-credit" });
      if (latin.size && truthy(translationCredits.la)) credits.push({ text: translationCredits.la, id: "latin-credit" });
      if ((english.size || passages.length) && truthy(translationCredits.en)) {
        credits.push({ text: translationCredits.en, id: "translation-credit" });
      }
      if (recording && truthy(recording.credit)) credits.push({ text: recording.credit });
      const hasCollection = truthy(t.collection);
      let members = [];
      if (hasCollection) {
        const last = {};
        for (const d of await this.db.table("divisions")) last[d.text] = Math.max(last[d.text] ?? -Infinity, d.n);
        members = (await this.db.table("texts")).filter((r) => r.collection === t.collection).sort(bySeq("sort"))
          .map((r) => ({ slug: r.slug, title: r.title, last: last[r.slug] ?? null }));
      }
      let goesOn = false;
      if (recording && timed.size) {
        const [following, after] = await this.libraryAudio(slug, n + 1);
        if (following && following.file === recording.file && after.size) {
          const ends = Math.max(...[...timed.values()].flat().map(([, x]) => x.end));
          const starts = Math.min(...[...after.values()].flat().map(([, x]) => x.start));
          goesOn = Math.abs(starts - ends) < 2;  // the recording reads it next
        }
      }
      return {
        book: n, text: slug, title: t.title, author: t.author, form: t.form, cite: t.cite,
        ...(hasCollection ? { collection: t.collection, collectionTexts: members } : {}),
        ...(goesOn ? { next: n + 1 } : {}),
        eyebrow: truthy(t.eyebrow) ? t.eyebrow : truthy(t.author) ? `${t.author} · ${t.title}` : t.title,
        ...(truthy(t.short) ? { short: t.short } : {}),
        features: [
          ...(hasNotes ? ["scholia"] : []), ...(recording ? ["audio"] : []), ...(paraphrase.size || paraPassages.length ? ["paraphrase"] : []),
          ...(psellos.size ? ["psellos"] : []), ...(doukas ? ["doukas"] : []), ...(hasWords ? ["words"] : []), ...(english.size || passages.length ? ["translation"] : []),
          ...(modern.size ? ["modern"] : []), ...(latin.size ? ["latin"] : []),
        ],
        notesCredit: t.notes_credit,
        books: books.length > 1 ? books : [],
        audio: recording ? `/audio/${pyQuote(recording.file)}` : null,
        ...(recording && recording.shared > 1 ? { clip: true } : {}),
        ...(await this.downloadOf(slug, n)),
        ...(refLabels.size ? { refLabels: Object.fromEntries([...new Set(verses.map((v) => v.ref))]
          .filter((r) => refLabels.has(r)).map((r) => [r, refLabels.get(r)])) } : {}),
        verses, translation: passages, ...(paraPassages.length ? { paraphrasePassages: paraPassages } : {}),
        ...(argument ? { paraphraseArgument: argument } : {}), credits,
      };
    }

    // A book's words as its paraphrase renders them ({seq: {word_index: "words"}}), and the
    // words that share a word of the paraphrase ({seq: {word_index: group id}}).
    async paraphraseGlosses(slug, n) {
      const rows = [...await this.db.rows("paraphrase_links", slug, n)].sort((a, b) =>
        a.seq - b.seq || a.word_index - b.word_index || a.para_seq - b.para_seq || a.para_index - b.para_index);
      const glosses = new Map(), sharers = new Map();
      for (const r of rows) {
        if (!glosses.has(r.seq)) glosses.set(r.seq, new Map());
        const g = glosses.get(r.seq);
        if (!g.has(r.word_index)) g.set(r.word_index, []);
        g.get(r.word_index).push(edgePunct(r.para_word));
        const key = `${r.para_seq}/${r.para_index}`;
        if (!sharers.has(key)) sharers.set(key, []);
        const ws = sharers.get(key);
        if (!ws.some(([s, w]) => s === r.seq && w === r.word_index)) ws.push([r.seq, r.word_index]);
      }
      const out = new Map();
      for (const [seq, g] of glosses) {
        const o = {};
        for (const [wi, words] of g) o[wi] = words.join(" ");
        out.set(seq, o);
      }
      return [out, wordGroups(sharers.values())];
    }

    // A book's aligned recording ({file, credit, shared: how many books share the file}) or
    // null, and its timings {seq: [[text, {start, speechEnd, end, cut?}]]} by sentence.
    async libraryAudio(slug, n) {
      const recs = await this.db.table("recordings");
      const rec = recs.find((r) => r.text === slug && r.div === n);
      if (!rec || !(rec.file in this.sizes)) return [null, new Map()];
      const timed = new Map();
      const units = [...await this.db.rows("units", slug, n)].sort((a, b) => a.seq - b.seq || a.piece - b.piece);
      for (const u of units) {
        if (!timed.has(u.seq)) timed.set(u.seq, []);
        timed.get(u.seq).push([u.content, {
          start: round2(u.start), speechEnd: round2(u.speech_end), end: round2(u.end), ...(truthy(u.cut) ? { cut: true } : {}),
        }]);
      }
      return [{ file: rec.file, credit: rec.credit, shared: recs.filter((r) => r.file === rec.file).length }, timed];
    }

    // ---- A word's card ----
    // Each token's lemma with its references in every text ({lemma, n}, as the server's
    // /api/references knows it), where the compact library has the lemma index's lemmas.
    async lexwordJson(slug, n, seq, index) {
      return this.completeCard(await this.parsingJson(slug, n, seq, index), slug);
    }

    // A paraphrase's word (the server's paraword_json): the lemmatiser's parsing, or null
    // where it has none (then the server is asked: it looks the word up).
    async parawordJson(slug, n, lang, seq, index) {
      const auto = await this.automaticParsing(slug, n, seq, index, lang);
      if (!auto) return null;
      const row = (await this.db.rows(`tr:${lang}`, slug, n)).find((r) => r.seq === seq)
        ?? (await this.db.rows("translation_passages", slug, n)).find((r) => r.seq_from === seq && r.lang === lang);
      const word = row && pySplit(row.content)[index];
      return word ? this.completeCard({ word, tokens: [auto] }, slug, PARAPHRASE_PERIOD) : null;
    }

    async completeCard(card, slug, period = null) {
      period ??= card?.tokens?.length ? (await this.db.meta()).text_periods?.[slug] ?? null : null;
      for (const token of card?.tokens ?? []) {
        const form = token._lemma;
        delete token._lemma;
        const lemma = form != null ? await this.db.lemma(form) : null;
        if (lemma) {
          token.references = { lemma: lemma.lemma, n: lemma.n };
          if (period) composeDefinition(token, period, lemma.definition, lemma.notes);
        }
        const suda = await this.db.sudaEntries(card.tokens.length === 1 ? card.word : null, lemma?.lemma);
        if (suda.length) token.suda = suda;
      }
      return card;
    }

    // A word's card, but each token's lemma as its parsing table spells it (_lemma), not
    // its references.
    async parsingJson(slug, n, seq, index) {
      const seg = await this.db.segment(slug, n, seq);
      if (!seg) return null;
      const chunks = pySplit(seg.content);
      if (index < 0 || index >= chunks.length) return null;
      const word = chunks[index];
      const row = (await this.db.word("words", slug, n, seq, index))[0] ?? null;
      const parts = row ? [] : [...await this.db.word("treebank", slug, n, seq, index)].sort(bySeq("part"));
      const gloss = await this.paraphraseWord(slug, n, seq, index);
      // The word in the paraphrase (Gaza's), where the text has one.
      let extra = {};
      if (gloss != null) {
        const joined = gloss.map(edgePunct).join(" ");
        extra = { gloss: gloss.length && joined !== "" ? joined : null };
      }
      if (parts.length) {
        const tokens = [];
        for (const p of parts) {
          tokens.push({
            form: parts.length > 1 || truthy(p.match) ? p.form : word,
            lemma: p.lemma,
            definition: await this.lemmaDef(p.lemma),
            ...(truthy(p.match) ? { match: p.match } : {}),
            morph: postagMorph(p.postag),
            relation: p.relation,
            role: relationLabel(p.relation),
            head: truthy(p.head) ? p.head : null,
            root: p.head === "",
            _lemma: p.lemma,
          });
        }
        return { word, ...extra, tokens };
      }
      if (Object.keys(extra).length) return { word, ...extra, tokens: [] };
      if (!row) {
        const auto = await this.automaticParsing(slug, n, seq, index);
        if (auto) return { word, tokens: [auto] };
        return { word, tokens: [], note: "Not parsed (the parsing doesn't have this word here)." };
      }
      let strongs = row.strongs;
      const morph = row.morph;
      const lex = strongs == null ? null : await this.db.lexicon(strongs);
      let lemma = lex?.lemma ?? null, glossW = lex?.gloss ?? null, definition = lex?.definition ?? null;
      const ownLemma = row.lemma, ownGloss = row.gloss;
      const indexed = truthy(ownLemma) ? ownLemma : lemma;  // (as the lemma index has it)
      const short = await this.lemmaDef(ownLemma);
      if (truthy(ownLemma)) {
        // The Septuagint: its own lemma; Strong's (and Dodson's entry) only where it's the same word.
        if (!truthy(lemma) || letters(lemma) !== letters(ownLemma)) {
          strongs = null;
          definition = null;
        }
        lemma = ownLemma;
        glossW = ownGloss;
        definition = truthy(definition) ? definition : truthy(short) ? short : ownGloss;
      }
      const catss = ownLemma != null;
      return {
        word,
        tokens: [{
          form: word, lemma, strongs, gloss: glossW, definition: truthy(definition) ? definition : glossW,
          morph: truthy(morph) ? (catss ? catssMorph(morph) : robinsonMorph(morph)) : [], code: morph,
          _lemma: indexed,
        }],
      };
    }

    async lemmaDef(lemma) {
      return this.db.lemmaDef(lemma);
    }

    async paraphraseWord(slug, n, seq, index) {
      if (!(await this.db.has("paraphrase_links", slug))) return null;
      const rows = [...await this.db.word("paraphrase_links", slug, n, seq, index)]
        .sort((a, b) => a.para_seq - b.para_seq || a.para_index - b.para_index);
      return rows.map((r) => r.para_word);
    }

    async automaticParsing(slug, n, seq, index, lang = null) {  // (lang: a paraphrase's word)
      const r = (await this.db.word(lang ? `pw:${lang}` : "auto_words", slug, n, seq, index))[0];
      if (!r) return null;
      const others = (r.also ?? []).map(([lemma, definition, morph]) => ({
        lemma,
        definition: definition ?? null,
        morph: morpheusMorph(null, morph ?? []),
      }));
      let note = "Automatic parsing (may be wrong).";
      if (others.length) note = "Automatic parsing, uncertain.";
      else if (r.alt) note = `Automatic parsing, uncertain: perhaps ${r.alt}.`;
      return {
        form: null,
        lemma: truthy(r.headword) ? r.headword : rstripDigits(r.lemma),
        definition: r.definition,
        morph: morpheusMorph(r.pos, JSON.parse(r.morph ?? "[]")),
        note,
        _lemma: r.lemma,
        ...(others.length ? { also: others } : {}),
      };
    }
  }

  // Join words [seq, word_index] that share any paraphrase word into groups (union-find):
  // {seq: {word_index: group id}} for groups of two or more.
  function wordGroups(sharerSets) {
    const parent = new Map();
    const find = (k) => {
      if (!parent.has(k)) parent.set(k, k);
      while (parent.get(k) !== k) {
        parent.set(k, parent.get(parent.get(k)));
        k = parent.get(k);
      }
      return k;
    };
    for (const words of sharerSets) {
      const keys = words.map(([s, w]) => `${s}/${w}`);
      for (const k of keys.slice(1)) parent.set(find(k), find(keys[0]));
    }
    const members = new Map();
    for (const k of [...parent.keys()]) {
      const r = find(k);
      if (!members.has(r)) members.set(r, []);
      members.get(r).push(k);
    }
    const out = new Map();
    let gid = 0;
    for (const m of members.values()) {
      if (m.length < 2) continue;
      for (const k of m) {
        const [line, wi] = k.split("/").map(Number);
        if (!out.has(line)) out.set(line, {});
        out.get(line)[wi] = gid;
      }
      gid++;
    }
    return out;
  }

  // ---- Grammar, spelled out ----
  // AGDT dependency labels; suffixes _CO (coordinated) and _AP (in apposition).
  const RELATIONS = {
    PRED: "predicate", SBJ: "subject", OBJ: "object", ATR: "attribute",
    ADV: "adverbial", ATV: "complement", AtvV: "complement", PNOM: "predicate nominal",
    OCOMP: "object complement", COORD: "coordinator", APOS: "apposition",
    AuxP: "preposition", AuxC: "subordinating conjunction", AuxY: "sentence particle",
    AuxZ: "emphasizing particle", AuxV: "auxiliary verb", AuxX: "comma", AuxK: "end punctuation",
    AuxG: "bracket", ExD: "external (e.g. vocative, ellipsis)", XSEG: "word fragment",
  };
  function relationLabel(rel) {
    if (!rel) return null;
    const parts = rel.split("_");
    let label = RELATIONS[parts[0]] ?? parts[0];
    if (parts.slice(1).includes("AP")) label += ", in apposition";
    if (parts.slice(1).includes("CO")) label += ", coordinated";
    return label;
  }

  const POSTAG = [
    ["pos", { n: "noun", v: "verb", a: "adjective", d: "adverb", l: "article", g: "particle", c: "conjunction",
              r: "preposition", p: "pronoun", m: "numeral", i: "interjection", e: "exclamation", u: "punctuation",
              x: "irregular" }],
    ["person", { 1: "1st", 2: "2nd", 3: "3rd" }],
    ["number", { s: "singular", p: "plural", d: "dual" }],
    ["tense", { p: "present", i: "imperfect", r: "perfect", l: "pluperfect", t: "future perfect", f: "future", a: "aorist" }],
    ["mood", { i: "indicative", s: "subjunctive", o: "optative", n: "infinitive", m: "imperative", p: "participle" }],
    ["voice", { a: "active", p: "passive", m: "middle", e: "medio-passive" }],
    ["gender", { m: "masculine", f: "feminine", n: "neuter" }],
    ["gram_case", { n: "nominative", g: "genitive", d: "dative", a: "accusative", v: "vocative", l: "locative" }],
    ["degree", { c: "comparative", s: "superlative" }],
  ];
  function postagMorph(postag) {
    const s = (postag ?? "").padEnd(9, "-");
    const m = {};
    POSTAG.forEach(([name, table], i) => { m[name] = Object.hasOwn(table, s[i]) ? table[s[i]] : null; });
    const order = m.person
      ? ["pos", "person", "number", "tense", "mood", "voice", "gender", "gram_case", "degree"]
      : ["pos", "tense", "mood", "voice", "gender", "number", "gram_case", "degree"];
    return order.filter((k) => m[k]).map((k) => m[k]);
  }

  const get = (table, k) => (Object.hasOwn(table, k) ? table[k] : undefined);
  const ROBINSON_POS = {
    N: "noun", A: "adjective", T: "article", V: "verb", P: "personal pronoun",
    R: "relative pronoun", C: "reciprocal pronoun", D: "demonstrative pronoun",
    K: "correlative pronoun", I: "interrogative pronoun", X: "indefinite pronoun",
    Q: "correlative or interrogative pronoun", F: "reflexive pronoun", S: "possessive pronoun",
    ADV: "adverb", CONJ: "conjunction", COND: "conditional", PRT: "particle",
    PREP: "preposition", INJ: "interjection", ARAM: "Aramaic word", HEB: "Hebrew word",
  };
  const ROBINSON_CASE = { N: "nominative", G: "genitive", D: "dative", A: "accusative", V: "vocative" };
  const ROBINSON_NUMBER = { S: "singular", P: "plural" };
  const ROBINSON_GENDER = { M: "masculine", F: "feminine", N: "neuter" };
  const ROBINSON_PERSON = { 1: "1st person", 2: "2nd person", 3: "3rd person" };
  const ROBINSON_TENSE = { P: "present", I: "imperfect", F: "future", A: "aorist", R: "perfect", L: "pluperfect" };
  const ROBINSON_VOICE = {
    A: "active", M: "middle", P: "passive", E: "middle or passive",
    D: "middle deponent", O: "passive deponent", N: "middle or passive deponent",
    Q: "impersonal active", X: "no voice",
  };
  const ROBINSON_MOOD = {
    I: "indicative", S: "subjunctive", O: "optative", M: "imperative",
    N: "infinitive", P: "participle", R: "imperative participle",
  };
  const ROBINSON_SUFFIX = {
    C: "comparative", S: "superlative", N: "negative", I: "interrogative",
    K: "crasis", ATT: "Attic form", ABB: "abbreviated", PRI: "proper name, indeclinable",
    NUI: "numeral, indeclinable", LI: "letter, indeclinable", OI: "indeclinable",
  };

  function cng(part, maps) {
    const out = [];
    for (let i = 0; i < maps.length && i < part.length; i++) {
      const v = get(maps[i], part[i]);
      if (v !== undefined) out.push(v);
    }
    return out;
  }

  function robinsonMorph(code) {
    const pieces = code.split("-");
    const head = pieces[0], rest = pieces.slice(1);
    const out = [get(ROBINSON_POS, head) ?? head];
    const cngMaps = [ROBINSON_CASE, ROBINSON_NUMBER, ROBINSON_GENDER];
    if (head === "V" && rest.length) {
      let tvm = rest[0];
      const second = tvm.startsWith("2");
      if (second) tvm = tvm.slice(1);
      if (tvm.length >= 3) {
        out.push((second ? "second " : "") + (get(ROBINSON_TENSE, tvm[0]) ?? tvm[0]),
                 get(ROBINSON_VOICE, tvm[1]) ?? tvm[1], get(ROBINSON_MOOD, tvm[2]) ?? tvm[2]);
      }
      for (const part of rest.slice(1)) {
        if (get(ROBINSON_PERSON, part.slice(0, 1)) !== undefined) {
          out.push(ROBINSON_PERSON[part[0]]);
          for (const c of part.slice(1)) if (get(ROBINSON_NUMBER, c) !== undefined) out.push(ROBINSON_NUMBER[c]);
        } else if (get(ROBINSON_SUFFIX, part) !== undefined) {
          out.push(ROBINSON_SUFFIX[part]);
        } else {
          out.push(...cng(part, cngMaps));
        }
      }
      return out;
    }
    for (const part of rest) {
      if (get(ROBINSON_SUFFIX, part) !== undefined) {
        out.push(ROBINSON_SUFFIX[part]);
      } else if (head === "S" && get(ROBINSON_PERSON, part.slice(0, 1)) !== undefined) {
        const num = part.length > 1 ? get(ROBINSON_NUMBER, part[1]) ?? "" : "";
        out.push(ROBINSON_PERSON[part[0]], `${num} possessor`.trim(), ...cng(part.length > 2 ? part.slice(2) : "", cngMaps));
      } else if (get(ROBINSON_PERSON, part.slice(0, 1)) !== undefined) {
        out.push(ROBINSON_PERSON[part[0]], ...cng(part.slice(1), cngMaps));
      } else {
        out.push(...cng(part, cngMaps));
      }
    }
    return out;
  }

  const CATSS_TYPE = {
    N: "noun", A: "adjective", RA: "article", RD: "demonstrative pronoun",
    RI: "interrogative or indefinite pronoun", RP: "personal pronoun", RR: "relative pronoun",
    RX: "indefinite relative pronoun", C: "conjunction", X: "particle", I: "interjection", M: "numeral",
    P: "preposition", D: "adverb", V: "verb",
  };
  const CATSS_CASE = { N: "nominative", G: "genitive", D: "dative", A: "accusative", V: "vocative" };
  const CATSS_NUMBER = { S: "singular", D: "dual", P: "plural" };
  const CATSS_GENDER = { M: "masculine", F: "feminine", N: "neuter" };
  const CATSS_DEGREE = { C: "comparative", S: "superlative" };
  const CATSS_TENSE = { P: "present", I: "imperfect", F: "future", A: "aorist", X: "perfect", Y: "pluperfect" };
  const CATSS_VOICE = { A: "active", M: "middle", P: "passive" };
  const CATSS_MOOD = { I: "indicative", D: "imperative", S: "subjunctive", O: "optative", N: "infinitive", P: "participle" };
  const CATSS_PERSON = { 1: "1st person", 2: "2nd person", 3: "3rd person" };

  function catssMorph(code) {
    const dot = code.indexOf(".");
    const types = dot < 0 ? code : code.slice(0, dot), parse = dot < 0 ? "" : code.slice(dot + 1);
    const out = [types.split("+").map((t) => get(CATSS_TYPE, t) ?? t).join(" + ")];
    if (types === "N" && !parse) return [...out, "proper name, indeclinable"];
    const cngMaps = [CATSS_CASE, CATSS_NUMBER, CATSS_GENDER, CATSS_DEGREE];
    if (types.endsWith("V") && parse.length >= 3) {
      out.push(...cng(parse.slice(0, 3), [CATSS_TENSE, CATSS_VOICE, CATSS_MOOD]));
      const rest = parse.slice(3);
      if (parse[2] === "P") {
        out.push(...cng(rest, cngMaps));
      } else if (get(CATSS_PERSON, rest.slice(0, 1)) !== undefined) {
        out.push(CATSS_PERSON[rest[0]]);
        if (rest.length > 1 && get(CATSS_NUMBER, rest[1]) !== undefined) out.push(CATSS_NUMBER[rest[1]]);
      }
    } else {
      out.push(...cng(parse, cngMaps));
    }
    return out;
  }

  // Morpheus's abbreviations, spelled out as the treebanks' parsing is (null: left out).
  const MORPHEUS_WORDS = {
    pres: "present", imperf: "imperfect", fut: "future", aor: "aorist", perf: "perfect",
    plup: "pluperfect", futperf: "future perfect", ind: "indicative", subj: "subjunctive",
    opt: "optative", imperat: "imperative", inf: "infinitive", part: "participle",
    act: "active", mid: "middle", pass: "passive", mp: "middle/passive", sg: "singular",
    pl: "plural", dual: "dual", nom: "nominative", gen: "genitive", dat: "dative",
    acc: "accusative", voc: "vocative", masc: "masculine", fem: "feminine", neut: "neuter",
    comp: "comparative", superl: "superlative", indeclinable: null, adverbial: "adverbial",
  };
  const UPOS_WORDS = {
    NOUN: "noun", PROPN: "proper noun", VERB: "verb", AUX: "verb", ADJ: "adjective",
    ADV: "adverb", PRON: "pronoun", DET: "article", ADP: "preposition", CCONJ: "conjunction",
    SCONJ: "conjunction", PART: "particle", INTJ: "interjection", NUM: "numeral",
  };
  const morpheus = (w) => (Object.hasOwn(MORPHEUS_WORDS, w) ? MORPHEUS_WORDS[w] : w);
  function morpheusMorph(pos, readings) {
    const out = Object.hasOwn(UPOS_WORDS, pos ?? "") ? [UPOS_WORDS[pos]] : [];
    let k = 0;
    for (const rs of readings) {
      for (const reading of rs.split(" | ")) {
        if (k++ > 0) out.push("or");
        for (const w of pySplit(reading)) {
          if (morpheus(w) === null) continue;
          out.push(w.split("/").map((p) => morpheus(p) ?? "None").join(" or "));
        }
      }
    }
    return out;
  }

  root.SqliteBackend = SqliteBackend;
  root.IdbBackend = IdbBackend;
  root.CompactLibrary = CompactLibrary;
  root.LocalApi = LocalApi;
  if (typeof module !== "undefined") module.exports = { SqliteBackend, IdbBackend, CompactLibrary, LocalApi };
})(typeof self !== "undefined" ? self : globalThis);
