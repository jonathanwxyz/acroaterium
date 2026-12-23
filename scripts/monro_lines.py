"""The Homeric lines Monro's grammar cites (for import_monro.py): "Il. 1.22", and those that go
on from one ("Od. 1.24, 5.46", "Il. 23.50, 111", "cp. 23.379"), each made a node of the
section's tree, ["v", {"w": "iliad", "b": 1, "l": 22}, "Il. 1.22"] ("to": the last line, of
several), and the lines' index: a note a section on each line, in the σχόλια panel."""
import json
import re
import unicodedata
from collections import defaultdict

SOURCE = "HG"  # note_sources.id
WORK = {"Il": "iliad", "Od": "odyssey"}
FULL = re.compile(r"\b(Il|Od)(?:\.|\b)\s*(\d{1,2})\.\s?(\d{1,3})(?![\d.]\d)(?:\s?[-–]\s?(\d{1,3})(?![\d.]\d))?")
# After one: another of the same poem (book and line), or of the same book (a line alone, only
# before a stop: "Il. 23.50, 111)", not "Il. 1.5, 3 times").
MORE = re.compile(r"(\s*(?:[,;&=(]|and\b|cp\.|so\b)(?:\s*(?:[(&=]|and\b|cp\.|so\b|also\b))*\s*)"
                  r"(?:(\d{1,2})\.\s?(\d{1,3})(?![\d.]\d)|(\d{1,3})(?=\s*(?:[,;)&.]|$|and\s\d)))(?:\s?[-–]\s?(\d{1,3})(?![\d.]\d))?")
CP = re.compile(r"\bcp\.\s*()(\d{1,2})\.\s?(\d{1,3})(?![\d.]\d)()()")


def references(text, last=None):
    """[(start, end, work, book, line, line_to)] in a text; last: the poem last cited before it."""
    out, at = [], 0
    while True:
        m, c = FULL.search(text, at), CP.search(text, at) if last else None
        if c and (not m or c.start() < m.start()):
            out.append((c.start(2), c.end(3), last, int(c[2]), int(c[3]), None))
            work, book, at = last, int(c[2]), c.end(3)
        elif m:
            work, book = WORK[m[1]], int(m[2])
            out.append((m.start(), m.end(), work, book, int(m[3]), m[4] and int(m[4])))
            at = m.end()
        else:
            return out, last
        last = work
        while n := MORE.match(text, at):
            if n[2]:
                book, line = int(n[2]), int(n[3])
            elif int(n[4]) > out[-1][4]:  # (lines in order; "Il. 1.22, 2." is no line)
                line = int(n[4])
            else:
                break
            out.append((at + len(n[1]), n.end(), work, book, line, n[5] and int(n[5])))
            at = n.end()


def mark(node, exists, last=None):
    """The tree with its lines' references made nodes ("v"), those not in Homer left as text."""
    out = node[:2]
    for c in node[2:]:
        if isinstance(c, str):
            refs, last = references(c, last)
            at = 0
            for a, b, w, book, line, to in refs:
                if to and to < line:  # ("154-8")
                    to = int(str(line)[:-len(str(to))] + str(to))
                if (w, book, line) not in exists:
                    continue
                v = {"w": w, "b": book, "l": line}
                if to and line < to <= line + 40 and (w, book, to) in exists:
                    v["to"] = to
                if c[at:a]:
                    out.append(c[at:a])
                out.append(["v", v, c[a:b]])
                at = b
            if c[at:]:
                out.append(c[at:])
        elif c[0] in ("s", "v", "br"):
            out.append(c)
        else:
            c, last = mark(c, exists, last)
            out.append(c)
    return out, last


def letters(s):
    return [w for w in re.findall(r"[α-ω]+", "".join(c for c in unicodedata.normalize("NFD", s.lower().replace("ς", "σ"))
                                                      if not unicodedata.combining(c)))]


