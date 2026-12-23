#!/usr/bin/env python3
"""Load Smyth's Greek Grammar for Colleges (1920) into data/library.sqlite (`grammar`), beside
Monro's and Benner's (import_monro.py, import_benner.py) and in the same form: from Perseus's XML
of the book, saved in data/raw/smyth/.

His section 61 is row 10061 (BASE). What he says of the dialects under a section ("61 D.", at the
foot of the page in print) is at that section's end. His list of verbs, after § 3048, isn't in it.

    python3 scripts/import_smyth.py        (-v: the Greek still doubtful)
"""
import json
import re
import sqlite3
import sys
import tempfile
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from greek import perseus_beta  # noqa: E402
from import_benner import add, blocks_of, tidy  # noqa: E402
from import_commentaries import load_xml  # noqa: E402
from net import fetch_cached  # noqa: E402
from serve import grammar_text  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "library.sqlite"
XML = ROOT / "data" / "raw" / "smyth" / "1999.04.0007.xml"
CORRECTIONS = ROOT / "data" / "smyth_corrections.tsv"
URL = "https://www.perseus.tufts.edu/hopper/dltext?doc=Perseus%3Atext%3A1999.04.0007"
BASE, LAST = 10000, 3048
TAGS = {"p": "p", "table": "table", "row": "tr", "cell": "td", "gloss": "i", "term": "i", "mentioned": "i",
        "title": "i", "hi": "b", "note": "fn"}

# Letters and signs Perseus has by name; those in Greek stand for one letter till it's converted.
SIGNS = {"[iglide]": "\ue010", "[uglide]": "\ue011", "[eglide]": "\ue012", "l?o?": "\ue013", "m?o?": "\ue014",
         "n?o?": "\ue015", "r?o?": "\ue016", "s?o?": "\ue017", "ḷ": "\ue013", "ṃ": "\ue014", "ṇ": "\ue015", "ṛ": "\ue016",
         "[tnum ]": "\ue018", "[sampi ]": "ϡ"}
SIGNED = {"\ue010": "ι̯", "\ue011": "υ̯", "\ue012": "ε̯", "\ue013": "λ̥", "\ue014": "μ̥", "\ue015": "ν̥", "\ue016": "ρ̥",
          "\ue017": "σ̥", "\ue018": "͵", "\ue020": "(", "\ue021": ")", "\ue022": "\u0313", "\ue023": "\u0306"}
PLAIN = {"[macrdot]": "–̇", "[sampi ]": "ϡ", "[lins ]": "L", "[rough ]": "⊢", "[smooth]": "⊣", "[Eunc ]": "ϵ",
         "the forms ‘and’": "the forms ῾ and ᾿"}
GAP = "&lt;*&gt;"
MISPRINTS = {"kerdi^(wn": "kerdi^/wn", "*mene/0ews": "*mene/lews", "r()": "r('", "Oi)di/pou": "*oi)di/pou", "*dekeleikou'": "*dekeleikou=",
             "tou=) *": "tou= *", "*(ws</foreign> WITH": "w(s</foreign> WITH", "d\\n qane": "o(\\n qane",
             "dh' nh=es": "dh\\ nh=es", "*i<figure />": "𐅄", "<figure />": "[a figure, not in this copy]", "</foreign> )&lt;/\n": "</foreign>)\n", ">(w=|<": ">w(=|<", "passed into ( (": "passed into ῾ (",
             "h:\\ o(": "h(\\ o(", "a:\\ ou)k": "a(\\ ou)k", "case/that": "case that", "not=)": "not?)", "/lref&gt;": "",
             "^{h}": "ʰ", "^{u}": "ᵘ"}
# Single letters he names in a heading in capitals, which Perseus has as Latin.
HEADINGS = [(r"\bBEFORE M\b", "BEFORE μ"), (r"\bBEFORE N\b", "BEFORE ν"), (r"^N BEFORE", "ν BEFORE"), (r"\bI AND E\b", "ι AND ε"),
            (r"\bT CLASS", "τ CLASS"), (r"\bN CLASS", "ν CLASS"), (r"\(K\)", "(κ)"), (r"\(H PASSIVE", "(η PASSIVE"),
            (r"^ό, ἡ", "ὁ, ἡ"), (r"ἰδε\)", "ἰδέ)"), (r"\bMI\b", "μι"), (r"SIGMATIC>", "SIGMATIC"), (r"^1\. PRESENT", "I. PRESENT"), (r"—Concluded", "")]
SMALL = set("a an and as at by for from in into not of on or the to with".split())


