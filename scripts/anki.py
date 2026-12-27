"""An Anki deck package (.apkg) of the library's lemmas, one note per lemma, for
serve.py's /api/anki (standard library only). The front shows a noun's or an adjective's
dictionary form where there is one (its Form: ὁ λόγος, -ου; headwords.py), else the lemma;
a second card goes from the meaning to the Greek; or either of the two alone, where asked.

The package is Anki's older format (collection.anki2, schema 11), which every Anki imports,
the desktop's, AnkiDroid and AnkiMobile alike. What makes decks made from different texts
add up, rather than repeat, is that a note's id for Anki (its guid) is made from its lemma
alone, and the note type and the deck have ids of their own that never change: importing a
package whose lemma is already in the collection finds that note and adds none. A note's
modification time is fixed too, and old, so Anki's default on import ("update notes if
newer") leaves a note already there as it is (its sentence from the text it came from first,
and anything changed in Anki since); "Always" in Anki's import options refreshes them.
"""
import hashlib
import html
import io
import json
import re
import sqlite3
import threading
import time
import urllib.parse
import zipfile

import headwords
import homeric_forms
from plans import shortLabel

# Fixed ids: the same note type and deck in every package (never change them, or Anki
# would take a package's notes for a new kind, and add them all again).
MODEL_ID = 1730000000001
DECK_ID = 1730000000002
MODELS = {"both": (MODEL_ID, "Acroaterium lemma"),
          "greek": (1730000000003, "Acroaterium lemma (Greek → English)"),
          "english": (1730000000004, "Acroaterium lemma (English → Greek)")}
DECK_NAME = "Acroaterium"
FIXED_MOD = 1730000000  # (seconds: 2024-10-27; notes and the note type, so none is "newer")
MAX_POSITION = 1_000_000
FIELDS = ["Lemma", "Definition", "Picture", "Sentence", "Reference", "Form", "Reverse", "Synonyms", "Periods"]



def fields_of(cards):
    """A note type's fields: Reverse is only for the one with both cards."""
    return FIELDS if cards == "both" else [f for f in FIELDS if f != "Reverse"]


# The front: the dictionary form where there is one (ὁ λόγος, -ου), else the lemma.
FRONT = '<div class="lemma">{{#Form}}{{Form}}{{/Form}}{{^Form}}{{Lemma}}{{/Form}}</div>'
BACK = """{{FrontSide}}
<hr id="answer">
<div class="definition">{{Definition}}</div>
{{#Periods}}<div class="periods">{{Periods}}</div>{{/Periods}}
{{#Synonyms}}<div class="synonyms">Same meaning: {{Synonyms}}</div>{{/Synonyms}}
{{#Picture}}<div class="picture">{{Picture}}</div>{{/Picture}}
{{#Sentence}}<div class="sentence">{{Sentence}}</div>{{/Sentence}}
{{#Reference}}<div class="reference">{{Reference}}</div>{{/Reference}}"""
# Synonyms: the other lemmas with the same short definition (θάλασσα, πόντος: "the sea"),
# after the answer on the Greek card, and on the reverse's front as the answers it isn't.
# The reverse card, from the meaning (and the picture) to the Greek: made only for a note
# whose Reverse field has something in it, as Anki's "Basic (optional reversed card)".
REVERSE_FRONT = """{{#Reverse}}<div class="definition">{{Definition}}</div>
{{#Periods}}<div class="periods">{{Periods}}</div>{{/Periods}}
{{#Synonyms}}<div class="synonyms">not {{Synonyms}}</div>{{/Synonyms}}
{{#Picture}}<div class="picture">{{Picture}}</div>{{/Picture}}{{/Reverse}}"""
REVERSE_BACK = """{{FrontSide}}
<hr id="answer">
<div class="lemma">{{#Form}}{{Form}}{{/Form}}{{^Form}}{{Lemma}}{{/Form}}</div>
{{#Sentence}}<div class="sentence">{{Sentence}}</div>{{/Sentence}}
{{#Reference}}<div class="reference">{{Reference}}</div>{{/Reference}}"""
CSS = """.card { font-family: "Gentium Book Plus", "GFS Didot", "Times New Roman", serif; font-size: 22px;
  text-align: center; color: #222; background: #fdf6e3; }
.nightMode.card, .night_mode .card { color: #ddd; background: #1f1d1a; }
.lemma { font-size: 1.8em; }
.definition { font-family: system-ui, sans-serif; font-size: 0.85em; margin: 0.4em 0; }
.periods { font-family: system-ui, sans-serif; font-size: 0.7em; margin: -0.1em auto 0.5em; max-width: 30em; line-height: 1.45; }
.periods b { font-weight: 600; color: #8a6d3b; }
.synonyms { font-size: 0.7em; color: #888; margin: -0.2em auto 0.4em; max-width: 30em; line-height: 1.4; }
.picture img { max-width: 14rem; max-height: 14rem; border-radius: 6px; margin: 0.4em 0; }
.sentence { margin: 0.8em auto 0.2em; max-width: 34em; line-height: 1.5; }
.sentence b { color: #b5651d; }
.reference { font-family: system-ui, sans-serif; font-size: 0.65em; color: #888; }"""

