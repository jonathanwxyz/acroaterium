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
  /api/grammar/<n>     JSON: section n of Monro's Homeric Grammar, which the notes refer to (1000 + n: Benner's, 10000 + n: Smyth's)
  /api/grammar/contents, /api/grammar/text  JSON: every section's heading; its plain text, to search
                       ("H. G. § 41"): its page's heading, its body a tree (import_monro.py),
                       the sections before and after it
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
                       (Words' cards, here and below: without the Suda's entries where the
                       request has the header X-Suda: off.)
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
  /api/features/<slug>  JSON: what each book of a text has (a recording, which translations), for the
                       reader to show a book's own toggles before the book comes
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
  /api/anki?target=…&v=…&pictures=1&sentences=1&greek=1&english=1&skip=&start=
                       an Anki deck (.apkg, scripts/anki.py) of the lemmas of part of the
                       library (target: as a plan's; v: some of a text's verses, "1-50, 60" or
                       "3:5-4:12"), a note per lemma, with its picture and the sentence it's
                       first met in where asked (greek: a Greek → meaning card; english: a
                       meaning → Greek one; one of them at least; skip: the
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
  /api/pictures        JSON: every picture of the words' lemmas, and whose they are, to be
                       kept on a device (pictures_index; /api/pictures/info: only its version
                       and size)
  POST /api/pictures/items  the pictures themselves, some at a time (picture_items)
  POST /api/usage      the app's usage (web/shared.js): {visitor, events: [{id, t, e, page,
                       app, lang, online, text, book}]}, kept in data/usage.sqlite (no IP);
                       Grafana shows it (scripts/usage_titles.py)
