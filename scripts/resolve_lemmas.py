#!/usr/bin/env python3
"""Asks Claude what the lemmatiser left open: which of several readings a word has (or another
altogether), and a definition for a word that has none. Each word is asked about in its context,
with the period and kind of Greek of its text; an answer that is none of the readings offered, or
that changes a lemma, is asked again of a stronger model, which hasn't seen the first one's.

    python3 scripts/resolve_lemmas.py ask hymns plato homer   -> data/raw/resolved/<group>.json
    python3 scripts/resolve_lemmas.py ask paraphrases         (Gaza's, Psellos's and Doukas's: para_words)
    python3 scripts/resolve_lemmas.py ask ... --limit 3       (only the first batches, to try it)

    python3 scripts/resolve_lemmas.py keep hymns plato homer  puts the answers where the library takes them from:
        a text's words in library/lemma_choices.json (as scripts/review_lemmas.py's choices; one already
        there stays), a treebank's lemmas in data/lemma_aliases.tsv. Then rebuild.

Answered questions are kept, and not asked again. It uses the claude command line.
"""
import argparse
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / "data" / "library.sqlite"
OUT = ROOT / "data" / "raw" / "resolved"
REFUSED = threading.Event()  # set when a call is refused (a usage limit, no login): no more are made
FIRST, SECOND = "claude-sonnet-5-6", "claude-opus-5-6"
BATCH = 36  # questions in a call
SKIP = {"apology:1"}  # (texts' words left open on purpose: Apology 36b's stray τ; matched with an "also")

REGISTERS = {
    "hymns": "Byzantine ecclesiastical Greek: liturgical hymns (apolytikia, kontakia), with Church and Biblical senses, "
             "many vocatives to saints, compound epithets",
    "homer": "Homeric (epic) Greek, with epic and Ionic forms; dictionary lemmas as in LSJ/Cunliffe",
    "classical": "Classical Attic prose: Plato",
    "bible-nt": "Koine Greek: the New Testament",
    "bible-lxx": "Koine Greek: the Septuagint, with Hebraisms",
    "church": "Ecclesiastical and patristic Greek",
}
PARAPHRASES = {  # (names as in paraphrases.py)
    "iliad.paraphrase": "Theodore Gaza's prose paraphrase of the Iliad (15th c.): classicising Attic/Koine prose, Homer's words put into ordinary Greek",
    "iliad.psellos": "Byzantine prose paraphrase of the Iliad ascribed to Psellos: plain school Koine, Homer's words put into ordinary Greek",
    "iliad.doukas": "Neophytos Doukas's prose paraphrase of the Iliad (early 19th c.): learned archaising Attic prose",
    "iliad.doukas-argument": "Neophytos Doukas's summary of a book of the Iliad (early 19th c.): learned archaising Attic prose",
    "odyssey.paraphrase": "Neophytos Doukas's prose paraphrase of the Odyssey (early 19th c.): learned archaising Attic prose",
    "odyssey.argument": "Neophytos Doukas's summary of a book of the Odyssey (early 19th c.): learned archaising Attic prose",
}

SYSTEM = "You are a careful classicist and lexicographer, at home in Greek of every period."
PROMPT = """You are settling what an automatic lemmatiser left open, for readers of Greek texts. Each passage says what kind of Greek it is: use it, for a word's sense, its dialect form and its dictionary lemma can depend on the period (in Church Greek a word may have a Christian sense, in Homer an epic one).
A word in question is marked **word**[id]. For each id you get either:
- READINGS: choose the one right in this context (its letter). If none is right, or the word is a misprint or two words joined, choose "other".
- NO DEFINITION: the automatic lemma has none. Say the right dictionary lemma (the same, or corrected where wrong or misspelt).
Answer with JSON only, no code fence, every id: {"id": {...}} with these keys:
  "choice": the letter or "other" (READINGS only)
  "lemma": the dictionary lemma, accented, with no number or comment; a proper name capitalised, a common word not
  "definition": a short dictionary-style English definition of the lemma, at most 10 words, in the sense right for this kind of Greek; for a name, who or what it is here. Leave it out only where the reading chosen has one
  "morph": the form's analysis in this context, in this style: "masc acc sg", "aor ind act 3rd sg", "pres part act masc nom pl", "indeclinable"
  "misprint": only if the printed word is misspelt: the right spelling of the form

"""


