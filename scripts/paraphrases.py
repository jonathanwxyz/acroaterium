#!/usr/bin/env python3
"""The parsing of the paraphrases' words (Gaza's, Psellos's and Doukas's Iliad, Doukas's
Odyssey, with his summaries of the books), in library.sqlite's para_words: as auto_words is
for the texts, the lemmatiser's, each word in its context. For the lemmatiser, and for the
choices among its readings, a paraphrase is a text of its own, named "<text>.<lang>"
(iliad.psellos), its segments the lines or passages it's kept in:

    ~/code/lemmatisation/venv/bin/python scripts/lemmatise_library.py iliad.psellos ...
        (or --paraphrases: every one)  -> data/raw/lemmatised/iliad.psellos.json
    python3 scripts/review_lemmas.py iliad.psellos     (library/lemma_choices.json)
    python3 scripts/paraphrases.py                     puts them into data/library.sqlite

The last is done by a rebuild (scripts/library.py) too; by itself it replaces para_words and
nothing else, after a paraphrase's text or the choices change. A line or passage that no
longer reads as it was lemmatised is left out (its words are looked up live: /api/lookup)
until it's lemmatised again; it says how many.
"""
import re
import sqlite3
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / "data" / "library.sqlite"
REPAIRS = ROOT / "data" / "paraphrase_lemmas.tsv"

# The languages (translations.lang, translation_passages.lang) that are ancient Greek paraphrases
LINES = ("paraphrase", "psellos")                                       # a line each: translations
PASSAGES = ("paraphrase", "doukas", "argument", "doukas-argument")      # translation_passages

SCHEMA = """
    DROP TABLE IF EXISTS para_words;
    CREATE TABLE para_words (        -- the lemmatiser's parsing of the paraphrases' words, as auto_words'
        text       TEXT NOT NULL,      --   (scripts/paraphrases.py)
        lang       TEXT NOT NULL,      -- the paraphrase: translations.lang or translation_passages.lang
        div        INTEGER NOT NULL,
        seq        INTEGER NOT NULL,   -- its line (translations.seq), or its passage's first (seq_from)
        word_index INTEGER NOT NULL,   -- 0-based whitespace chunk of the line or passage
        lemma      TEXT,
        headword   TEXT,
        definition TEXT,
        pos        TEXT,
        morph      TEXT,
        confidence REAL,
        alternative TEXT,
        also       TEXT,
        checked    INTEGER,
        PRIMARY KEY (text, lang, div, seq, word_index));
"""


def names(con):
    """The library's paraphrases, as "<text>.<lang>"."""
    marks = lambda langs: ", ".join("?" * len(langs))
    return [f"{text}.{lang}" for text, lang in con.execute(
        f"SELECT text, lang FROM translations WHERE lang IN ({marks(LINES)}) UNION "
        f"SELECT text, lang FROM translation_passages WHERE lang IN ({marks(PASSAGES)}) ORDER BY 1, 2", (*LINES, *PASSAGES))]


def segments(con, name):
    """[(div, seq, content)] of a paraphrase ("iliad.psellos"), in order."""
    text, lang = name.split(".")
    return con.execute("SELECT div, seq, content FROM translations WHERE text = ? AND lang = ? UNION ALL "
                       "SELECT div, seq_from, content FROM translation_passages WHERE text = ? AND lang = ? ORDER BY 1, 2",
                       (text, lang, text, lang)).fetchall()


PREFIX = re.compile(r"^(ἀνά|ἀντί|ἀπό|διά|ἐπί|κατά|μετά|παρά|περί|πρό|πρός|ὑπέρ|ὑπό)-(?=[^aαεηιουωἀ-ᾯ])")


def repairs():
    """{(lemma, form or "*"): (lemma, definition or None)} (REPAIRS)."""
    rows = (r.split("\t") for r in unicodedata.normalize("NFC", REPAIRS.read_text(encoding="utf-8")).splitlines()
            if r and not r.startswith("#"))
    return {(lemma, form): (right, definition or None) for lemma, form, right, definition in rows}


def repaired(row, word, table):
    """A row of auto_words, its lemma put right where it's one of the lemmatiser's repeated slips
    (REPAIRS), or a compound left in two (περί-κωπάω); a choice made (checked) is left."""
    row, form = list(row), re.sub(r"^\W+|\W+$", "", word)
    lemma = row[4]
    if row[12]:
        return row
    if found := table.get((lemma, form)) or table.get((lemma, "*")):
        row[4], row[5], row[6] = found[0], None, found[1]
        row[10] = None  # (alternative: the slip's)
    elif m := PREFIX.match(lemma or ""):
        plain = unicodedata.normalize("NFC", unicodedata.normalize("NFD", m[1]).replace("\u0301", ""))
        row[4] = plain + lemma[m.end():]
        row[5] = row[5] and (row[4] if row[5] == lemma else row[5])
    return row


def apply(con):
    """Make para_words from the lemmatiser's results and the choices (library.auto_words)."""
    import library
    con.executescript(SCHEMA)
    table = repairs()
    for name in names(con):
        text, lang = name.split(".")
        segs = segments(con, name)
        rows = library.auto_words(name, [(div, seq, None, content) for div, seq, content in segs], set())
        words = {(div, seq): content.split() for div, seq, content in segs}
        rows = [repaired(r, words[r[1], r[2]][r[3]], table) for r in rows]
        con.executemany(f"INSERT INTO para_words VALUES ({', '.join('?' * 14)})", [(text, lang, *r[1:]) for r in rows])
        stale = len(segs) - len({(r[1], r[2]) for r in rows})
        print(f"{name}: {len(rows)} words parsed" + (f"; {stale} of {len(segs)} lines or passages not (lemmatise again)" if stale else ""))


def main():
    con = sqlite3.connect(LIBRARY)
    apply(con)
    con.commit()
    con.close()


if __name__ == "__main__":
    main()