"""
import argparse
import contextlib
import datetime
import functools
import gzip
import hashlib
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
import greek
import import_suda
import lectionary
import lemma_definitions
import morph
import morpheus
import paraphrases
import plans
from anki import (
    ANKI_LOCK,
    HOMERIC_LABEL,
    SENTENCE_REACH,
    SENTENCE_STOP,
    VERSE_PIECE,
    anki_parts,
    anki_query,
    lemma_rows,
    picture_of,
    pictures_of,
    place_label,
    ref_key,
    same_definition,
    sentence_of,
    verse_ranges,
)
from greek import search_key as search_spelling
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
_KNOWN_TABLES = frozenset({"texts", "divisions", "hymns", "auto_words", "hymn_words", "para_words", "treebank", "lemma_notes"})
_AUTO_TABLES = frozenset({"auto_words", "hymn_words", "para_words"})
MAX_COMPACT_ITEMS = 2048  # (a 4 MB batch of manager.js: up to 764; the bytes are the real limit)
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
    themes = ", ".join(c if c in table_columns(con, "divisions") else "NULL" for c in ("theme", "theme_en"))  # (a library built before them)
    for text, n, label, about, about_en in con.execute(f"SELECT text, n, label, {themes} FROM divisions ORDER BY text, n"):
        books.setdefault(text, []).append({"n": n, "label": label, **({"theme": about} if about else {}),
                                          **({"themeEn": about_en} if about_en else {})})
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
            con.execute("SELECT seq, content FROM segments WHERE text = ? AND div = ? AND seq >= 0 ORDER BY seq", (slug, n)).fetchall()
        for seq, content in segs:
            for i in range(len(content.split())):
                card = lexword_json(slug, n, seq, i, con=con)
                if card and (card.get("tokens") or seq and "gloss" in card):  # (the Iliad's, with Gaza's word, all but its titles')
                    out[f"{seq}/{i}"] = card
    return out


def para_lemmas(con, words, shown):
    """{a paraphrase's word: the lemma it's a printed form of, where that has pictures (shown)}."""
    printed = {}
    for word in words:
        printed.setdefault(search_spelling(word), set()).add(word)
    forms = {}
    for i in range(0, len(printed), 500):
        keys = list(printed)[i:i + 500]
        for bare, lemma, form, k in con.execute(f"""
                SELECT i.bare, l.lemma, i.form, i.n FROM lemma_inflections i JOIN lemmas l ON l.id = i.lemma
                WHERE i.bare IN ({",".join("?" * len(keys))})""", keys):
            forms.setdefault(bare, []).append((form, k, lemma))
    out = {}
    for word in words:
        w = unicodedata.normalize("NFC", unicodedata.normalize("NFD", word).replace("\u0300", "\u0301"))
        hits = forms.get(search_spelling(w), [])
        same = [h for h in hits if h[0] in (w, w.lower())]
        lemma = max(same or hits, key=lambda h: h[1])[2] if same or hits else None
        if lemma in shown and lemma != "ὁ":
            out[word] = lemma
    return out


_pictures = (None, None)  # (LIBRARY mtime_ns, pictures_index's)
MAX_PICTURES = 1000  # asked for at once


def pictures_index():
    """Every picture of the library's lemmas, to be kept on a device (web/local/pictures.js):
    {"version", "size": bytes, "files": [[file under data/lemma_images/, bytes, hash], …],
    "lemmas": {lemma: [[file's place in "files", source, headword], …], as images_json orders
    them}, "words": {a paraphrase's word: the lemma whose pictures it has}, "sources": {source: name}}."""
    global _pictures
    if not LIBRARY.exists():
        return None
    stamp = LIBRARY.stat().st_mtime_ns
    if _pictures[0] == stamp:
        return _pictures[1]
    files, place, lemmas = [], {}, {}
    try:
        with open_db(LIBRARY) as con:
            for lemma, file, source, headword in con.execute("""
                    SELECT i.lemma, i.file, i.source, i.headword FROM lemma_images i JOIN image_sources s USING (source)
                    WHERE i.lemma IS NOT NULL AND NOT s.hidden ORDER BY i.lemma, s.rank, i.method != 'lemma', i.note, i.ord"""):
                if file not in place:
                    path = LEMMA_IMAGES / file
                    if not path.is_file():
                        continue
                    data = path.read_bytes()
                    place[file] = len(files)
                    files.append([file, len(data), hashlib.sha256(data).hexdigest()[:12]])
                lemmas.setdefault(lemma, []).append([place[file], source, headword])
            words = para_lemmas(con, {w.strip(PARA_PUNCT) for (w,) in con.execute(
                "SELECT DISTINCT para_word FROM paraphrase_links")}, lemmas)
            sources = dict(con.execute("SELECT source, name FROM image_sources WHERE NOT hidden"))
    except sqlite3.OperationalError:  # a library without pictures
        return None
    if not files:
        return None
    index = {"size": sum(size for _, size, _ in files), "files": files, "lemmas": lemmas, "words": dict(sorted(words.items())), "sources": sources}
    index = {"version": hashlib.sha256(json.dumps(index, ensure_ascii=False).encode()).hexdigest()[:16], **index}
    with _cache_lock:
        _pictures = (stamp, index)
    return index


def picture_items(raw):
    """The bytes of some of pictures_index's files, one after another: asked for as {"version",
    "files": [places in its "files"]}. (status, version, body or None)."""
    index = pictures_index()
    if not index:
        return HTTPStatus.NOT_FOUND, None, None
    try:
        req = json.loads(raw)
        version, want = req["version"], req["files"]
    except (ValueError, KeyError, TypeError):
        return HTTPStatus.BAD_REQUEST, None, None
    if version != index["version"]:
        return HTTPStatus.CONFLICT, index["version"], None
    if not isinstance(want, list) or not all(type(i) is int and 0 <= i < len(index["files"]) for i in want):
        return HTTPStatus.BAD_REQUEST, None, None
    if len(want) > MAX_PICTURES or sum(index["files"][i][1] for i in want) > MAX_COMPACT_BYTES:
        return HTTPStatus.REQUEST_ENTITY_TOO_LARGE, None, None
    body = b"".join((LEMMA_IMAGES / index["files"][i][0]).read_bytes() for i in want)
    if len(body) != sum(index["files"][i][1] for i in want):  # (one changed since it was counted)
        return HTTPStatus.CONFLICT, index["version"], None
    return HTTPStatus.OK, index["version"], body


def images_json(slug, n):
    """The pictures of a book's words' lemmas (lemma_images, from Anki decks: see
    scripts/import_anki_images.py), for the reader to show by a word: {"lemmas": [{lemma,
    images: [{src, source, headword}, …]}, …], "lines": {line: [for each word: a lemma's place
    in "lemmas", or [its place, the paraphrase's word it comes by], or null]}, "sources":
    {source: name}}; a lemma's pictures best deck first (image_sources.rank), but for a deck
    hidden; a word in parts (κἀγώ), its first part with pictures. A word without pictures of
    its own has its paraphrase's (Gaza's Attic for the Iliad's Homeric, paraphrase_links:
    μῆνιν, τὴν ὀργὴν: ὀργή), where a word of it (not the article) is a printed form of a lemma
    with pictures (lemma_inflections: as accented, else the lemma most so printed). Of a
    book, as it's read; all of them together, to keep offline: pictures_index."""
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
        lemma_of = para_lemmas(con, {w.strip(PARA_PUNCT) for *_, w in para}, shown)
        via = {}
        for seq, index, word in para:
            word = word.strip(PARA_PUNCT)
            if (seq, index) not in via and word in lemma_of:
                via[seq, index] = (lemma_of[word], word)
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
    several = a != b  # (asked for a paragraph's: each note says which segment it's on)
    for first, last, source, body, parts in rows:
        a, b = ref.get(first, str(first)), ref.get(last, str(last))  # (a note's lines may run past the book's)
        span = {"from": a, "to": b, "at": [first, last]} if a != b else {"at": [first, last]} if several else {}  # (at: their places, seq)
        if parts:
            notes.setdefault(source, []).append({"parts": json.loads(parts), **span})
        else:
            m = LEMMA.fullmatch(body)
            notes.setdefault(source, []).append({"lemma": m[1].strip() if m else None,
                                                 "text": m[2] if m else body, **span})
    return {"sources": [{"id": sid, "siglum": siglum, "name": name, "lang": lang, "notes": notes[sid]}
                        for sid, siglum, name, lang in sources if sid in notes]}


def grammar_of(n):
    """The first and last row a section's grammar can have in `grammar`."""
    return (1, 999) if n < 1000 else (1000, 9999) if n < 10000 else (10000, 19999)


def grammar_json(n):
    """A section of Monro's Homeric Grammar (scripts/import_monro.py); of Benner's, 1000 more than
    its number (scripts/import_benner.py); of Smyth's, 10000 more (scripts/import_smyth.py); or None."""
    if not LIBRARY.exists():
        return None
    con = sqlite3.connect(LIBRARY)
    first, last = grammar_of(n)
    try:
        row = con.execute("SELECT heading, slug, body FROM grammar WHERE n = ?", (n,)).fetchone()
        near = con.execute("SELECT (SELECT MAX(n) FROM grammar WHERE n < ? AND n >= ?), "
                           "(SELECT MIN(n) FROM grammar WHERE n > ? AND n <= ?)", (n, first, n, last)).fetchone()
    except sqlite3.OperationalError:  # (a library without it)
        return None
    finally:
        con.close()
    return row and {"n": n, "heading": row[0], "slug": row[1], "body": json.loads(row[2]),
                    "previous": near[0], "next": near[1]}


def grammar_text(node):
    """The plain text of a node of a section's tree, its blocks and cells spaced apart."""
    if isinstance(node, str):
        return node
    text = "".join(grammar_text(c) for c in node[2:])
    return text if node[0] in ("i", "b", "s", "v", "sup", "sub") else f" {text} "


def grammar_index_json(what):
    """Every section of the grammars, for their contents and its search: {"sections": [[n, heading]]}
    ("contents"), or [[n, its plain text]] ("text")."""
    if not LIBRARY.exists():
        return None
    con = sqlite3.connect(LIBRARY)
    try:
        rows = con.execute(f"SELECT n, {'heading' if what == 'contents' else 'body'} FROM grammar ORDER BY n").fetchall()
    except sqlite3.OperationalError:  # (a library without them)
        return None
    finally:
        con.close()
    if what == "text":
        rows = [(n, re.sub("[ \t\n\u00a0]+", " ", "".join(map(grammar_text, json.loads(body)))).strip(" ")) for n, body in rows]
    return {"sections": [list(r) for r in rows]}


@functools.lru_cache(maxsize=128)
def note_counts(slug, _mtime):
    """{source: how many notes it has on a text} (_mtime: the library's, counted again when it changes)."""
    with contextlib.closing(sqlite3.connect(LIBRARY)) as con:
        return dict(con.execute("SELECT source, COUNT(*) FROM notes WHERE text = ? GROUP BY source", (slug,)))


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
    theme = "theme" if "theme" in table_columns(con, "divisions") else "NULL"  # (a library built before it)
    books = [{"n": b, "label": label, **({"theme": about} if about else {})} for b, label, about in con.execute(
        f"SELECT n, label, {theme} FROM divisions WHERE text = ? ORDER BY n", (slug,))]
    # How many notes each segment has (a note covering several counts for each).
    notes = {}
    for a, b in con.execute("SELECT pos_from, pos_to FROM notes WHERE text = ? AND div = ?", (slug, n)):
        for seq in range(a, b + 1):
            notes[seq] = notes.get(seq, 0) + 1
    # Whose they are, each with how many it has in the whole text (count).
    counts = note_counts(slug, LIBRARY.stat().st_mtime_ns)
    note_sources = [{"id": i, "siglum": siglum, "name": name, "lang": lang, "count": counts.get(i, 0)}
                    for i, siglum, name, lang in con.execute(
                        "SELECT id, siglum, name, lang FROM note_sources WHERE text = ? ORDER BY sort", (slug,))]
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
    try:  # the titles parsed (lemmatise_library.py --headings): their words' cards as the text's, not looked up
        parsed_titles = {seq for (seq,) in con.execute(
            "SELECT DISTINCT seq FROM auto_words WHERE text = ? AND div = ? AND seq = 0", (slug, n))}
    except sqlite3.OperationalError:  # a library built before automatic parsing
        parsed_titles = set()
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
             **({"mark": marks[seq]} if seq in marks else {}),
             **({"parsed": True} if seq in parsed_titles else {})}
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
            "features": (["scholia"] if note_sources else []) + (["audio"] if recording else [])
                        + (["paraphrase"] if paraphrase or para_passages else []) + (["psellos"] if psellos else [])
                        + (["doukas"] if doukas else [])
                        + (["words"] if has_words else []) + (["translation"] if english or passages else [])
                        + (["modern"] if modern else []) + (["latin"] if latin else []),
            "notesCredit": notes_credit, **({"noteSources": note_sources} if note_sources else {}),
            "books": books if len(books) > 1 else [],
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


def features_json(slug):
    """What each book of a text has, as text_json's "features" says for one: {"usual": [...], "but": {n: [...]}},
    most books' and those of the others. The reader keeps it, so a book not opened before is drawn from the
    first with its own toggles."""
    if not LIBRARY.exists():
        return None
    audio = LIBRARY_AUDIO.stat().st_mtime_ns if LIBRARY_AUDIO.exists() else None
    return _features(slug, LIBRARY.stat().st_mtime_ns, audio)


@functools.lru_cache(maxsize=128)
def _features(slug, _mtime, _audio_mtime):
    with open_db(LIBRARY) as con:
        if not con.execute("SELECT 1 FROM texts WHERE slug = ? AND reader = 'text'", (slug,)).fetchone():
            return None

        def asked(sql):  # (none, from a library built before there were any)
            try:
                return set(con.execute(sql, (slug,)))
            except sqlite3.OperationalError:
                return set()
        books = [n for (n,) in con.execute("SELECT DISTINCT div FROM segments WHERE text = ? ORDER BY div", (slug,))]
        scholia = bool(asked("SELECT 1 FROM note_sources WHERE text = ? LIMIT 1"))
        words = any(asked(f"SELECT 1 FROM {t} WHERE text = ? LIMIT 1") for t in ("words", "treebank", "auto_words"))
        lines = asked("SELECT DISTINCT div, lang FROM translations WHERE text = ?")
        passages = asked("SELECT DISTINCT div, lang FROM translation_passages WHERE text = ?")
    recorded = {}
    if LIBRARY_AUDIO.exists():
        with open_db(LIBRARY_AUDIO) as con:
            recorded = dict(con.execute("SELECT div, file FROM recordings WHERE text = ?", (slug,)))
    has = {}
    for n in books:
        doukas = (n, "paraphrase") in lines and (n, "paraphrase") not in passages and (n, "doukas") in passages
        has[n] = tuple(f for f, yes in (
            ("scholia", scholia), ("audio", n in recorded and (RECORDINGS / recorded[n]).is_file()),
            ("paraphrase", (n, "paraphrase") in lines or (n, "paraphrase") in passages), ("psellos", (n, "psellos") in lines),
            ("doukas", doukas), ("words", words), ("translation", (n, "en") in lines or (n, "en") in passages),
            ("modern", (n, "el") in lines), ("latin", (n, "la") in lines)) if yes)
    usual = max(set(has.values()), key=list(has.values()).count, default=())
    return {"usual": usual, "but": {n: f for n, f in has.items() if f != usual}}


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


def without_suda(data):
    """A word's card, or a book's of them (words_json), without the Suda's entries: asked for so
    where the reader has them hidden (the header X-Suda: off)."""
    for card in (data or {}).values() if "tokens" not in (data or {}) else [data]:
        for token in card["tokens"]:
            token.pop("suda", None)
    return data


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
    in that part of the library and it adds a word. Where there are others, "period" is the main line's
    own label (alone it has none: it may well be the word's sense in every period)."""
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
    label = PERIOD_LABELS.get("classical" if key == "own" and main == classical else key)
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
            label, main = periods.pop(k)
            break
    token["definition"] = main
    if periods:
        token["periods"] = periods
        if label:
            token["period"] = label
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


def lemma_periods(con, lemmas):
    """{lemma: {"periods": [[label, text], …], "period": label, "register": "Homeric"}}: how the Bible and Homer use
    each lemma, as its flashcard has it (lemma_notes), and whether it's a Homeric word; for the
    search and references, under the definition (as shown_definition gives it). Where there are any,
    "period" is the definition's own: Classical, or the one whose line took its place (lemma_notes.card)."""
    out = {}
    try:
        whose = ("CASE WHEN n.card IS NULL THEN 'classical' WHEN n.card = n.bible THEN 'bible' "
                 "WHEN n.card = n.homer THEN 'homer' END" if "card" in table_columns(con, "lemma_notes") else "'classical'")
        for i in range(0, len(lemmas), 500):
            chunk = lemmas[i:i + 500]
            for lemma, notes, epic, period in con.execute(
                    f"SELECT l.lemma, n.notes, n.epic, {whose} FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                    f"WHERE l.lemma IN ({','.join('?' * len(chunk))}) AND (n.notes IS NOT NULL OR n.epic = 1)", chunk):
                out[lemma] = {**({"periods": json.loads(notes)} if notes else {}),
                              **({"period": PERIOD_LABELS[period]} if notes and period else {}), **({"register": "Homeric"} if epic else {})}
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


def lemma_kinds(con):
    return anki.lemma_kinds(con, LIBRARY)


def commonest(con, k):
    return anki.commonest(con, k, LIBRARY)


def anki_preview(query):
    return anki.anki_preview(query, library_path=LIBRARY, lemma_images_dir=LEMMA_IMAGES,
                             open_db_fn=open_db, plan_target_fn=plan_target, images_fn=images_json)


def anki_package(query):
    return anki.anki_package(query, library_path=LIBRARY, lemma_images_dir=LEMMA_IMAGES,
                             open_db_fn=open_db, plan_target_fn=plan_target, images_fn=images_json)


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
        (re.compile(r"/api/features/([\w-]+)"), lambda h, m: h.send_json(features_json(m[1]))),
        (re.compile(r"/api/notes/([\w-]+)/(\d+)/(\d+)-(\d+)"), lambda h, m: h._send_int_json(notes_json, (m[1],), m.groups()[1:])),
        (re.compile(r"/api/grammar/(\d+)"), lambda h, m: h._send_int_json(grammar_json, (), (m[1],))),
        (re.compile(r"/api/grammar/(contents|text)"), lambda h, m: h.send_json(grammar_index_json(m[1]), compress=True)),
        (re.compile(r"/api/book/(\d+)"), lambda h, m: h._send_int_json(book_json, (), (m[1],))),
        (re.compile(r"/api/lexword/([\w-]+)/(\d+)/(\d+)/(\d+)"), lambda h, m: h._send_int_json(h.cards(lexword_json), (m[1],), m.groups()[1:])),
        (re.compile(r"/api/word/(\d+)/(\d+)/(\d+)"), lambda h, m: h._send_int_json(h.cards(word_json), (), m.groups())),
        (re.compile(r"/api/scholia/(\d+)/(\d+)"), lambda h, m: h._send_int_json(scholia_json, (), m.groups())),
        (re.compile(r"/api/words/([\w-]+)/(\d+)"), lambda h, m: h._send_int_json(h.cards(words_json), (m[1],), (m[2],))),
        (re.compile(r"/api/images/([\w-]+)/(\d+)"), lambda h, m: h._send_int_json(images_json, (m[1],), (m[2],), compress=True)),
        (re.compile(r"/api/offline/([\w-]+)/(\d+)"), lambda h, m: h._send_int_json(offline_json, (m[1],), (m[2],))),
        (re.compile(r"/api/lectionary/(\d{4}-\d\d-\d\d)"), lambda h, m: h.send_json(lectionary_json(m[1]))),
        (re.compile(r"/api/lemmas(?:\?(.*))?"), lambda h, m: h.send_json(lemmas_json(m[1] or ""))),
        (re.compile(r"/api/paraword/([\w-]+)/(\d+)/([\w-]+)/(\d+)/(\d+)"), lambda h, m: h._send_paraword(m)),
        (re.compile(r"/api/lookup\?(.*)"), lambda h, m: h.send_json(h.cards(lookup_json)(m[1]))),
        (re.compile(r"/api/references/([^/?]+)(?:\?(.*))?"), lambda h, m: h.send_json(references_json(urllib.parse.unquote(m[1]), m[2] or ""))),
    )

    def cards(self, fn):
        """What makes words' cards, as this request wants them: with the Suda's entries or not."""
        return (lambda *a: without_suda(fn(*a))) if self.headers.get("X-Suda") == "off" else fn

    def _send_int_json(self, fn, prefix, raw_nums, compress=False):
        nums = [_safe_int(x) for x in raw_nums]
        self.send_json(None if any(x is None for x in nums) else fn(*prefix, *nums), compress=compress)

    def _send_paraword(self, m):
        nums = [_safe_int(m[2]), _safe_int(m[4]), _safe_int(m[5])]
        self.send_json(None if any(x is None for x in nums) else self.cards(paraword_json)(m[1], nums[0], m[3], nums[1], nums[2]))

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
        if self.path == "/api/pictures":
            return self.send_json(pictures_index(), compress=True, extra={"Cache-Control": "no-cache"})
        if self.path == "/api/pictures/info":
            p = pictures_index()
            return self.send_json(p and {k: p[k] for k in ("version", "size")}, extra={"Cache-Control": "no-cache"})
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
        if self.path in ("/api/compact/items", "/api/pictures/items"):
            raw = self._read_body(524288)
            if raw is None:
                return
            status, version, body = (compact_items_body if self.path == "/api/compact/items" else picture_items)(raw)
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
