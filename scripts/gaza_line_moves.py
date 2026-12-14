#!/usr/bin/env python3
"""Move words of Gaza's paraphrase to the line whose Homeric words they render, where the source
(vasilestancu.ro) put them at the start or end of the neighbouring line: 2.18 "τὸν δὲ κίχανεν" is
rendered by "τοῦτον δὲ κατέλαβεν", which the source opens 2.19 with.

  python3 scripts/gaza_line_moves.py find    list the moves in data/gaza_line_moves.tsv
  python3 scripts/gaza_line_moves.py apply   move the words in data/iliad.sqlite (verses.paraphrase) and
                                             rewrite the < / > marks in data/paraphrase_alignment/ to match

The moves come from the alignments: words marked > (or <) for a Homeric line that are exactly the opening
(closing) words of the next (previous) paraphrase line, plus at most one word no Homeric word claims (an
article or particle Gaza adds). A block holding a word that renders its own line stays (crossed word order,
as 5.60–61 "κατασκευάζειν χερσίν" for "χερσὶν … | τεύχειν": no cut is right there), and so do two blocks
that would swap across a boundary (3.416–417).

apply resolves every link before and after and requires each to land on the same word; where the
first-unused rule would now pick another occurrence it writes w@n. parse_iliad.py reapplies the moves
(move_words) after a fresh parse, so the alignment files keep matching.
"""
import re
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from align_words import key  # noqa: E402
from import_paraphrase_alignment import REF, SRC, load_verses, parse, resolve  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "iliad.sqlite"
MOVES = ROOT / "data" / "gaza_line_moves.tsv"


def find(verses):
    """[(book, from line, to line, block)]: the block leaves the start (end) of from for the end (start) of to."""
    refs, linked = {}, set()
    for path in sorted(SRC.glob("book*.txt")):
        for b, l, _, rs, _ in parse(path):
            for r in rs:
                m = REF.match(r)
                off = m[1].count(">") - m[1].count("<")
                linked.add((b, l + off, key(m[2])))
                if m[1] in (">", "<"):
                    refs.setdefault((b, l, m[1]), []).append(m[2])
    moves = []
    for (b, l, d), ws in sorted(refs.items()):
        src = l + 1 if d == ">" else l - 1
        words = (verses.get((b, src), ("", ""))[1] or "").split()
        want = sorted(map(key, ws))
        for extra in (0, 1):
            n = len(ws) + extra
            block = words[:n] if d == ">" else words[-n:] if n else []
            if len(block) < n or len(block) == len(words):
                continue
            keys = [key(w) for w in block]
            if sorted(keys) == want:
                moves.append((b, src, l, " ".join(block)))
                break
            others = [w for w, k in zip(block, keys) if k not in want]
            if extra and set(want) <= set(keys) and all((b, src, key(w)) not in linked for w in others):
                moves.append((b, src, l, " ".join(block)))
                break
    # (blocks that would swap across a boundary: crossed order again, as 3.416–417)
    pairs = {(b, s, d) for b, s, d, _ in moves}
    return [m for m in moves if (m[0], m[2], m[1]) not in pairs]


def read_moves():
    out = []
    for row in MOVES.read_text(encoding="utf-8").splitlines():
        if row.strip() and not row.startswith("#"):
            b, src, dst, block = row.split("\t")
            out.append((int(b), int(src), int(dst), block))
    return out


def move_words(paraphrase, moves):
    """{(book, line): text} -> moved copy, and {(book, line, index): (line, index)} for every word."""
    words = {bl: (p or "").split() for bl, p in paraphrase.items()}
    where = {bl: [(bl[1], i) for i in range(len(w))] for bl, w in words.items()}  # (original line, index) per word
    for b, src, dst, block in moves:
        bw, n = block.split(), len(block.split())
        s, d = words[(b, src)], words[(b, dst)]
        if dst == src - 1:  # leaves the start of src, joins the end of dst
            assert s[:n] == bw, (b, src, block)
            words[(b, dst)], words[(b, src)] = d + s[:n], s[n:]
            where[(b, dst)], where[(b, src)] = where[(b, dst)] + where[(b, src)][:n], where[(b, src)][n:]
        else:  # leaves the end of src, joins the start of dst
            assert dst == src + 1 and s[-n:] == bw, (b, src, block)
            words[(b, dst)], words[(b, src)] = s[-n:] + d, s[:-n]
            where[(b, dst)], where[(b, src)] = where[(b, src)][-n:] + where[(b, dst)], where[(b, src)][:-n]
    mapping = {(bl[0], *old): (bl[1], i) for bl, olds in where.items() for i, old in enumerate(olds)}
    return {bl: " ".join(w) if w else None for bl, w in words.items()}, mapping


