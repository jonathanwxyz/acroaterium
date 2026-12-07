#!/usr/bin/env python3
"""Load the Suda's entries into data/library.sqlite (`suda`, `suda_keys`) for the word
cards: the Greek of each entry whose headword is one of the library's lemmas or one of its
words as printed, with the Suda On Line's English and its translator (the rest are left
out, to keep the compact library small; rerun after adding texts). From the Suda On Line's pages (scripts/fetch_suda.py: data/raw/suda/sol/);
the Greek is Adler's (Teubner, 1928-38), in Beta Code there.

A headword "Ἀκέσασθαι καὶ Ἀκέσαι" is found under both words. Keys are suda_key's: small
letters, the grave accent as acute, σ for ς, nothing but the letters and their marks (the
reader's word card looks a word up so, as printed and by its lemma; web/local/library.js
the same).

    python3 scripts/import_suda.py [-v]   (-v: entries kept per letter)
"""
import html
import re
import sqlite3
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from import_commentaries import beta_to_unicode  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "suda" / "sol"
DB = ROOT / "data" / "library.sqlite"
LETTERS = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota",
           "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi", "rho", "sigma", "tau",
           "upsilon", "phi", "chi", "psi", "omega"]

ENTRY = re.compile(r"<strong>Adler number: </strong><span class='target'>(\w+)</span>,(\d+)(.*?)"
                   r"(?=<strong>Headword: </strong>|$)", re.S)
GREEK = re.compile(r'Greek Original:</strong><div class="greek">(.*?)</div>', re.S)
ENGLISH = re.compile(r'<div class="translation">(.*?)</div>', re.S)
TRANSLATOR = re.compile(r"Translated by</strong>:\s*(?:<a [^>]*>)?([^<]*?)(?:</a>)?\s+on\s+\d", re.S)


def plain(fragment):
    """An HTML fragment's text: its Greek (<g>, Beta Code) in Greek letters, line breaks as spaces,
    entities read, the markers of the notes ("[1]": not shown) left out."""
    def greek(m):  # (a capital's marks sometimes after it, "*A)/budon": put before it, as Beta Code has them)
        beta = html.unescape(re.sub(r"<[^>]+>", "", m[1]))
        return beta_to_unicode(re.sub(r"\*([A-Za-z])([)(/\\=+|]+)", r"*\2\1", beta))
    fragment = re.sub(r"<g>(.*?)</g>", greek, fragment, flags=re.S)
    text = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", " ", fragment)))
    return re.sub(r"\s+", " ", re.sub(r"\s*\[\d+\]", "", text)).strip()


def suda_key(word):
    """A word as the Suda's headwords are looked up: small letters, grave as acute, σ for ς,
    only letters and their marks."""
    s = unicodedata.normalize("NFD", word.lower()).replace("̀", "́")
    s = "".join(c for c in s if c.isalpha() or unicodedata.combining(c)).replace("ς", "σ")
    return unicodedata.normalize("NFC", s)


def entries():
    """(letter, number, headword, explanation, English, translator) of every entry, in Adler's order."""
    for letter in LETTERS:
        for path in sorted(RAW.glob(f"{letter}_*.html")):
            for m in ENTRY.finditer(path.read_text()):
                g = GREEK.search(m.group(3))
                beta = html.unescape(re.sub(r"<[^>]+>", "", g.group(1))).strip() if g else ""
                if beta in ("", "#"):
                    continue
                head, sep, body = beta.partition(":")  # (Beta Code's ':' the raised dot: headword: explanation)
                if not sep or re.search(r"[.;]", head) or len(head.split()) > 10:
                    # (else, or where that colon is the text's, after a stop, the headword ends at the
                    # first stop or comma: "Ἀτρείδης καὶ Ἀτρείδαο. τὴν γενικὴν …", "Ἀγροικίζω. καὶ …:")
                    cut = re.match(r"([^.,;]*)[.,;]\s*(.*)", beta, re.S)
                    head, body = (cut[1], cut[2]) if cut else (beta, "")
                head = re.sub(r"\s+", " ", beta_to_unicode(head)).strip()
                body = re.sub(r"\s+", " ", beta_to_unicode(body)).strip()
                body = re.sub(r"(?<=\w)- (?=\w)", "", body)  # (a word broken at a line's end: ἀγριω- τάτους)
                english, translator = ENGLISH.search(m.group(3)), TRANSLATOR.search(m.group(3))
                yield (m.group(1), int(m.group(2)), head, body, english and plain(english.group(1)),
                       translator and plain(translator.group(1)))


def headword_keys(head):
    """The keys a headword is found under: itself, and each word of "A καὶ B" (words only)."""
    parts = re.split(r"\s+καὶ\s+", head) if " καὶ " in head else []
    if any(" " in p.strip() for p in parts):  # (only words joined so, not a phrase: "Ἁβρὸς λειμὼν καὶ νοτερὸς …")
        parts = []
    keys = [suda_key(head)] + [suda_key(p) for p in parts]
    return list(dict.fromkeys(k for k in keys if k))


def main():
    con = sqlite3.connect(DB)
    wanted = {suda_key(lemma) for (lemma,) in con.execute("SELECT lemma FROM lemmas")}
    wanted |= {suda_key(form) for (form,) in con.execute("SELECT form FROM lemma_inflections")}
    con.executescript("""
        DROP TABLE IF EXISTS suda; DROP TABLE IF EXISTS suda_keys;
        CREATE TABLE suda (              -- the Suda's entries the word cards can show (scripts/import_suda.py)
            id       INTEGER PRIMARY KEY, -- Adler's order
            adler    TEXT NOT NULL,       -- as the Suda On Line cites it: "alpha,842"
            headword TEXT NOT NULL,
            greek    TEXT NOT NULL,       -- the explanation, after the headword
            english  TEXT,                -- SOL's translation of the whole entry, and its translator
            translator TEXT);             --   (CC BY-NC-SA: credited with it)
        CREATE TABLE suda_keys (         -- a headword as looked up (suda_key: ἰάσατο), and its entries
            key      TEXT PRIMARY KEY,    --   (suda.id, in order: "12,15"; one row a key, for the device's
            entries  TEXT NOT NULL);      --   reader, web/local/sqlite.js, which finds a row by its key)
    """)
    kept, per_letter, total, by_key = 0, {}, 0, {}
    for i, (letter, number, head, body, english, translator) in enumerate(entries(), 1):
        total += 1
        keys = [k for k in headword_keys(head) if k in wanted]
        if not keys or not body:  # (a headword alone, "Ἀδιάλειπτον.": nothing to show)
            continue
        con.execute("INSERT INTO suda VALUES (?, ?, ?, ?, ?, ?)",
                    (i, f"{letter},{number}", head, body, english or None, translator or None))
        for k in keys:
            by_key.setdefault(k, []).append(i)
        kept += 1
        per_letter[letter] = per_letter.get(letter, 0) + 1
    con.executemany("INSERT INTO suda_keys VALUES (?, ?)", [(k, ",".join(map(str, ids))) for k, ids in by_key.items()])
    con.commit()
    print(f"suda: {kept} of {total} entries kept (headword a lemma or a word of the library)")
    if "-v" in sys.argv:
        for letter, n in per_letter.items():
            print(f"  {letter}: {n}")
    con.close()


if __name__ == "__main__":
    main()
