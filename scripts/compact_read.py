#!/usr/bin/env python3
"""Reading data/library_compact.sqlite (written by scripts/compact_library.py): the
reading side of its device-optimized v2 format, which web/local/library.js follows.

    from compact_read import Compact
    lib = Compact("data/library_compact.sqlite")
    lib.table("texts")                      # [{"slug": ..., "title": ..., ...}, ...]
    lib.rows("segments", "iliad", 1)        # [{"seq": 1, "ref": "1", "content": ...}, ...]
    lib.rows("tr:en", "iliad", 1)           # [{"seq": 1, "lang": "en", "content": ...}, ...]
    lib.lemma("λόγος")                      # {"lemma": "λόγος", "n": ..., "definition": ..., "notes": ...}
    lib.suda_entries("μῆνιν", "μῆνις")      # [{"adler": ..., "headword": ..., ...}, ...]

Format (v2, device-optimized columnar JSON + zlib):
  blobs(key TEXT PRIMARY KEY, data BLOB NOT NULL)
      zlib (RFC 1950) of UTF-8 JSON for metadata, small tables, and block-compressed
      lookup tables:
        "meta"             {format: 2, block: {dicts, lemmas, suda, grammar, lexicon},
                            text_langs, match_names, suda_translators, text_periods}
        "t:<name>"         [cols, rows] for small tables (categories, texts, divisions,
                           note_sources, translation_credits, ref_labels, ref_marks,
                           settings)
        "t:recordings"     [files, credits, [[text, div, file_idx, credit_idx], ...]]
        "lemma_aliases"    {form: canonical_lemma} (only non-identity lemma_forms)
        "lemma_defs_diff"  {lemma: def_or_null} (only where lemma_defs != lemmas.definition)
        "suda_keys"        {key: [dense_idx, ...]}
        "L:<bucket>"       128 FNV-1a hash buckets of lemmas+lemma_notes sorted by lemma:
                           [[lemma, n, def, flags, ...optional_notes], ...]
                           flags: bit 0 = in_forms, bit 1 = ours, bit 2 = epic
                           optional_notes: [homer, bible, homer_n, bible_n]
        "S:<block>"        64 suda entries (by dense index):
                           [[adler, headword, greek, english, translator_idx], ...]
        "G:<block>"        Monro's grammar, sections by n // 8:
                           {"<n>": [heading, slug, body, previous n, next n], ...}
        "X:<block>"        lexicon entries by strongs // 512:
                           {"<strongs>": [lemma, gloss, definition], ...}
        "D:<kind>:<block>" 512 dict entries (stable across rebuilds unless --repack):
                           [val0, val1, ...]

  chunks(kind TEXT NOT NULL, text TEXT NOT NULL, div_end INTEGER NOT NULL, hash TEXT NOT NULL,
         rows BLOB NOT NULL, PRIMARY KEY (kind, text, div_end))
      Size-bucketed columnar chunks. To look up (kind, text, div), seek the first row with
      same (kind, text) and div_end >= div. Each rows blob is zlib(UTF-8 JSON) of
      {"<div1>": payload, ...}, where payload is columnar per kind (see unpack_* below).
"""
import hashlib
import json
import sqlite3
import urllib.parse
import zlib

from greek import suda_key  # noqa: F401


# Tables left out of the compact library altogether: server-only or derived.
DERIVED = {"lemma_words", "lemma_inflections"}
SERVED = {"image_sources", "lemma_images", "lemma_base_definitions", "hymn_days", "hymns", "hymn_words"}

# Block / bucket counts for block-compressed lookup tables.
BLOCK_SIZES = {
    "dicts": 512,
    "lemmas": 128,   # number of FNV-1a hash buckets (L:0 .. L:127)
    "suda": 64,
    "grammar": 8,
    "lexicon": 512,
}

# Small tables stored whole in blobs as "t:<name>".
SMALL_TABLES = (
    "categories",
    "texts",
    "divisions",
    "note_sources",
    "translation_credits",
    "ref_labels",
    "ref_marks",
    "settings",
)

# Dict kinds stored in "D:<kind>:<block>".
DICT_KINDS = (
    "words.morph",
    "words.lemma",
    "treebank.lemma",
    "treebank.postag",
    "treebank.relation",
    "treebank.head",
    "auto.lemma",
    "auto.morph",
    "para.also",
)