def apply():
    con = sqlite3.connect(DB)
    verses = load_verses(con)
    paths = sorted(SRC.glob("book*.txt"))
    rows, errors, _ = resolve(paths, verses)
    assert not errors, errors[:5]
    moves = read_moves()
    new_para, mapping = move_words({bl: p for bl, (h, p) in verses.items()}, moves)
    new_verses = {bl: (h, new_para[bl]) for bl, (h, _) in verses.items()}

    # Rewrite each ref's < / > for its word's new line, in file order (resolve's order).
    texts = {p: p.read_text(encoding="utf-8").splitlines() for p in paths}
    k = 0
    pending = []  # (path, file line, ref position, book, homeric line, target line, target index)
    for p in paths:
        for b, l, word, refs, n in parse(p):
            homer, _, para = texts[p][n - 1].partition(" = ")
            if para.strip() == "-":
                continue
            new_refs = []
            for j, ref in enumerate(refs):
                m = REF.match(ref)
                tl, ti = mapping[(b, rows[k][4], rows[k][5])]
                off = tl - l
                mark = ">" * off if off > 0 else "<" * -off
                nth = ""
                if m[3]:  # (an explicit occurrence: counted again in the line as it is now)
                    chunks = (new_verses[(b, tl)][1] or "").split()
                    nth = f"@{sum(1 for c in chunks[:ti + 1] if key(c) == key(m[2]))}"
                new_refs.append(f"{mark}{m[2]}{nth}")
                pending.append((p, n, j, b, l, tl, ti))
                k += 1
            texts[p][n - 1] = f"{homer} = {' '.join(new_refs)}"
    assert k == len(rows)

    def write():
        for p, lines in texts.items():
            p.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # Resolve again; fix any ref that now picks another occurrence with an explicit @n.
    for attempt in range(5):
        write()
        got, errors, _ = resolve(paths, new_verses)
        bad = [(pend, r) for pend, r in zip(pending, got) if (r[4], r[5]) != pend[5:]] if not errors else []
        if not errors and not bad:
            break
        if errors:
            raise SystemExit("problems after the move:\n  " + "\n  ".join(errors[:20]))
        for (p, n, j, b, l, tl, ti), _ in bad:
            homer, _, para = texts[p][n - 1].partition(" = ")
            refs = para.split()
            m = REF.match(refs[j])
            chunks = (new_verses[(b, tl)][1] or "").split()
            nth = sum(1 for c in chunks[:ti + 1] if key(c) == key(m[2]))
            refs[j] = f"{m[1]}{m[2]}@{nth}"
            texts[p][n - 1] = f"{homer} = {' '.join(refs)}"
    else:
        raise SystemExit(f"links still off after fixing: {len(bad)}")

    assert len(got) == len(rows)
    con.executemany("UPDATE verses SET paraphrase = ? WHERE book = ? AND line = ?",
                    [(p, b, l) for (b, l), p in new_para.items() if p != verses[(b, l)][1]])
    con.commit()
    print(f"{len(moves)} moves applied; {len(got)} links, each on the same word as before")


if __name__ == "__main__":
    if sys.argv[1:] == ["find"]:
        moves = find(load_verses(sqlite3.connect(DB)))
        MOVES.write_text("# Gaza's words moved to the line they render (scripts/gaza_line_moves.py):\n"
                         "# book<TAB>line they leave<TAB>line they join<TAB>the words\n"
                         + "".join(f"{b}\t{s}\t{d}\t{w}\n" for b, s, d, w in moves), encoding="utf-8")
        print(f"{len(moves)} moves -> {MOVES.relative_to(ROOT)}")
    elif sys.argv[1:] == ["apply"]:
        apply()
    else:
        sys.exit(__doc__)