def nfc(s):
    return unicodedata.normalize("NFC", s or "")


def letters(s):
    return "".join(c for c in unicodedata.normalize("NFD", (s or "").lower()) if c.isalpha()).replace("ς", "σ")


def blank(con):
    """Whether a word's card has no definition (as serve.py makes it)."""
    import serve
    index = {f: (i, d) for f, i, d in con.execute(
        "SELECT f.form, l.id, l.definition FROM lemma_forms f JOIN lemmas l ON l.id = f.lemma")}
    notes = {r[0]: r[1:] for r in con.execute("SELECT lemma, homer, bible, homer_n, bible_n, ours, epic FROM lemma_notes")}

    def is_blank(lemma, own, period):
        token = {"definition": own}
        if (row := index.get(lemma or "")) and period:
            serve.compose_definition(token, period, row[1], notes.get(row[0]))
        return not token["definition"]
    return is_blank


def reading(r):
    return {"lemma": r["lemma"], "headword": r.get("headword"), "definition": r.get("definition"), "morph": r.get("morph") or []}


def describe(q):
    if q.get("readings"):
        return "READINGS " + " / ".join(f"{l}) {r['lemma']}: {r['definition'] or 'no definition'} ({'; '.join(r['morph']) or 'no analysis'})"
                                        for l, r in zip("abcdefghij", q["readings"]))
    return f"NO DEFINITION; automatic lemma: {q['lemma']}"


def automatic(con, table, slugs, place, period=None):
    """The questions on a table of the lemmatiser's (auto_words, hymn_words): passages [(head, words, {index: question})].
    period: whose definitions their cards lead with, where it isn't the text's."""
    is_blank, periods = blank(con), dict(con.execute("SELECT text, period FROM text_periods"))
    asked = {}
    for text, div, seq, i, lemma, headword, definition, morph, also in con.execute(
            f"SELECT text, div, seq, word_index, lemma, headword, definition, morph, also FROM {table} ORDER BY text, div, seq, word_index"):
        if slugs and text not in slugs:
            continue
        first = {"lemma": lemma, "headword": headword, "definition": definition, "morph": json.loads(morph or "[]")}
        if also and f"{text}:{div}" not in SKIP:
            asked.setdefault((text, div, seq), {})[i] = {"readings": [first] + [reading(a) for a in json.loads(also)], **first}
        elif is_blank(lemma, definition, period or periods.get(text, "church")):
            asked.setdefault((text, div, seq), {})[i] = first
    for key, qs in asked.items():
        head, words, before, after = place(*key)
        for i, q in qs.items():
            q.update(key=f"{key[0]}:{key[1]}:{key[2]}:{i}", form=words[i])
        yield head, words, before, after, qs