SCHEMA = """
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null,
    ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null,
    models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null,
    usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null,
    flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null,
    mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null,
    ivl integer not null, factor integer not null, reps integer not null, lapses integer not null,
    left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null,
    ivl integer not null, lastIvl integer not null, factor real not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
"""

BASE91 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~"


def guid_of(lemma):
    """A lemma's note's guid: the same in every package (so Anki knows the note again)."""
    n = int.from_bytes(hashlib.sha256(f"acroaterium:{lemma}".encode()).digest()[:8], "big")
    out = ""
    while n:
        n, r = divmod(n, len(BASE91))
        out = BASE91[r] + out
    return out


def note_id(lemma):
    """A lemma's note's id (and its card's, +1): stable too, and in Anki's millisecond range."""
    return 1_500_000_000_000 + int.from_bytes(hashlib.sha256(f"id:{lemma}".encode()).digest()[:5], "big") * 2


def checksum(text):
    return int(hashlib.sha1(text.encode()).hexdigest()[:8], 16)


def model(cards="both"):
    """The note type for the cards wanted: "both" ways, or "greek" (from the Greek) or "english"
    (to it) alone. One way alone is a type of its own, with that card only: of the type with
    both, Anki would make the other too (as a note is edited, or its database checked)."""
    mid, name = MODELS[cards]
    fields = fields_of(cards)
    greek = {"name": "Greek → meaning", "qfmt": FRONT, "afmt": BACK}
    english = {"name": "Meaning → Greek", "qfmt": REVERSE_FRONT, "afmt": REVERSE_BACK}
    if cards == "english":
        english["qfmt"] = REVERSE_FRONT.replace("{{#Reverse}}", "{{#Definition}}").replace("{{/Reverse}}", "{{/Definition}}")
    templates = {"both": [greek, english], "greek": [greek], "english": [english]}[cards]
    req = {"both": [[0, "any", [0]], [1, "all", [FIELDS.index("Reverse")]]], "greek": [[0, "any", [0]]],
           "english": [[0, "all", [FIELDS.index("Definition")]]]}[cards]
    return {
        "id": mid, "name": name, "type": 0, "mod": FIXED_MOD, "usn": -1, "sortf": 0,
        "did": DECK_ID, "tags": [], "vers": [], "latexPre": "", "latexPost": "", "latexsvg": False, "req": req,
        "flds": [{"name": name, "ord": i, "sticky": False, "rtl": False, "font": "Gentium Book Plus", "size": 20,
                  "media": [], "description": ""} for i, name in enumerate(fields)],
        "tmpls": [{**t, "ord": i, "did": None, "bqfmt": "", "bafmt": ""} for i, t in enumerate(templates)],
        "css": CSS,
    }


def deck():
    return {"id": DECK_ID, "name": DECK_NAME, "desc": "Lemmas from the texts of Acroaterium, one note each. Definitions: "
            "LSJ's short definitions (Logeion; Perseus, CC BY-SA), Cunliffe's and Autenrieth's Homeric lexicons (Perseus), "
            "STEPBible's brief lexicon (Tyndale House, STEPBible.org, CC BY 4.0).",
            "mod": FIXED_MOD, "usn": -1, "collapsed": False, "browserCollapsed": False, "dyn": 0, "conf": 1,
            "extendNew": 0, "extendRev": 0, "newToday": [0, 0], "revToday": [0, 0], "lrnToday": [0, 0], "timeToday": [0, 0]}


DECK_CONF = {"1": {"id": 1, "name": "Default", "mod": 0, "usn": 0, "maxTaken": 60, "autoplay": True, "timer": 0,
                   "replayq": True, "dyn": False,
                   "new": {"delays": [1, 10], "ints": [1, 4, 7], "initialFactor": 2500, "order": 1, "perDay": 20, "bury": False},
                   "rev": {"perDay": 200, "ease4": 1.3, "ivlFct": 1, "maxIvl": 36500, "fuzz": 0.05, "bury": False},
                   "lapse": {"delays": [10], "mult": 0, "minInt": 1, "leechFails": 8, "leechAction": 1}}}


