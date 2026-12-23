#!/usr/bin/env python3
"""Load Monro's Homeric Grammar into data/library.sqlite (`grammar`), a row a section, for
the notes' references to it ("H. G. § 41"): from the pages of Dickinson College
Commentaries that scripts/fetch_monro.py saves (data/raw/monro/).

A section's body is a tree, in JSON: a text, or [tag, attributes, children…], its tags only
those of TAGS, and two of our own: "s" (a reference to another section, {"n": 42}) and "fn"
(a footnote, where it's referred to). The OCR's lookalikes are put right where the word
leaves no doubt (a Greek ο in "accοunt"); words still of two alphabets are listed by -v,
to be looked at in the book and corrected in data/monro_corrections.tsv (as are lines miscited).

And the sections by line (monro_lines.py): each line of Homer Monro cites, or a commentary
refers to him on, has a note a section (`notes`, source "HG"), the last group of the σχόλια
panel. So it's run again after library.py has rebuilt the notes or the Iliad's.

    python3 scripts/import_monro.py [-v]   (-v: the doubtful words, the sections missing)
"""
import json
import re
import sqlite3
import sys
import unicodedata
from html.parser import HTMLParser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import monro_lines  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "monro"
DB = ROOT / "data" / "library.sqlite"
CORRECTIONS = ROOT / "data" / "monro_corrections.tsv"  # section, as DCC has it, as it should read
RETYPED = ROOT / "data" / "monro_sections.json"  # {section: blocks}: sections DCC has only as the OCR left them, from the scan
RETYPED = ROOT / "data" / "monro_sections.json"  # {section: blocks}: sections DCC has only as the OCR left them, from the scan
RETYPED = ROOT / "data" / "monro_sections.json"  # {section: blocks}: sections DCC has only as the OCR left them, from the scan
CREDIT = "Monro: Dickinson College Commentaries, CC BY-SA 4.0"
NOT_GRAMMAR = {"preface", "editors-note", "paradigm-charts"}

TAGS = {"p": "p", "i": "i", "em": "i", "b": "b", "strong": "b", "br": "br", "ul": "ul", "ol": "ol", "li": "li",
        "table": "table", "tr": "tr", "td": "td", "th": "td", "sup": "sup", "sub": "sub", "blockquote": "p",
        "h1": "p", "h2": "p", "h3": "p", "h4": "p", "h5": "p"}
BLOCKS = {"p", "ul", "ol", "table"}
VOID = {"br", "img", "hr", "meta", "input", "col"}

# Letters the OCR took for the other alphabet's: Greek in an English word, and the other way about.
TO_LATIN = str.maketrans("οόΟαΑΒΕεΖΗΙΚΜΝΡΤΥΧνιίϲγπρσκτ", "ooOaABEeZHIKMNPTYXviicynpskt")
TO_GREEK = str.maketrans("oOaABEZHIKMNPTYXvpsxutSiFk", "οΟαΑΒΕΖΗΙΚΜΝΡΤΥΧνρσχυτΣιϜκ")
WORD = re.compile(r"[^\W\d_]+(?:[\u0300-\u036f]+[^\W\d_]*)*")
KNOWN = {}  # the grammar's own words, all of one alphabet: how often each 


def script(c):
    name = unicodedata.name(c, "")
    return "g" if name.startswith("GREEK") else "l" if name.startswith("LATIN") else ""


def mixed(word):
    return len({script(c) for c in word} - {""}) > 1


def one_alphabet(word):
    """A word of two alphabets in one of them, where there's no doubt: an English word the grammar
    has elsewhere; else Greek, if most of it is; else as it is."""
    if not mixed(word):
        return word
    latin = word.translate(TO_LATIN)
    if not mixed(latin) and KNOWN.get(latin.lower(), 0) >= 3 and latin.lower() not in NOT_ENGLISH:
        return latin
    kinds = [script(c) for c in word]
    if not mixed(latin) and kinds.count("l") >= 3 and kinds.count("l") > kinds.count("g") and "α" not in word:
        return latin  # ("hοrseman"; α was as often a u: "becaαse")
    if re.fullmatch(r"[\WοA-Za-z]+", word) and len(set(word.lower()) - set("οsvpx")) >= 1 and len(word) > 2:
        return word.replace("ο", "o")  # ("wοοd", "quο")
    if re.fullmatch(r"[\WοA-Za-z]+", word) and len(set(word.lower()) - set("οsvpx")) >= 1 and len(word) > 2:
        return word.replace("ο", "o")  # ("wοοd", "quο")
    if re.fullmatch(r"[\WοA-Za-z]+", word) and len(set(word.lower()) - set("οsvpx")) >= 1 and len(word) > 2:
        return word.replace("ο", "o")  # ("wοοd", "quο")
    if kinds.count("g") >= kinds.count("l"):
        greek = re.sub("σ$", "ς", word.translate(TO_GREEK))
        if not mixed(greek):
            return greek
    return word


NOT_ENGLISH = {"os", "es", "as", "a", "e", "is", "us", "i", "tis", "tar"}  # (Greek endings, more likely)


