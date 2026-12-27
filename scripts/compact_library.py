#!/usr/bin/env python3
"""Export the library to one compact, device-optimized file, data/library_compact.sqlite:
everything the offline reader needs from data/library.sqlite and data/library_audio.sqlite
(texts, translations, notes, word cards, lemmas, Suda, timings), in ~half the size of the
v1 format. The server goes on using the full databases; this is the last step of a rebuild
(data/README.md). Hidden texts (texts.hidden) are left out.

    python3 scripts/compact_library.py            # writes it (preserving dict IDs), then checks it
    python3 scripts/compact_library.py --repack   # re-sorts dict IDs by frequency from scratch
    python3 scripts/compact_library.py --check    # only checks the one there
    python3 scripts/compact_library.py --no-check

Format (v2; scripts/compact_read.py and web/local/library.js read it):
  Two SQLite tables (1 KB pages), every payload zlib(UTF-8 JSON) with a 12-hex-char
  SHA-256 hash of its uncompressed JSON (for incremental sync via /api/compact/manifest):
    blobs(key TEXT PRIMARY KEY, hash TEXT NOT NULL, data BLOB NOT NULL)
        Metadata, small tables, and block-compressed lookup tables (suda in 64-row blocks,
        Monro's grammar in blocks of 32 sections,
        lemmas+lemma_notes in 128 FNV-1a hash buckets, stable dicts and lexicon in 512-row
        blocks; deduplicated lemma_aliases, lemma_defs_diff, auto.lemma).
    chunks(kind TEXT NOT NULL, text TEXT NOT NULL, div_end INTEGER NOT NULL, hash TEXT NOT NULL,
           rows BLOB NOT NULL, PRIMARY KEY (kind, text, div_end))
        Size-bucketed (~100 KB uncompressed) columnar chunks with delta-encoded seq/offsets,
        translations and para_words split by language (tr:<lang>, pw:<lang>), notes grouped
        by (lang, source) with native parsed parts, paraphrase_links eliding para_word,
        treebank eliding matching form, units using centisecond deltas without score.

  Its version: the start of the SHA-256 of what it holds (content_version), 16 hex digits,
  in the file's header: the first 8 as its application_id, the last 8 as its user_version
  (big-endian, bytes 68-71 and 60-63).

The check runs the actual JS reader (web/local/sqlite.js + web/local/library.js via Node)
on the built file and compares its API JSON against scripts/serve.py across every route and
a broad sample of books, word cards, paraphrase words, notes, and scholia.
"""
import argparse
import hashlib
import json
import random
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.parse
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compact_read import (  # noqa: E402
    BLOCK_SIZES,
    BUCKET_TARGET,
    SMALL_TABLES,
    fnv1a_32,
    pack_with_hash,
    unpack,
)

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / "data" / "library.sqlite"
LIBRARY_AUDIO = ROOT / "data" / "library_audio.sqlite"
OUT = ROOT / "data" / "library_compact.sqlite"
SOURCES = {"library": LIBRARY, "audio": LIBRARY_AUDIO}


def read_only(path):
    return sqlite3.connect(f"file:{urllib.parse.quote(str(path))}?mode=ro", uri=True)


def hidden_texts(con):
    cols = {row[1] for row in con.execute("PRAGMA table_info(texts)")}
    return {s for (s,) in con.execute("SELECT slug FROM texts WHERE hidden = 1")} if "hidden" in cols else set()


def not_hidden(name, cols, hidden):
    col = "slug" if name == "texts" else "text" if "text" in cols else None
    if not col or not hidden:
        return "1", []
    return f'"{col}" NOT IN ({", ".join("?" * len(hidden))})', sorted(hidden)


def table_exists(con, name):
    return con.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)).fetchone() is not None


def delta_encode(nums):
    out = []
    prev = 0
    for n in nums:
        out.append(n - prev)
        prev = n
    return out


def sparse_encode(pairs):
    """[(row_idx, value), ...] -> [[idx_delta, value], ...] or None if empty."""
    if not pairs:
        return None
    out = []
    prev = 0
    for i, v in pairs:
        out.append([i - prev, v])
        prev = i
    return out


def sparse_flags(indices):
    if not indices:
        return None
    out = []
    prev = 0
    for i in indices:
        out.append(i - prev)
        prev = i
    return out