def package(notes, media, start=0, cards="both"):
    """The .apkg's bytes. notes: [{"lemma", "fields": {name: html}, "tags": [..]}], in the
    order to learn them; media: {name in Anki: path}, the pictures the notes' fields name.
    Each card's place among the new ones is start + its place here: Anki keeps a package's
    places as they are, so decks made one after another (start: the cards made before, as
    the device counts them) come in that order, not mixed. (Under MAX_POSITION: Anki's
    Check Database renumbers the new cards beyond.) cards: "both" ways, or "greek" or
    "english" alone (model). A lemma's note is the same one whichever they are: where Anki has
    it with other cards, it's left as it is, as any it has."""
    mid = MODELS[cards][0]
    if cards == "english":  # (nothing to ask of a lemma without a definition)
        notes = [n for n in notes if n["fields"].get("Definition")]
    start = max(0, min(start, MAX_POSITION - len(notes)))
    now = int(time.time())
    buf = io.BytesIO()
    con = sqlite3.connect(":memory:")
    con.executescript(SCHEMA)
    con.execute("INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')", (
        now - now % 86400, now * 1000, now * 1000,
        json.dumps({"nextPos": start + len(notes) + 1, "curDeck": DECK_ID, "curModel": mid, "activeDecks": [DECK_ID]}),
        json.dumps({str(mid): model(cards)}, ensure_ascii=False),
        json.dumps({"1": {**deck(), "id": 1, "name": "Default", "desc": ""}, str(DECK_ID): deck()}, ensure_ascii=False),
        json.dumps(DECK_CONF)))
    used_nids = set()
    for pos, note in enumerate(notes, 1):
        fields = {**note["fields"], "Reverse": "y"}
        values = [fields.get(name, "").replace("\x1f", " ") for name in fields_of(cards)]
        nid = note_id(note["lemma"])
        while nid in used_nids:
            nid += 2
        used_nids.add(nid)
        tags = " ".join(note.get("tags", []))
        con.execute("INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')",
                    (nid, guid_of(note["lemma"]), mid, FIXED_MOD, f" {tags} " if tags else "",
                     "\x1f".join(values), values[0], checksum(values[0])))
        if cards != "both":
            con.execute("INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')",
                        (nid + 1 if cards == "greek" else nid, nid, DECK_ID, FIXED_MOD, start + pos))
            continue
        con.execute("INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')",
                    (nid + 1, nid, DECK_ID, FIXED_MOD, start + pos))
        if note["fields"].get("Definition"):  # (its sibling, at the same place)
            con.execute("INSERT INTO cards VALUES (?, ?, ?, 1, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')",
                        (nid, nid, DECK_ID, FIXED_MOD, start + pos))  # (even: no other card's id, all odd)
    con.commit()
    collection = con.serialize()
    con.close()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("collection.anki2", collection)
        names = {}
        for i, (name, path) in enumerate(sorted(media.items())):
            z.write(path, str(i), compress_type=zipfile.ZIP_STORED)  # (WebP: already compressed)
            names[str(i)] = name
        z.writestr("media", json.dumps(names, ensure_ascii=False))
    return buf.getvalue()


# Deck assembly and preview orchestration (used by serve.py's /api/anki and /api/anki/preview).
VERSE_PIECE = re.compile(r"(?:(\d+)[:.])?(\d+[a-z]*)(?:[ \t]*[-–][ \t]*(?:(\d+)[:.])?(\d+[a-z]*))?")
SENTENCE_STOP = ".;\u037e·\u0387!?"
SENTENCE_REACH = 30
HOMERIC_LABEL = ('<div style="font: 600 0.32em/1.9 system-ui, sans-serif; letter-spacing: 0.14em; '
                 'text-transform: uppercase; color: #9a7b4f;">Homeric</div>')

ANKI_LOCK = threading.Lock()
_cache_lock = threading.Lock()
_synonyms = (None, {})
_kinds = (None, {})
_ranks = (None, [])
_previews = {}


def ref_key(ref):
    """(number, letters) of a ref ("12a": (12, "a")), or None for one that isn't numbered."""
    m = re.fullmatch(r"(\d+)([a-z]*)", ref or "")
    return (int(m[1]), m[2]) if m else None