# Target uncompressed JSON bytes per bucket in chunks.
BUCKET_TARGET = 100_000


def fnv1a_32(s):
    """32-bit FNV-1a hash of a string's UTF-8 bytes (matches web/local/library.js)."""
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h


def pack_with_hash(obj):
    """Return (sha256_12_of_json, zlib9_bytes) so item hashes are independent of zlib."""
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:12], zlib.compress(raw, 9)


def pack(obj):
    return pack_with_hash(obj)[1]


def unpack(blob):
    return json.loads(zlib.decompress(blob).decode("utf-8"))


def undelta(arr):
    out = []
    acc = 0
    for d in arr:
        acc += d
        out.append(acc)
    return out


def unsparse(pairs, n):
    """Expand sparse [[idx_delta, val], ...] into a dict {row_idx: val}."""
    if not pairs:
        return {}
    out = {}
    idx = 0
    for d, v in pairs:
        idx += d
        out[idx] = v
    return out


def unsparse_flags(deltas):
    """Expand sparse [idx_delta, ...] into a set of row indices."""
    if not deltas:
        return set()
    out = set()
    idx = 0
    for d in deltas:
        idx += d
        out.add(idx)
    return out


class Compact:
    def __init__(self, path):
        self.con = sqlite3.connect(f"file:{urllib.parse.quote(str(path))}?mode=ro", uri=True)
        self._blobs = {}
        self._tables = {}
        self._buckets = {}
        self._meta = self.blob("meta")
        if not self._meta or self._meta.get("format") != 2:
            self.con.close()
            raise ValueError(f"{path} is not a v2 compact library")

    def close(self):
        self.con.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    @property
    def meta(self):
        return self._meta

    def blob(self, key):
        if key not in self._blobs:
            row = self.con.execute("SELECT data FROM blobs WHERE key = ?", (key,)).fetchone()
            self._blobs[key] = unpack(row[0]) if row else None
        return self._blobs[key]

    def table(self, name):
        if name not in self._tables:
            raw = self.blob(f"t:{name}")
            if raw is None:
                self._tables[name] = []
            elif name == "recordings":
                files, credits, rows = raw
                self._tables[name] = [
                    {"text": t, "div": d, "file": files[fi], "credit": None if ci is None else credits[ci]}
                    for t, d, fi, ci in rows
                ]
            else:
                cols, rows = raw
                self._tables[name] = [dict(zip(cols, r)) for r in rows]
        return self._tables[name]

    def dict_val(self, kind, i):
        bsize = self._meta["block"]["dicts"]
        blk = self.blob(f"D:{kind}:{i // bsize}")
        return blk[i % bsize] if blk is not None else None

    def lexicon(self, strongs):
        if strongs is None:
            return None
        bsize = self._meta["block"]["lexicon"]
        blk = self.blob(f"X:{strongs // bsize}")
        v = blk.get(str(strongs)) if blk else None
        if v is None:
            return None
        return {"strongs": strongs, "lemma": v[0], "gloss": v[1], "definition": v[2]}

    def _lemma_by_canonical(self, name):
        buckets = self._meta["block"]["lemmas"]
        blk = self.blob(f"L:{fnv1a_32(name) % buckets}")
        if not blk:
            return None
        # Binary search within the sorted hash bucket.
        lo, hi = 0, len(blk) - 1
        while lo <= hi:
            mid = (lo + hi) >> 1
            k = blk[mid][0]
            if k == name:
                r = blk[mid]
                flags = r[3]
                notes = None
                if len(r) > 4 or (flags & 6):
                    notes = {
                        "homer": r[4] if len(r) > 4 else None,
                        "bible": r[5] if len(r) > 4 else None,
                        "homer_n": r[6] if len(r) > 4 else 0,
                        "bible_n": r[7] if len(r) > 4 else 0,
                        "ours": (flags >> 1) & 1,
                        "epic": (flags >> 2) & 1,
                    }
                return {
                    "lemma": r[0],
                    "n": r[1],
                    "definition": r[2],
                    "in_forms": bool(flags & 1),
                    "notes": notes,
                }
            if k < name:
                lo = mid + 1
            else:
                hi = mid - 1
        return None

    def lemma(self, form):
        """Look up a parsing lemma form (lemma_forms JOIN lemmas + lemma_notes)."""
        if form is None:
            return None
        aliases = self.blob("lemma_aliases") or {}
        if form in aliases:
            return self._lemma_by_canonical(aliases[form])
        rec = self._lemma_by_canonical(form)
        return rec if rec and rec["in_forms"] else None

    def lemma_def(self, lemma):
        if lemma is None:
            return None
        diff = self.blob("lemma_defs_diff") or {}
        if lemma in diff:
            return diff[lemma]
        rec = self.lemma(lemma)
        return rec["definition"] if rec else None

    def suda_entries(self, word, lemma):
        keys = self.blob("suda_keys") or {}
        translators = self._meta["suda_translators"]
        bsize = self._meta["block"]["suda"]
        found, seen = [], set()
        for k, is_form in ((suda_key(word) if word else None, True), (suda_key(lemma) if lemma else None, False)):
            if not k:
                continue
            for idx in keys.get(k, ()):
                if idx in seen:
                    continue
                seen.add(idx)
                blk = self.blob(f"S:{idx // bsize}")
                adler, headword, greek, english, ti = blk[idx % bsize]
                entry = {
                    "adler": adler,
                    "headword": headword,
                    "greek": greek,
                    "english": english,
                    "translator": None if ti is None else translators[ti],
                }
                if is_form:
                    entry["form"] = True
                found.append(entry)
        return found[:3]

    def grammar(self, n):
        row = (self.blob(f"G:{n // BLOCK_SIZES['grammar']}") or {}).get(str(n))
        return row and dict(zip(("heading", "slug", "body", "previous", "next"), row), n=n)

    def has(self, kind, text):
        row = self.con.execute(
            "SELECT 1 FROM chunks WHERE kind = ? AND text = ? LIMIT 1", (kind, text)
        ).fetchone()
        return row is not None

    def raw_div(self, kind, text, div):
        row = self.con.execute(
            "SELECT div_end, rows FROM chunks WHERE kind = ? AND text = ? AND div_end >= ? "
            "ORDER BY div_end LIMIT 1",
            (kind, text, div),
        ).fetchone()
        if not row:
            return None
        div_end, blob = row
        bkey = (kind, text, div_end)
        if bkey not in self._buckets:
            self._buckets[bkey] = unpack(blob)
        return self._buckets[bkey].get(str(div))

    def rows(self, kind, text, div):
        """Decode a div's rows into dicts matching the reader's expected columns."""
        if kind == "translations":
            out = []
            for lang in self._meta["text_langs"].get(text, ()):
                out.extend(self.rows(f"tr:{lang}", text, div))
            return out
        p = self.raw_div(kind, text, div)
        if not p:
            return []
        if kind == "segments":
            dseq, refs, contents, speakers, paras = p
            seqs = undelta(dseq)
            return [
                {
                    "seq": seqs[i],
                    "ref": refs[i],
                    "content": contents[i],
                    "speaker": speakers[i] if speakers is not None else None,
                    "para": paras[i] if paras is not None else 0,
                }
                for i in range(len(seqs))
            ]
        if kind.startswith("tr:"):
            lang = kind[3:]
            dseq, contents = p
            seqs = undelta(dseq)
            return [{"seq": seqs[i], "lang": lang, "content": contents[i]} for i in range(len(seqs))]
        if kind == "translation_passages":
            dsf, spans, langs, contents, wts = p
            sfs = undelta(dsf)
            return [
                {
                    "seq_from": sfs[i],
                    "seq_to": sfs[i] + spans[i],
                    "lang": langs[i],
                    "content": contents[i],
                    "word_to": wts[i] if wts is not None else None,
                }
                for i in range(len(sfs))
            ]
        if kind == "notes":
            out = []
            for src, dpf, spans, seqs, bodies in p:
                pfs = undelta(dpf)
                for i in range(len(pfs)):
                    bp = bodies[i]
                    is_parts = isinstance(bp, list)
                    out.append({
                        "pos_from": pfs[i],
                        "pos_to": pfs[i] + spans[i],
                        "source": src,
                        "seq": seqs[i],
                        "body": None if is_parts else bp,
                        "parts": bp if is_parts else None,
                    })
            return out
        if kind == "words":
            dseq, wis, strongs, mids, lids = p
            seqs = undelta(dseq)
            out = []
            for i in range(len(seqs)):
                lem, gloss = self.dict_val("words.lemma", lids[i])
                out.append({
                    "seq": seqs[i],
                    "word_index": wis[i],
                    "strongs": strongs[i],
                    "morph": self.dict_val("words.morph", mids[i]),
                    "lemma": lem,
                    "gloss": gloss,
                })
            return out
        if kind == "treebank":
            dseq, wis, parts_sp, lids, pids, rids, hids, matches, forms_sp = p
            seqs = undelta(dseq)
            parts = unsparse(parts_sp, len(seqs))
            forms = unsparse(forms_sp, len(seqs))
            mnames = self._meta["match_names"]
            seg_words = None
            out = []
            for i in range(len(seqs)):
                form = forms.get(i)
                if form is None:
                    if seg_words is None:
                        seg_words = {s["seq"]: s["content"].split() for s in self.rows("segments", text, div)}
                    toks = seg_words.get(seqs[i], ())
                    wi = wis[i]
                    form = toks[wi] if 0 <= wi < len(toks) else None
                out.append({
                    "seq": seqs[i],
                    "word_index": wis[i],
                    "part": parts.get(i, 0),
                    "lemma": self.dict_val("treebank.lemma", lids[i]),
                    "postag": self.dict_val("treebank.postag", pids[i]),
                    "relation": self.dict_val("treebank.relation", rids[i]),
                    "head": self.dict_val("treebank.head", hids[i]),
                    "form": form,
                    "match": mnames[matches[i]] if matches is not None else None,
                })
            return out
        if kind == "auto_words" or kind.startswith("pw:"):
            dseq, wis, lids, mids, also_ids, alts_sp = p
            seqs = undelta(dseq)
            alts = unsparse(alts_sp, len(seqs))
            out = []
            for i in range(len(seqs)):
                lem, hw, defn = self.dict_val("auto.lemma", lids[i])
                if hw == 0:
                    hw = lem
                if defn == 0:
                    rec = self.lemma(lem)
                    defn = rec["definition"] if rec else None
                pos, morph = self.dict_val("auto.morph", mids[i])
                aid = also_ids[i] if also_ids is not None else 0
                also = self.dict_val("para.also", aid - 1) if aid else None
                out.append({
                    "seq": seqs[i],
                    "word_index": wis[i],
                    "lemma": lem,
                    "headword": hw,
                    "definition": defn,
                    "pos": pos,
                    "morph": morph,
                    "also": also,
                    "alt": alts.get(i),
                })
            return out
        if kind == "paraphrase_links":
            dseq, wis, dpseq, pis, ov_sp = p
            seqs = undelta(dseq)
            ovs = unsparse(ov_sp, len(seqs))
            para_toks = {r["seq"]: r["content"].split() for r in self.rows("tr:paraphrase", text, div)}
            out = []
            for i in range(len(seqs)):
                pseq = seqs[i] + dpseq[i]
                pi = pis[i]
                pw = ovs.get(i)
                if pw is None:
                    toks = para_toks.get(pseq, ())
                    pw = toks[pi] if 0 <= pi < len(toks) else ""
                out.append({
                    "seq": seqs[i],
                    "word_index": wis[i],
                    "para_seq": pseq,
                    "para_index": pi,
                    "para_word": pw,
                })
            return out
        if kind == "units":
            dseq, pieces, ds, dse, de, cut_sp, cont_sp = p
            seqs = undelta(dseq)
            cuts = unsparse_flags(cut_sp)
            conts = unsparse(cont_sp, len(seqs))
            seg_map = None
            out = []
            pe = 0
            for i in range(len(seqs)):
                s0 = pe + ds[i]
                s1 = s0 + dse[i]
                s2 = s1 + de[i]
                pe = s2
                c = conts.get(i)
                if c is None:
                    if seg_map is None:
                        seg_map = {s["seq"]: s["content"] for s in self.rows("segments", text, div)}
                    c = seg_map.get(seqs[i])
                out.append({
                    "seq": seqs[i],
                    "piece": pieces[i] if pieces is not None else 0,
                    "content": c,
                    "start": s0 / 100,
                    "speech_end": s1 / 100,
                    "end": s2 / 100,
                    "cut": 1 if i in cuts else 0,
                })
            return out
        raise ValueError(f"unknown chunk kind: {kind}")
