#!/usr/bin/env python3
"""Automatic parsing for the words that have no gold parsing (no treebank, no CATSS or
Robinson): each word's lemma, part of speech and morphology, with its short definition,
from the lemmatiser in ~/code/lemmatisation (Morpheus's candidates, a GreBERTa model
choosing the lemma in context, Dilemma's tagger choosing the analysis; see its README).
Run with that project's environment:

    ~/code/lemmatisation/venv/bin/python scripts/lemmatise_library.py crito phaedrus ...
    LEMMATISATION=/path/to/lemmatisation ... (if it's elsewhere)
    ... --redo ion   (lemmatise again what was done, after the lemmatiser changed)
    ... --headings gerontikon   (its chapters' titles too, segments 0, -1 ...: else looked up, not parsed)
    ... --books 13-24 iliad.psellos   (only those: a long text can be shared by several runs at once)
    ... iliad.psellos, or --paraphrases   (a paraphrase's words, or every one's: scripts/paraphrases.py)

Only the sentences with words that lack gold parsing are lemmatised (the whole sentence,
for context): the words go to the lemmatiser as they stand in the library, so each result
belongs to one word, by its place in its segment. Results go to
data/raw/lemmatised/<slug>.json, each segment with the text it was made from: only the
sentences of segments whose text has changed are done again (unless --redo). scripts/library.py takes them
into the library (auto_words) for the words without gold parsing. Where the lemmatiser is
in doubt it says so: other readings worth showing (also_possible: lemma, probability, why,
morph, headword, definition), a part of speech or analysis left open (pos_options,
morph_options), flags (uncertain, no-definition).
"""
import argparse
import fcntl
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / "data" / "library.sqlite"
OUT = ROOT / "data" / "raw" / "lemmatised"
LEMMATISATION = Path(os.environ.get("LEMMATISATION", Path.home() / "code" / "lemmatisation"))
sys.path.insert(0, str(LEMMATISATION))
import paraphrases  # noqa: E402
from lemeval.lemmatise import GreekLemmatiser, tokenise  # noqa: E402

GREEK = re.compile(r"[\u0370-\u03ff\u1f00-\u1fff]")
SENTENCE_END = {".", ";", "\u037e", "·", "\u0387", "!", "?"}
KEEP = ("lemma", "headword", "definition", "pos", "morph", "confidence", "source", "alternatives", "homographs",
        "also_possible", "pos_options", "morph_options", "flags")


def gold_words(con, slug):
    """{(div, seq, word index)} of a text's words with gold parsing."""
    out = set()
    for table in ("words", "treebank"):
        out |= set(con.execute(f"SELECT div, seq, word_index FROM {table} WHERE text = ?", (slug,)))
    return out


def lemmatise_division(lem, rows, wanted):
    """{seq: {word index: record}} for a division's segments (rows: (seq, content)): the
    sentences with a word wanted ((seq, word index): no gold parsing), whole."""
    sentences, places, cur, cur_places = [], [], [], []
    for seq, content in rows:
        for i, chunk in enumerate(content.split()):
            for tok in (t for s in tokenise(chunk) for t in s):
                cur.append(tok)
                cur_places.append((seq, i))
                if tok in SENTENCE_END:
                    sentences.append(cur)
                    places.append(cur_places)
                    cur, cur_places = [], []
        if seq <= 0 and cur:  # (a title: no part of the first sentence)
            sentences.append(cur)
            places.append(cur_places)
            cur, cur_places = [], []
    if cur:
        sentences.append(cur)
        places.append(cur_places)
    keep = [k for k, where in enumerate(places) if any(p in wanted for p in where)]
    sentences, places = [sentences[k] for k in keep], [places[k] for k in keep]
    out = {}
    for sent, where in zip(lem.lemmatise(sentences) if sentences else [], places):
        for rec, (seq, i) in zip(sent, where):
            if rec["source"] == "punctuation" or i in out.setdefault(seq, {}):
                continue  # (a word's first Greek token speaks for it)
            out[seq][i] = {k: rec.get(k) for k in KEEP}
    return out