def greek(s):
    for a, b in SIGNS.items():
        s = s.replace(a, b)
    if s.strip() == "(":  # (the rough breathing itself)
        return s.replace("(", "῾")
    s = re.sub(r"(?<![a-zA-Z*])([)(][/\\=]?) \*(?=[a-z])", r"*\1", s)  # ("(/ *aidhs")
    # (a breathing, not an elision: "ou' mh/", "(e')qe/lw", "kou)")
    s = re.sub(r"(?<![a-zA-Z*)(/\\=|])(e|h|o|ai|oi|ou|ei)'(?![a-zA-Z])", r"\1)", s)
    s = re.sub(r"(?<![a-zA-Z*])(k|x)(ou|h|oi|ei)'(?=$|[\s,])", r"\1\2)", s)
    s = re.sub(r"(?<![a-zA-Z*])([kxqt](?:ou|ei|oi|ai|au|eu|[aehow]))\)(?=$|[\s,.;])", "\\1\ue022", s)
    # (brackets, not breathings: those before a word, and round letters that take none, "e)sti/(n)")
    s = re.sub(r"(?<![a-zA-Z*_^/\\=|+)(])\(([^()]*(?:[a-z][)(][^()]*)*)\)(?=$|[\s,.;:-])", "\ue020\\1\ue021", s)
    s = re.sub(r"\(([bcdfgklmnpqstvxyz]{1,3})\)", "\ue020\\1\ue021", s)
    out = perseus_beta(s)
    return unicodedata.normalize("NFC", "".join(SIGNED.get(c, c) for c in out))


def plain(s):
    for a, b in PLAIN.items():
        s = s.replace(a, b)
    s = re.sub(r"(?<=[^\s-])（", " (", s).replace("（", "(")
    return s.replace("）", ")")


def text_of(x):
    return x if isinstance(x, str) else "".join(map(text_of, x[2:]))


def pages(root):
    """{page: the section it begins in}."""
    found, n = {}, 1
    for el in root.iter():
        if el.tag == "pb":
            found[int(el.get("n"))] = n
        elif el.tag == "milestone" and el.get("unit") == "smythp":
            n = int(re.match(r"\d+", el.get("n"))[0])
        if n == LAST:
            break
    return found


def following(el, child):
    kids = list(el)
    i = kids.index(child) + 1
    return kids[i] if i < len(kids) else child


def nodes(el, page, lang=None):
    """An element's content as the grammar's trees have it."""
    lang = el.get("lang") or (lang if el.tag in ("emph", "hi", "foreign") else None)
    text = greek if lang == "greek" else plain
    out = []
    add(out, text(el.text or ""))
    for child in el:
        inner = nodes(child, page, lang)
        tag = TAGS.get(child.tag)
        if child.tag == "emph":
            tag = {"bold": "b", "ital": "i"}.get(child.get("rend"))
        if child.tag == "ref":
            m = re.match(r"s?(\d+)", child.get("target") or child.get("n") or "")
            n = int(m[1]) if m else 0
            if re.search(r"\bpp?\.\s*$", "".join(map(text_of, out))):  # (a page's number, not a section's)
                n = page.get(n, 0)
            if 1 <= n <= LAST:
                add(out, ["s", {"n": BASE + n}, *inner])
            else:
                for x in inner:
                    add(out, x)
        elif child.tag == "bibl" and (child.get("n") or "").startswith("LSJ"):
            pass
        elif child.tag == "head":  # (a table's)
            add(out, ["tr", {}, ["td", {"colspan": 12}, ["b", {}, *inner]]])
        elif tag:
            attrs = {}
            if child.tag == "cell":
                attrs = {k: int(child.get(a)) for a, k in (("cols", "colspan"), ("rows", "rowspan")) if (child.get(a) or "1") != "1"}
            inner = tidy(inner, tag)
            if inner or tag == "td":
                add(out, [tag, attrs, *inner])
        else:
            for x in inner:
                add(out, x)
        if child.tail:
            tail = child.tail
            if tail[0] == "（" and re.search(r"\w$", "".join(map(text_of, out))) and re.match(r"[^\[]{3}", "".join(following(el, child).itertext())):
                tail = " " + tail
            add(out, text(tail))
    return out


def sigmas(tree):
    """σ and ς put right across the tags: a word in two of them, a stem with its hyphen, the letter alone."""
    def spaced(x):  # (a cell's text apart from the next's)
        return x if isinstance(x, str) else "".join(map(spaced, x[2:])) + (" " if x[0] in ("td", "p") else "")
    whole = "".join(map(spaced, tree))
    at = 0

    def fix(m):
        i = at + m.start()
        before = whole[i - 1] if i else " "
        after = unicodedata.normalize("NFD", whole[i + 1:i + 3])
        ends = not (after[:1].isalpha() or after[:1] in ("-", "’") or after[:1] == "(" and after[1:2].islower())
        alone = not (before.isalpha() or unicodedata.combining(before) or before in "-’)")
        return "ς" if ends and not alone else "σ"

    def walk(node):
        nonlocal at
        for i, c in enumerate(node):
            if isinstance(c, str):
                node[i] = re.sub("[σς]", fix, c)
                at += len(c)
            elif isinstance(c, list):
                kids = c[2:]
                walk(kids)
                c[2:] = kids
                at += c[0] in ("td", "p")
    walk(tree)
    return tree