def pieces(node, out):
    """The tree's smallest passages with text of their own: [(text, [(start, v)])], a <br> a space."""
    text, found = [], []

    def walk(n):
        for c in n[2:]:
            if isinstance(c, str):
                text.append(c)
            elif c[0] == "br":
                text.append(" ")
            elif c[0] in ("p", "ul", "ol", "li", "table", "tr", "fn"):
                pieces(c, out)
                text.append(" ")
            elif c[0] == "v":
                found.append((sum(map(len, text)), c[1], c[2]))
                text.append(c[2])
            else:
                walk(c)
                if c[0] == "td":
                    text.append(" ")
    walk(node)
    if found:
        out.append(("".join(text), found))


AROUND = 110  # letters shown before and after a reference


def snippet(text, at, length):
    a, b = max(0, at - AROUND), min(len(text), at + length + AROUND)
    if a:
        a = text.find(" ", a, at) + 1 or a
    if b < len(text):
        b = max(text.rfind(" ", at + length, b), at + length)
    s = re.sub(r"\s+", " ", text[a:b]).strip()
    return ("… " if a else "") + s + (" …" if b < len(text) else "")


CITED = re.compile(r"(?:H\.\s?G\.?|Homeric Grammar(?:\^\{2\}|²|2)?)[,;]?\s*(?:§\s?)?(\d{1,3})(?!\d)")
CITED_MORE = re.compile(r"(?:H\.\s?G\.?)[,;]?\s*§§\s?(\d{1,3}(?:(?:\s?\(\w+\)|\s[a-z](?![a-z])|\sfoll?\.)*(?:,|;|\sand)\s?(?:§+\s?)?\d{1,3}(?!\d))*)")


def cited_by_notes(con, sections):
    """{(work, book, line, line_to): {section: [source, …]}}: where the commentaries refer to it."""
    out = defaultdict(lambda: defaultdict(list))
    for text, div, a, b, source, body in con.execute(
            "SELECT text, div, pos_from, pos_to, source, body FROM notes WHERE text IN ('iliad', 'odyssey') "
            "AND source != ? AND (body LIKE '%H. G%' OR body LIKE '%H.G%' OR body LIKE '%Homeric Grammar%')", (SOURCE,)):
        found = [int(m[1]) for m in CITED.finditer(body)]
        for m in CITED_MORE.finditer(body):
            ns = []
            for x in re.findall(r"(?<![\d(])\d{1,3}(?![\d)])", m[1]):
                if not ns or int(x) > ns[-1]:
                    ns.append(int(x))
            found += ns
        for n in dict.fromkeys(found):
            if n in sections and source not in out[text, div, a, b][n]:
                out[text, div, a, b][n].append(source)
    return out


def index(con, found):
    """The index's notes, [(text, div, from, to, parts)]: a line's sections in the book's order."""
    entries = {}
    for n, heading, _, blocks in found:
        passages = []
        pieces(["root", {}, *blocks], passages)
        for text, refs in passages:
            for at, v, label in refs:
                key = (v["w"], v["b"], v["l"], v.get("to") or v["l"], n)
                s = snippet(text, at, len(label))
                if len(s) > len(entries.get(key, (None, ""))[1]):
                    entries[key] = (heading, s)
    headings = {n: h for n, h, _, _ in found}
    for (w, b, a, z), secs in cited_by_notes(con, headings).items():
        for n, sources in secs.items():
            here = any(k[0] == w and k[1] == b and k[4] == n and k[2] <= z and k[3] >= a for k in entries)
            if not here:
                entries[w, b, a, z, n] = (headings[n], "Cited in " + " and ".join(
                    {"MRM": "Merry, Riddell & Monro’s"}.get(s, s + "’s") for s in sources) + " note.")
    return [(w, b, a, z, [["s", f"§ {n}"], ["h", h], ["q", s]])
            for (w, b, a, z, n), (h, s) in sorted(entries.items(), key=lambda e: (e[0][:3], e[0][4]))]