def questions(con, group):
    if group == "hymns":
        rows = {(n, seq): r for n, seq, *r in con.execute(
            "SELECT d.n, h.seq, d.title, h.dedication, h.text, h.english FROM hymns h JOIN hymn_days d USING (day)")}

        def place(text, div, seq):
            title, dedication, content, english = rows[div, seq]
            head = f"{REGISTERS['hymns']}. Feast: {dedication or (title or '')[:200]}"
            return head, content.split(), "", f"\nEnglish: {english}" if english else ""
        yield from automatic(con, "hymn_words", None, place)
    elif group == "plato":
        segments = {(t, d, s): c for t, d, s, c in con.execute("SELECT text, div, seq, content FROM segments")}
        periods = dict(con.execute("SELECT text, period FROM text_periods"))
        titles = dict(con.execute("SELECT slug, title FROM texts"))

        def place(text, div, seq):
            around = [segments.get((text, div, seq + k), "") for k in (-1, 1)]
            return (f"{REGISTERS.get(periods.get(text), REGISTERS['church'])} ({titles[text]})", segments[text, div, seq].split(),
                    " ".join(around[0].split()[-25:]) + " ", " " + " ".join(around[1].split()[:25]))
        yield from automatic(con, "auto_words", None, place)
    elif group == "paraphrases":  # (each a text of its own, "iliad.psellos", as in paraphrases.py; with Homer's lines)
        import paraphrases
        import serve
        segments = {(name, d, s): c for name in paraphrases.names(con) for d, s, c in paraphrases.segments(con, name)}
        order = list(segments)
        at = {k: n for n, k in enumerate(order)}
        ends = {(f"{t}.{lang}", d, s): e for t, lang, d, s, e in con.execute(
            "SELECT text, lang, div, seq_from, MAX(seq_to) FROM translation_passages GROUP BY 1, 2, 3, 4")}
        homer = {(t, d, s): c for t, d, s, c in con.execute(
            "SELECT text, div, seq, content FROM segments WHERE text IN ('iliad', 'odyssey')")}

        def place(name, div, seq):
            n, text = at[name, div, seq], name.split(".")[0]
            near = lambda m: segments[order[m]] if 0 <= m < len(order) and order[m][:2] == (name, div) else ""
            verse = "" if "argument" in name else " / ".join(
                homer.get((text, div, s), "") for s in range(seq, ends.get((name, div, seq), seq) + 1))
            return (f"{PARAPHRASES[name]}. Book {div}", segments[name, div, seq].split(), " ".join(near(n - 1).split()[-25:]) + " ",
                    " " + " ".join(near(n + 1).split()[:25]) + (f"\nHomer's own words here: {verse}" if verse else ""))
        table = "(SELECT text || '.' || lang AS text, div, seq, word_index, lemma, headword, definition, morph, also FROM para_words)"
        yield from automatic(con, table, None, place, serve.PARAPHRASE_PERIOD)
    elif group == "homer":  # the treebanks' lemmas, once each, with two of their places
        is_blank, periods = blank(con), dict(con.execute("SELECT text, period FROM text_periods"))
        own = dict(con.execute("SELECT lemma, definition FROM lemma_defs"))
        places = {}
        for text, div, seq, i, lemma, form in con.execute("SELECT text, div, seq, word_index, lemma, form FROM treebank ORDER BY text, div, seq"):
            if lemma and is_blank(lemma, own.get(lemma), periods.get(text)):
                places.setdefault((lemma, periods[text]), []).append((text, div, seq, i))
        for (lemma, period), at in places.items():
            text, div, seq, i = at[0]
            lines = lambda t, d, s: " / ".join(r[0] for r in con.execute(
                "SELECT content FROM segments WHERE text = ? AND div = ? AND seq BETWEEN ? AND ? ORDER BY seq", (t, d, s - 1, s + 1)))
            words = con.execute("SELECT content FROM segments WHERE text = ? AND div = ? AND seq = ?", (text, div, seq)).fetchone()[0].split()
            t2, d2, s2, i2 = at[len(at) // 2]
            other = f"\nAlso, at {t2} {d2}: {lines(t2, d2, s2)}" if len(at) > 1 else ""
            yield (f"{REGISTERS[period]}. {text} {div}; {len(at)} such words", words, "", f"\nIn context: {lines(text, div, seq)}{other}",
                   {i: {"key": f"lemma:{period}:{lemma}", "lemma": lemma, "form": words[i], "definition": None, "morph": []}})


def prompt(batch):
    out, ids = [], {}
    for head, words, before, after, qs in batch:
        words, about = list(words), []
        for i, q in sorted(qs.items()):
            n = f"q{len(ids) + 1}"
            ids[n] = q
            words[i] = f"**{words[i]}**[{n}]"
            about.append(f"  {n}: {describe(q)}")
        out.append(f"PASSAGE. {head}\n{before}{' '.join(words)}{after}\n" + "\n".join(about))
    return PROMPT + "\n\n".join(out), ids


def batches(passages, size=BATCH):
    batch, n = [], 0
    for p in passages:
        if batch and n + len(p[4]) > size:
            yield batch
            batch, n = [], 0
        batch.append(p)
        n += len(p[4])
    if batch:
        yield batch


def call(model, batch):
    """{key: answer} of a batch, and what it cost."""
    text, ids = prompt(batch)
    for attempt in (1, 2):
        if REFUSED.is_set():
            return {}, 0
        run = subprocess.run(["claude", "-p", "--model", model, "--effort", "medium", "--tools", "", "--safe-mode",
                              "--no-session-persistence", "--system-prompt", SYSTEM, "--output-format", "json"],
                             input=text, capture_output=True, text=True, timeout=600, cwd=tempfile.gettempdir())
        try:
            d = json.loads(run.stdout)
            s = d["result"]
            if d.get("is_error"):
                if not REFUSED.is_set():
                    REFUSED.set()
                    print(f"  {model}: refused, stopping: {s[:300]}", file=sys.stderr, flush=True)
                return {}, 0
            got = json.loads(s[s.index("{"):s.rindex("}") + 1])
            return {ids[n]["key"]: a for n, a in got.items() if n in ids and isinstance(a, dict)}, d.get("total_cost_usd") or 0
        except (ValueError, KeyError):
            print(f"  {model}: no usable answer (try {attempt}): {(run.stdout or run.stderr)[:200]}", file=sys.stderr)
    return {}, 0


def doubtful(q, a):
    """Whether an answer is asked again of the second model: none of the readings, or another lemma."""
    if q.get("readings"):
        return a.get("choice") not in list("abcdefghij"[:len(q["readings"])])
    return nfc(a.get("lemma")) != nfc(re.sub(r"\d+$", "", q["lemma"]))


MORPH = re.compile(r"[(,;].*")


def settle(x, defs):
    """The answer to a question: {lemma, headword, definition, morph, picked, misprint}. The second model's, where it
    was asked (or one decided by hand: "decided", in the same form). A definition: the reading's; else the short definitions', where the lemma has an entry that
    has the answer's first word (a common word's: a name's says more); else the answer's."""
    q, a = x["question"], x.get("decided") or x.get("second") or x["first"]
    lemma, plain = nfc(a.get("lemma")).strip(), lambda s: re.sub(r"\d+$", "", nfc(s))
    readings = q.get("readings") or []
    r = dict(zip("abcdefghij", readings)).get(a.get("choice")) \
        or next((r for r in readings if lemma in (plain(r["lemma"]), plain(r["headword"]))), None)
    if r and not r["definition"] and plain(r["lemma"]) != lemma:
        r = None  # (the reading's analysis, but its lemma misspelt)
    own = (a.get("definition") or "").strip() or None
    morph = (r or {}).get("morph") or (q["morph"] if not readings and plain(q["lemma"]) == lemma else None) \
        or [m for m in [MORPH.sub("", a.get("morph") or "").strip()] if m]
    base = {"morph": morph, "misprint": a.get("misprint")}
    if r and ("-" in r["lemma"] or (len(r["lemma"]) > 1 and r["lemma"].isupper())):
        r = {**r, "lemma": lemma, "headword": lemma}  # (the lemmatiser's σύν-λέγω1, ΕΝ: found by no index)
    if r and r["definition"]:
        return {**base, "lemma": r["lemma"], "headword": r["headword"] or plain(r["lemma"]), "definition": r["definition"],
                "picked": "lemmatiser" if r is (readings or [None])[0] else "other"}
    words = lambda d: [w for w in re.findall(r"[a-z]+", (d or "").lower()) if w not in ("a", "an", "the", "to", "be", "of", "in", "with")]
    listed = None if lemma[:1].isupper() else next((d for k in (lemma, *(f"{lemma}{i}" for i in range(1, 6)))
                                                    if (d := defs.get(k)) and ">" not in d and words(own)[:1] and words(own)[0] in words(d)), None)
    same = plain(q["lemma"]) == lemma
    return {**base, "lemma": r["lemma"] if r else q["lemma"] if same and not readings else lemma, "headword": lemma,
            "definition": listed or own, "picked": "typed"}


def one_definition(settled):
    """A common word's definition made the same wherever it's asked about: the commonest answer (the
    first of them). A name's stay as they are, whose it is depending on the place."""
    from collections import Counter
    said = {}
    for s in settled:
        if s["definition"] and s["picked"] == "typed" and not s["headword"][:1].isupper():
            said.setdefault(s["headword"], Counter())[s["definition"]] += 1
    for s in settled:
        if s["headword"] in said and s["picked"] == "typed":
            s["definition"] = said[s["headword"]].most_common(1)[0][0]


def keep(groups):
    from datetime import datetime
    import review_lemmas
    from import_shortdefs import ALIASES, load_aliases, load_list
    defs, when = load_list(), datetime.now().isoformat(timespec="seconds")
    choices = json.loads(review_lemmas.CHOICES.read_text(encoding="utf-8"))
    for group in groups:
        done = {k: x for k, x in json.loads((OUT / f"{group}.json").read_text()).items() if "first" in x}
        settled = {k: settle(x, defs) for k, x in done.items()}
        one_definition(list(settled.values()))
        added = 0
        if group == "homer":
            # (the file has one meaning a lemma: none for one that's two words, Δίη the island and Zeus)
            aliases, lines, heads = load_aliases(), {}, {}
            for key, x in settled.items():
                heads.setdefault(nfc(key.split(":", 2)[2]), set()).add(x["headword"])
            two = {name for name, h in heads.items() if len(h) > 1 or not letters(name)}
            print("left out, two words or none:", {n: sorted(heads[n]) for n in two})
            for key, s in sorted(settled.items(), key=lambda kv: ":homer:" not in kv[0]):  # (Homer's sense first)
                name = nfc(key.split(":", 2)[2])
                if name in two:
                    continue
                for lemma, see in ((name, s["headword"] if re.sub(r"\d+$", "", name) != s["headword"] else ""), (s["headword"], "")):
                    if lemma in lines or lemma in aliases or (lemma == s["headword"] != name and lemma in defs) or not s["definition"]:
                        continue
                    clean = lambda v: re.sub(r"[\t\r\n]+", " ", str(v)).strip()
                    lines[lemma] = f"{clean(lemma)}\t{clean(see)}\t{clean(s['definition'])}"
            with open(ALIASES, "a", encoding="utf-8") as f:
                f.write("# Lemmas without a short definition, settled by scripts/resolve_lemmas.py\n" + "".join(l + "\n" for l in lines.values()))
            added = len(lines)
        else:
            for key, s in settled.items():
                slug, place = key.split(":", 1)
                if place in choices.setdefault(slug, {}) or not s["lemma"]:
                    continue
                q = done[key]["question"]
                choices[slug][place] = {**{k: s[k] for k in ("lemma", "headword", "definition", "morph", "picked")},
                                        "form": q["form"], "lemmatiser": q["lemma"], "when": when}
                added += 1
        print(f"{group}: {added} added")
    review_lemmas.save_choices(review_lemmas.CHOICES, choices)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("command", choices=["ask", "keep"])
    ap.add_argument("groups", nargs="+", choices=["hymns", "plato", "homer", "paraphrases"])
    ap.add_argument("--limit", type=int, help="batches at most, for each group and model")
    ap.add_argument("--jobs", type=int, default=10)
    ap.add_argument("--check", type=int, default=0, help="also ask the second model about every n-th undoubted answer")
    args = ap.parse_args()
    if args.command == "keep":
        return keep(args.groups)
    OUT.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(f"file:{LIBRARY}?mode=ro", uri=True)
    for group in args.groups:
        path = OUT / f"{group}.json"
        done = json.loads(path.read_text()) if path.exists() else {}  # {key: {question, first, second?}}
        passages = list(questions(con, group))
        flat = {q["key"]: q for p in passages for q in p[4].values()}

        def ask(model, slot, wanted):
            todo = [(h, w, b, a, qs) for h, w, b, a, all_qs in passages if (qs := {i: q for i, q in all_qs.items() if wanted(q)})]
            jobs, cost = list(batches(todo))[:args.limit], 0
            with ThreadPoolExecutor(args.jobs) as pool:
                for f in as_completed([pool.submit(call, model, b) for b in jobs]):
                    got, c = f.result()
                    cost += c
                    for key, a in got.items():
                        done.setdefault(key, {"question": flat[key]})[slot] = a
                    path.write_text(json.dumps(done, ensure_ascii=False, indent=1))
            print(f"{group}: {sum(len(p[4]) for p in todo)} questions for {model} in {len(jobs)} calls, ${cost:.2f}", flush=True)
        ask(FIRST, "first", lambda q: "first" not in done.get(q["key"], {}))
        order = {k: n for n, k in enumerate(flat)}
        ask(SECOND, "second", lambda q: (d := done.get(q["key"])) and "first" in d and "second" not in d
            and (doubtful(q, d["first"]) or (args.check and order[q["key"]] % args.check == 0)))
        if REFUSED.is_set():
            print("stopped early: run it again for the rest", flush=True)
        print(f"{group}: {sum('first' in d for d in done.values())} of {len(flat)} answered, {sum('second' in d for d in done.values())} twice", flush=True)


if __name__ == "__main__":
    main()