def json_size(obj):
    return len(json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def write_bucketed_chunks(dst, kind, by_text_divs, target=BUCKET_TARGET):
    """Pack consecutive divs of each text into buckets up to ~target uncompressed bytes,
    keyed by (kind, text, div_end)."""
    rows_to_insert = []
    for text in sorted(by_text_divs):
        divs = sorted(by_text_divs[text].items())
        bucket = {}
        cur_bytes = 0
        last_div = None
        for div, payload in divs:
            sz = json_size(payload)
            if bucket and cur_bytes + sz > target:
                h, blob = pack_with_hash(bucket)
                rows_to_insert.append((kind, text, last_div, h, blob))
                bucket = {}
                cur_bytes = 0
            bucket[str(div)] = payload
            cur_bytes += sz
            last_div = div
        if bucket:
            h, blob = pack_with_hash(bucket)
            rows_to_insert.append((kind, text, last_div, h, blob))
    dst.executemany("INSERT INTO chunks VALUES (?, ?, ?, ?, ?)", rows_to_insert)


def content_version(con):
    """Start of SHA-256 of every logical item's uncompressed hash, so the same library
    built anywhere has the same version regardless of zlib implementation."""
    digest = hashlib.sha256(b"compact-v2.1")
    for key, h in con.execute("SELECT key, hash FROM blobs ORDER BY key"):
        digest.update(f"{key}\0{h}\0".encode("utf-8"))
    for kind, text, div_end, h in con.execute("SELECT kind, text, div_end, hash FROM chunks ORDER BY kind, text, div_end"):
        digest.update(f"{kind}\0{text}\0{div_end}\0{h}\0".encode("utf-8"))
    return digest.hexdigest()[:16]


def signed32(hex8):
    n = int(hex8, 16)
    return n - (1 << 32) if n >= 1 << 31 else n


def load_previous_dicts(path):
    """Load existing dict lists from a prior v2 compact DB so dict IDs remain stable across
    rebuilds (keeping unchanged parsing chunks byte-identical for incremental updates)."""
    if not path.is_file():
        return {}
    try:
        con = read_only(path)
        if not table_exists(con, "blobs"):
            con.close()
            return {}
        by_kind = defaultdict(list)
        for key, data in con.execute("SELECT key, data FROM blobs WHERE key LIKE 'D:%'"):
            _, dkind, bidx = key.split(":", 2)
            by_kind[dkind].append((int(bidx), unpack(data)))
        con.close()
    except (sqlite3.Error, ValueError, KeyError, OSError):
        return {}
    out = {}
    for dkind, blocks in by_kind.items():
        vals = []
        for _, blk in sorted(blocks):
            vals.extend(blk)
        out[dkind] = vals
    return out


def dict_key_from_json(dkind, v):
    """Convert a JSON-decoded dict entry back to its hashable Python key."""
    if v is None:
        return None
    if dkind == "para.also":
        return tuple((a, b, tuple(c)) for a, b, c in v)
    if isinstance(v, list):
        return tuple(v)
    return v


def build(out=OUT, repack=False):
    prev_dicts = {} if repack else load_previous_dicts(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=out.parent, prefix=out.name + ".", suffix=".tmp", delete=False) as tf:
        tmp = Path(tf.name)
    dst = sqlite3.connect(tmp)
    try:
        return _build_into(dst, tmp, out, prev_dicts)
    except BaseException:
        dst.close()
        tmp.unlink(missing_ok=True)
        raise


def _build_into(dst, tmp, out, prev_dicts):
    dst.execute("PRAGMA page_size = 1024")
    dst.execute("CREATE TABLE blobs (key TEXT PRIMARY KEY, hash TEXT NOT NULL, data BLOB NOT NULL)")
    dst.execute(
        "CREATE TABLE chunks (kind TEXT NOT NULL, text TEXT NOT NULL, div_end INTEGER NOT NULL, "
        "hash TEXT NOT NULL, rows BLOB NOT NULL, PRIMARY KEY (kind, text, div_end))"
    )

    lib_con = read_only(LIBRARY)
    aud_con = read_only(LIBRARY_AUDIO)
    hidden = hidden_texts(lib_con)

    def put_blob(key, obj):
        h, data = pack_with_hash(obj)
        dst.execute("INSERT INTO blobs VALUES (?, ?, ?)", (key, h, data))

    # 1. Small metadata tables -> blobs "t:<name>".
    for name in SMALL_TABLES:
        if not table_exists(lib_con, name):
            continue
        cols = [r[1] for r in lib_con.execute(f'PRAGMA table_info("{name}")')]
        where, params = not_hidden(name, cols, hidden)
        rows = [list(r) for r in lib_con.execute(f'SELECT * FROM "{name}" WHERE {where} ORDER BY rowid', params)]
        if name == "note_sources":  # with how many notes each has on its text
            counts = {(t, s): c for t, s, c in lib_con.execute("SELECT text, source, COUNT(*) FROM notes GROUP BY text, source")}
            text_at, id_at = cols.index("text"), cols.index("id")
            cols.append("count")
            for r in rows:
                r.append(counts.get((r[text_at], r[id_at]), 0))
        put_blob(f"t:{name}", [cols, rows])

    # recordings (intern repeated file & credit strings; drop unused frames).
    where, params = not_hidden("recordings", ["text"], hidden)
    rec_files, rec_credits = [], []
    rf_id, rc_id = {}, {}
    rec_rows = []
    for text, div, file_, credit in aud_con.execute(
        f"SELECT text, div, file, credit FROM recordings WHERE {where} ORDER BY text, div", params
    ):
        if file_ not in rf_id:
            rf_id[file_] = len(rec_files)
            rec_files.append(file_)
        if credit is None:
            ci = None
        else:
            if credit not in rc_id:
                rc_id[credit] = len(rec_credits)
                rec_credits.append(credit)
            ci = rc_id[credit]
        rec_rows.append([text, div, rf_id[file_], ci])
    put_blob("t:recordings", [rec_files, rec_credits, rec_rows])

    # text_periods -> compact map {slug: period} in meta.
    text_periods = {}
    if table_exists(lib_con, "text_periods"):
        where, params = not_hidden("text_periods", ["text"], hidden)
        text_periods = dict(lib_con.execute(f"SELECT text, period FROM text_periods WHERE {where}", params))

    # 2. Lemmas + lemma_notes + lemma_forms -> 128 FNV-1a hash buckets + alias map.
    lemmas_by_id = {}
    lemma_id_to_name = {}
    lemma_name_to_def = {}
    lemma_forms_map = {}
    if table_exists(lib_con, "lemmas"):
        notes_by_id = {}
        if table_exists(lib_con, "lemma_notes"):
            for lid, homer, bible, hn, bn, ours, epic in lib_con.execute(
                "SELECT lemma, homer, bible, homer_n, bible_n, ours, epic FROM lemma_notes"
            ):
                notes_by_id[lid] = (homer, bible, hn or 0, bn or 0, int(bool(ours)), int(bool(epic)))
        if table_exists(lib_con, "lemma_forms"):
            lemma_forms_map = dict(lib_con.execute("SELECT form, lemma FROM lemma_forms"))
        all_lemmas = lib_con.execute("SELECT id, lemma, n, definition FROM lemmas").fetchall()
        for lid, name, n, defn in all_lemmas:
            lemmas_by_id[lid] = (name, n, defn)
            lemma_id_to_name[lid] = name
            lemma_name_to_def[name] = defn
        # Build non-identity aliases and track which canonical lemmas are directly in lemma_forms.
        in_forms_names = set()
        lemma_aliases = {}
        for form, lid in sorted(lemma_forms_map.items()):
            canon = lemma_id_to_name.get(lid)
            if canon is None:
                continue
            if form == canon:
                in_forms_names.add(canon)
            else:
                lemma_aliases[form] = canon
        put_blob("lemma_aliases", lemma_aliases)

        # Hash-bucket lemmas into 128 buckets (FNV-1a of UTF-8 lemma), sorted inside each bucket.
        nbuckets = BLOCK_SIZES["lemmas"]
        buckets = [[] for _ in range(nbuckets)]
        for lid, name, n, defn in all_lemmas:
            buckets[fnv1a_32(name) % nbuckets].append((lid, name, n, defn))
        for bi, chunk in enumerate(buckets):
            chunk.sort(key=lambda r: r[1])
            blk = []
            for lid, name, n, defn in chunk:
                nt = notes_by_id.get(lid)
                in_f = 1 if name in in_forms_names else 0
                ours = nt[4] if nt else 0
                epic = nt[5] if nt else 0
                flags = in_f | (ours << 1) | (epic << 2)
                if nt and (nt[0] or nt[1]):
                    blk.append([name, n, defn, flags, nt[0], nt[1], nt[2], nt[3]])
                else:
                    blk.append([name, n, defn, flags])
            put_blob(f"L:{bi}", blk)

    # Helper to compute what Compact.lemma(form)["definition"] returns (for deduplication).
    def canonical_lemma_def(form):
        lid = lemma_forms_map.get(form)
        return lemmas_by_id[lid][2] if lid in lemmas_by_id else None

    # 3. Lexicon -> 512-ID blocks "X:<strongs // 512>".
    if table_exists(lib_con, "lexicon"):
        lex_blocks = defaultdict(dict)
        bsize = BLOCK_SIZES["lexicon"]
        for strongs, lemma, gloss, defn in lib_con.execute(
            "SELECT strongs, lemma, gloss, definition FROM lexicon ORDER BY strongs"
        ):
            lex_blocks[strongs // bsize][str(strongs)] = [lemma, gloss, defn]
        for bi, blk in sorted(lex_blocks.items()):
            put_blob(f"X:{bi}", blk)

    # 4. Suda + suda_keys -> dense 64-row blocks "S:<block>" + interned translators + suda_keys.
    suda_translators = []
    if table_exists(lib_con, "suda") and table_exists(lib_con, "suda_keys"):
        st_id = {}
        id_to_dense = {}
        suda_entries = []
        for idx, (sid, adler, hw, greek, eng, trans) in enumerate(
            lib_con.execute("SELECT id, adler, headword, greek, english, translator FROM suda ORDER BY id")
        ):
            id_to_dense[sid] = idx
            if trans is None:
                ti = None
            else:
                if trans not in st_id:
                    st_id[trans] = len(suda_translators)
                    suda_translators.append(trans)
                ti = st_id[trans]
            suda_entries.append([adler, hw, greek, eng, ti])
        bsize = BLOCK_SIZES["suda"]
        for bi in range(0, len(suda_entries), bsize):
            put_blob(f"S:{bi // bsize}", suda_entries[bi : bi + bsize])
        suda_keys = {}
        for k, entries in lib_con.execute("SELECT key, entries FROM suda_keys ORDER BY key"):
            suda_keys[k] = [id_to_dense[int(x)] for x in entries.split(",") if int(x) in id_to_dense]
        put_blob("suda_keys", suda_keys)

    # 4b. The grammars (Monro's; Benner's from 1001, Smyth's from 10001) -> blocks of 32 sections "G:<n // 32>", each section with those before and after it.
    if table_exists(lib_con, "grammar"):
        from serve import grammar_of
        bsize = BLOCK_SIZES["grammar"]
        rows = lib_con.execute("SELECT n, heading, slug, body FROM grammar ORDER BY n").fetchall()
        blocks = defaultdict(dict)
        for i, (n, heading, slug, body) in enumerate(rows):
            near = [rows[k][0] if 0 <= k < len(rows) and grammar_of(rows[k][0]) == grammar_of(n) else None for k in (i - 1, i + 1)]
            blocks[n // bsize][str(n)] = [heading, slug, json.loads(body), *near]
        for bi, blk in sorted(blocks.items()):
            put_blob(f"G:{bi}", blk)

    # 5. Segments (kept in memory for units & treebank elision, written bucketed).
    seg_content = {}  # (text, div, seq) -> content
    seg_words = {}  # (text, div, seq) -> list[str]
    seg_by_text = defaultdict(dict)
    where, params = not_hidden("segments", ["text"], hidden)
    tmp_segs = defaultdict(list)
    for text, div, seq, ref, content, speaker, para in lib_con.execute(
        f"SELECT text, div, seq, ref, content, speaker, para FROM segments WHERE {where} ORDER BY text, div, rowid",
        params,
    ):
        tmp_segs[(text, div)].append((seq, ref, content, speaker, para))
        seg_content[(text, div, seq)] = content
        seg_words[(text, div, seq)] = content.split()
    for (text, div), rows in tmp_segs.items():
        seqs = delta_encode([r[0] for r in rows])
        refs = [r[1] for r in rows]
        conts = [r[2] for r in rows]
        spks = [r[3] for r in rows]
        if not any(spks):
            spks = None
        paras = [r[4] for r in rows]
        if not any(paras):
            paras = None
        seg_by_text[text][div] = [seqs, refs, conts, spks, paras]
    write_bucketed_chunks(dst, "segments", seg_by_text)
    del seg_by_text, tmp_segs

    # 6. Translations: split by (text, lang) -> kind = "tr:<lang>", bucketed per text!
    para_toks = {}  # (text, div, seq) -> list[str] for lang='paraphrase'
    text_langs = defaultdict(set)
    tr_by_lang = defaultdict(lambda: defaultdict(dict))  # lang -> text -> div -> payload
    where, params = not_hidden("translations", ["text"], hidden)
    tmp_tr = defaultdict(list)
    for text, div, seq, lang, content in lib_con.execute(
        f"SELECT text, div, seq, lang, content FROM translations WHERE {where} ORDER BY text, div, rowid",
        params,
    ):
        tmp_tr[(lang, text, div)].append((seq, content))
        text_langs[text].add(lang)
        if lang == "paraphrase":
            para_toks[(text, div, seq)] = content.split()
    for (lang, text, div), rows in tmp_tr.items():
        tr_by_lang[lang][text][div] = [delta_encode([r[0] for r in rows]), [r[1] for r in rows]]
    for lang in sorted(tr_by_lang):
        write_bucketed_chunks(dst, f"tr:{lang}", tr_by_lang[lang])
    del tr_by_lang, tmp_tr

    # 7. Translation passages (bucketed per text).
    tp_by_text = defaultdict(dict)
    where, params = not_hidden("translation_passages", ["text"], hidden)
    tmp_tp = defaultdict(list)
    for text, div, sf, st, lang, content, wt in lib_con.execute(
        f"SELECT text, div, seq_from, seq_to, lang, content, word_to FROM translation_passages "
        f"WHERE {where} ORDER BY text, div, rowid",
        params,
    ):
        tmp_tp[(text, div)].append((sf, st, lang, content, wt))
    for (text, div), rows in tmp_tp.items():
        sfs = [r[0] for r in rows]
        spans = [r[1] - r[0] for r in rows]
        langs = [r[2] for r in rows]
        conts = [r[3] for r in rows]
        wts = [r[4] for r in rows]
        if all(w is None for w in wts):
            wts = None
        tp_by_text[text][div] = [delta_encode(sfs), spans, langs, conts, wts]
    write_bucketed_chunks(dst, "translation_passages", tp_by_text)
    del tp_by_text, tmp_tp

    # 8. Notes: grouped by (lang, source) per div, native parsed parts, body/parts union.
    src_lang = {}
    if table_exists(lib_con, "note_sources"):
        for text, sid, lang in lib_con.execute("SELECT text, id, lang FROM note_sources"):
            src_lang[(text, sid)] = lang or ""
    notes_by_text = defaultdict(dict)
    where, params = not_hidden("notes", ["text"], hidden)
    tmp_notes = defaultdict(lambda: defaultdict(list))
    for text, div, pf, pt, src, seq, body, parts in lib_con.execute(
        f"SELECT text, div, pos_from, pos_to, source, seq, body, parts FROM notes "
        f"WHERE {where} ORDER BY text, div, rowid",
        params,
    ):
        bp = json.loads(parts) if parts is not None else body
        tmp_notes[(text, div)][src].append((pf, pt, seq, bp))
    for (text, div), by_src in tmp_notes.items():
        groups = []
        for src in sorted(by_src, key=lambda s: (src_lang.get((text, s), ""), s)):
            rows = by_src[src]
            pfs = [r[0] for r in rows]
            spans = [r[1] - r[0] for r in rows]
            seqs = [r[2] for r in rows]
            bps = [r[3] for r in rows]
            groups.append([src, delta_encode(pfs), spans, seqs, bps])
        notes_by_text[text][div] = groups
    write_bucketed_chunks(dst, "notes", notes_by_text, target=150_000)
    del notes_by_text, tmp_notes

    # 9. Dict-backed parsing tables: collect rows first so we can frequency-sort every dict!
    dict_counts = defaultdict(Counter)

    # 9a. words
    where, params = not_hidden("words", ["text"], hidden)
    raw_words = defaultdict(list)
    used_word_lemmas = set()
    for text, div, seq, wi, strongs, morph, lemma, gloss in lib_con.execute(
        f"SELECT text, div, seq, word_index, strongs, morph, lemma, gloss FROM words "
        f"WHERE {where} ORDER BY text, div, rowid",
        params,
    ):
        wl = (lemma, gloss)
        dict_counts["words.morph"][morph] += 1
        dict_counts["words.lemma"][wl] += 1
        if lemma is not None:
            used_word_lemmas.add(lemma)
        raw_words[(text, div)].append((seq, wi, strongs, morph, wl))

    # 9b. treebank
    where, params = not_hidden("treebank", ["text"], hidden)
    raw_tb = defaultdict(list)
    used_tb_lemmas = set()
    match_names = [None]
    match_to_id = {None: 0}
    for text, div, seq, wi, part, lemma, postag, relation, head, form, match in lib_con.execute(
        f"SELECT text, div, seq, word_index, part, lemma, postag, relation, head, form, match FROM treebank "
        f"WHERE {where} ORDER BY text, div, rowid",
        params,
    ):
        dict_counts["treebank.lemma"][lemma] += 1
        dict_counts["treebank.postag"][postag] += 1
        dict_counts["treebank.relation"][relation] += 1
        dict_counts["treebank.head"][head] += 1
        if lemma is not None:
            used_tb_lemmas.add(lemma)
        if match not in match_to_id:
            match_to_id[match] = len(match_names)
            match_names.append(match)
        raw_tb[(text, div)].append((seq, wi, part, lemma, postag, relation, head, form, match))

    # 9c. auto_words & para_words (shared auto.lemma, auto.morph, para.also dicts)
    def clean_also(also_str):
        if not also_str:
            return None
        items = json.loads(also_str)
        if not items:
            return None
        # Keep only what automaticParsing uses: display lemma, definition, morph list.
        return tuple(
            (a.get("headword") or (a.get("lemma") or "").rstrip("0123456789"), a.get("definition"), tuple(a.get("morph") or ()))
            for a in items
        )

    def make_auto_lemma_key(lemma, hw, defn):
        hw_v = 0 if hw == lemma else hw
        cdef = canonical_lemma_def(lemma)
        def_v = 0 if (lemma in lemma_forms_map and defn == cdef) else defn
        return (lemma, hw_v, def_v)

    def parse_auto_stream(table, has_lang):
        if not table_exists(lib_con, table):
            return defaultdict(list)
        cols = {r[1] for r in lib_con.execute(f'PRAGMA table_info("{table}")')}
        where, params = not_hidden(table, ["text"], hidden)
        sel_also = "also" if "also" in cols else "NULL"
        sel_chk = "checked" if "checked" in cols else "NULL"
        sel_lang = "lang, " if has_lang else ""
        out = defaultdict(list)
        for row in lib_con.execute(
            f'SELECT text, div, {sel_lang}seq, word_index, lemma, headword, definition, pos, morph, '
            f'confidence, alternative, {sel_also}, {sel_chk} FROM "{table}" '
            f"WHERE {where} ORDER BY text, div, rowid",
            params,
        ):
            if has_lang:
                text, div, lang, seq, wi, lemma, hw, defn, pos, morph, conf, alt, also, chk = row
                key = (lang, text, div)
            else:
                text, div, seq, wi, lemma, hw, defn, pos, morph, conf, alt, also, chk = row
                key = (text, div)
            lk = make_auto_lemma_key(lemma, hw, defn)
            mk = (pos, morph)
            ak = clean_also(also)
            dict_counts["auto.lemma"][lk] += 1
            dict_counts["auto.morph"][mk] += 1
            if ak is not None:
                dict_counts["para.also"][ak] += 1
            # Keep alt only when automaticParsing would actually display it.
            other = (alt or "").rstrip("0123456789")
            lem_base = (lemma or "").rstrip("0123456789")
            show_alt = (
                other
                if (not chk and ak is None and conf is not None and conf < 0.6 and other and other != lem_base)
                else None
            )
            out[key].append((seq, wi, lk, mk, ak, show_alt))
        return out

    raw_auto = parse_auto_stream("auto_words", False)
    raw_para = parse_auto_stream("para_words", True)

    # Assign dict IDs: preserve existing IDs from previous build (filling any vacated slots
    # with new entries by frequency, then appending), or fresh frequency sort with --repack.
    dict_id = {}
    bsize = BLOCK_SIZES["dicts"]
    SENTINEL = object()
    for dkind, counter in sorted(dict_counts.items()):
        prev = prev_dicts.get(dkind)
        if prev:
            slots = [SENTINEL] * len(prev)
            kept = {}
            for i, raw_v in enumerate(prev):
                k = dict_key_from_json(dkind, raw_v)
                if k in counter and k not in kept:
                    slots[i] = k
                    kept[k] = i
            new_vals = [v for v, _ in counter.most_common() if v not in kept]
            ni = 0
            for i in range(len(slots)):
                if slots[i] is SENTINEL and ni < len(new_vals):
                    slots[i] = new_vals[ni]
                    kept[new_vals[ni]] = i
                    ni += 1
            while ni < len(new_vals):
                kept[new_vals[ni]] = len(slots)
                slots.append(new_vals[ni])
                ni += 1
            while slots and slots[-1] is SENTINEL:
                slots.pop()
            ordered = [None if s is SENTINEL else s for s in slots]
            dict_id[dkind] = kept
        else:
            ordered = [v for v, _ in counter.most_common()]
            dict_id[dkind] = {v: i for i, v in enumerate(ordered)}
        serial = [
            None if v is None else (
                [[a, b, list(c)] for a, b, c in v] if dkind == "para.also" else (list(v) if isinstance(v, tuple) else v)
            )
            for v in ordered
        ]
        for bi in range(0, len(serial), bsize):
            put_blob(f"D:{dkind}:{bi // bsize}", serial[bi : bi + bsize])

    # lemma_defs_diff: exact diff vs canonical_lemma_def across lemma_defs + queried lemmas.
    if table_exists(lib_con, "lemma_defs"):
        ldefs = dict(lib_con.execute("SELECT lemma, definition FROM lemma_defs"))
        diff = {}
        for l in sorted(set(ldefs) | used_tb_lemmas | used_word_lemmas):
            ld = ldefs.get(l)
            if ld != canonical_lemma_def(l):
                diff[l] = ld
        put_blob("lemma_defs_diff", diff)

    # Write words chunks.
    words_by_text = defaultdict(dict)
    wm_id, wl_id = dict_id.get("words.morph", {}), dict_id.get("words.lemma", {})
    for (text, div), rows in raw_words.items():
        words_by_text[text][div] = [
            delta_encode([r[0] for r in rows]),
            [r[1] for r in rows],
            [r[2] for r in rows],
            [wm_id[r[3]] for r in rows],
            [wl_id[r[4]] for r in rows],
        ]
    write_bucketed_chunks(dst, "words", words_by_text)
    del words_by_text, raw_words

    # Write treebank chunks (elide form when unused or equal to segment word).
    tb_by_text = defaultdict(dict)
    tl_id = dict_id.get("treebank.lemma", {})
    tp_id = dict_id.get("treebank.postag", {})
    tr_id = dict_id.get("treebank.relation", {})
    th_id = dict_id.get("treebank.head", {})
    for (text, div), rows in raw_tb.items():
        counts = Counter((r[0], r[1]) for r in rows)
        parts_sp = []
        forms_sp = []
        matches = []
        any_match = False
        for i, (seq, wi, part, lemma, postag, relation, head, form, match) in enumerate(rows):
            if part:
                parts_sp.append((i, part))
            if match is not None:
                any_match = True
            matches.append(match_to_id[match])
            if counts[(seq, wi)] > 1 or bool(match):
                toks = seg_words.get((text, div, seq), ())
                sw = toks[wi] if 0 <= wi < len(toks) else None
                if form != sw:
                    forms_sp.append((i, form))
        tb_by_text[text][div] = [
            delta_encode([r[0] for r in rows]),
            [r[1] for r in rows],
            sparse_encode(parts_sp),
            [tl_id[r[3]] for r in rows],
            [tp_id[r[4]] for r in rows],
            [tr_id[r[5]] for r in rows],
            [th_id[r[6]] for r in rows],
            matches if any_match else None,
            sparse_encode(forms_sp),
        ]
    write_bucketed_chunks(dst, "treebank", tb_by_text)
    del tb_by_text, raw_tb

    # Write auto_words and pw:<lang> chunks.
    al_id = dict_id.get("auto.lemma", {})
    am_id = dict_id.get("auto.morph", {})
    pa_id = dict_id.get("para.also", {})

    def pack_auto_rows(rows):
        also_col = [pa_id[r[4]] + 1 if r[4] is not None else 0 for r in rows]
        if not any(also_col):
            also_col = None
        alts_sp = [(i, r[5]) for i, r in enumerate(rows) if r[5] is not None]
        return [
            delta_encode([r[0] for r in rows]),
            [r[1] for r in rows],
            [al_id[r[2]] for r in rows],
            [am_id[r[3]] for r in rows],
            also_col,
            sparse_encode(alts_sp),
        ]

    aw_by_text = defaultdict(dict)
    for (text, div), rows in raw_auto.items():
        aw_by_text[text][div] = pack_auto_rows(rows)
    write_bucketed_chunks(dst, "auto_words", aw_by_text)
    del aw_by_text, raw_auto

    pw_by_lang = defaultdict(lambda: defaultdict(dict))
    for (lang, text, div), rows in raw_para.items():
        pw_by_lang[lang][text][div] = pack_auto_rows(rows)
    for lang in sorted(pw_by_lang):
        write_bucketed_chunks(dst, f"pw:{lang}", pw_by_lang[lang])
    del pw_by_lang, raw_para

    # 10. Paraphrase links (elide para_word wherever it matches tr:paraphrase).
    pl_by_text = defaultdict(dict)
    where, params = not_hidden("paraphrase_links", ["text"], hidden)
    tmp_pl = defaultdict(list)
    for text, div, seq, wi, pseq, pi, pword in lib_con.execute(
        f"SELECT text, div, seq, word_index, para_seq, para_index, para_word FROM paraphrase_links "
        f"WHERE {where} ORDER BY text, div, rowid",
        params,
    ):
        tmp_pl[(text, div)].append((seq, wi, pseq, pi, pword))
    for (text, div), rows in tmp_pl.items():
        overrides = []
        for i, (seq, wi, pseq, pi, pword) in enumerate(rows):
            toks = para_toks.get((text, div, pseq), ())
            if not (0 <= pi < len(toks) and toks[pi] == pword):
                overrides.append((i, pword))
        pl_by_text[text][div] = [
            delta_encode([r[0] for r in rows]),
            [r[1] for r in rows],
            [r[2] - r[0] for r in rows],
            [r[3] for r in rows],
            sparse_encode(overrides),
        ]
    write_bucketed_chunks(dst, "paraphrase_links", pl_by_text)
    del pl_by_text, tmp_pl, para_toks

    # 11. Units (drop unused score, centisecond deltas, sparse cut & non-matching content).
    units_by_text = defaultdict(dict)
    where, params = not_hidden("units", ["text"], hidden)
    tmp_u = defaultdict(list)
    for text, div, seq, piece, content, start, send, end, cut in aud_con.execute(
        f"SELECT text, div, seq, piece, content, start, speech_end, end, cut FROM units "
        f"WHERE {where} ORDER BY text, div, rowid",
        params,
    ):
        tmp_u[(text, div)].append((seq, piece, content, start, send, end, cut))
    for (text, div), rows in tmp_u.items():
        seqs, pcs, ds, dse, de = [], [], [], [], []
        cuts, conts = [], []
        pe = 0
        for i, (seq, piece, content, start, send, end, cut) in enumerate(rows):
            s0, s1, s2 = round(start * 100), round(send * 100), round(end * 100)
            seqs.append(seq)
            pcs.append(piece)
            ds.append(s0 - pe)
            dse.append(s1 - s0)
            de.append(s2 - s1)
            pe = s2
            if cut:
                cuts.append(i)
            if seg_content.get((text, div, seq)) != content:
                conts.append((i, content))
        units_by_text[text][div] = [
            delta_encode(seqs),
            pcs if any(pcs) else None,
            ds,
            dse,
            de,
            sparse_flags(cuts),
            sparse_encode(conts),
        ]
    write_bucketed_chunks(dst, "units", units_by_text)
    del units_by_text, tmp_u, seg_content, seg_words

    # 12. Write meta blob last.
    put_blob(
        "meta",
        {
            "format": 2,
            "block": BLOCK_SIZES,
            "text_langs": {t: sorted(ls) for t, ls in sorted(text_langs.items())},
            "match_names": match_names,
            "suda_translators": suda_translators,
            "text_periods": text_periods,
        },
    )

    lib_con.close()
    aud_con.close()
    dst.commit()
    version = content_version(dst)
    dst.execute(f"PRAGMA application_id = {signed32(version[:8])}")
    dst.execute(f"PRAGMA user_version = {signed32(version[8:])}")
    dst.execute("VACUUM")
    dst.close()
    tmp.replace(out)
    return out


def sizes(path):
    con = read_only(path)
    by = dict(con.execute("SELECT name, SUM(pgsize) FROM dbstat GROUP BY name"))
    chunks = dict(con.execute("SELECT kind, SUM(length(rows)) FROM chunks GROUP BY kind"))
    blobs = {}
    for key, sz in con.execute("SELECT key, length(data) FROM blobs"):
        group = key.split(":")[0] if ":" in key else key
        if group == "D":
            group = "dicts"
        elif group == "L":
            group = "lemmas+notes"
        elif group == "S":
            group = "suda"
        elif group == "G":
            group = "grammar"
        elif group == "X":
            group = "lexicon"
        elif group == "t":
            group = "small tables"
        blobs[group] = blobs.get(group, 0) + sz
    con.close()
    return by, chunks, blobs


NODE_HARNESS = r"""
const fs = require("fs");
const path = require("path");
const { SqliteFile } = require(path.join(process.argv[1], "web/local/sqlite.js"));
const { CompactLibrary, LocalApi } = require(path.join(process.argv[1], "web/local/library.js"));

(async () => {
  const dbPath = process.argv[2];
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  const fd = fs.openSync(dbPath, "r");
  const size = fs.fstatSync(fd).size;
  const readAt = async (at, len) => {
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, at);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  };
  const file = await SqliteFile.open(readAt, size);
  const api = new LocalApi(new CompactLibrary(file), input.sizes);
  const out = [];
  for (const route of input.routes) {
    out.push(await api.route(route));
  }
  fs.closeSync(fd);
  process.stdout.write(JSON.stringify(out));
})();
"""


def check(out=OUT, samples=400, seed=1):
    """Compare API JSON made by scripts/serve.py (from the full databases) against the
    actual JS reader (web/local/sqlite.js + web/local/library.js via Node) reading the
    compact file, across every route and a broad random sample. Also sanity-check
    compact_read.py against the file."""
    import serve
    from compact_read import Compact

    # Quick sanity check that compact_read.py opens and reads the file cleanly.
    cread = Compact(out)
    assert cread.table("texts"), "compact_read: empty texts"
    cread.close()

    rng = random.Random(seed)
    con = read_only(LIBRARY)
    hidden = hidden_texts(con)
    texts = [s for (s,) in con.execute("SELECT slug FROM texts ORDER BY sort") if s not in hidden]
    divs = {
        s: [n for (n,) in con.execute("SELECT DISTINCT div FROM segments WHERE text = ? ORDER BY div", (s,))]
        for s in texts
    }
    calls = [("library_json", (), "/api/library")]
    for s in texts:
        ns = divs[s]
        picks = ns if s == "iliad" else sorted({ns[0], rng.choice(ns)}) if ns else []
        for n in picks:
            calls.append(("text_json", (s, n), f"/api/text/{s}/{n}"))
            calls.append(("offline_json", (s, n), f"/api/offline/{s}/{n}"))
    calls += [("book_json", (b,), f"/api/book/{b}") for b in range(1, 25)]
    calls += [("words_json", ("iliad", 1), "/api/words/iliad/1")]
    where, params = not_hidden("", ["text"], hidden)
    for table in ("words", "treebank", "auto_words"):
        rows = con.execute(
            f"SELECT DISTINCT text, div, seq, word_index FROM {table} WHERE {where} ORDER BY random() LIMIT ?",
            (*params, samples),
        ).fetchall()
        calls += [("lexword_json", r, f"/api/lexword/{r[0]}/{r[1]}/{r[2]}/{r[3]}") for r in rows]
    if table_exists(con, "para_words"):
        for r in con.execute(
            f"SELECT text, div, lang, seq, word_index FROM para_words WHERE {where} ORDER BY random() LIMIT ?",
            (*params, samples),
        ).fetchall():
            calls.append(("paraword_json", r, f"/api/paraword/{r[0]}/{r[1]}/{r[2]}/{r[3]}/{r[4]}"))
    for text, div, a_, b_ in con.execute(
        f"SELECT text, div, pos_from, pos_to FROM notes WHERE {where} ORDER BY random() LIMIT ?",
        (*params, samples // 2),
    ).fetchall():
        calls.append(("notes_json", (text, div, a_, b_), f"/api/notes/{text}/{div}/{a_}-{b_}"))
    for b in range(1, 25):
        line = rng.randint(1, 400)
        calls.append(("scholia_json", (b, line), f"/api/scholia/{b}/{line}"))
    if table_exists(con, "grammar"):
        ns = {n + k for (n,) in con.execute("SELECT n FROM grammar") for k in (-1, 0, 1)}
        calls += [("grammar_json", (n,), f"/api/grammar/{n}") for n in sorted(ns)]  # (none 0, nor after the last)
        calls += [("grammar_index_json", (w,), f"/api/grammar/{w}") for w in ("contents", "text")]
    con.close()

    def canonical_json(obj):
        """Canonical JSON string matching JS JSON.stringify (whole floats like 2211.0 -> 2211,
        and dict keys stringified, since JSON has a single number type)."""
        def norm(x):
            if isinstance(x, float) and x.is_integer():
                return int(x)
            if isinstance(x, dict):
                return {str(k): norm(v) for k, v in x.items()}
            if isinstance(x, list):
                return [norm(v) for v in x]
            return x
        return json.dumps(norm(obj), ensure_ascii=False, sort_keys=True)

    # Run serve.py on the full databases.
    rec_sizes = serve.recording_sizes()
    expected = [canonical_json(getattr(serve, fn)(*args)) for fn, args, _ in calls]

    # Run the actual JS reader via Node on the compact file.
    payload = json.dumps({"sizes": rec_sizes, "routes": [r for _, _, r in calls]})
    proc = subprocess.run(
        ["node", "-e", NODE_HARNESS, str(ROOT), str(out)],
        input=payload.encode("utf-8"),
        capture_output=True,
        timeout=120,
    )
    if proc.returncode != 0:
        sys.stderr.write(proc.stderr.decode("utf-8", errors="replace"))
        return False
    js_results = json.loads(proc.stdout.decode("utf-8"))
    actual = [canonical_json(v) for v in js_results]

    differ = [
        (calls[i][2], expected[i][:240], actual[i][:240])
        for i in range(len(calls))
        if expected[i] != actual[i]
    ]
    counts = Counter(fn for fn, _, _ in calls)
    print(
        f"  JS LocalApi vs serve.py: {len(calls)} calls "
        f"({', '.join(f'{f} {n}' for f, n in counts.items())}): "
        + ("identical" if not differ else f"{len(differ)} DIFFER")
    )
    for d in differ[:10]:
        print("   ", d)
    return not differ


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="only check the compact file there")
    ap.add_argument("--no-check", action="store_true", help="write it without checking")
    ap.add_argument("--repack", action="store_true", help="re-sort dict IDs by frequency from scratch")
    ap.add_argument("--out", type=Path, default=OUT)
    args = ap.parse_args()
    if not args.check:
        t = time.time()
        build(args.out, repack=args.repack)
        print(f"wrote {args.out} ({args.out.stat().st_size / 1e6:.2f} MB) in {time.time() - t:.1f} s")
        by, chunks, blobs = sizes(args.out)
        full = sum(p.stat().st_size for p in SOURCES.values())
        print(f"  (the full databases: {full / 1e6:.1f} MB)")
        print("  chunks:")
        for kind, size in sorted(chunks.items(), key=lambda kv: -kv[1]):
            print(f"    {kind:22} {size / 1e6:6.2f} MB")
        print("  blobs:")
        for grp, size in sorted(blobs.items(), key=lambda kv: -kv[1]):
            print(f"    {grp:22} {size / 1e6:6.2f} MB")
        overhead = args.out.stat().st_size - sum(chunks.values()) - sum(blobs.values())
        print(f"  SQLite overhead:         {overhead / 1e6:6.2f} MB")
    if not args.no_check:
        print("checking:")
        if not check(args.out):
            sys.exit("the compact library does NOT match serve.py")
        print("the compact library matches serve.py identically")


if __name__ == "__main__":
    main()
