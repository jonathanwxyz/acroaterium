#!/usr/bin/env python3
"""Local server for the reader front end (web/).

    python3 scripts/serve.py [--port 8000]   then open http://localhost:8000/
    python3 scripts/serve.py --host 0.0.0.0  also reachable from other devices on the network
    python3 scripts/serve.py --show-hidden   the library lists the hidden texts too, greyed

Routes:
  /                    web/index.html, the library (and other files under web/; the
                       reader is web/read.html, at /<slug>/<n>)
  /<slug>/<n>          the reader, web/read.html: a text's book or chapter (?v=40-52: verses).
                       /<slug> alone: the book last read there. (read.html?text=<slug>&book=<n>,
                       the old address, still works: the page shows the new one)
  /api/library         JSON: the categories and their texts, from data/library.sqlite
                       (built by scripts/library.py from the local catalogue)
  /api/text/<slug>/<n> JSON: one book (division) of a library text: its segments, with
                       the shape of /api/book (verses), for the reader; where a recording
                       is aligned (data/library_audio.sqlite, scripts/align_library.py),
                       its URL, and timings per line (verse) or per sentence (prose:
                       a segment's "parts")
                       (the Iliad, text iliad, is one of them: with Gaza's paraphrase, its
                       verses' "paraphrase" and per-word equivalents, "glosses", Homeric
                       words sharing a paraphrase word, e.g. a verb in tmesis, sharing a
                       "groups" id)
  /api/notes/<slug>/<n>/<a>-<b>  JSON: a library text's notes on its segments a..b (seq),
                       shaped like /api/scholia
  /api/lexword/<slug>/<n>/<seq>/<i>  JSON: the parsing of word i (whitespace chunk) of a
                       segment, for the word card (the Iliad's treebank, with Gaza's word;
                       the New Testament: Robinson's parsing, Dodson's lexicon; ...)
  /api/lemmas?q=…&limit=  JSON: the library's search: the lemmas Morpheus finds what's typed
                       may be of, with its analyses, then those beginning so, accents and
                       capitals aside, or with words printed so, commonest first, each with
                       its count (and the word, where it's by one)
  /api/paraword/<slug>/<n>/<lang>/<seq>/<i>  JSON: the same for a word of a paraphrase
                       (lang: paraphrase, psellos, doukas, argument, ...; seq its line, or its
                       passage's first): the lemmatiser's parsing (para_words), else looked up
  /api/lookup?w=…&text=  JSON: a card (as /api/lexword's) for a word read outside a parsed
                       text (a paraphrase, the scholia, the Suda), worked out live: Morpheus's
                       lemmas for it, the likeliest first, the rest as "also"; text: the
                       text it's read beside, for the definitions' period
  /api/references/<lemma>?offset=&limit=&in=  JSON: the verses of every listed text with
                       a word of that lemma (as a word card's "references" gives it), by text;
                       in: part of the library only, named as a reading plan's target
  /api/book/<n>, /api/word/<b>/<l>/<i>, /api/scholia/<b>/<l>  the Iliad's, as they were
                       before it joined the library (/api/text/iliad, /api/lexword/iliad,
                       /api/notes/iliad), for clients that still ask for them
  /audio/<path>        a file under recordings/ (subfolders too), with HTTP Range support for seeking
  (/api/text and /api/book give the download each book is in: "download": {n, size, books})
  /api/words/<slug>/<n>  JSON: every word card of a book (or chapter), {"line/index": card},
                       for a download to keep (the cards then open offline)
  /api/offline/<slug>/<n>  JSON: what to save to read and hear part of a text offline,
                       a recording at a time (n: the first book it's for): those books' API
                       URLs ("pages") and the recording ("audio": [{url, size}]); /api/library
                       lists each text's ("downloads": [{n, size}])
  /api/lectionary/<YYYY-MM-DD>  JSON: that day's readings in the Orthodox lectionary
                       (the Ecumenical Patriarchate's, as the Greek Orthodox Archdiocese of
                       America's online chapel gives them), each a link to the passage in
                       the library; where the catalogue asks for it ("lectionary"); last, a
                       link to its apolytikia and kontakia (/api/text/hymns/<YYYYMMDD>: a
                       text made of the day's hymns, scripts/import_hymns.py; its words'
                       cards /api/lexword/hymns/<YYYYMMDD>/<line>/<i>, /api/words and
                       /api/images likewise)
  /api/plans/preview?target=…&days=…  JSON: a reading plan's days: a text (or a Testament) in
                       so many days, a reading a day (target: a slug, "<slug>:<from book>-<to
                       book>", "collection:<name>" or "category:<name>"). The plans, and the
                       bookmarks, are kept by each device, in its browser (web/shared.js)
  /api/anki?target=…&v=…&pictures=1&sentences=1&reverse=1&skip=&start=
                       an Anki deck (.apkg, scripts/anki.py) of the lemmas of part of the
                       library (target: as a plan's; v: some of a text's verses, "1-50, 60" or
                       "3:5-4:12"), a note per lemma, with its picture and the sentence it's
                       first met in where asked (reverse: a meaning → Greek card too; skip: the
                       library's commonest so many lemmas left out); a
                       lemma's note is the same in every deck, so Anki adds only the lemmas it
                       hasn't yet (start: the cards the device made before, where its new ones begin)
  /api/anki/preview?…  JSON: what that deck would hold ({title, lemmas, words, pictures, sample}),
                       of a single text, what its verses are and which there are ("parts"),
                       and whether it's poetry (Homer's: its forms are given in Attic)
  /api/compact         data/library_compact.sqlite (scripts/compact_library.py), the whole
                       library in one file, for an app to keep (with Range support; its
                       version, the start of its SHA-256, in X-Version and ETag; HEAD to ask
                       only that)
  /api/compact/sizes   JSON: {file: bytes} of the recordings there are, as the compact
                       library can't know them (the books' audio and downloads depend on them)
  POST /api/usage      the app's usage (web/shared.js): {visitor, events: [{id, t, e, page,
                       app, lang, online, text, book}]}, kept in data/usage.sqlite (no IP);
                       Grafana shows it (scripts/usage_titles.py)
"""
import argparse
import contextlib
import datetime
import gzip
import hashlib
import html
import json
import mimetypes
import re
import struct
import urllib.parse
import sqlite3
import threading
import unicodedata
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import anki
import headwords
import homeric_forms
import import_suda
import lectionary
import lemma_definitions
import morph
import morpheus
import paraphrases
import plans
from lectionary import (
    HYMNS,
    HYMNS_TITLE,
    LECTIONARY,
    LECTIONARY_CACHE,
    hymn_days,
    hymn_name,
    lectionary_settings,
    pascha,
)
from morph import (
    CATSS_CASE,
    CATSS_DEGREE,
    CATSS_GENDER,
    CATSS_MOOD,
    CATSS_NUMBER,
    CATSS_PERSON,
    CATSS_TENSE,
    CATSS_TYPE,
    CATSS_VOICE,
    MORPHEUS_WORDS,
    RELATIONS,
    ROBINSON_CASE,
    ROBINSON_GENDER,
    ROBINSON_MOOD,
    ROBINSON_NUMBER,
    ROBINSON_PERSON,
    ROBINSON_POS,
    ROBINSON_SUFFIX,
    ROBINSON_TENSE,
    ROBINSON_VOICE,
    UPOS_WORDS,
    catss_morph,
    letters,
    morpheus_morph,
    postag_morph,
    relation_label,
    robinson_morph,
)
from plans import VERSE_REF, plan_part, plan_units, shortLabel

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
RECORDINGS = ROOT / "recordings"
LIBRARY = ROOT / "data" / "library.sqlite"
LIBRARY_AUDIO = ROOT / "data" / "library_audio.sqlite"
LIBRARY_COMPACT = ROOT / "data" / "library_compact.sqlite"
LEMMA_IMAGES = ROOT / "data" / "lemma_images"
USAGE = ROOT / "data" / "usage.sqlite"
SHOW_HIDDEN = False  # --show-hidden: list the hidden texts too, marked (locally, never on the live site)

mimetypes.add_type("audio/ogg", ".opus")
mimetypes.add_type("audio/webm", ".webm")
mimetypes.add_type("application/manifest+json", ".webmanifest")

# Punctuation and editorial brackets around a paraphrase word, dropped in glosses.
EDGE_PUNCT = re.compile(r"^[^\w’']+|[^\w’']+$")


# The Iliad's routes from before it joined the library (/api/book, /api/word,
# /api/scholia): its JSON as those gave it, made from the library's.
ILIAD_FEATURES = ["audio", "paraphrase", "modern", "translation", "scholia", "words"]


def book_json(book):
    d = text_json("iliad", book)
    if not d:
        return None
    con = sqlite3.connect(LIBRARY)
    credits = dict(con.execute("SELECT lang, credit FROM translation_credits WHERE text = 'iliad'"))
    con.close()
    verses = [{"line": v["line"], "text": v["text"], "paraphrase": v.get("paraphrase"), "english": v.get("english"),
               "modern": v.get("modern"), **{k: v[k] for k in ("scholia", "start", "speechEnd", "end", "glosses", "groups")
                                             if k in v}}
              for v in d["verses"]]
    return {"book": book, "audio": d["audio"], "verses": verses, "translation": d["translation"], "text": "iliad",
            "title": d["title"], "author": d["author"], "eyebrow": d["eyebrow"], "form": d["form"], "cite": d["cite"],
            "features": ILIAD_FEATURES, "books": d["books"],
            "credits": [{"id": "translation-credit", "text": credits.get("en")},
                        {"id": "modern-credit", "text": credits.get("el")}],
            "notesCredit": d["notesCredit"], **({"download": d["download"]} if "download" in d else {})}


def word_json(book, line, index):
    return lexword_json("iliad", book, line, index)


def scholia_json(book, line):
    d = notes_json("iliad", book, line, line)
    if d is None:
        return None
    for src in d["sources"]:  # (lines as numbers)
        for n in src["notes"]:
            if "from" in n:
                n["from"], n["to"] = int(n["from"]), int(n["to"])
    return {"book": book, "line": line, **d}


_cache_lock = threading.Lock()
_table_cols = (None, {})  # (LIBRARY mtime_ns, {table: frozenset(cols)})
_allowed_images = (None, frozenset())  # (LIBRARY mtime_ns, frozenset(relative file paths))
_TEXT_COLUMNS = frozenset({"collection", "short", "eyebrow", "hidden"})
_KNOWN_TABLES = frozenset({"texts", "hymns", "auto_words", "hymn_words", "para_words", "treebank", "lemma_notes"})
_AUTO_TABLES = frozenset({"auto_words", "hymn_words", "para_words"})
MAX_COMPACT_ITEMS = 256
MAX_COMPACT_BYTES = 16 << 20
MAX_INT_PARAM = 10**9


@contextlib.contextmanager
def open_db(path=LIBRARY):
    """Open a SQLite database read-only, closing it on exit."""
    con = sqlite3.connect(f"file:{urllib.parse.quote(str(path))}?mode=ro", uri=True)
    try:
        yield con
    finally:
        con.close()


def table_columns(con, table):
    """Cached column names of a known table in LIBRARY, keyed by LIBRARY's mtime_ns."""
    global _table_cols
    if table not in _KNOWN_TABLES:
        raise ValueError(f"unknown table: {table}")
    stamp = LIBRARY.stat().st_mtime_ns if LIBRARY.exists() else None
    cached_stamp, cols_map = _table_cols
    if cached_stamp == stamp and table in cols_map:
        return cols_map[table]
    cols = frozenset(row[1] for row in con.execute(f"PRAGMA table_info({table})"))
    with _cache_lock:
        if _table_cols[0] != stamp:
            _table_cols = (stamp, {table: cols})
        else:
            _table_cols = (stamp, {**_table_cols[1], table: cols})
    return cols


def collection_of(con, column="collection"):
    """SQL for a column of texts (collection, short), or NULL in a library built before it existed."""
    if column not in _TEXT_COLUMNS:
        raise ValueError(f"unknown texts column: {column}")
    return column if column in table_columns(con, "texts") else "NULL"


def listed(con):
    """SQL for the texts the library lists: not the hidden ones, unless --show-hidden."""
    return "1" if SHOW_HIDDEN else f"{collection_of(con, 'hidden')} IS NOT 1"


def allowed_lemma_images():
    """Relative file paths under data/lemma_images/ belonging to non-hidden image sources."""
    global _allowed_images
    if not LIBRARY.exists():
        return frozenset()
    stamp = LIBRARY.stat().st_mtime_ns
    if _allowed_images[0] == stamp:
        return _allowed_images[1]
    try:
        with open_db(LIBRARY) as con:
            files = frozenset(f for (f,) in con.execute(
                "SELECT DISTINCT i.file FROM lemma_images i JOIN image_sources s USING (source) WHERE NOT s.hidden"))
    except sqlite3.OperationalError:
        files = frozenset()
    with _cache_lock:
        _allowed_images = (stamp, files)
    return files


def recording_sizes():
    """{file under recordings/: bytes} of the aligned recordings there are (listed texts only)."""
    if not LIBRARY_AUDIO.exists():
        return {}
    hidden = set()
    if not SHOW_HIDDEN and LIBRARY.exists():
        with open_db(LIBRARY) as lib:
            if "hidden" in table_columns(lib, "texts"):
                hidden = {s for (s,) in lib.execute("SELECT slug FROM texts WHERE hidden = 1")}
    with open_db(LIBRARY_AUDIO) as con:
        rows = con.execute("SELECT DISTINCT text, file FROM recordings").fetchall()
    files = {f for text, f in rows if text not in hidden}
    return {f: (RECORDINGS / f).stat().st_size for f in sorted(files) if (RECORDINGS / f).is_file()}


_compact_version = (None, None)  # ((size, mtime_ns), version)
_compact_manifest = (None, None)  # ((size, mtime_ns), manifest dict)