class Body(HTMLParser):
    """The tree of a page's text (its field "body")."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.depth = 0       # of divs within the body, 0 outside it
        self.root = ["root", {}]
        self.stack = [(None, self.root)]
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if not self.depth:
            if tag == "div" and "field--name-body" in (a.get("class") or ""):
                self.depth = 1
            return
        if tag == "div":
            self.depth += 1
        if tag in ("script", "style"):
            self.skip += 1
        if tag in VOID:
            if tag == "br":
                self.stack[-1][1].append(["br", {}])
            return
        if tag == "p":  # (one left open)
            self.close("p", within=("li", "td", "th", "blockquote", "fn"))
        if tag == "a" and "/grammar/monro/" in (a.get("href") or ""):
            node = ["a", {}]
        elif tag in TAGS:
            node = [TAGS[tag], {}]
            pad = re.search(r"padding-left:\s*(\d+)px", a.get("style") or "")
            if pad and TAGS[tag] in BLOCKS:
                node[1]["indent"] = min(5, max(1, round(int(pad[1]) / 30)))
            for k in ("colspan", "rowspan"):
                if tag in ("td", "th") and (a.get(k) or "").isdigit() and int(a[k]) > 1:
                    node[1][k] = int(a[k])
        else:
            return
        self.stack[-1][1].append(node)
        self.stack.append((tag, node))

    def close(self, tag, within=()):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                return
            if self.stack[i][0] in within:
                return

    def handle_endtag(self, tag):
        if not self.depth:
            return
        if tag in ("script", "style"):
            self.skip = max(0, self.skip - 1)
        if tag == "div":
            self.depth -= 1
            if not self.depth:
                self.stack = [(None, self.root)]
        else:
            self.close(tag, within=("fn",))

    def handle_data(self, data):
        if not self.depth or self.skip:
            return
        for piece in re.split(r"(\[/?fn\])", re.sub(r"\s+", " ", data)):
            if piece == "[fn]":
                node = ["fn", {}]
                self.stack[-1][1].append(node)
                self.stack.append(("fn", node))
            elif piece == "[/fn]":
                self.close("fn")
            elif piece:
                self.stack[-1][1].append(piece)


def text_of(node):
    if isinstance(node, str):
        return node
    if node[0] == "br":
        return "\n"
    text = "".join(text_of(c) for c in node[2:])
    return f" {text} " if node[0] in ("fn", "td", "li") else text


REF = re.compile(r"(§§?\s*)(\d{1,3})(?!\d)")


def tidy(node):
    """The node with its texts put right, DCC's links to sections made references ("s"), plain
    "§ 42" too, and the empty elements gone."""
    out = node[:2]
    for c in node[2:]:
        if isinstance(c, str):
            c = WORD.sub(lambda m: one_alphabet(m[0]), c)
            c = re.sub(r"(?<![A-Z])vw", "w", c)  # (the OCR's w: "vwith", "tovwards")
            at = 0
            for m in REF.finditer(c):
                if 1 <= int(m[2]) <= 405:
                    out += [x for x in (c[at:m.start(2)],) if x] + [["s", {"n": int(m[2])}, m[2]]]
                    at = m.end()
            if c[at:]:
                out.append(c[at:])
        elif c[0] == "a":
            n = re.fullmatch(r"\s*(?:§+\s*)?(\d{1,3})\D{0,12}", text_of(c))
            out += [["s", {"n": int(n[1])}, text_of(c)]] if n else tidy(c)[2:]
        else:
            c = tidy(c)
            if c[0] in ("br", "td") or text_of(c).strip():
                out.append(c)
    merged = out[:2]
    for c in out[2:]:
        if isinstance(c, str) and len(merged) > 2 and isinstance(merged[-1], str):
            merged[-1] += c
        else:
            merged.append(c)
    return merged


def replace_text(node, old, new):
    n = 0
    for i, c in enumerate(node[2:], 2):
        if isinstance(c, str):
            n += c.count(old)
            node[i] = c.replace(old, new)
        else:
            n += replace_text(c, old, new)
    return n


def number_of(block):
    """The section a block opens ("41.", bold: DCC's "41.*" too), or None."""
    if block[0] != "p":
        return None
    first = next((c for c in block[2:] if text_of(c).strip()), None)
    if first is None or isinstance(first, str) or first[0] != "b":
        return None
    m = re.match(r"\s*\[?(\d{1,3})\s*[.*\]]", text_of(first) + ("." if re.fullmatch(r"\s*\d+\s*", text_of(first)) else ""))
    return int(m[1]) if m else None


# What DCC's site has on every page, copied into the text of one.
SITE = re.compile(r"\s*(D\.B\. Monro\s+/\s+A Grammar of|edited by Meagan Ayer|Dickinson\s+College\s+Comment|Terms of use|To provide readers of Greek and Latin)")


def sections():
    """[(n, heading, slug, blocks)] in the book's order (DCC's contents have some pages out of
    it). A page's text before its first number goes with that section; a second section of a
    number (Monro's "246.*") with the first."""
    found = {}
    for path in RAW.glob("*.html"):
        for m in WORD.finditer(re.sub(r"<[^>]+>", " ", path.read_text())):
            if not mixed(m[0]):
                KNOWN[m[0].lower()] = KNOWN.get(m[0].lower(), 0) + 1
    for slug, title in json.loads((RAW / "order.json").read_text()):
        if slug in NOT_GRAMMAR:
            continue
        title = title.replace("Comparitives", "Comparatives")
        page = Body()
        page.feed((RAW / f"{slug}.html").read_text())
        current, before, loose = None, [], None
        for block in tidy(page.root)[2:]:
            if isinstance(block, str) or block[0] not in BLOCKS:  # (text in no paragraph)
                if loose is not None:
                    loose.append(block)
                    continue
                if not text_of(block).strip():
                    continue
                block = loose = ["p", {}, block]
            else:
                loose = None
            if SITE.match(text_of(block)):
                continue
            n = number_of(block)
            if n:
                current = found.setdefault(n, (n, title, slug, []))[3]
                current += before
                before = []
            (before if current is None else current).append(block)
        if before:
            print(f"no section on the page {slug}", file=sys.stderr)
    for n, blocks in json.loads(RETYPED.read_text()).items():
        found[int(n)] = (*found[int(n)][:3], blocks)
    for n, blocks in json.loads(RETYPED.read_text()).items():
        found[int(n)] = (*found[int(n)][:3], blocks)
    for n, blocks in json.loads(RETYPED.read_text()).items():
        found[int(n)] = (*found[int(n)][:3], blocks)
    return [found[n] for n in sorted(found)]


def main():
    verbose = "-v" in sys.argv
    found = sections()
    by_n = {n: blocks for n, _, _, blocks in found}
    if CORRECTIONS.exists():
        for line in CORRECTIONS.read_text().splitlines():
            if not line or line.startswith("#"):
                continue
            n, old, new = line.split("\t")
            if not sum(replace_text(b, old, new) for b in by_n.get(int(n), [])):
                print(f"correction not found: § {n} {old!r}", file=sys.stderr)
    con = sqlite3.connect(DB)
    exists = {(t, d, int(ref)) for t, d, ref in con.execute(
        "SELECT text, div, ref FROM segments WHERE text IN ('iliad', 'odyssey')") if ref.isdigit()}
    found = [(n, h, s, monro_lines.mark(["root", {}, *b], exists)[0][2:]) for n, h, s, b in found]
    notes = monro_lines.index(con, found)
    with con:
        con.execute("DROP TABLE IF EXISTS grammar")
        con.execute("""CREATE TABLE grammar (   -- Monro's Homeric Grammar (scripts/import_monro.py)
            n       INTEGER PRIMARY KEY,         -- the section
            heading TEXT NOT NULL,               -- of DCC's page it's on, and the page's name there
            slug    TEXT NOT NULL,
            body    TEXT NOT NULL)               -- JSON: [block, …], a block [tag, {attributes}, children…]
        """)
        con.executemany("INSERT INTO grammar VALUES (?, ?, ?, ?)",
                        [(n, h, s, json.dumps(b, ensure_ascii=False, separators=(",", ":"))) for n, h, s, b in found])
        con.execute("DELETE FROM notes WHERE source = ?", (monro_lines.SOURCE,))
        con.execute("DELETE FROM note_sources WHERE id = ?", (monro_lines.SOURCE,))
        for text in ("iliad", "odyssey"):
            last = con.execute("SELECT MAX(sort) FROM note_sources WHERE text = ?", (text,)).fetchone()[0]
            con.execute("INSERT INTO note_sources VALUES (?, ?, ?, ?, ?, ?)",
                        (text, monro_lines.SOURCE, "H.G.", "Monro, Homeric Grammar (1891)", "en", (last or 0) + 1))
            credit = con.execute("SELECT notes_credit FROM texts WHERE slug = ?", (text,)).fetchone()[0] or ""
            if CREDIT not in credit:
                con.execute("UPDATE texts SET notes_credit = ? WHERE slug = ?", (" · ".join(x for x in (credit, CREDIT) if x), text))
        con.executemany("INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        [(t, d, a, z, monro_lines.SOURCE, i, " ".join(p[1] for p in parts), json.dumps(parts, ensure_ascii=False))
                         for i, (t, d, a, z, parts) in enumerate(notes)])
    con.close()
    print(f"notes: {len(notes)} on {len({(x[:3]) for x in notes})} lines or passages")
    missing = [n for n in range(1, found[-1][0] + 1) if n not in by_n]
    print(f"grammar: {len(found)} sections (§§ {found[0][0]}–{found[-1][0]}); missing: {missing or 'none'}")
    if verbose:
        for n, _, _, blocks in found:
            text = " ".join(text_of(b) for b in blocks)
            for m in WORD.finditer(text):
                if mixed(m[0]):
                    print(f"  § {n}: {m[0]}  … {text[max(0, m.start() - 30):m.end() + 20]!r}")


if __name__ == "__main__":
    main()
