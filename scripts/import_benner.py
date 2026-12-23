#!/usr/bin/env python3
"""Load Benner's "Short Homeric Grammar", the appendix to his Selections from Homer's Iliad
(1903), into data/library.sqlite (`grammar`), beside Monro's (import_monro.py) and in the same
form, for his notes' references to it ("form, § 149"): from Perseus's XML of the book, which
import_commentaries.py takes his notes from.

His section 61 is row 1061 (BASE), Monro's keeping their own numbers.

    python3 scripts/import_benner.py
"""
import json
import re
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from greek import perseus_beta  # noqa: E402
from import_commentaries import COMMENTARIES, RAW, fetch, load_xml  # noqa: E402

DB = Path(__file__).resolve().parent.parent / "data" / "library.sqlite"
BASE = 1000
TAGS = {"p": "p", "list": "ul", "item": "li", "table": "table", "row": "tr", "cell": "td", "lemma": "b",
        "gloss": "i", "title": "i", "emph": "i", "term": "i", "l": "p", "note": "fn"}
BLOCKS = {"p", "ul", "table"}
LETTERS = "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ"
WORKS = {"Il": "iliad", "Od": "odyssey"}


def scansion(s):
    """The metre as Perseus types it, "-u u- | - - uu", in its signs."""
    return s.replace("-", "–").replace("u", "⏑")


def add(out, x):
    """x at the end of out, texts run together, their spaces single."""
    if isinstance(x, str):
        x = re.sub(r"\s+", " ", x)
        if out and isinstance(out[-1], str):
            out[-1] = re.sub(r" +", " ", out[-1] + x)
        elif x:
            out.append(x)
    else:
        out.append(x)


def nodes(el, lang=None):
    """An element's content as the grammar's trees have it."""
    lang = el.get("lang", lang)
    text = perseus_beta if lang == "greek" else scansion if lang == "meter" else (lambda t: t)
    out = []
    add(out, text(el.text or ""))
    for child in el:
        inner = nodes(child, lang)
        cg = re.fullmatch(r"cg(\d+)", child.get("target") or "")
        line = re.fullmatch(r"Hom\. (Il|Od)\. (\d+)\.(\d+)", child.get("n") or "") if child.tag == "bibl" else None
        if child.tag == "head":
            pass
        elif cg:
            add(out, ["s", {"n": BASE + int(cg[1])}, *inner])
        elif line:
            # (Perseus has turned some of the book's "Γ 414" into "3.414": as the others are)
            if len(inner) == 1 and isinstance(inner[0], str) and line[1] == "Il":
                inner = [re.sub(r"^\s*\d+\.(?=\d)", LETTERS[int(line[2]) - 1] + " ", inner[0])]
            add(out, ["v", {"w": WORKS[line[1]], "b": int(line[2]), "l": int(line[3])}, *inner])
        elif child.tag in TAGS:
            attrs = {}
            if child.tag == "cell":
                attrs = {k: int(child.get(a)) for a, k in (("cols", "colspan"), ("rows", "rowspan")) if (child.get(a) or "1") != "1"}
            if child.tag == "l":
                attrs = {"indent": 2}
            inner = tidy(inner, TAGS[child.tag])
            if inner:
                add(out, [TAGS[child.tag], attrs, *inner])
        else:
            for x in inner:
                add(out, x)
        if child.tail:
            add(out, text(child.tail))
    return out


def tidy(children, tag):
    """No blank text between a table's rows or a list's items, nor at a block's ends."""
    if tag in ("table", "tr", "ul"):
        return [c for c in children if not isinstance(c, str) or c.strip()]
    if tag in ("p", "li", "td"):
        if children and isinstance(children[0], str):
            children[0] = children[0].lstrip()
        if children and isinstance(children[-1], str):
            children[-1] = children[-1].rstrip()
    return [c for c in children if c != ""]


def blocks_of(node):
    """A paragraph, its lists, tables and verses as blocks of their own (they can't be in a <p>)."""
    if node[0] != "p":
        return [node]
    out, run = [], []

    def flush():
        kept = tidy(run[:], "p")
        if kept:
            out.append(["p", node[1], *kept])
        run.clear()
    for child in node[2:]:
        if isinstance(child, list) and child[0] in BLOCKS:
            flush()
            out.append(child)
        else:
            run.append(child)
    flush()
    return out


def sections():
    """[(section, heading, blocks)]: the heading the last over it, else its part's."""
    root = load_xml(RAW / COMMENTARIES["Benner"][0])
    for el in root.iter():  # (a word misprinted: A 14)
        if el.text and ")/*Apo/llownos" in el.text:
            el.text = el.text.replace(")/*Apo/llownos", "*)apo/llwnos")
    appendix = next(d for d in root.iter("div1") if d.get("type") == "appendix")
    clean = lambda el: re.sub(r"\s+", " ", "".join(x if isinstance(x, str) else "".join(x[2:]) for x in nodes(el))).strip(" .:")
    found = []
    for part in appendix.iter("div2"):
        heading = clean(part.find("head"))
        for div in part.iter("div3"):
            n = int(re.fullmatch(r"cg(\d+)", div.get("id"))[1])
            if div.find("head") is not None:
                heading = clean(div.find("head"))
            blocks = [b for x in nodes(div) if isinstance(x, list) for b in blocks_of(x)]
            if blocks[0][0] != "p":
                blocks.insert(0, ["p", {}])
            first = blocks[0]
            if len(first) > 2 and isinstance(first[2], str):  # (some have their number printed)
                first[2] = re.sub(rf"^§\s*{n}\.\s*", "", first[2])
            first[2:2] = [["b", {}, f"{n}."], " "]
            found.append((n, heading, blocks))
    return found


def main():
    fetch()
    found = sections()
    con = sqlite3.connect(DB)
    with con:
        con.execute("DELETE FROM grammar WHERE n > ? AND n < 10000", (BASE,))  # (from 10001, Smyth's: import_smyth.py)
        con.executemany("INSERT INTO grammar VALUES (?, ?, '', ?)",
                        [(BASE + n, h, json.dumps(b, ensure_ascii=False, separators=(",", ":"))) for n, h, b in found])
    con.close()
    missing = sorted(set(range(1, 214)) - {n for n, _, _ in found})
    print(f"Benner's grammar: {len(found)} sections; missing: {missing or 'none'}")


if __name__ == "__main__":
    main()