def compact_version():
    """The compact library's version, as compact_library.py wrote it in the file's header
    (the start of the SHA-256 of what it holds: the same library, built anywhere or bundled
    in the app, has the same version: mobile/android/app/build.gradle); in a file from
    before that, the start of the file's own SHA-256."""
    global _compact_version
    st = LIBRARY_COMPACT.stat()
    key = (st.st_size, st.st_mtime_ns)
    if _compact_version[0] == key:
        return _compact_version[1]
    with LIBRARY_COMPACT.open("rb") as f:
        header = f.read(72)
    if len(header) == 72 and (header[68:72] != bytes(4) or header[60:64] != bytes(4)):
        ver = (header[68:72] + header[60:64]).hex()
    else:
        digest = hashlib.sha256()
        with LIBRARY_COMPACT.open("rb") as f:
            while chunk := f.read(1 << 20):
                digest.update(chunk)
        ver = digest.hexdigest()[:16]
    with _cache_lock:
        _compact_version = (key, ver)
    return ver


def compact_manifest():
    """The compact library's item hashes and compressed sizes, for incremental updates."""
    global _compact_manifest
    if not LIBRARY_COMPACT.is_file():
        return None
    st = LIBRARY_COMPACT.stat()
    key = (st.st_size, st.st_mtime_ns)
    if _compact_manifest[0] == key:
        return _compact_manifest[1]
    with open_db(LIBRARY_COMPACT) as con:
        try:
            blobs = [list(r) for r in con.execute("SELECT key, hash, length(data) FROM blobs ORDER BY key")]
            chunks = [
                list(r)
                for r in con.execute(
                    "SELECT kind, text, div_end, hash, length(rows) FROM chunks ORDER BY kind, text, div_end"
                )
            ]
        except sqlite3.OperationalError:
            return None
    manifest = {"version": compact_version(), "size": st.st_size, "blobs": blobs, "chunks": chunks}
    with _cache_lock:
        _compact_manifest = (key, manifest)
    return manifest