def verse_ranges(verses, first_div):
    """[(low, high)] of (div, number, letters), for the verses asked for: "1-50, 60", "3:5-4:12"."""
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
        ranges.append(((div, *a), (end_div, b[0], b[1] or "~")))
        div = end_div
    return ranges


def anki_selection(con, target, verses, plan_target_fn):
    """(title, [(slug, title, cite, form, labels, [(div, seq, ref)])]) of a selection."""
    found = plan_target_fn(con, target)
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
            if cite == "section" and (ref_key(ref) or not ref):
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
            title = f"{title}{':' if one_book and cite == 'verse' else ' '}{clean_verses}"
        out.append((slug, text_title, cite, form, labels, rows))
    return title, out


def place_label(title, cite, labels, div, ref):
    if cite == "verse":
        return f"{title} {ref}" if ":" in (ref or "") else f"{title} {div}:{ref}"
    if cite == "label":
        return f"{title}, {ref}" if ref else title
    if cite == "section" and ref == "0":
        return f"{title}, πρόλογος"
    book = shortLabel(labels.get(div), div) if len(labels) > 1 else None
    return " ".join(x for x in (title, book, ref) if x)


def sentence_of(words, at, prose_breaks):
    def ends(k):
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


def lemma_rows(con, sql, lemmas):
    out = {}
    try:
        for i in range(0, len(lemmas), 500):
            chunk = lemmas[i:i + 500]
            out.update(con.execute(sql.format(",".join("?" * len(chunk))), chunk))
    except sqlite3.OperationalError:
        pass
    return out


def same_definition(d):
    return re.sub(r"\s+", " ", re.sub(r"[.;,]+$", "", d.strip().lower()))


def lemma_kinds(con, library_path):
    global _kinds
    stamp = library_path.stat().st_mtime
    if _kinds[0] == stamp:
        return _kinds[1]
    pos, genders = {}, {}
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
            m = re.match(r"([NA])[-.]\w\w(\w)?", morph)
            count(lemma, m[1].lower() if m else "x", names.get((m[2] or "").lower()) if m else None)
    except sqlite3.OperationalError:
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
    out = {}
    try:
        for i in range(0, len(lemmas), 500):
            chunk = lemmas[i:i + 500]
            for lemma, file in con.execute(
                    f"SELECT i.lemma, i.file FROM lemma_images i JOIN image_sources s USING (source) "
                    f"WHERE i.lemma IN ({','.join('?' * len(chunk))}) AND NOT s.hidden "
                    f"ORDER BY s.rank, i.method != 'lemma', i.note, i.ord", chunk):
                out.setdefault(lemma, file)
    except sqlite3.OperationalError:
        return {}
    return out


def picture_of(con, lemma):
    return pictures_of(con, [lemma]).get(lemma)