def heading_of(el, page):
    """A heading, not in capitals nor with the sections it covers."""
    for f in el.iter("foreign"):
        for x in f.iter():
            x.text = re.sub(r"\*(?=[a-z])", "", x.text or "")
    s = "".join(map(text_of, sigmas(nodes(el, page))))
    for a, b in HEADINGS:
        s = re.sub(a, b, s)
    s = re.sub(r"\s*\((?:\d[\d\s,–-]*(?:ff\.)?)\)|(?<=RELATIVE CLAUSES): [\d-]+", "", s)
    first = True

    def word(m):
        nonlocal first
        w, start = m[0], first or s[:m.start()].rstrip()[-1:] in (":", ".", "—")
        first = False
        if not w.isupper() or not re.search("[A-Z]", w) or re.fullmatch(r"[IVX]+|[A-Z]", w) and s[m.end():m.end() + 1] in (".", ")"):
            return w
        low = w.lower()
        return low if low in SMALL and not start else low[0].upper() + low[1:]
    s = re.sub(r"[^\W\d_]+", word, re.sub(r"^Part [IVX]+: +", "", re.sub(r"\s+", " ", s)))
    return re.sub(r"\s+", " ", s).strip(" .:")


def mended(xml):
    """Perseus's XML, its misprints and gaps put right (smyth_corrections.tsv)."""
    for a, b in MISPRINTS.items():
        xml = xml.replace(a, b)
    xml = re.sub(r"\[(\w+)\s+\]", r"[\1 ]", xml).replace("_^", "_\ue023")
    fills = {}
    for line in CORRECTIONS.read_text().splitlines():
        if line and line[0] != "#":
            n, k, fill = line.split("\t")
            fills[int(n), int(k)] = fill
    out, k, last = [], 0, 0
    for part in re.split(r'(?=<milestone [^>]*"smythp")', xml[:xml.index("Appendix:  List of Verbs")]):
        n = int((re.match(r'<milestone[^>]* n="(\d+)', part) or [0, 0])[1])
        if 347 <= n <= 354:  # (the numerals)
            part = re.sub(r"(?<=>)([a-z]{1,3})'(?=[<,])", r"\1#", part)
        k, last = (k if n == last else 0), n
        cut = part.split(GAP)
        for i, after in enumerate(cut[1:], 1):
            fill = fills.pop((n, k + i), "[…]")
            cut[i] = after.lstrip() if fill[-1] == "~" else after
            cut[i] = ("" if fill == "-" else fill.rstrip("~")) + cut[i]
        k += len(cut) - 1
        out.append("".join(cut))
    if fills:
        print(f"corrections not used: {sorted(fills)}", file=sys.stderr)
    return "".join(out) + xml[xml.index("Appendix:  List of Verbs"):]


def sections():
    """[(section, heading, blocks)]."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / XML.name
        path.write_text(mended(XML.read_text(encoding="utf-8")), encoding="utf-8")
        root = load_xml(path)
    page = pages(root)
    found = []

    def walk(div, over):
        heading = over
        for el in div:
            if el.tag.startswith("div"):
                if el.tag == "div1" and el.get("n") == "5":
                    return
                walk(el, heading)
            elif el.tag == "head":
                own = heading_of(el, page)
                heading = f"{heading} {own}" if own.startswith("(") else own
            elif el.tag == "milestone" and el.get("unit") == "smythp":
                n = int(re.match(r"\d+", el.get("n"))[0])
                label = f"{el.get('n').rstrip('.')}."
                if not found or found[-1][0] != n:
                    found.append((n, heading, []))
                walk.label = label
            elif el.tag == "p":
                holder = ["p", {}, *nodes(el, page)]
                for b in blocks_of(holder):
                    b = [b[0], b[1], *sigmas(b[2:])]
                    if walk.label:
                        if b[0] != "p":
                            found[-1][2].append(["p", {}, ["b", {}, walk.label]])
                        else:
                            b[2:2] = [["b", {}, walk.label], " "]
                        walk.label = None
                    found[-1][2].append(b)
    walk.label = None
    walk(root.find(".//body"), "")
    return found


def main():
    fetch_cached(URL, XML, timeout=120)
    found = sections()
    con = sqlite3.connect(DB)
    with con:
        con.execute("DELETE FROM grammar WHERE n > ?", (BASE,))
        con.executemany("INSERT INTO grammar VALUES (?, ?, '', ?)",
                        [(BASE + n, h, json.dumps(b, ensure_ascii=False, separators=(",", ":"))) for n, h, b in found])
    con.close()
    missing = sorted(set(range(1, LAST + 1)) - {n for n, _, _ in found})
    print(f"Smyth's grammar: {len(found)} sections; missing: {missing or 'none'}; empty: {[n for n, _, b in found if not b] or 'none'}")
    if "-v" in sys.argv[1:]:
        for n, _, blocks in found:
            text = " ".join(map(grammar_text, blocks))
            for m in re.finditer(r"\S*(?:[\u0370-\u03ff\u1f00-\u1fff][()\[\]/\\*+?_^&]*[A-Za-z]|[A-Za-z][\u0370-\u03ff\u1f00-\u1fff]|[\\*_^{}<>\ue000-\uf8ff]"
                                 r"|[\u0370-\u03ff]’[\u0370-\u03ff\u1f00]|[A-Za-z][/=\\|])\S*", text):
                print(f"  § {n}: {m[0]}  … {text[max(0, m.start() - 30):m.end() + 20]!r}")


if __name__ == "__main__":
    main()