def compact_items_body(req_bytes):
    """Build a length-prefixed binary batch of requested blobs and chunks from the compact
    library. Returns (status, version, body_bytes_or_none)."""
    if not LIBRARY_COMPACT.is_file():
        return HTTPStatus.NOT_FOUND, None, None
    try:
        req = json.loads(req_bytes.decode("utf-8"))
        if not isinstance(req, dict):
            return HTTPStatus.BAD_REQUEST, None, None
        want_ver = req.get("version")
        want_blobs = req.get("blobs") or []
        want_chunks = req.get("chunks") or []
        if not isinstance(want_blobs, list) or not isinstance(want_chunks, list):
            return HTTPStatus.BAD_REQUEST, None, None
        dedup_blobs = list(dict.fromkeys(want_blobs))
        if not all(isinstance(k, str) for k in dedup_blobs):
            return HTTPStatus.BAD_REQUEST, None, None
        dedup_chunks, seen_chunks = [], set()
        for item in want_chunks:
            if not isinstance(item, list) or len(item) != 3:
                return HTTPStatus.BAD_REQUEST, None, None
            kind, text, div_end = item
            if not isinstance(kind, str) or not isinstance(text, str) or isinstance(div_end, bool):
                return HTTPStatus.BAD_REQUEST, None, None
            ck = (kind, text, int(div_end))
            if ck not in seen_chunks:
                seen_chunks.add(ck)
                dedup_chunks.append(ck)
    except Exception:
        return HTTPStatus.BAD_REQUEST, None, None
    if len(dedup_blobs) + len(dedup_chunks) > MAX_COMPACT_ITEMS:
        return HTTPStatus.REQUEST_ENTITY_TOO_LARGE, None, None
    version = compact_version()
    if want_ver and want_ver != version:
        return HTTPStatus.CONFLICT, version, None
    out = bytearray()
    with open_db(LIBRARY_COMPACT) as con:
        try:
            for k in dedup_blobs:
                row = con.execute("SELECT hash, data FROM blobs WHERE key = ?", (k,)).fetchone()
                if not row:
                    return HTTPStatus.CONFLICT, version, None
                hdr = json.dumps(["b", k, row[0]], ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                if len(out) + 8 + len(hdr) + len(row[1]) > MAX_COMPACT_BYTES:
                    return HTTPStatus.REQUEST_ENTITY_TOO_LARGE, version, None
                out.extend(struct.pack(">I", len(hdr)))
                out.extend(hdr)
                out.extend(struct.pack(">I", len(row[1])))
                out.extend(row[1])
            for kind, text, div_end in dedup_chunks:
                row = con.execute(
                    "SELECT hash, rows FROM chunks WHERE kind = ? AND text = ? AND div_end = ?",
                    (kind, text, div_end),
                ).fetchone()
                if not row:
                    return HTTPStatus.CONFLICT, version, None
                hdr = json.dumps(["c", kind, text, div_end, row[0]], ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                if len(out) + 8 + len(hdr) + len(row[1]) > MAX_COMPACT_BYTES:
                    return HTTPStatus.REQUEST_ENTITY_TOO_LARGE, version, None
                out.extend(struct.pack(">I", len(hdr)))
                out.extend(hdr)
                out.extend(struct.pack(">I", len(row[1])))
                out.extend(row[1])
        except Exception:
            return HTTPStatus.BAD_REQUEST, version, None
    # Re-check version after reading so a concurrent rebuild never yields a mixed batch.
    if compact_version() != version:
        return HTTPStatus.CONFLICT, compact_version(), None
    return HTTPStatus.OK, version, bytes(out)


def library_json():
    if not LIBRARY.exists():
        return {"categories": [], "missing": True}
    con = sqlite3.connect(LIBRARY)
    books = {}
    for text, n, label in con.execute("SELECT text, n, label FROM divisions ORDER BY text, n"):
        books.setdefault(text, []).append({"n": n, "label": label})
    texts, collections = {}, {}
    downloads = downloads_of()
    for slug, title, author, category, reader, collection, hidden in con.execute(
            f"SELECT slug, title, author, category, reader, {collection_of(con)}, {collection_of(con, 'hidden')}"
            f" FROM texts WHERE {listed(con)} ORDER BY sort"):
        t = {"slug": slug, "title": title, "author": author, "reader": reader, "books": books.get(slug, [])}
        if hidden:  # (listed only with --show-hidden)
            t["hidden"] = True
        if slug in downloads:
            t["downloads"] = [{"n": i["n"], "size": i["size"]} for i in downloads[slug]]
        if collection:  # the texts of a collection (a Testament) go together, where its first one is
            if (category, collection) not in collections:
                collections[category, collection] = {"collection": collection, "title": collection, "texts": []}
                texts.setdefault(category, []).append(collections[category, collection])
            collections[category, collection]["texts"].append(t)
        else:
            texts.setdefault(category, []).append(t)
    cats = [{"name": name, "texts": texts.get(name, [])}
            for (name,) in con.execute("SELECT name FROM categories ORDER BY sort")]
    lectionary = lectionary_settings(con)
    con.close()
    return {"categories": cats,
            **({"lectionary": {k: lectionary.get(k) for k in ("category", "title")}} if lectionary else {})}


def downloads_of(slug=None):
    """{slug: [{"n", "divs", "file", "size"}, ...]}: what each text can be downloaded in, a
    recording at a time with the books it's for (a book of the Iliad or Odyssey; a Bible
    book's chapters, which share one), in book order; recordings that are there."""
    rows = []  # (text, div, file)
    if LIBRARY_AUDIO.exists():
        con = sqlite3.connect(LIBRARY_AUDIO)
        rows += con.execute("SELECT text, div, file FROM recordings WHERE ? IS NULL OR text = ? "
                            "ORDER BY text, div", (slug, slug)).fetchall()
        con.close()
    out, sizes = {}, {}
    for text, div, file in rows:
        if file not in sizes:
            sizes[file] = (RECORDINGS / file).stat().st_size if (RECORDINGS / file).is_file() else None
        if sizes[file] is None:
            continue
        items = out.setdefault(text, [])
        item = next((i for i in items if i["file"] == file), None)
        if item:
            item["divs"].append(div)
        else:
            items.append({"n": div, "divs": [div], "file": file, "size": sizes[file]})
    return out


def download_of(slug, n):
    """{"download": {n, size, books}}: the download a book is in (its recording's: for a
    Bible chapter, the whole book's), for the reader's own download button; or {}."""
    item = next((i for i in downloads_of(slug).get(slug, []) if n in i["divs"]), None)
    return {"download": {"n": item["n"], "size": item["size"], "books": len(item["divs"])}} if item else {}


def words_json(slug, n):
    """{"line/index": word card}: every word card of a book (or chapter), as /api/lexword
    gives each (line: its segment), for a download to keep: the cards then open offline."""
    out = {}
    if not LIBRARY.exists():
        return None
    with open_db(LIBRARY) as con:
        segs = [(line, text) for line, (_, _, text) in hymn_lines(con, n).items()] if slug == HYMNS else \
            con.execute("SELECT seq, content FROM segments WHERE text = ? AND div = ? AND seq > 0", (slug, n)).fetchall()
        for seq, content in segs:
            for i in range(len(content.split())):
                card = lexword_json(slug, n, seq, i, con=con)
                if card and (card.get("tokens") or "gloss" in card):  # (the Iliad's, with Gaza's word, all)
                    out[f"{seq}/{i}"] = card
    return out


def images_json(slug, n):
    """The pictures of a book's words' lemmas (lemma_images, from Anki decks: see
    scripts/import_anki_images.py), for the reader to show by a word: {"lemmas": [{lemma,
    images: [{src, source, headword}, …]}, …], "lines": {line: [for each word: a lemma's place
    in "lemmas", or [its place, the paraphrase's word it comes by], or null]}, "sources":
    {source: name}}; a lemma's pictures best deck first (image_sources.rank), but for a deck
    hidden; a word in parts (κἀγώ), its first part with pictures. A word without pictures of
    its own has its paraphrase's (Gaza's Attic for the Iliad's Homeric, paraphrase_links:
    μῆνιν, τὴν ὀργὴν: ὀργή), where a word of it (not the article) is a printed form of a lemma
    with pictures (lemma_inflections: as accented, else the lemma most so printed). Served
    only, never kept offline (the service worker leaves them to the network)."""
    if not LIBRARY.exists():
        return None
    con = sqlite3.connect(LIBRARY)
    try:
        shown = {lemma for (lemma,) in con.execute(
            "SELECT DISTINCT lemma FROM lemma_images JOIN image_sources USING (source) WHERE NOT hidden AND lemma IS NOT NULL")}
        rows = [r for r in (hymn_lemmas(con, n) if slug == HYMNS else con.execute("""
            SELECT w.seq, w.word_index, l.lemma FROM lemma_words w JOIN lemmas l ON l.id = w.lemma
            WHERE w.text = ? AND w.div = ? ORDER BY w.seq, w.word_index, w.part""", (slug, n))) if r[2] in shown]
        own = {(seq, index) for seq, index, _ in rows}
        # The paraphrase's words, for the words without pictures of their own.
        para = [r for r in con.execute(
            "SELECT seq, word_index, para_word FROM paraphrase_links WHERE text = ? AND div = ? "
            "ORDER BY seq, word_index, para_seq, para_index", (slug, n)) if (r[0], r[1]) not in own]
        printed = {}
        for word in {w for *_, w in para}:
            printed.setdefault(search_spelling(word.strip(PARA_PUNCT)), set()).add(word)
        forms = {}
        for i in range(0, len(printed), 500):
            keys = list(printed)[i:i + 500]
            for bare, lemma, form, k in con.execute(f"""
                    SELECT i.bare, l.lemma, i.form, i.n FROM lemma_inflections i JOIN lemmas l ON l.id = i.lemma
                    WHERE i.bare IN ({",".join("?" * len(keys))})""", keys):
                forms.setdefault(bare, []).append((form, k, lemma))
        via = {}
        for seq, index, word in para:
            if (seq, index) in via:
                continue
            w = unicodedata.normalize("NFC", unicodedata.normalize("NFD", word.strip(PARA_PUNCT)).replace("\u0300", "\u0301"))
            hits = forms.get(search_spelling(w), [])
            same = [h for h in hits if h[0] in (w, w.lower())]
            lemma = max(same or hits, key=lambda h: h[1])[2] if same or hits else None
            if lemma in shown and lemma != "ὁ":
                via[seq, index] = (lemma, word.strip(PARA_PUNCT))
        names = sorted({r[2] for r in rows} | {lemma for lemma, _ in via.values()})
        images = {}
        for i in range(0, len(names), 500):
            chunk = names[i:i + 500]
            for lemma, file, source, headword in con.execute(f"""
                    SELECT i.lemma, i.file, i.source, i.headword FROM lemma_images i JOIN image_sources s USING (source)
                    WHERE i.lemma IN ({",".join("?" * len(chunk))}) AND NOT s.hidden
                    ORDER BY s.rank, i.method != 'lemma', i.note, i.ord""", chunk):
                images.setdefault(lemma, []).append({"src": f"/lemma-images/{file}", "source": source, "headword": headword})
        sources = dict(con.execute("SELECT source, name FROM image_sources"))
    except sqlite3.OperationalError:  # a library without pictures
        return {"lemmas": [], "lines": {}, "sources": {}}
    finally:
        con.close()
    place = {lemma: i for i, lemma in enumerate(names)}
    lines = {}

    def put(seq, index, value):
        words = lines.setdefault(seq, [])
        words += [None] * (index + 1 - len(words))
        if words[index] is None:
            words[index] = value
    for seq, index, lemma in rows:
        put(seq, index, place[lemma])
    for (seq, index), (lemma, word) in via.items():
        put(seq, index, [place[lemma], word])
    return {"lemmas": [{"lemma": lemma, "images": images[lemma]} for lemma in names],
            "lines": lines, "sources": sources}


PARA_PUNCT = ".,;·:—–“”‘’'\"()[]⟨⟩«»"  # (round a paraphrase's word)


def hymn_lemmas(con, n):
    return lectionary.hymn_lemmas(con, n, cols_fn=table_columns)


def hymns_of(con, date):
    return lectionary.hymns_of(con, date, cols_fn=table_columns)


def hymn_lines(con, n):
    return lectionary.hymn_lines(con, n, cols_fn=table_columns)


def offline_json(slug, n):
    """What a text's download n (named by its first book) needs offline: its books (the
    reader's API for each) and its recording."""
    if not LIBRARY.exists():
        return None
    with open_db(LIBRARY) as con:
        row = con.execute("SELECT 1 FROM texts WHERE slug = ?", (slug,)).fetchone()
    item = next((i for i in downloads_of(slug).get(slug, []) if i["n"] == n), None)
    if not row or not item:
        return None
    q = urllib.parse.quote(slug)
    return {"slug": slug, "n": n, "pages": [f"/api/text/{q}/{d}" for d in item["divs"]] + [f"/api/words/{q}/{d}" for d in item["divs"]],
            "audio": [{"url": f"/audio/{urllib.parse.quote(item['file'])}", "size": item["size"]}],
            "size": item["size"]}


def hymns_text_json(n):
    """A date's hymns (n: YYYYMMDD) in the shape of text_json."""
    try:
        date = datetime.datetime.strptime(str(n), "%Y%m%d").date()
    except ValueError:
        return None
    if not LIBRARY.exists():
        return None
    with open_db(LIBRARY) as con:
        groups = hymns_of(con, date)
        try:
            parsed = any(con.execute("SELECT 1 FROM hymn_words WHERE div = ? AND seq = ? LIMIT 1", (h["n"], h["seq"])).fetchone()
                         for g in groups for h in g["hymns"])
        except sqlite3.OperationalError:
            parsed = False
    hymns = [(g, h) for g in groups for h in g["hymns"]]
    verses = [{"line": i + 1, "ref": g["title"] or HYMNS_TITLE, "text": h["text"], "para": True,
               "speaker": " · ".join(x.rstrip(".") for x in (hymn_name(h), (h["mode"] or "").replace(" ", "\u00a0"), h["poet"]) if x)}
              for i, (g, h) in enumerate(hymns)]
    if not verses:
        return None
    english = [{"from": i + 1, "to": i + 1, "text": h["english"]} for i, (_, h) in enumerate(hymns) if h.get("english")]
    return {"book": n, "text": HYMNS, "title": HYMNS_TITLE, "author": None, "form": "prose", "cite": "label",
            "eyebrow": HYMNS_TITLE, "features": (["words"] if parsed else []) + (["translation"] if english else []),
            "notesCredit": None, "books": [], "audio": None, "verses": verses, "translation": english,
            "credits": [{"text": "Text: AGES Initiatives (Digital Chant Stand)"}]
                       + ([{"text": "English: Fr. Seraphim Dedes, CC BY-NC-SA 4.0", "id": "translation-credit"}] if english else [])}


def hymn_parsing(n, line, index, con=None):
    """A word of a date's hymns page (n: YYYYMMDD, line: its hymn), as parsing_json gives a library text's."""
    if not LIBRARY.exists():
        return None
    if con is None:
        with open_db(LIBRARY) as own:
            return hymn_parsing(n, line, index, con=own)
    place = hymn_lines(con, n).get(line)
    if not place or not 0 <= index < len(place[2].split()):
        return None
    auto = automatic_parsing(HYMNS, place[0], place[1], index, table="hymn_words", con=con)
    word = place[2].split()[index]
    return {"word": word, "tokens": [auto]} if auto else \
        {"word": word, "tokens": [], "note": "Not parsed (the parsing doesn't have this word here)."}


def lectionary_json(day):
    """{"date", "title", "day", "day_gr", "readings": [{"kind", "label", "href"}]}."""
    if not LIBRARY.exists():
        return None
    with open_db(LIBRARY) as con:
        return lectionary.build_lectionary(con, day, cols_fn=table_columns)


def notes_json(slug, n, a, b):
    """A library text's notes on segments a..b, shaped like scholia_json."""
    if not LIBRARY.exists():
        return None
    con = sqlite3.connect(LIBRARY)
    sources = con.execute("SELECT id, siglum, name, lang FROM note_sources WHERE text = ? ORDER BY sort",
                          (slug,)).fetchall()
    ref = dict(con.execute("SELECT seq, ref FROM segments WHERE text = ? AND div = ?", (slug, n)))
    rows = con.execute("SELECT pos_from, pos_to, source, body, parts FROM notes "
                       "WHERE text = ? AND div = ? AND pos_from <= ? AND pos_to >= ? ORDER BY seq",
                       (slug, n, b, a)).fetchall()
    con.close()
    notes = {}
    for first, last, source, body, parts in rows:
        a, b = ref.get(first, str(first)), ref.get(last, str(last))  # (a note's lines may run past the book's)
        span = {"from": a, "to": b} if a != b else {}
        if parts:
            notes.setdefault(source, []).append({"parts": json.loads(parts), **span})
        else:
            m = LEMMA.fullmatch(body)
            notes.setdefault(source, []).append({"lemma": m[1].strip() if m else None,
                                                 "text": m[2] if m else body, **span})
    return {"sources": [{"id": sid, "siglum": siglum, "name": name, "lang": lang, "notes": notes[sid]}
                        for sid, siglum, name, lang in sources if sid in notes]}


def text_json(slug, n):
    if slug == HYMNS:
        return hymns_text_json(n)
    if not LIBRARY.exists():
        return None
    con = sqlite3.connect(LIBRARY)
    t = con.execute(f"SELECT title, author, form, cite, credit, notes_credit, {collection_of(con)}, "
                    f"{collection_of(con, 'short')}, {collection_of(con, 'eyebrow')} FROM texts "
                    "WHERE slug = ? AND reader = 'text'", (slug,)).fetchone()
    rows = con.execute("SELECT seq, ref, content, speaker, para FROM segments WHERE text = ? AND div = ? "
                       "ORDER BY seq", (slug, n)).fetchall() if t else []
    books = [{"n": b, "label": label} for b, label in con.execute(
        "SELECT n, label FROM divisions WHERE text = ? ORDER BY n", (slug,))]
    # How many notes each segment has (a note covering several counts for each).
    notes = {}
    for a, b in con.execute("SELECT pos_from, pos_to FROM notes WHERE text = ? AND div = ?", (slug, n)):
        for seq in range(a, b + 1):
            notes[seq] = notes.get(seq, 0) + 1
    has_notes = con.execute("SELECT 1 FROM note_sources WHERE text = ? LIMIT 1", (slug,)).fetchone()
    try:  # parsed words (a word card for each): the New Testament, the treebanked texts
        has_words = con.execute("SELECT 1 FROM words WHERE text = ? LIMIT 1", (slug,)).fetchone()
        has_words = has_words or con.execute("SELECT 1 FROM treebank WHERE text = ? LIMIT 1", (slug,)).fetchone()
        try:  # (or the lemmatiser's, where there's no gold parsing)
            has_words = has_words or con.execute("SELECT 1 FROM auto_words WHERE text = ? LIMIT 1", (slug,)).fetchone()
        except sqlite3.OperationalError:  # a library built before automatic parsing
            pass
    except sqlite3.OperationalError:  # a library built before there were any
        has_words = None
    translated, translation_credits = {"en": {}, "el": {}, "la": {}, "paraphrase": {}, "psellos": {}}, {}
    try:  # a translated verse under each verse: English, modern Greek, Latin, a second paraphrase (Psellos's)
        for seq, lang, content in con.execute("SELECT seq, lang, content FROM translations WHERE text = ? AND div = ?",
                                              (slug, n)):
            translated.setdefault(lang, {})[seq] = content
        translation_credits = dict(con.execute("SELECT lang, credit FROM translation_credits WHERE text = ?", (slug,)))
    except sqlite3.OperationalError:  # a library built before there were translations
        pass
    try:  # or English in passages of several lines, after the last line of each (Murray's Homer); one may
        # end within its last segment, after its word wordTo (a long speech's part, in prose)
        passages = [{"from": a, "to": b, "text": content, **({"wordTo": w} if w is not None else {})}
                    for a, b, content, w in con.execute(
            "SELECT seq_from, seq_to, content, word_to FROM translation_passages WHERE text = ? AND div = ? "
            "AND lang = 'en' ORDER BY seq_to, word_to IS NULL, word_to", (slug, n))]
    except sqlite3.OperationalError:
        try:  # (a library built before word_to)
            passages = [{"from": a, "to": b, "text": content} for a, b, content in con.execute(
                "SELECT seq_from, seq_to, content FROM translation_passages WHERE text = ? AND div = ? AND lang = 'en' "
                "ORDER BY seq_from", (slug, n))]
        except sqlite3.OperationalError:
            passages = []
    try:  # a paraphrase in paragraphs, each after its last line
        para_passages = [{"from": a, "to": b, "text": content} for a, b, content in con.execute(
            "SELECT seq_from, seq_to, content FROM translation_passages WHERE text = ? AND div = ? "
            "AND lang = 'paraphrase' ORDER BY seq_from", (slug, n))]
        # (and its summary of the book, before the first line: Doukas's)
        argument = con.execute("SELECT content FROM translation_passages WHERE text = ? AND div = ? "
                               "AND lang = 'argument'", (slug, n)).fetchone()
    except sqlite3.OperationalError:
        para_passages, argument = [], None
    doukas = False  # (beside a paraphrase line by line, passages under a toggle of their own: the Iliad's Doukas)
    if translated["paraphrase"] and not para_passages:
        try:
            para_passages = [{"from": a, "to": b, "text": content} for a, b, content in con.execute(
                "SELECT seq_from, seq_to, content FROM translation_passages WHERE text = ? AND div = ? "
                "AND lang = 'doukas' ORDER BY seq_from", (slug, n))]
            argument = con.execute("SELECT content FROM translation_passages WHERE text = ? AND div = ? "
                                   "AND lang = 'doukas-argument'", (slug, n)).fetchone()
            doukas = bool(para_passages)
        except sqlite3.OperationalError:
            pass
    english, modern, latin, paraphrase = translated["en"], translated["el"], translated["la"], translated["paraphrase"]
    psellos = translated["psellos"]
    try:  # a part's label in English, beside the Greek (the prayers: "cite": label)
        ref_labels = dict(con.execute("SELECT ref, label FROM ref_labels WHERE text = ? AND lang = 'en'", (slug,)))
    except sqlite3.OperationalError:  # a library built before there were any
        ref_labels = {}
    try:  # an edition's column where a segment begins (Migne's), greyed in the text
        marks = dict(con.execute("SELECT seq, mark FROM ref_marks WHERE text = ? AND div = ?", (slug, n)))
    except sqlite3.OperationalError:  # a library built before there were any
        marks = {}
    glosses, groups = paraphrase_glosses(con, slug, n)
    con.close()
    if not rows:
        return None
    title, author, form, cite, credit, notes_credit, collection, short, eyebrow = t
    recording, timed = library_audio(slug, n)
    verses = []
    for seq, ref, content, speaker, para in rows:
        v = {"line": seq, "ref": ref, "text": content,
             **({"speaker": speaker} if speaker else {}), **({"para": True} if para == 1 else {}),
             **({"br": True} if para == 2 else {}),  # (a new line in the paragraph)
             **({"scholia": notes[seq]} if seq in notes else {}),
             **({"mark": marks[seq]} if seq in marks else {})}
        if seq in english:
            v["english"] = english[seq]
        if seq in modern:
            v["modern"] = modern[seq]
        if seq in latin:
            v["latin"] = latin[seq]
        if seq in paraphrase:  # a paraphrase under the verse (Gaza's), and its word for each word
            v["paraphrase"] = paraphrase[seq]
        if seq in psellos:  # (the Iliad's second paraphrase, under a toggle of its own)
            v["psellos"] = psellos[seq]
        if seq in glosses:
            v["glosses"] = glosses[seq]
        if seq in groups:
            v["groups"] = groups[seq]
        pieces = timed.get(seq)
        if pieces and form == "verse":
            v.update(pieces[0][1])
        elif pieces:  # prose: the segment's sentences, each timed (their text is the segment's)
            v["parts"] = [{"text": text, **times} for text, times in pieces]
        verses.append(v)
    credits = [{"text": credit}] if credit else []
    # Shown while their translation is (as for the Iliad's).
    if doukas and translation_credits.get("doukas"):
        credits.append({"text": translation_credits["doukas"], "id": "doukas-credit"})
    elif para_passages and translation_credits.get("paraphrase"):
        credits.append({"text": translation_credits["paraphrase"], "id": "paraphrase-credit"})
    if psellos and translation_credits.get("psellos"):
        credits.append({"text": translation_credits["psellos"], "id": "psellos-credit"})
    if modern and translation_credits.get("el"):
        credits.append({"text": translation_credits["el"], "id": "modern-credit"})
    if latin and translation_credits.get("la"):
        credits.append({"text": translation_credits["la"], "id": "latin-credit"})
    if (english or passages) and translation_credits.get("en"):
        credits.append({"text": translation_credits["en"], "id": "translation-credit"})
    if recording and recording[1]:
        credits.append({"text": recording[1]})
    # The chapters of a book of the Bible share its recording: the reader goes on into the
    # next as it plays.
    # The other books of its collection (a Testament): the reader's title is a menu of them.
    with open_db(LIBRARY) as con:
        # (with each one's last book: the reader goes back to it from the start of the one after)
        members = [{"slug": s, "title": tt, "last": last} for s, tt, last in con.execute(
            f"SELECT slug, title, (SELECT MAX(n) FROM divisions WHERE text = slug) FROM texts "
            f"WHERE collection = ? AND {listed(con)} ORDER BY sort",
            (collection,))] if collection else []
    goes_on = False
    if recording and timed:
        following, after = library_audio(slug, n + 1)
        if following and following[0] == recording[0] and after:
            ends = max(t["end"] for pieces in timed.values() for _, t in pieces)
            starts = min(t["start"] for pieces in after.values() for _, t in pieces)
            goes_on = abs(starts - ends) < 2  # the recording reads it next (not, e.g., chapters in reverse)
    return {"book": n, "text": slug, "title": title, "author": author, "form": form, "cite": cite,
            **({"collection": collection, "collectionTexts": members} if collection else {}),
            **({"next": n + 1} if goes_on else {}),
            "eyebrow": eyebrow or (f"{author} · {title}" if author else title), **({"short": short} if short else {}),
            "features": (["scholia"] if has_notes else []) + (["audio"] if recording else [])
                        + (["paraphrase"] if paraphrase or para_passages else []) + (["psellos"] if psellos else [])
                        + (["doukas"] if doukas else [])
                        + (["words"] if has_words else []) + (["translation"] if english or passages else [])
                        + (["modern"] if modern else []) + (["latin"] if latin else []),
            "notesCredit": notes_credit, "books": books if len(books) > 1 else [],
            "audio": f"/audio/{urllib.parse.quote(recording[0])}" if recording else None,
            # The recording reads other books too (a book of the Bible, its chapters in one
            # file): the reader's timeline spans this one's verses, not the whole file.
            **({"clip": True} if recording and recording[2] > 1 else {}),
            **download_of(slug, n),
            **({"refLabels": {r: ref_labels[r] for r in dict.fromkeys(v["ref"] for v in verses) if r in ref_labels}}
               if ref_labels else {}),
            "verses": verses, "translation": passages,
            **({"paraphrasePassages": para_passages} if para_passages else {}),
            **({"paraphraseArgument": argument[0]} if argument else {}), "credits": credits}


def paraphrase_glosses(con, slug, n):
    """A book's words as its paraphrase renders them: {seq: {word_index: "words"}}, and the
    words that share a word of the paraphrase: {seq: {word_index: group id}} (word_groups)."""
    glosses, sharers = {}, {}
    try:
        rows = con.execute("SELECT seq, word_index, para_seq, para_index, para_word FROM paraphrase_links "
                           "WHERE text = ? AND div = ? ORDER BY seq, word_index, para_seq, para_index", (slug, n)).fetchall()
    except sqlite3.OperationalError:  # a library built before paraphrases
        return {}, {}
    for seq, wi, para_seq, para_index, word in rows:
        glosses.setdefault(seq, {}).setdefault(wi, []).append(EDGE_PUNCT.sub("", word))
        sharers.setdefault((para_seq, para_index), set()).add((seq, wi))
    return ({seq: {i: " ".join(w) for i, w in ws.items()} for seq, ws in glosses.items()},
            word_groups(sharers.values()))


def cut_of(con):
    """SQL for units.cut, or 0 in timings made before there was one."""
    return "cut" if "cut" in {r[1] for r in con.execute("PRAGMA table_info(units)")} else "0"


def library_audio(slug, n):
    """A library book's aligned recording, (file under recordings/, credit, how many
    books share the file) or None, and
    its timings: {seq: [(text, {start, speechEnd, end}), ...]} by sentence (one per line
    of verse)."""
    if not LIBRARY_AUDIO.exists():
        return None, {}
    con = sqlite3.connect(LIBRARY_AUDIO)
    try:
        rec = con.execute("SELECT file, credit, (SELECT count(*) FROM recordings o WHERE o.file = r.file) "
                          "FROM recordings r WHERE text = ? AND div = ?", (slug, n)).fetchone()
        if not rec or not (RECORDINGS / rec[0]).is_file():
            return None, {}
        timed = {}
        for seq, content, start, speech_end, end, cut in con.execute(
                f"SELECT seq, content, start, speech_end, end, {cut_of(con)} FROM units WHERE text = ? AND div = ? "
                "ORDER BY seq, piece", (slug, n)):
            timed.setdefault(seq, []).append(
                (content, {"start": round(start, 2), "speechEnd": round(speech_end, 2), "end": round(end, 2),
                           **({"cut": True} if cut else {})}))
        return rec, timed
    finally:
        con.close()


# "μῆνιν] παρὰ τὸ μένω …": the lemma (the words commented on) and the note.
LEMMA = re.compile(r"([^\]]{1,90})\]\s*(.*)", re.S)


def automatic_parsing(slug, n, seq, index, table="auto_words", lang=None, con=None):
    """The lemmatiser's parsing of a word without gold parsing (auto_words; the hymns':
    hymn_words; a paraphrase's: para_words, lang which), as a card's token."""
    if table not in _AUTO_TABLES:
        raise ValueError(f"unknown automatic parsing table: {table}")
    if con is None:
        with open_db(LIBRARY) as own:
            return automatic_parsing(slug, n, seq, index, table=table, lang=lang, con=own)
    try:
        columns = table_columns(con, table)
        row = con.execute(f"SELECT lemma, headword, definition, pos, morph, confidence, alternative, "
                          f"{'also' if 'also' in columns else 'NULL'}, {'checked' if 'checked' in columns else 'NULL'} FROM {table} "
                          "WHERE text = ? AND div = ? AND seq = ? AND word_index = ?" + (" AND lang = ?" if lang else ""),
                          (slug, n, seq, index, *([lang] if lang else []))).fetchone()
    except sqlite3.OperationalError:  # a library built before automatic parsing
        return None
    if not row:
        return None
    lemma, headword, definition, pos, morph, confidence, alternative, also, checked = row
    note = "Automatic parsing (may be wrong)."
    # The other readings the lemmatiser thinks worth showing, each in full (the card lists them).
    others = [{"lemma": a.get("headword") or (a.get("lemma") or "").rstrip("0123456789"), "definition": a.get("definition"),
               "morph": morpheus_morph(None, a.get("morph") or [])} for a in json.loads(also or "[]")]
    other = (alternative or "").rstrip("0123456789")
    if checked:
        pass
    elif others:
        note = "Automatic parsing, uncertain."
    elif confidence is not None and confidence < 0.6 and other and other != lemma.rstrip("0123456789"):
        note = f"Automatic parsing, uncertain: perhaps {other}."  # (not where it's only which λέγω)
    return {"form": None, "lemma": headword or lemma.rstrip("0123456789"), "definition": definition,
            "morph": morpheus_morph(pos, json.loads(morph or "[]")), "note": note, "_lemma": lemma,
            **({"also": others} if others else {})}


def treebank_match(con):
    """SQL for treebank.match, or NULL in a library built before it."""
    return "t.match" if "match" in table_columns(con, "treebank") else "NULL"


def paraphrase_word(con, slug, n, seq, index):
    """The words of a text's paraphrase rendering a word ([] if none), or None where the
    text has no paraphrase."""
    try:
        if not con.execute("SELECT 1 FROM paraphrase_links WHERE text = ? LIMIT 1", (slug,)).fetchone():
            return None
    except sqlite3.OperationalError:  # a library built before paraphrases
        return None
    return [w for (w,) in con.execute("SELECT para_word FROM paraphrase_links WHERE text = ? AND div = ? AND seq = ? "
                                       "AND word_index = ? ORDER BY para_seq, para_index", (slug, n, seq, index))]


def lexword_json(slug, n, seq, index, con=None):
    """A library text's word (or the hymns page's: n its date, seq its line): its parsing (the Iliad's and others': a hand-made treebank's;
    the New Testament: Robinson's, with Dodson's lexicon; the Septuagint: CATSS's, with its
    own lemmas and glosses) for the reader's card; each token's lemma with its references
    in every text ("references": {lemma, n}, for /api/references), where it has some."""
    card = hymn_parsing(n, seq, index, con=con) if slug == HYMNS else parsing_json(slug, n, seq, index, con=con)
    return complete_card(card, slug, con=con)


PARAPHRASE_PERIOD = "classical"  # (the paraphrases' Greek is Attic, not their text's: Gaza's, Psellos's, Doukas's)


def paraword_json(slug, n, lang, seq, index):
    """A paraphrase's word (its line's, or its passage's: seq the first line) as lexword_json
    gives a text's: the lemmatiser's parsing in its context (para_words, scripts/paraphrases.py),
    or, where it has none, looked up as any word (lookup_json)."""
    if not LIBRARY.exists():
        return None
    con = sqlite3.connect(LIBRARY)
    try:
        row = con.execute("SELECT content FROM translations WHERE text = ? AND div = ? AND seq = ? AND lang = ?",
                          (slug, n, seq, lang)).fetchone() \
            or con.execute("SELECT content FROM translation_passages WHERE text = ? AND div = ? AND seq_from = ? AND lang = ?",
                           (slug, n, seq, lang)).fetchone()
    except sqlite3.OperationalError:  # a library built before there were translations
        return None
    finally:
        con.close()
    chunks = row[0].split() if row else []
    if lang not in paraphrases.LINES + paraphrases.PASSAGES or not 0 <= index < len(chunks):
        return None
    auto = automatic_parsing(slug, n, seq, index, "para_words", lang)
    if not auto:
        return lookup_json(urllib.parse.urlencode({"w": chunks[index]}), PARAPHRASE_PERIOD)
    return complete_card({"word": chunks[index], "tokens": [auto]}, slug, PARAPHRASE_PERIOD)


def complete_card(card, slug, period=None, con=None):
    """A card from its parsing (parsing_json), each token with its lemma's references, its
    definition for the text's period (or the one given), and the Suda's entries."""
    if card and card.get("tokens"):
        if con is None:
            with open_db(LIBRARY) as own:
                return complete_card(card, slug, period=period, con=own)
        try:
            period = period or ("church" if slug == HYMNS else text_period(con, slug))
            for token in card["tokens"]:
                row = con.execute("SELECT l.lemma, l.n, l.id, l.definition FROM lemma_forms f JOIN lemmas l ON l.id = f.lemma "
                                  "WHERE f.form = ?", (token.pop("_lemma", None) or "",)).fetchone()
                if row:
                    token["references"] = {"lemma": row[0], "n": row[1]}
                    if period:
                        notes = con.execute("SELECT homer, bible, homer_n, bible_n, ours, epic FROM lemma_notes WHERE lemma = ?",
                                            (row[2],)).fetchone()
                        compose_definition(token, period, row[3], notes)
                suda = suda_entries(con, card["word"] if len(card["tokens"]) == 1 else None, row and row[0])
                if suda:
                    token["suda"] = suda
        except sqlite3.OperationalError:  # a library built before the lemma index
            for token in card["tokens"]:
                token.pop("_lemma", None)
    return card


SUDA_SHOWN = 3  # entries on a card at most


def suda_entries(con, word, lemma):
    """The Suda's entries on a word (import_suda.py), for its card: those on the word as printed
    first ("form": the Suda explains this very form, as Gaza a line's word), then those on its
    lemma; [{adler, headword, greek, english, translator, form?}] (the English the Suda On Line's), in
    Adler's order within each."""
    try:
        found, seen = [], set()
        for key, form in ((word and import_suda.suda_key(word), True), (lemma and import_suda.suda_key(lemma), False)):
            if not key or len(found) >= SUDA_SHOWN:
                continue
            row = con.execute("SELECT entries FROM suda_keys WHERE key = ?", (key,)).fetchone()
            for i in map(int, row[0].split(",")) if row else ():
                if i in seen:
                    continue
                seen.add(i)
                adler, headword, greek, english, translator = con.execute(
                    "SELECT adler, headword, greek, english, translator FROM suda WHERE id = ?", (i,)).fetchone()
                found.append({"adler": adler, "headword": headword, "greek": greek, "english": english,
                              "translator": translator, **({"form": True} if form else {})})
                if len(found) >= SUDA_SHOWN:
                    break
        return found
    except sqlite3.OperationalError:  # (a library without the Suda)
        return []


def text_period(con, slug):
    """A text's period (lemma_definitions.py's text_periods: homer, classical, bible, church), or None."""
    try:
        row = con.execute("SELECT period FROM text_periods WHERE text = ?", (slug,)).fetchone()
    except sqlite3.OperationalError:  # (a library built before it)
        return None
    return row and row[0]


PERIOD_LABELS = {"classical": "Classical", "bible": "Biblical", "homer": "Homeric"}


def compose_definition(token, period, classical, notes):
    """A word card's definition for the text it's read in (web/local/library.js does the same):
    its main line from the source of that text's Greek (Homer: Cunliffe's; Plato: ours or the short
    definition; the Bible: the word's own Dodson entry, else Dodson's or STEPBible's for the lemma;
    the Fathers and the services: ours, else the Bible's, else the short definition), then, as
    "periods", the others always in this order, Classical, Biblical, Homeric, each where the lemma is read
    in that part of the library and it adds a word."""
    homer, bible, homer_n, bible_n, ours, epic = notes or (None, None, 0, 0, 0, 0)
    own = token.get("definition")
    if period == "homer":
        main, key = (homer, "homer") if homer else (own or classical, "classical")
    elif period == "classical":
        main, key = classical or own, "classical"
    elif period == "bible":
        main, key = (own, "bible") if token.get("strongs") and own else (bible, "bible") if bible else (own or classical, "own")
    else:  # church
        main, key = (classical, "classical") if ours and classical else (bible, "bible") if bible else (classical or own, "classical")
    texts = {"bible": bible if (bible_n or 0) >= lemma_definitions.NOTE_MIN else None, "classical": classical,
             "homer": homer if (homer_n or 0) >= lemma_definitions.NOTE_MIN else None}
    seen, periods = lemma_definitions.content(main), []
    for k in ("classical", "bible", "homer"):
        text = texts[k]
        if k != key and text and text != main and lemma_definitions.content(text) - seen:
            periods.append([PERIOD_LABELS[k], text])
            seen |= lemma_definitions.content(text)
    # (a line that says all the main one says and more takes its place: κύριος in Plato, "lord, Lord,
    # master, sir" for "a lord, master")
    for k, (_, text) in enumerate(periods):
        if lemma_definitions.content(main) and lemma_definitions.content(main) <= lemma_definitions.content(text):
            main = periods.pop(k)[1]
            break
    token["definition"] = main
    if periods:
        token["periods"] = periods
    if epic:  # (a Homeric word: Homer's sense its only one, said so)
        token["register"] = "Homeric"


def references_json(lemma, query):
    """Every word of a lemma (as the lemma index spells it: a card's "references") in the
    texts the library lists: {lemma, definition, n, texts: [{slug, title, short, cite, books, n}], within,
    hits: [{slug, div, label, seq, ref, words: [word index, ...], content}], offset, more}, a
    verse (segment) a hit, in the library's order, from offset (limit verses). in: only
    those of part of the library, as a reading plan names it (plan_target: a category, a
    collection, a text, or some of its books; text=<slug> as in=<slug>), and within: {title,
    n, texts: {slug: n}}, the lemma's words there; else within is null."""
    if not LIBRARY.exists():
        return None
    q = urllib.parse.parse_qs(query)
    try:
        offset = min(10_000_000, max(0, int(q.get("offset", ["0"])[0] or 0)))
        limit = min(500, max(1, int(q.get("limit", ["100"])[0] or 100)))
    except ValueError:
        return None
    target = q.get("in", q.get("text", [None]))[0]
    with open_db(LIBRARY) as con:
        try:
            row = con.execute(f"SELECT l.id, {shown_definition(con, 'l')} FROM lemmas l WHERE l.lemma = ?",
                              (unicodedata.normalize("NFC", lemma),)).fetchone()
            if not row:
                return None
            lid, definition = row
            shown = listed(con)  # (texts' columns: lemma_words has none of those names)
            texts = con.execute(
                f"SELECT w.text, t.title, {collection_of(con, 'short')}, t.cite, "
                "(SELECT count(*) FROM divisions d WHERE d.text = w.text), count(*) FROM lemma_words w "
                f"JOIN texts t ON t.slug = w.text WHERE w.lemma = ? AND {shown} GROUP BY w.text ORDER BY t.sort",
                (lid,)).fetchall()
            where, params, within = "1", [], None
            if target:
                part = plan_target(con, target)
                if not part:
                    return None
                title, members, _ = part
                places = [(slug, books) for slug, _, _, books in members]
                where = " OR ".join("(w.text = ?" + (" AND w.div BETWEEN ? AND ?)" if books else ")") for _, books in places)
                params = [x for slug, books in places for x in (slug, *(books or ()))]
                counts = dict(con.execute(f"SELECT w.text, count(*) FROM lemma_words w JOIN texts t ON t.slug = w.text "
                                          f"WHERE w.lemma = ? AND {shown} AND ({where}) GROUP BY w.text", (lid, *params)))
                within = {"title": title, "n": sum(counts.values()), "texts": counts}
            verses = con.execute(
                f"SELECT w.text, w.div, w.seq, group_concat(DISTINCT w.word_index), s.ref, s.content, d.label "
                f"FROM lemma_words w JOIN texts t ON t.slug = w.text "
                f"JOIN segments s ON s.text = w.text AND s.div = w.div AND s.seq = w.seq "
                f"LEFT JOIN divisions d ON d.text = w.text AND d.n = w.div "
                f"WHERE w.lemma = ? AND {shown} AND ({where}) "
                "GROUP BY w.text, w.div, w.seq ORDER BY t.sort, w.div, w.seq LIMIT ? OFFSET ?",
                (lid, *params, limit + 1, offset)).fetchall()
            hits = [{"slug": slug, "div": div, "label": label, "seq": seq, "ref": ref,
                     "words": sorted(map(int, str(indexes).split(","))), "content": content}
                    for slug, div, seq, indexes, ref, content, label in verses[:limit]]
            extra = lemma_periods(con, [unicodedata.normalize("NFC", lemma)]).get(unicodedata.normalize("NFC", lemma), {})
        except sqlite3.OperationalError:  # a library built before the lemma index
            return None
    return {"lemma": unicodedata.normalize("NFC", lemma), "definition": definition, **extra, "n": sum(t[5] for t in texts),
            "texts": [{"slug": t[0], "title": t[1], "short": t[2], "cite": t[3], "books": t[4], "n": t[5]}
                      for t in texts],
            "within": within, "hits": hits, "offset": offset, "more": len(verses) > limit}


def search_spelling(word):
    """A word as the search has it: in small letters, without accents, breathings or other
    marks, σ for ς (library.py's search_key)."""
    return "".join(c for c in unicodedata.normalize("NFD", word.lower()) if not unicodedata.combining(c)).replace("ς", "σ")


def lemma_periods(con, lemmas):
    """{lemma: {"periods": [[label, text], …], "register": "Homeric"}}: how the Bible and Homer use
    each lemma, as its flashcard has it (lemma_notes), and whether it's a Homeric word; for the
    search and references, under the definition (as shown_definition gives it)."""
    out = {}
    try:
        for i in range(0, len(lemmas), 500):
            chunk = lemmas[i:i + 500]
            for lemma, notes, epic in con.execute(
                    f"SELECT l.lemma, n.notes, n.epic FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                    f"WHERE l.lemma IN ({','.join('?' * len(chunk))}) AND (n.notes IS NOT NULL OR n.epic = 1)", chunk):
                out[lemma] = {**({"periods": json.loads(notes)} if notes else {}), **({"register": "Homeric"} if epic else {})}
    except sqlite3.OperationalError:  # (a library built before lemma_definitions.py)
        pass
    return out


def shown_definition(con, alias):
    """SQL for a lemma's definition as the search and references show it: as the flashcards have it
    (lemma_notes.card, a period's that says all the definition says and more), else lemmas.definition."""
    return f"coalesce((SELECT n.card FROM lemma_notes n WHERE n.lemma = {alias}.id), {alias}.definition)" \
        if "card" in table_columns(con, "lemma_notes") else f"{alias}.definition"


def index_lemma(con, lemma):
    """(lemma, n, definition) of the lemma index's lemma for one Morpheus names: spelled so,
    or so in a parsing table (γίνομαι: γίγνομαι), or the one lemma of its letters; or None."""
    lemma = unicodedata.normalize("NFC", lemma)
    shown = shown_definition(con, "l")
    rows = (con.execute(f"SELECT l.lemma, l.n, {shown} FROM lemmas l WHERE l.lemma = ?", (lemma,)).fetchall()
            or con.execute(f"SELECT l.lemma, l.n, {shown} FROM lemma_forms f JOIN lemmas l ON l.id = f.lemma "
                           "WHERE f.form = ?", (lemma,)).fetchall()
            or con.execute(f"SELECT l.lemma, l.n, {shown} FROM lemmas l WHERE l.bare = ?", (search_spelling(lemma),)).fetchall())
    return rows[0] if len(rows) == 1 else None


_shortdefs = None


def shortdef(lemma):
    """The short definitions' (import_shortdefs.py, Logeion's) for a lemma the library has none
    for, where their list is at hand (data/raw); else None."""
    global _shortdefs
    if _shortdefs is None:
        with _cache_lock:
            if _shortdefs is None:
                import import_shortdefs
                _shortdefs = import_shortdefs.matcher() if import_shortdefs.RAW.exists() else False
    found = _shortdefs and _shortdefs(lemma)
    return found[0] if found else None


def lookup_json(query, period=None):
    """A word read anywhere but in a parsed text (a paraphrase, the scholia, the Suda): its card
    as lexword_json gives one, worked out as it's asked for (w: the word as printed; text: the
    text it's read beside, for its definitions' period). Out of context: Morpheus's lemmas for
    it, the likeliest first (the one the library's parsed texts most often print it as, else
    the commonest), with its analyses; the others under "also". Where Morpheus has nothing, the
    lemmas the library's texts print it for."""
    q = urllib.parse.parse_qs(query)
    word = unicodedata.normalize("NFC", EDGE_PUNCT.sub("", q.get("w", [""])[0].strip()))
    slug = q.get("text", [""])[0]
    if not word or len(word) > 64 or re.search(r"\s", word) or not LIBRARY.exists():
        return None
    con = sqlite3.connect(LIBRARY)
    try:
        period = period or ("church" if slug == HYMNS else text_period(con, slug))
        typed = search_spelling(word)
        try:  # how often the library prints this form as each lemma
            printed = dict(con.execute("SELECT l.lemma, i.n FROM lemma_inflections i JOIN lemmas l ON l.id = i.lemma "
                                       "WHERE i.bare = ?", (typed,)))
        except sqlite3.OperationalError:  # (a library built before the words as printed)
            printed = {}
        readings = []  # (lemma as indexed or Morpheus's, own definition, parses, indexed row)
        for a in morpheus.analyse(word):
            # (a compound as one word, its prefix's accent dropped: περί-κναίω, περικναίω)
            prefix, _, rest = a["lemma"].rpartition("-")
            lemma = unicodedata.normalize("NFC", unicodedata.normalize("NFD", prefix).replace("\u0301", "") + rest)
            row = index_lemma(con, lemma)
            own = con.execute("SELECT definition FROM lemma_defs WHERE lemma = ?", (lemma,)).fetchone()
            readings.append((row[0] if row else lemma, own and own[0], a["parses"], row))
        if not readings:  # (Morpheus doesn't know it: as the library's texts print it)
            for lemma in sorted(printed, key=lambda x: -printed[x]):
                readings.append((lemma, None, [], index_lemma(con, lemma)))
        if not readings:
            return {"word": word, "tokens": [], "note": "Not found (no lemma known for this form)."}
        # (Morpheus's lemmas spelled two ways as one: their analyses together)
        merged = {}
        for lemma, own, parses, row in readings:
            x = merged.setdefault(lemma, [lemma, own, [], row])
            x[1] = x[1] or own
            x[2] += [p for p in parses if p not in x[2]]
        readings = sorted(merged.values(), key=lambda r: (-printed.get(r[0], 0), -(r[3][1] if r[3] else 0)))

        def token(lemma, own, parses, row):
            # (each analysis a reading: "masc gen sg (epic)", its dialects left as said)
            morph = morpheus_morph(None, [re.sub(r"\s*\(.*\)$", "", p) for p in parses])
            t = {"form": word, "lemma": lemma.rstrip("0123456789"), "morph": morph,
                 "definition": own or (row and row[2]) or shortdef(lemma)}
            if row:
                lid, classical = con.execute("SELECT id, definition FROM lemmas WHERE lemma = ?", (row[0],)).fetchone()
                t["references"] = {"lemma": row[0], "n": row[1]}
                if period:
                    notes = con.execute("SELECT homer, bible, homer_n, bible_n, ours, epic FROM lemma_notes WHERE lemma = ?",
                                        (lid,)).fetchone()
                    compose_definition(t, period, classical, notes)
            return t

        first, *rest = readings
        main = token(*first)
        main["note"] = "Looked up out of context: the likeliest reading." if rest else "Looked up out of context."
        if rest:
            main["also"] = [{k: t[k] for k in ("lemma", "definition", "morph")} for t in map(lambda r: token(*r), rest)]
        if suda := suda_entries(con, word, main["references"]["lemma"] if "references" in main else main["lemma"]):
            main["suda"] = suda
        return {"word": word, "tokens": [main], "lookup": True}
    except sqlite3.OperationalError:  # a library built before the lemma index
        return None
    finally:
        con.close()


def lemmas_json(query):
    """The lemmas the library's search suggests for what's typed (q): first, where it's a
    word, every lemma Morpheus finds it may be of (λόγου: λόγος, λογόω), the commonest in
    the library first, each with its analyses (parses: "masc gen sg"); then those beginning
    so, whatever the accents, breathings and capitals (λογ, ΛΟΓ: λόγος, λογίζομαι, ...), or
    with words in the library printed so (λογου: λόγος; ειπ: λέγω): the one spelled so
    first, then those with a word printed so, then those with the most words beginning so.
    [{lemma, n, definition, form, parses}], at most limit (Morpheus's all, though), form
    the word printed so where the lemma isn't spelled so; n 0 for a lemma of Morpheus's
    the library hasn't (absent: true)."""
    if not LIBRARY.exists():
        return None
    q = urllib.parse.parse_qs(query)
    word = q.get("q", [""])[0].strip()
    typed = search_spelling(word)
    try:
        limit = min(50, max(1, int(q.get("limit", ["12"])[0] or 12)))
    except ValueError:
        return None
    if not typed or len(word) > 64:
        return []
    span = (typed, typed + "\U0010ffff")
    con = sqlite3.connect(LIBRARY)
    try:
        parsed = {}
        for a in morpheus.analyse(word) if not re.search(r"\s", word) else []:
            if row := index_lemma(con, a["lemma"]):
                lemma, n, definition = row
                x = parsed.setdefault(lemma, {"lemma": lemma, "n": n, "definition": definition,
                                              "form": None, "parses": []})
            else:
                definition = con.execute("SELECT definition FROM lemma_defs WHERE lemma = ?", (a["lemma"],)).fetchone()
                x = parsed.setdefault(a["lemma"], {"lemma": a["lemma"], "n": 0, "definition": definition and definition[0],
                                                   "form": None, "parses": [], "absent": True})
            if search_spelling(a["form"]) != search_spelling(x["lemma"]):
                x["form"] = a["form"]
            x["parses"] += [p for p in a["parses"] if p not in x["parses"]]
        try:
            rows = con.execute(
                "WITH hits (lemma, named, exact, n) AS ("
                "  SELECT id, 1, 2 * (bare = ?), n FROM lemmas WHERE bare >= ? AND bare < ?"
                "  UNION ALL SELECT lemma, 0, bare = ?, n FROM lemma_inflections WHERE bare >= ? AND bare < ?), "
                "best AS (SELECT lemma, max(named) AS named, max(exact) AS exact, "
                "  max(max(CASE WHEN named THEN n ELSE 0 END), total(CASE WHEN named THEN 0 ELSE n END)) AS score "
                "  FROM hits GROUP BY lemma ORDER BY exact DESC, score DESC LIMIT ?) "
                f"SELECT l.lemma, l.n, {shown_definition(con, 'l')}, CASE WHEN b.named THEN NULL ELSE "
                "  (SELECT form FROM lemma_inflections i WHERE i.lemma = b.lemma AND i.bare >= ? AND i.bare < ? "
                "   ORDER BY i.bare = ? DESC, i.n DESC LIMIT 1) END "
                "FROM best b JOIN lemmas l ON l.id = b.lemma ORDER BY b.exact DESC, b.score DESC, l.lemma",
                (typed, *span, typed, *span, limit + len(parsed), *span, typed)).fetchall()
        except sqlite3.OperationalError:  # a library built before the words as printed: the lemmas only
            rows = con.execute(f"SELECT l.lemma, l.n, {shown_definition(con, 'l')}, NULL FROM lemmas l "
                               "WHERE l.bare >= ? AND l.bare < ? ORDER BY l.bare = ? DESC, l.n DESC, l.lemma LIMIT ?",
                               (*span, typed, limit + len(parsed))).fetchall()
        rest = [{"lemma": lemma, "n": n, "definition": definition, "form": form}
                for lemma, n, definition, form in rows if lemma not in parsed]
        found = sorted(parsed.values(), key=lambda x: -x["n"]) + rest[:max(0, limit - len(parsed))]
        extra = lemma_periods(con, [x["lemma"] for x in found])  # (as the flashcards have them)
    except sqlite3.OperationalError:  # a library built before the lemma index (or its search)
        return None
    finally:
        con.close()
    return [{**x, **extra.get(x["lemma"], {})} for x in found]


def parsing_json(slug, n, seq, index, con=None):
    """A word's card as lexword_json gives it, but each token's lemma as its parsing table
    spells it ("_lemma"), not its references."""
    if not LIBRARY.exists():
        return None
    if con is None:
        with open_db(LIBRARY) as own:
            return parsing_json(slug, n, seq, index, con=own)
    try:
        seg = con.execute("SELECT content FROM segments WHERE text = ? AND div = ? AND seq = ?", (slug, n, seq)).fetchone()
        if not seg or not 0 <= index < len(seg[0].split()):
            return None
        word = seg[0].split()[index]
        row = con.execute("SELECT w.strongs, w.morph, l.lemma, l.gloss, l.definition, w.lemma, w.gloss, d.definition "
                          "FROM words w LEFT JOIN lexicon l ON l.strongs = w.strongs "
                          "LEFT JOIN lemma_defs d ON d.lemma = w.lemma "
                          "WHERE w.text = ? AND w.div = ? AND w.seq = ? AND w.word_index = ?",
                          (slug, n, seq, index)).fetchone()
        parts = [] if row else con.execute(
            f"SELECT t.form, t.lemma, t.postag, t.relation, t.head, d.definition, {treebank_match(con)} FROM treebank t "
            "LEFT JOIN lemma_defs d ON d.lemma = t.lemma "
            "WHERE t.text = ? AND t.div = ? AND t.seq = ? AND t.word_index = ? ORDER BY t.part",
            (slug, n, seq, index)).fetchall()
        gloss = paraphrase_word(con, slug, n, seq, index)
    except sqlite3.OperationalError:  # a library built before texts had parsed words
        return None
    # The word in the paraphrase (Gaza's), where the text has one.
    extra = {"gloss": " ".join(EDGE_PUNCT.sub("", w) for w in gloss) or None} if gloss is not None else {}
    if parts:  # a hand-made treebank's analysis
        # (as the treebank spells it where it's several, or matched to its text: the Iliad's)
        return {"word": word, **extra, "tokens": [{
            "form": form if len(parts) > 1 or match else word, "lemma": lemma, "definition": definition,
            **({"match": match} if match else {}),
            "morph": postag_morph(postag), "relation": relation, "role": relation_label(relation),
            "head": head or None, "root": head == "", "_lemma": lemma}
            for form, lemma, postag, relation, head, definition, match in parts]}
    if extra:  # (the Iliad: a word the treebank leaves out)
        return {"word": word, **extra, "tokens": []}
    if not row:
        auto = automatic_parsing(slug, n, seq, index, con=con)
        if auto:
            return {"word": word, "tokens": [auto]}
        return {"word": word, "tokens": [], "note": "Not parsed (the parsing doesn't have this word here)."}
    strongs, morph, lemma, gloss, definition, own_lemma, own_gloss, short = row
    indexed = own_lemma or lemma  # (as the lemma index has it)
    if own_lemma:  # the Septuagint: its own lemma; Strong's (and Dodson's entry) only where it's the same word
        if not lemma or letters(lemma) != letters(own_lemma):
            strongs = definition = None
        lemma, gloss, definition = own_lemma, own_gloss, definition or short or own_gloss
    catss = own_lemma is not None
    return {"word": word, "tokens": [{
        "form": word, "lemma": lemma, "strongs": strongs, "gloss": gloss, "definition": definition or gloss,
        "morph": (catss_morph if catss else robinson_morph)(morph) if morph else [], "code": morph,
        "_lemma": indexed}]}


def word_groups(sharer_sets):
    """Join Homeric words (line, word_index) that share any paraphrase word into
    groups (union-find). Returns {line: {word_index: group_id}} for groups of 2+."""
    parent = {}

    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for words in sharer_sets:
        first, *rest = words
        for w in rest:
            parent[find(w)] = find(first)
    members = {}
    for w in parent:
        members.setdefault(find(w), []).append(w)
    out = {}
    for gid, ws in enumerate(m for m in members.values() if len(m) > 1):
        for line, wi in ws:
            out.setdefault(line, {})[wi] = gid
    return out


def plan_target(con, target):
    return plans.plan_target(con, target, listed(con), collection_of(con))


def split_plan(con, target, days):
    return plans.split_plan(con, target, days, listed(con), collection_of(con))


def plan_preview(query):
    q = urllib.parse.parse_qs(query)
    try:
        target, days = q["target"][0], int(q["days"][0])
    except (KeyError, ValueError):
        return None
    if not LIBRARY.exists() or not 1 <= days <= 3660:
        return None
    with open_db(LIBRARY) as con:
        split = split_plan(con, target, days)
    return split and {**split, "days": len(split["portions"])}


# Flashcards: the lemmas of part of the library as an Anki deck (scripts/anki.py), a note
# per lemma, in the order first met, whose ids are the lemma's own, so that decks made from
# one text after another add only the lemmas not had before.
VERSE_PIECE = re.compile(r"(?:(\d+)[:.])?(\d+[a-z]*)(?:[ \t]*[-–][ \t]*(?:(\d+)[:.])?(\d+[a-z]*))?")
SENTENCE_STOP = ".;\u037e·\u0387!?"
SENTENCE_REACH = 30  # (words either side of a word, at most, of its sentence on a card)


def ref_key(ref):
    """(number, letters) of a ref ("12a": (12, "a")), or None for one that isn't numbered."""
    m = re.fullmatch(r"(\d+)([a-z]*)", ref or "")
    return (int(m[1]), m[2]) if m else None


def verse_ranges(verses, first_div):
    """[(low, high)] of (div, number, letters), for the verses asked for: "1-50, 60" (in the
    first book chosen), "3:5-4:12" (book:verse), each piece's book the one before's unless
    named. None if they don't read."""
    if "\r" in verses or "\n" in verses:
        return None
    ranges, div = [], first_div
    for piece in re.split(r"[ \t]*[,;][ \t]*", verses.strip()):
        m = VERSE_PIECE.fullmatch(piece)
        if not m:
            return None
        div = int(m[1]) if m[1] else div
        a = ref_key(m[2])
        if m[4]:
            end_div = int(m[3]) if m[3] else div
            b = ref_key(m[4])
        else:
            end_div, b = div, a
        ranges.append(((div, *a), (end_div, b[0], b[1] or "~")))  # ("~": 12 takes in 12a, 12b)
        div = end_div
    return ranges


def anki_selection(con, target, verses):
    """(title, [(slug, title, cite, form, labels, [(div, seq, ref)])]): the segments of part of
    the library (a reading plan's target), or of a text's verses there (verses, as
    verse_ranges reads them; a single text's only). None if there's no such, or no verses."""
    found = plan_target(con, target)
    if not found:
        return None
    title, texts, _ = found
    if verses and len(texts) != 1:
        return None
    out = []
    for slug, text_title, cite, books in texts:
        form = con.execute("SELECT form FROM texts WHERE slug = ?", (slug,)).fetchone()[0]
        labels = dict(con.execute("SELECT n, label FROM divisions WHERE text = ?", (slug,)))
        rows, section = [], None
        for div, seq, ref in con.execute("SELECT div, seq, ref FROM segments WHERE text = ? AND seq > 0 ORDER BY div, seq",
                                         (slug,)):
            if books and not books[0] <= div <= books[1]:
                continue
            if cite == "section":  # (a section's later segments: its ref; before the first, a prologue: 0, as the reader has it)
                if ref_key(ref) or not ref:
                    ref = section = ref or section or "0"
            rows.append((div, seq, ref))
        if verses:
            clean_verses = " ".join(verses.split())
            ranges = cite in ("line", "verse", "section") and verse_ranges(verses, books[0] if books else min(labels))
            if not ranges:
                return None
            rows = [r for r in rows if (k := ref_key(r[2])) and any(lo <= (r[0], *k) <= hi for lo, hi in ranges)]
            if not rows:
                return None
            one_book = books and books[0] == books[1] and ":" not in clean_verses
            title = f"{title}{':' if one_book and cite == 'verse' else ' '}{clean_verses}"  # (Ἰωάννης 3:1-16, Ἰλιάς Α 1-50)
        out.append((slug, text_title, cite, form, labels, rows))
    return title, out


def place_label(title, cite, labels, div, ref):
    """Where a segment is, as a card names it: Ἰλιάς Α 1, Γένεσις 1:1, Εὐθύφρων 2a."""
    if cite == "verse":
        return f"{title} {ref}" if ":" in (ref or "") else f"{title} {div}:{ref}"
    if cite == "label":
        return f"{title}, {ref}" if ref else title
    if cite == "section" and ref == "0":
        return f"{title}, πρόλογος"
    book = shortLabel(labels.get(div), div) if len(labels) > 1 else None
    return " ".join(x for x in (title, book, ref) if x)


def sentence_of(words, at, prose_breaks):
    """The sentence word at of words ([(seq, index, word)], a division's) is in, as HTML,
    the word in bold: from the stop before it (. ; · ? !, or a prose paragraph's start) to
    the one after, SENTENCE_REACH words either side at most (… where cut)."""
    def ends(k):  # (a sentence ends after word k)
        return words[k][2].rstrip("»”’\"')]⟩᾽").endswith(tuple(SENTENCE_STOP)) \
            or words[k + 1][0] != words[k][0] and words[k + 1][0] in prose_breaks
    a = at
    while a > 0 and at - a < SENTENCE_REACH and not ends(a - 1):
        a -= 1
    b = at
    while b < len(words) - 1 and b - at < SENTENCE_REACH and not ends(b):
        b += 1
    cut_before = a > 0 and not ends(a - 1)
    cut_after = b < len(words) - 1 and not ends(b)
    parts = [f"<b>{html.escape(w, False)}</b>" if k == at else html.escape(w, False)
             for k, (_, _, w) in enumerate(words[a:b + 1], a)]
    return ("… " if cut_before else "") + " ".join(parts) + (" …" if cut_after else "")


def anki_notes(con, selection, pictures, sentences, forms=True, skip=frozenset()):
    """The notes for a selection (anki_selection's): a lemma each, first met first, with its
    definition, where asked its picture (the best deck's; else, for the Iliad, its Gaza
    paraphrase's word's, as the reader shows them) and the sentence and place it's first met
    in, and (forms) a noun's or an adjective's dictionary form for the front (headwords.py: ὁ
    λόγος, -ου; ἀγαθός, -ή, -όν); none for the lemmas in skip (the commonest, known already).
    ([{lemma, fields, tags}], {media name: path}, words in all, lemmas left out)."""
    notes, media, seen, total, left = [], {}, {}, 0, set()
    slugs = [t[0] for t in selection[1]]
    text_lemmas = {}  # (one pass over the lemma index for them all: it has no index by text)
    for row in con.execute(f"SELECT w.text, w.div, w.seq, w.word_index, l.lemma, l.definition FROM lemma_words w "
                           f"JOIN lemmas l ON l.id = w.lemma WHERE w.text IN ({','.join('?' * len(slugs))}) "
                           "ORDER BY w.text, w.div, w.seq, w.word_index, w.part", slugs):
        text_lemmas.setdefault(row[0], []).append(row[1:])
    for slug, title, cite, form, labels, rows in selection[1]:
        first = len(notes)  # (this text's notes: from here)
        chosen = {(div, seq): ref for div, seq, ref in rows}
        divs = sorted({div for div, _, _ in rows})
        segments = {}
        for div, seq, content, para in con.execute("SELECT div, seq, content, para FROM segments WHERE text = ? AND seq > 0 "
                                                   "ORDER BY div, seq", (slug,)):
            if div in divs:
                segments.setdefault(div, []).append((seq, content, para))
        div_words, div_pos, div_breaks = {}, {}, {}
        if sentences:
            for div, segs in segments.items():
                ws = [(s, i, w) for s, content, _ in segs for i, w in enumerate(content.split())]
                div_words[div] = ws
                div_pos[div] = {(s, i): k for k, (s, i, _) in enumerate(ws)}
                div_breaks[div] = {s for s, _, para in segs if para} if form == "prose" else set()
        by_word = {}
        for div, seq, index, lemma, definition in text_lemmas.get(slug, []):
            if (div, seq) not in chosen:
                continue
            total += 1
            by_word.setdefault((div, seq, index), []).append(lemma)
            if lemma in seen or lemma in left:
                continue
            if lemma in skip:
                left.add(lemma)
                continue
            seen[lemma] = len(notes)
            fields = {"Lemma": html.escape(lemma), "Definition": html.escape(definition or "")}
            if sentences:
                at = div_pos.get(div, {}).get((seq, index))
                if at is not None:
                    fields["Sentence"] = sentence_of(div_words[div], at, div_breaks[div])
                fields["Reference"] = html.escape(place_label(title, cite, labels, div, chosen[div, seq]))
            notes.append({"lemma": lemma, "fields": fields, "tags": [f"acroaterium::{slug}"]})
        if pictures:
            # The Gaza paraphrase's word's pictures, for the Iliad's words without their own.
            borrowed = {}
            if con.execute("SELECT 1 FROM paraphrase_links WHERE text = ? LIMIT 1", (slug,)).fetchone():
                for div in divs:
                    shown = images_json(slug, div)
                    for seq, line in shown["lines"].items():
                        for index, value in enumerate(line):
                            if isinstance(value, list):
                                for lemma in by_word.get((div, seq, index), []):
                                    borrowed.setdefault(lemma, shown["lemmas"][value[0]]["lemma"])
            img_root = LEMMA_IMAGES.resolve()
            need_pics = sorted({n["lemma"] for n in notes[first:]} | set(borrowed.values()))
            pics = pictures_of(con, need_pics)
            for note in notes[first:]:
                lemma = note["lemma"]
                file = pics.get(lemma) or (lemma in borrowed and pics.get(borrowed[lemma]))
                if file:
                    pic_path = (LEMMA_IMAGES / file).resolve()
                    if pic_path.is_relative_to(img_root) and pic_path.is_file():
                        name = "acroaterium-" + file.replace("/", "-")
                        media[name] = pic_path
                        note["fields"]["Picture"] = f'<img src="{html.escape(name)}">'
    if forms:
        add_forms(con, notes)
        epic = lemma_rows(con, "SELECT l.lemma, n.epic FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                               "WHERE n.epic = 1 AND l.lemma IN ({})", [n["lemma"] for n in notes])
        add_homeric_forms(con, notes, epic=epic)
        add_homeric_label(con, notes, epic=epic)
    add_synonyms(con, notes)  # (by the definition as the lemmas have it, before a period's takes its place)
    add_periods(con, notes)
    return notes, media, total, len(left)


def add_forms(con, notes):
    """A noun's or an adjective's dictionary form (ὁ λόγος, -ου; ἀγαθός, -ή, -όν) as notes' Form; or
    ours (data/lemma_definitions.tsv: lemma_notes.front), "-" none (μήν: a particle and a noun)."""
    kinds = lemma_kinds(con)
    fronts = lemma_rows(con, "SELECT l.lemma, n.front FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                             "WHERE n.front IS NOT NULL AND l.lemma IN ({})", [n["lemma"] for n in notes])
    made = headwords.headwords([(n["lemma"], *kinds.get(n["lemma"], ("other", {}))) for n in notes if n["lemma"] not in fronts])
    for note in notes:
        front = fronts.get(note["lemma"], made.get(note["lemma"]))
        if front and front != "-":
            note["fields"]["Form"] = html.escape(front)


def lemma_rows(con, sql, lemmas):
    """{lemma: value} for a query of lemmas ({} for their placeholders), in chunks; {} in a library without its table."""
    out = {}
    try:
        for i in range(0, len(lemmas), 500):
            chunk = lemmas[i:i + 500]
            out.update(con.execute(sql.format(",".join("?" * len(chunk))), chunk))
    except sqlite3.OperationalError:  # (a library built before scripts/lemma_definitions.py)
        pass
    return out


# A Homeric word's label under its Greek on the card's front (lemma_notes.epic, lemma_definitions.py):
# in the Form field and styled where it stands, so that the note type stays as decks already
# imported have it (a field or a style of its own would make Anki add another).
HOMERIC_LABEL = ('<div style="font: 600 0.32em/1.9 system-ui, sans-serif; letter-spacing: 0.14em; '
                 'text-transform: uppercase; color: #9a7b4f;">Homeric</div>')


def add_homeric_forms(con, notes, epic=None):
    """A noun's or an adjective's forms as Homer has them (scripts/homeric_forms.py): a Homeric
    word's as its Form (ὁ βρότος, -οιο / -ου), another's at the head of its Homeric line, where
    they differ from the Attic ones its Form gives (πόλεμος, -οιο / -ου)."""
    kinds = lemma_kinds(con)
    if epic is None:
        epic = lemma_rows(con, "SELECT l.lemma, n.epic FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                               "WHERE n.epic = 1 AND l.lemma IN ({})", [n["lemma"] for n in notes])
    try:
        found = homeric_forms.homeric(con, LIBRARY.stat().st_mtime, [
            (n["lemma"], kinds.get(n["lemma"], ("other", {}))[0], html.unescape(n["fields"].get("Form", "")) or None)
            for n in notes], epic)
    except sqlite3.OperationalError:  # (a library without the treebanks or the lemma index)
        return
    for note in notes:
        front, line = found.get(note["lemma"], (None, None))
        if front:
            note["fields"]["Form"] = html.escape(front)
        if line:
            note["homeric_forms"] = line


def add_homeric_label(con, notes, epic=None):
    """"Homeric" under a Homeric word's Greek (one LSJ cites from Homer and the epic poets only)."""
    if epic is None:
        epic = lemma_rows(con, "SELECT l.lemma, n.epic FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                               "WHERE n.epic = 1 AND l.lemma IN ({})", [n["lemma"] for n in notes])
    for note in notes:
        if note["lemma"] in epic:
            note["fields"]["Form"] = (note["fields"].get("Form") or html.escape(note["lemma"])) + HOMERIC_LABEL


def add_periods(con, notes):
    """How Homer and the Bible use a lemma, where it differs from its definition (lemma_notes, scripts/
    lemma_definitions.py), as notes' Periods: "Homeric: to take, grasp; to kill, slay"."""
    found = lemma_rows(con, "SELECT l.lemma, n.notes FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                            "WHERE n.notes IS NOT NULL AND l.lemma IN ({})", [n["lemma"] for n in notes])
    # (a period's line that says all the definition says and more: the card's definition instead)
    cards = lemma_rows(con, "SELECT l.lemma, n.card FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                            "WHERE n.card IS NOT NULL AND l.lemma IN ({})", [n["lemma"] for n in notes])
    for note in notes:
        if note["lemma"] in cards:
            note["fields"]["Definition"] = html.escape(cards[note["lemma"]])
        lines = json.loads(found[note["lemma"]]) if note["lemma"] in found else []
        if forms := note.get("homeric_forms"):  # (Homer's forms at the head of his line, or a line of their own)
            homeric = next((x for x in lines if x[0] == "Homeric"), None)
            if homeric:
                homeric[1] = f"{forms} — {homeric[1]}"
            else:
                lines.append(["Homeric", forms])
        if lines:
            note["fields"]["Periods"] = "<br>".join(f"<b>{html.escape(label)}:</b> {html.escape(text)}"
                                                    for label, text in lines)


_synonyms = (None, {})  # (LIBRARY's mtime, {definition as compared: [lemma, ...], commonest first})


def same_definition(d):
    """A short definition as compared with others: small letters, spaces as one, no stop after."""
    return re.sub(r"\s+", " ", re.sub(r"[.;,]+$", "", d.strip().lower()))


def add_synonyms(con, notes):
    """The other lemmas in the library with a note's short definition, commonest first, as its
    Synonyms (πόντος for θάλασσα's "the sea"): every one, the card keeps them small."""
    global _synonyms
    stamp = LIBRARY.stat().st_mtime
    if _synonyms[0] != stamp:
        groups = {}
        for lemma, definition in con.execute("SELECT lemma, definition FROM lemmas WHERE definition IS NOT NULL "
                                             "AND definition != '' ORDER BY n DESC, lemma"):
            groups.setdefault(same_definition(definition), []).append(lemma)
        with _cache_lock:
            _synonyms = (stamp, {d: g for d, g in groups.items() if len(g) > 1})
    groups = _synonyms[1]
    for note in notes:
        definition = html.unescape(note["fields"].get("Definition", ""))
        others = [x for x in groups.get(same_definition(definition), []) if x != note["lemma"]] if definition else []
        if others:
            note["fields"]["Synonyms"] = html.escape(" · ".join(others))


_kinds = (None, {})  # (LIBRARY's mtime, {lemma: (noun or adj, {gender: words})})


def lemma_kinds(con):
    """{lemma: ("noun" or "adj", {"masc": n, "fem": n, "neut": n})}: the library's nouns and
    adjectives, as most of their words are parsed (the treebanks, the New Testament's
    Robinson, the lemmatiser's), a noun's genders counted, for its article. Made once a run
    (of the library as it is)."""
    global _kinds
    stamp = LIBRARY.stat().st_mtime
    if _kinds[0] == stamp:
        return _kinds[1]
    pos = {}  # lemma -> Counter of n, a, other
    genders = {}
    names = {"m": "masc", "f": "fem", "n": "neut"}

    def count(lemma, kind, gender=None):
        c = pos.setdefault(lemma, {})
        c[kind] = c.get(kind, 0) + 1
        if kind == "n" and gender:
            g = genders.setdefault(lemma, {})
            g[gender] = g.get(gender, 0) + 1
    try:
        for lemma, postag in con.execute("SELECT lemma, postag FROM treebank WHERE lemma IS NOT NULL AND postag IS NOT NULL"):
            count(re.sub(r"\d+$", "", lemma), postag[0] if postag[0] in "na" else "x", names.get(postag[6:7]))
        for lemma, upos, morph in con.execute("SELECT lemma, pos, morph FROM auto_words WHERE lemma IS NOT NULL"):
            kind = {"NOUN": "n", "ADJ": "a"}.get(upos, "x")
            count(lemma, kind, next((g for g in ("masc", "fem", "neut") if morph and g in morph), None))
        for lemma, morph in con.execute("SELECT coalesce(l.lemma, w.lemma), w.morph FROM words w "
                                        "LEFT JOIN lexicon l ON l.strongs = w.strongs WHERE w.morph IS NOT NULL"):
            if not lemma:
                continue
            m = re.match(r"([NA])[-.]\w\w(\w)?", morph)  # (Robinson's N-NSF, CATSS's N.NSF)
            count(lemma, m[1].lower() if m else "x", names.get((m[2] or "").lower()) if m else None)
    except sqlite3.OperationalError:  # (a library without some of them)
        pass
    out = {}
    for lemma, c in pos.items():
        kind = max(c, key=c.get)
        if kind in "na" and c[kind] * 2 >= sum(c.values()):
            out[lemma] = ("noun" if kind == "n" else "adj", genders.get(lemma, {}))
    with _cache_lock:
        _kinds = (stamp, out)
    return out


def pictures_of(con, lemmas):
    """{lemma: best picture file} for a list of lemmas (non-hidden decks only), in chunks."""
    out = {}
    try:
        for i in range(0, len(lemmas), 500):
            chunk = lemmas[i:i + 500]
            for lemma, file in con.execute(
                    f"SELECT i.lemma, i.file FROM lemma_images i JOIN image_sources s USING (source) "
                    f"WHERE i.lemma IN ({','.join('?' * len(chunk))}) AND NOT s.hidden "
                    f"ORDER BY s.rank, i.method != 'lemma', i.note, i.ord", chunk):
                out.setdefault(lemma, file)
    except sqlite3.OperationalError:  # (a library without pictures)
        return {}
    return out


def picture_of(con, lemma):
    """A lemma's best picture (its file under data/lemma_images/), as the reader shows it first."""
    return pictures_of(con, [lemma]).get(lemma)


def anki_parts(selection):
    """What a single text's verses are, for the dialog to name them and say which there are:
    {kind: lines, verses, stephanus or chapters, first, last (book:ref where it's several
    books), multi}; None for a text whose parts aren't numbered (a service's)."""
    if len(selection[1]) != 1:
        return None
    _, _, cite, _, _, rows = selection[1][0]
    keyed = [r for r in rows if ref_key(r[2])]
    if cite not in ("line", "verse", "section") or not keyed:
        return None
    kind = {"line": "lines", "verse": "verses"}.get(cite) \
        or ("stephanus" if any(ref_key(r[2])[1] for r in keyed) else "chapters")  # (Plato's 2a; a Father's 1, 2)
    multi = keyed[0][0] != keyed[-1][0]
    name = lambda r: f"{r[0]}:{r[2]}" if multi else r[2]  # noqa: E731
    return {"kind": kind, "first": name(keyed[0]), "last": name(keyed[-1]), "multi": multi}


_ranks = (None, [])  # (LIBRARY's mtime, [lemma, ...], commonest first)


def commonest(con, k):
    """The library's k commonest lemmas (by their words in every text: lemmas.n), to leave
    out of a deck for someone who knows them."""
    global _ranks
    k = max(0, min(int(k), 1_000_000))
    if k == 0:
        return frozenset()
    stamp = LIBRARY.stat().st_mtime
    if _ranks[0] != stamp:
        ranked = [lemma for (lemma,) in con.execute("SELECT lemma FROM lemmas ORDER BY n DESC, lemma")]
        with _cache_lock:
            _ranks = (stamp, ranked)
    return frozenset(_ranks[1][:k])


def anki_query(query):
    """A deck's asking: {target, verses, pictures, sentences, reverse, start, skip}."""
    q = urllib.parse.parse_qs(query)
    yes = lambda k: q.get(k, ["0"])[0] == "1"  # noqa: E731
    number = lambda k: min(1_000_000, int(v)) if (v := q.get(k, ["0"])[0]).isdigit() and len(v) <= 9 else (1_000_000 if (q.get(k, ["0"])[0]).isdigit() else 0)  # noqa: E731
    return {"target": q.get("target", [""])[0], "verses": q.get("v", [""])[0].strip(), "pictures": yes("pictures"),
            "sentences": yes("sentences"), "reverse": yes("reverse"), "start": number("start"), "skip": number("skip")}


# Decks are made one at a time: their work, a whole category's 700,000 words, goes through
# Python, and several at once (a dialog's previews, one after another as its choices change,
# each going on after the page has given up on it) slowed each other several times over.
ANKI_LOCK = threading.Lock()
_previews = {}  # (canonical ask tuple, LIBRARY's mtime) -> preview, the last few


def anki_preview(query):
    ask = anki_query(query)
    key = ((ask["target"], ask["verses"], ask["pictures"], ask["skip"]), LIBRARY.stat().st_mtime if LIBRARY.exists() else None)
    with _cache_lock:
        if key in _previews:
            return _previews[key]
    with ANKI_LOCK:
        with _cache_lock:
            if key in _previews:
                return _previews[key]
        res = make_preview(query)
        with _cache_lock:
            if len(_previews) >= 64:
                _previews.pop(next(iter(_previews)))
            _previews[key] = res
        return res


def make_preview(query):
    """JSON for the export dialog: {title, lemmas, words, pictures, sample: [{lemma,
    definition}], parts (anki_parts)}, what a deck of that part of the library would hold
    ("none": true, verses asked for that aren't there), "skipped": its lemmas left out as
    among the commonest (skip)."""
    ask = anki_query(query)
    target, verses, pictures = ask["target"], ask["verses"], ask["pictures"]
    if not LIBRARY.exists() or not target:
        return None
    con = sqlite3.connect(LIBRARY)
    try:
        whole = anki_selection(con, target, "")
        if not whole:
            return None
        parts = anki_parts(whole)
        selection = anki_selection(con, target, verses) if verses else whole
        if not selection:  # (verses that aren't there: what there are, to say so)
            return {"title": whole[0], "parts": parts, "none": True, "lemmas": 0, "words": 0, "pictures": None, "sample": []}
        notes, media, total, skipped = anki_notes(con, selection, pictures, False, forms=False,
                                                  skip=commonest(con, ask["skip"]))
        add_forms(con, notes[:6])  # (the sample's only: a whole category's take a while the first time)
        add_homeric_forms(con, notes[:6])
    finally:
        con.close()
    return {"title": selection[0], "parts": parts, "lemmas": len(notes), "words": total, "skipped": skipped,
            "poetry": any(t[2] == "line" for t in selection[1]),  # (Homer: its forms are given in Attic)
            "pictures": sum("Picture" in n["fields"] for n in notes) if pictures else None,
            "sample": [{"lemma": html.unescape(n["fields"].get("Form") or n["fields"]["Lemma"]),
                        "definition": html.unescape(n["fields"]["Definition"])} for n in notes[:6]]}


def anki_package(query):
    """(file name, the .apkg's bytes) of a selection's deck, or None."""
    with ANKI_LOCK:
        return make_package(query)


def make_package(query):
    ask = anki_query(query)
    if not LIBRARY.exists() or not ask["target"]:
        return None
    con = sqlite3.connect(LIBRARY)
    try:
        selection = anki_selection(con, ask["target"], ask["verses"])
        if not selection:
            return None
        notes, media, *_ = anki_notes(con, selection, ask["pictures"], ask["sentences"], skip=commonest(con, ask["skip"]))
    finally:
        con.close()
    if not notes:
        return None
    if ask["reverse"]:  # (the meaning-to-Greek card too)
        for note in notes:
            note["fields"]["Reverse"] = "y"
    return f"Acroaterium - {selection[0]}.apkg", anki.package(notes, media, ask["start"])


# Usage (POST /api/usage, from web/shared.js): what's viewed, opened, played and downloaded,
# by a browser's random id, when it happened (t, the device's clock) and when it arrived.
# Each event's own id makes one sent twice (a reply lost on the way) count once.
USAGE_LOCK = threading.Lock()
USAGE_EVENTS = {"view", "open", "play", "download"}
USAGE_ID = re.compile(r"[0-9a-f]{8,32}")
USAGE_WORD = re.compile(r"[\w-]{1,64}")


def usage_db():
    con = sqlite3.connect(USAGE, timeout=10)
    con.execute("""CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, visitor TEXT NOT NULL, event TEXT NOT NULL,
        at INTEGER NOT NULL,        -- when it happened (ms, the device's clock, kept within reason)
        received INTEGER NOT NULL,  -- when the server had it (ms)
        page TEXT, text TEXT, book INTEGER, app INTEGER, lang TEXT, online INTEGER)""")
    con.execute("CREATE INDEX IF NOT EXISTS events_at ON events (at)")
    return con


def record_usage(body):
    """The events of a POST /api/usage that make sense, kept; how many were new (None: not JSON as asked)."""
    try:
        data = json.loads(body)
        visitor, events = data["visitor"], data["events"]
    except (ValueError, KeyError, TypeError):
        return None
    if not isinstance(visitor, str) or not USAGE_ID.fullmatch(visitor) or not isinstance(events, list):
        return None
    now = int(datetime.datetime.now(datetime.timezone.utc).timestamp() * 1000)
    word = lambda v: v if isinstance(v, str) and USAGE_WORD.fullmatch(v) else None
    rows = []
    for e in events[:200]:
        if not isinstance(e, dict) or e.get("e") not in USAGE_EVENTS or not isinstance(e.get("id"), str) \
                or not USAGE_ID.fullmatch(e["id"]):
            continue
        at = e.get("t")
        # (A device's clock can be wrong: a time in the future, or long before, is taken as now.)
        at = int(at) if isinstance(at, (int, float)) and now - 90 * 86400_000 < at <= now + 60_000 else now
        book = e.get("book")
        rows.append((e["id"], visitor, e["e"], min(at, now), now, word(e.get("page")), word(e.get("text")),
                     book if isinstance(book, int) and not isinstance(book, bool) and 0 <= book < 100000 else None,
                     1 if e.get("app") else 0, word(e.get("lang")), 0 if e.get("online") is False else 1))
    with USAGE_LOCK:
        con = usage_db()
        try:
            with con:
                before = con.total_changes
                con.executemany("INSERT OR IGNORE INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?)", rows)
                return con.total_changes - before
        finally:
            con.close()


def is_text(slug):
    """Whether the reader has a text of this name (the Iliad, the day's hymns, or the library's)."""
    if slug in ("iliad", HYMNS):
        return True
    if not LIBRARY.exists():
        return False
    con = sqlite3.connect(LIBRARY)
    try:
        return con.execute("SELECT 1 FROM texts WHERE slug = ?", (slug,)).fetchone() is not None
    finally:
        con.close()


def _safe_int(s, lo=0, hi=MAX_INT_PARAM):
    """Parse a non-negative integer path segment within [lo, hi], or None."""
    if not s or len(s) > 10:
        return None
    val = int(s)
    return val if lo <= val <= hi else None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB), **kwargs)

    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def version_string(self):
        return "Acroaterium"

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)
        return None

    def send_head(self):
        """A file under web/ (GET and HEAD): the reader for a text's address, /<slug>/<n>."""
        raw_path = self.path.split("?")[0]
        if "\x00" in raw_path or "/." in urllib.parse.unquote(raw_path):
            self.send_error(HTTPStatus.NOT_FOUND)
            return None
        m = re.fullmatch(r"/([\w-]+)(?:/\d+)?/?", raw_path, re.A)
        if m and is_text(m[1]):
            self.path = "/read.html"
        # (Asked again each time, cheaply by its date: without this a browser guesses how long
        # a copy stays good, and an app's script could stay old for hours. Fonts never change.)
        self.revalidate = not self.path.startswith("/fonts/")
        return super().send_head()

    def end_headers(self):
        if getattr(self, "revalidate", False):
            self.send_header("Cache-Control", "no-cache")
            self.revalidate = False
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; "
            "base-uri 'self'; object-src 'none'; frame-ancestors 'self'",
        )
        super().end_headers()

    def do_HEAD(self):
        if self.path == "/api/compact":
            return self.send_compact(head=True)
        super().do_HEAD()

    def send_compact(self, head=False):
        if not LIBRARY_COMPACT.is_file():
            return self.send_error(HTTPStatus.NOT_FOUND)
        version = compact_version()
        extra = {"X-Version": version, "ETag": f'"{version}"', "Cache-Control": "no-cache"}
        if head:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/vnd.sqlite3")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(LIBRARY_COMPACT.stat().st_size))
            for k, v in extra.items():
                self.send_header(k, v)
            return self.end_headers()
        self.send_audio(LIBRARY_COMPACT, extra)

    def _serve_under(self, base, raw_rel, headers=None, allowlist=None):
        rel = urllib.parse.unquote(raw_rel.split("?")[0])
        if "\x00" in rel or any(p.startswith(".") for p in Path(rel).parts):
            return self.send_error(HTTPStatus.NOT_FOUND)
        base_resolved = base.resolve()
        try:
            path = (base / rel).resolve()
        except OSError:
            return self.send_error(HTTPStatus.NOT_FOUND)
        if not path.is_relative_to(base_resolved):
            return self.send_error(HTTPStatus.NOT_FOUND)
        if allowlist is not None and path.relative_to(base_resolved).as_posix() not in allowlist:
            return self.send_error(HTTPStatus.NOT_FOUND)
        self.send_audio(path, headers)

    def _read_body(self, max_bytes):
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self.send_error(HTTPStatus.LENGTH_REQUIRED)
            return None
        if length <= 0:
            self.send_error(HTTPStatus.BAD_REQUEST)
            return None
        if length > max_bytes:
            self.send_error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
            return None
        return self.rfile.read(length)

    _GET_ROUTES = (
        (re.compile(r"/api/text/([\w-]+)/(\d+)"), lambda h, m: h._send_int_json(text_json, (m[1],), (m[2],))),
        (re.compile(r"/api/notes/([\w-]+)/(\d+)/(\d+)-(\d+)"), lambda h, m: h._send_int_json(notes_json, (m[1],), m.groups()[1:])),
        (re.compile(r"/api/book/(\d+)"), lambda h, m: h._send_int_json(book_json, (), (m[1],))),
        (re.compile(r"/api/lexword/([\w-]+)/(\d+)/(\d+)/(\d+)"), lambda h, m: h._send_int_json(lexword_json, (m[1],), m.groups()[1:])),
        (re.compile(r"/api/word/(\d+)/(\d+)/(\d+)"), lambda h, m: h._send_int_json(word_json, (), m.groups())),
        (re.compile(r"/api/scholia/(\d+)/(\d+)"), lambda h, m: h._send_int_json(scholia_json, (), m.groups())),
        (re.compile(r"/api/words/([\w-]+)/(\d+)"), lambda h, m: h._send_int_json(words_json, (m[1],), (m[2],))),
        (re.compile(r"/api/images/([\w-]+)/(\d+)"), lambda h, m: h._send_int_json(images_json, (m[1],), (m[2],), compress=True)),
        (re.compile(r"/api/offline/([\w-]+)/(\d+)"), lambda h, m: h._send_int_json(offline_json, (m[1],), (m[2],))),
        (re.compile(r"/api/lectionary/(\d{4}-\d\d-\d\d)"), lambda h, m: h.send_json(lectionary_json(m[1]))),
        (re.compile(r"/api/lemmas(?:\?(.*))?"), lambda h, m: h.send_json(lemmas_json(m[1] or ""))),
        (re.compile(r"/api/paraword/([\w-]+)/(\d+)/([\w-]+)/(\d+)/(\d+)"), lambda h, m: h._send_paraword(m)),
        (re.compile(r"/api/lookup\?(.*)"), lambda h, m: h.send_json(lookup_json(m[1]))),
        (re.compile(r"/api/references/([^/?]+)(?:\?(.*))?"), lambda h, m: h.send_json(references_json(urllib.parse.unquote(m[1]), m[2] or ""))),
    )

    def _send_int_json(self, fn, prefix, raw_nums, compress=False):
        nums = [_safe_int(x) for x in raw_nums]
        self.send_json(None if any(x is None for x in nums) else fn(*prefix, *nums), compress=compress)

    def _send_paraword(self, m):
        nums = [_safe_int(m[2]), _safe_int(m[4]), _safe_int(m[5])]
        self.send_json(None if any(x is None for x in nums) else paraword_json(m[1], nums[0], m[3], nums[1], nums[2]))

    def do_GET(self):
        if "\x00" in self.path:
            return self.send_error(HTTPStatus.BAD_REQUEST)
        if self.path == "/api/compact":
            return self.send_compact()
        if self.path == "/api/compact/manifest":
            m = compact_manifest()
            return self.send_json(m, compress=True, extra={"Cache-Control": "no-cache", **({"X-Version": m["version"]} if m else {})})
        if self.path == "/api/compact/sizes":
            return self.send_json(recording_sizes())
        if self.path == "/api/library":
            return self.send_json(library_json())
        if self.path.startswith("/lemma-images/"):
            return self._serve_under(LEMMA_IMAGES, self.path[len("/lemma-images/"):],
                                     {"Cache-Control": "public, max-age=604800"}, allowlist=allowed_lemma_images())
        if self.path.startswith("/audio/"):
            return self._serve_under(RECORDINGS, self.path[len("/audio/"):])
        if self.path.startswith("/api/anki/preview?"):
            return self.send_json(anki_preview(self.path.split("?", 1)[1]))
        if self.path.startswith("/api/anki?"):
            return self.send_package(anki_package(self.path.split("?", 1)[1]))
        if self.path.startswith("/api/plans/preview?"):
            return self.send_json(plan_preview(self.path.split("?", 1)[1]))
        for pattern, handler in self._GET_ROUTES:
            if m := pattern.fullmatch(self.path):
                return handler(self, m)
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/compact/items":
            raw = self._read_body(524288)
            if raw is None:
                return
            status, version, body = compact_items_body(raw)
            if status != HTTPStatus.OK:
                self.send_response(status)
                if version:
                    self.send_header("X-Version", version)
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Content-Length", "0")
                return self.end_headers()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("X-Version", version)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if self.path != "/api/usage":
            return self.send_error(HTTPStatus.NOT_FOUND)
        raw = self._read_body(65536)
        if raw is None:
            return
        kept = record_usage(raw)
        if kept is None:
            return self.send_error(HTTPStatus.BAD_REQUEST)
        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()

    def send_json(self, data, compress=False, extra=None):
        if data is None:
            return self.send_error(HTTPStatus.NOT_FOUND)
        body = json.dumps(data, ensure_ascii=False, separators=(",", ":") if compress else None).encode()
        compress = compress and "gzip" in self.headers.get("Accept-Encoding", "")
        if compress:
            body = gzip.compress(body, 6)
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        if compress:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_package(self, found):
        """A file to save (an Anki deck): (name, bytes), or None (404)."""
        if found is None:
            return self.send_error(HTTPStatus.NOT_FOUND)
        name, body = found
        name = re.sub(r"[\x00-\x1f\x7f]+", " ", name).strip() or "Acroaterium.apkg"
        safe_ascii = re.sub(r'[^\x20-\x7e]|["\\/;:]', "_", name)
        plain = safe_ascii if name.isascii() and safe_ascii == name else "Acroaterium" + Path(name).suffix  # (for a browser without filename*)
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Disposition",
                         f'attachment; filename="{plain}"; filename*=UTF-8\'\'{urllib.parse.quote(name)}')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_audio(self, path, headers=None):
        """Serve a recording, honouring a single byte Range (browsers seek with these)."""
        if not path.is_file():
            return self.send_error(HTTPStatus.NOT_FOUND)
        size = path.stat().st_size
        start, end = 0, size - 1
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        if m and (m[1] or m[2]):
            if m[1]:
                start, end = int(m[1]), int(m[2]) if m[2] else size - 1
            else:  # suffix range: last N bytes
                start = max(0, size - int(m[2]))
            end = min(end, size - 1)
            if start > end:
                self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                self.send_header("Content-Range", f"bytes */{size}")
                return self.end_headers()
            self.send_response(HTTPStatus.PARTIAL_CONTENT)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        with path.open("rb") as f:
            f.seek(start)
            remaining = end - start + 1
            try:
                while remaining and (chunk := f.read(min(1 << 16, remaining))):
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass  # the browser cancelled the request (normal when seeking)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="127.0.0.1",
                    help="address to listen on (0.0.0.0: reachable from other devices, e.g. a phone)")
    ap.add_argument("--show-hidden", action="store_true",
                    help="list the hidden texts too, marked (for working on them locally; never on the live site)")
    args = ap.parse_args()
    global SHOW_HIDDEN
    SHOW_HIDDEN = args.show_hidden
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"Reader on http://localhost:{args.port}/  (Ctrl-C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