def save(path, entries):
    """Put a division's results into a text's file: together with what's there (another run may
    be doing its other divisions), and whole (never half a file)."""
    OUT.mkdir(parents=True, exist_ok=True)
    with open(path.with_suffix(".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        done = json.loads(path.read_text()) if path.exists() else {}
        done.update(entries)
        done = dict(sorted(done.items(), key=lambda kv: tuple(map(int, kv[0].split(":")))))
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(done, ensure_ascii=False))
        tmp.replace(path)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("slugs", nargs="*")
    ap.add_argument("--paraphrases", action="store_true", help="every paraphrase (iliad.psellos, ...)")
    ap.add_argument("--hymns", action="store_true", help="the days' hymns (hymns table -> hymns.json)")
    ap.add_argument("--all-words", action="store_true", help="also the words with gold parsing")
    ap.add_argument("--redo", action="store_true", help="lemmatise again what was done already")
    ap.add_argument("--headings", action="store_true", help="also the titles read before a chapter")
    ap.add_argument("--books", help="only these divisions (13-24, or 5)")
    args = ap.parse_args(argv)
    first, last = (lambda b: (b[0], b[-1]))(list(map(int, args.books.split("-")))) if args.books else (0, float("inf"))
    con = sqlite3.connect(LIBRARY)
    lem = None
    if args.paraphrases:
        args.slugs += [name for name in paraphrases.names(con) if name not in args.slugs]
    if args.hymns and "hymns" not in args.slugs:
        args.slugs.append("hymns")
    if not args.slugs:
        ap.error("no texts named")
    for slug in args.slugs:
        path = OUT / f"{slug}.json"
        done = json.loads(path.read_text()) if path.exists() and not args.redo else {}
        gold = set() if (args.all_words or slug == "hymns") else gold_words(con, slug)
        divs = {}
        if slug == "hymns":
            rows_iter = con.execute(
                "SELECT d.n, h.seq, h.text FROM hymns h JOIN hymn_days d USING (day) ORDER BY d.n, h.seq"
            )
        elif "." in slug:
            rows_iter = paraphrases.segments(con, slug)
        else:
            rows_iter = con.execute(
                "SELECT div, seq, content FROM segments WHERE text = ? AND (seq > 0 OR ?) ORDER BY div, seq", (slug, args.headings)
            )
        for div, seq, content in rows_iter:
            if first <= div <= last:
                divs.setdefault(div, []).append((seq, content))
        t0, words, pending = time.time(), 0, {}
        batch = 20 if slug == "hymns" else 1
        for k, (div, rows) in enumerate(divs.items(), 1):
            # Not wanted (every word has gold parsing), or done already from this text.
            if all((div, seq, i) in gold for seq, c in rows for i in range(len(c.split()))):
                continue
            stale = {seq for seq, c in rows if done.get(f"{div}:{seq}", {}).get("text") != c}
            if not stale:
                continue
            lem = lem or GreekLemmatiser(verbose=False)
            wanted = {(seq, i) for seq, c in rows for i, w in enumerate(c.split())  # (Greek only: a saying left in Latin)
                      if seq in stale and (div, seq, i) not in gold and GREEK.search(w)}
            result = lemmatise_division(lem, rows, wanted)
            for seq, c in rows:  # (a segment not stale: only its words in the sentences done again)
                if seq in stale or seq in result:
                    words_now = {} if seq in stale else {int(i): r for i, r in done[f"{div}:{seq}"]["words"].items()}
                    words_now.update(result.get(seq, {}))
                    pending[f"{div}:{seq}"] = {"text": c, "words": {str(i): r for i, r in sorted(words_now.items())}}
            words += sum(len(r) for r in result.values())
            print(f"  {slug} {div}: {len(stale)} of {len(rows)} segments", flush=True)
            if k % batch == 0:
                save(path, pending)
                pending.clear()
        if pending:
            save(path, pending)
        took = time.time() - t0
        print(f"{slug}: {words} words lemmatised in {took:.0f} s -> {path.relative_to(ROOT)}"
              + (f" ({words / took:.0f} words/s)" if words else ""), flush=True)


if __name__ == "__main__":
    main()