def add_forms(con, notes, library_path):
    kinds = lemma_kinds(con, library_path)
    fronts = lemma_rows(con, "SELECT l.lemma, n.front FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                             "WHERE n.front IS NOT NULL AND l.lemma IN ({})", [n["lemma"] for n in notes])
    made = headwords.headwords([(n["lemma"], *kinds.get(n["lemma"], ("other", {}))) for n in notes if n["lemma"] not in fronts])
    for note in notes:
        front = fronts.get(note["lemma"], made.get(note["lemma"]))
        if front and front != "-":
            note["fields"]["Form"] = html.escape(front)


def add_homeric_forms(con, notes, library_path, epic=None):
    kinds = lemma_kinds(con, library_path)
    if epic is None:
        epic = lemma_rows(con, "SELECT l.lemma, n.epic FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                               "WHERE n.epic = 1 AND l.lemma IN ({})", [n["lemma"] for n in notes])
    try:
        found = homeric_forms.homeric(con, library_path.stat().st_mtime, [
            (n["lemma"], kinds.get(n["lemma"], ("other", {}))[0], html.unescape(n["fields"].get("Form", "")) or None)
            for n in notes], epic)
    except sqlite3.OperationalError:
        return
    for note in notes:
        front, line = found.get(note["lemma"], (None, None))
        if front:
            note["fields"]["Form"] = html.escape(front)
        if line:
            note["homeric_forms"] = line


def add_homeric_label(con, notes, epic=None):
    if epic is None:
        epic = lemma_rows(con, "SELECT l.lemma, n.epic FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                               "WHERE n.epic = 1 AND l.lemma IN ({})", [n["lemma"] for n in notes])
    for note in notes:
        if note["lemma"] in epic:
            note["fields"]["Form"] = (note["fields"].get("Form") or html.escape(note["lemma"])) + HOMERIC_LABEL


def add_periods(con, notes):
    found = lemma_rows(con, "SELECT l.lemma, n.notes FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                            "WHERE n.notes IS NOT NULL AND l.lemma IN ({})", [n["lemma"] for n in notes])
    cards = lemma_rows(con, "SELECT l.lemma, n.card FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                            "WHERE n.card IS NOT NULL AND l.lemma IN ({})", [n["lemma"] for n in notes])
    for note in notes:
        if note["lemma"] in cards:
            note["fields"]["Definition"] = html.escape(cards[note["lemma"]])
        lines = json.loads(found[note["lemma"]]) if note["lemma"] in found else []
        if forms := note.get("homeric_forms"):
            homeric = next((x for x in lines if x[0] == "Homeric"), None)
            if homeric:
                homeric[1] = f"{forms} — {homeric[1]}"
            else:
                lines.append(["Homeric", forms])
        if lines:
            note["fields"]["Periods"] = "<br>".join(f"<b>{html.escape(label)}:</b> {html.escape(text)}"
                                                    for label, text in lines)


def add_synonyms(con, notes, library_path):
    global _synonyms
    stamp = library_path.stat().st_mtime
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


def anki_notes(con, selection, pictures, sentences, *, library_path, lemma_images_dir, images_fn, forms=True, skip=frozenset()):
    notes, media, seen, total, left = [], {}, {}, 0, set()
    slugs = [t[0] for t in selection[1]]
    text_lemmas = {}
    for row in con.execute(f"SELECT w.text, w.div, w.seq, w.word_index, l.lemma, l.definition FROM lemma_words w "
                           f"JOIN lemmas l ON l.id = w.lemma WHERE w.text IN ({','.join('?' * len(slugs))}) "
                           "ORDER BY w.text, w.div, w.seq, w.word_index, w.part", slugs):
        text_lemmas.setdefault(row[0], []).append(row[1:])
    for slug, title, cite, form, labels, rows in selection[1]:
        first = len(notes)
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
            borrowed = {}
            if con.execute("SELECT 1 FROM paraphrase_links WHERE text = ? LIMIT 1", (slug,)).fetchone():
                for div in divs:
                    shown = images_fn(slug, div)
                    for seq, line in shown["lines"].items():
                        for index, value in enumerate(line):
                            if isinstance(value, list):
                                for lemma in by_word.get((div, seq, index), []):
                                    borrowed.setdefault(lemma, shown["lemmas"][value[0]]["lemma"])
            img_root = lemma_images_dir.resolve()
            need_pics = sorted({n["lemma"] for n in notes[first:]} | set(borrowed.values()))
            pics = pictures_of(con, need_pics)
            for note in notes[first:]:
                lemma = note["lemma"]
                file = pics.get(lemma) or (lemma in borrowed and pics.get(borrowed[lemma]))
                if file:
                    pic_path = (lemma_images_dir / file).resolve()
                    if pic_path.is_relative_to(img_root) and pic_path.is_file():
                        name = "acroaterium-" + file.replace("/", "-")
                        media[name] = pic_path
                        note["fields"]["Picture"] = f'<img src="{html.escape(name)}">'
    if forms:
        add_forms(con, notes, library_path)
        epic = lemma_rows(con, "SELECT l.lemma, n.epic FROM lemma_notes n JOIN lemmas l ON l.id = n.lemma "
                               "WHERE n.epic = 1 AND l.lemma IN ({})", [n["lemma"] for n in notes])
        add_homeric_forms(con, notes, library_path, epic=epic)
        add_homeric_label(con, notes, epic=epic)
    add_synonyms(con, notes, library_path)
    add_periods(con, notes)
    return notes, media, total, len(left)


def anki_parts(selection):
    if len(selection[1]) != 1:
        return None
    _, _, cite, _, _, rows = selection[1][0]
    keyed = [r for r in rows if ref_key(r[2])]
    if cite not in ("line", "verse", "section") or not keyed:
        return None
    kind = {"line": "lines", "verse": "verses"}.get(cite) \
        or ("stephanus" if any(ref_key(r[2])[1] for r in keyed) else "chapters")
    multi = keyed[0][0] != keyed[-1][0]
    name = lambda r: f"{r[0]}:{r[2]}" if multi else r[2]  # noqa: E731
    return {"kind": kind, "first": name(keyed[0]), "last": name(keyed[-1]), "multi": multi}


def commonest(con, k, library_path):
    global _ranks
    k = max(0, min(int(k), 1_000_000))
    if k == 0:
        return frozenset()
    stamp = library_path.stat().st_mtime
    if _ranks[0] != stamp:
        ranked = [lemma for (lemma,) in con.execute("SELECT lemma FROM lemmas ORDER BY n DESC, lemma")]
        with _cache_lock:
            _ranks = (stamp, ranked)
    return frozenset(_ranks[1][:k])


def anki_query(query):
    q = urllib.parse.parse_qs(query)
    yes = lambda k: q.get(k, ["0"])[0] == "1"  # noqa: E731
    number = lambda k: min(1_000_000, int(v)) if (v := q.get(k, ["0"])[0]).isdigit() and len(v) <= 9 else (1_000_000 if (q.get(k, ["0"])[0]).isdigit() else 0)  # noqa: E731
    # (reverse: as a page from before there were the two asked, the Greek's always there)
    greek, english = yes("greek") or "greek" not in q, yes("english") or yes("reverse")
    cards = "both" if greek and english else "greek" if greek else "english" if english else None
    return {"target": q.get("target", [""])[0], "verses": q.get("v", [""])[0].strip(), "pictures": yes("pictures"),
            "sentences": yes("sentences"), "cards": cards, "start": number("start"), "skip": number("skip")}


def make_preview(query, *, library_path, lemma_images_dir, open_db_fn, plan_target_fn, images_fn):
    ask = anki_query(query)
    target, verses, pictures = ask["target"], ask["verses"], ask["pictures"]
    if not library_path.exists() or not target:
        return None
    with open_db_fn(library_path) as con:
        whole = anki_selection(con, target, "", plan_target_fn)
        if not whole:
            return None
        parts = anki_parts(whole)
        selection = anki_selection(con, target, verses, plan_target_fn) if verses else whole
        if not selection:
            return {"title": whole[0], "parts": parts, "none": True, "lemmas": 0, "words": 0, "pictures": None, "sample": []}
        notes, media, total, skipped = anki_notes(
            con, selection, pictures, False, library_path=library_path, lemma_images_dir=lemma_images_dir,
            images_fn=images_fn, forms=False, skip=commonest(con, ask["skip"], library_path))
        add_forms(con, notes[:6], library_path)
        add_homeric_forms(con, notes[:6], library_path)
    return {"title": selection[0], "parts": parts, "lemmas": len(notes), "words": total, "skipped": skipped,
            "poetry": any(t[2] == "line" for t in selection[1]),
            "pictures": sum("Picture" in n["fields"] for n in notes) if pictures else None,
            "sample": [{"lemma": html.unescape(n["fields"].get("Form") or n["fields"]["Lemma"]),
                        "definition": html.unescape(n["fields"]["Definition"])} for n in notes[:6]]}


def anki_preview(query, *, library_path, lemma_images_dir, open_db_fn, plan_target_fn, images_fn):
    ask = anki_query(query)
    key = ((ask["target"], ask["verses"], ask["pictures"], ask["skip"]),
           library_path.stat().st_mtime if library_path.exists() else None)
    with _cache_lock:
        if key in _previews:
            return _previews[key]
    with ANKI_LOCK:
        with _cache_lock:
            if key in _previews:
                return _previews[key]
        res = make_preview(query, library_path=library_path, lemma_images_dir=lemma_images_dir,
                           open_db_fn=open_db_fn, plan_target_fn=plan_target_fn, images_fn=images_fn)
        with _cache_lock:
            if len(_previews) >= 64:
                _previews.pop(next(iter(_previews)))
            _previews[key] = res
        return res


def anki_package(query, *, library_path, lemma_images_dir, open_db_fn, plan_target_fn, images_fn):
    with ANKI_LOCK:
        ask = anki_query(query)
        if not library_path.exists() or not ask["target"] or not ask["cards"]:
            return None
        with open_db_fn(library_path) as con:
            selection = anki_selection(con, ask["target"], ask["verses"], plan_target_fn)
            if not selection:
                return None
            notes, media, *_ = anki_notes(
                con, selection, ask["pictures"], ask["sentences"], library_path=library_path,
                lemma_images_dir=lemma_images_dir, images_fn=images_fn,
                skip=commonest(con, ask["skip"], library_path))
        if not notes:
            return None
        return f"Acroaterium - {selection[0]}.apkg", package(notes, media, ask["start"], ask["cards"])
