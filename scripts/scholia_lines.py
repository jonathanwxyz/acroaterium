"""Scholia put on the line they're about (for import_scholia.py and library.py). The printed
editions number some a line or two off (Dindorf's "15. Ἀτρείδα δὲ μάλιστα]" is on Il. 1.16):
where a scholion's lemma, the words it quotes before "]", isn't in its line but is in one near
it, it goes there, with the notes that belong to it: those after it without a lemma of their
own, and the same note in another manuscript without one."""
import re
import unicodedata
from collections import defaultdict

LEMMA = re.compile(r"([^\]]{2,90})\]\s*(.*)", re.S)
NUMBER = re.compile(r"[\s*∗⌈〈⟨\[(]*(\d{1,3})(?:[–—-]\d+)?[.,]\s")  # a number the edition prints in it: "*499. πολυδειράδος]"
VARIANT = re.compile(r"\W*(?:γρ\.|γράφ|γρά\.|ἐν ἄλλῳ|ἔν τισι)")  # (a reading not in our text: "πάντα] γρ. κούρῃ")
ELSEWHERE = re.compile(r"\W*(?:ἀπὸ κοινοῦ|ἔξωθεν|λείπει)")   # (a word understood, from another line)
FAR = 12   # lines looked at each way, for a lemma of several words
NEAR = 2   # and for one word (else it may be a reading our text hasn't)


def words(s):
    s = "".join(c for c in unicodedata.normalize("NFD", re.sub(r"[᾽'’ʼ᾿⌈⌋⟨⟩〈〉]", "", s.lower())) if not unicodedata.combining(c))
    return re.findall(r"[α-ω]+", s.replace("ς", "σ"))


def alike(w, x, exact):
    return w == x or not exact and len(w) > 3 and len(x) > 3 and w[:4] == x[:4] and abs(len(w) - len(x)) < 3


def score(lemma, line, exact=False):
    return sum(any(alike(w, x, exact) for x in line) for w in lemma) / len(lemma) if line else 0


def right_line(book, a, z, body, lines):
    """The line a scholion's lemma is in, if it's surely not in its own (a to z), else None."""
    m = LEMMA.match(body)
    if not m:
        return None
    lemma = [w for w in words(m[1]) if len(w) > 1]
    if sum(map(len, lemma)) < 5:
        return None
    here = 0
    for k in range(a, z + 1):
        own = score(lemma, lines.get((book, k), []))
        if own and score(lemma, lines[book, k], exact=True):  # (it may run over the line's end)
            own = max(own, score(lemma, lines[book, k] + lines.get((book, k + 1), [])[:2]))
        here = max(here, own)
    said = NUMBER.match(body)
    if said and a < int(said[1]) <= a + 40 and score(lemma, lines.get((book, int(said[1])), [])) > 0.6:
        return int(said[1])
    several = len(lemma) > 1 and sum(map(len, lemma)) >= 8
    if (book, a) not in lines:  # (a line the book hasn't, "7.1159": the only one with those words)
        only = [k for b, k in lines if b == book and score(lemma, lines[b, k], exact=True) > 0.6]
        return only[0] if len(only) == 1 else None
    if here > (0.5 if len(lemma) > 2 else 0):
        # (a like word in its line, but the very words in the next: "Ἀτρεῖδαί τε" is not
        # Ἀτρεΐδα, Il. 1.16, but 1.17)
        if len(lemma) != 2 or here == 1 or not several or any(
                score(lemma, lines.get((book, k), []), exact=True) for k in range(a, z + 1)):
            return None
        here = 1
    if VARIANT.match(m[2]) or not several and (ELSEWHERE.match(m[2]) or lemma[0].startswith("παντ")):
        return None
    reach = FAR if several and here == 0 else NEAR
    near = [k for k in range(a - reach, z + reach + 1)
            if not a <= k <= z and score(lemma, lines.get((book, k), []), exact=not several) == 1]
    if not near:
        return None
    near.sort(key=lambda k: (min(abs(k - a), abs(k - z)), -k))
    return near[0]


def relocate(rows, lines):
    """rows: [[book, line, line_to, source, text], …] in the edition's order, changed in place.
    lines: {(book, line): its text}. Returns the moves, [(book, from, to, source, text)]."""
    lines = {k: words(v) for k, v in lines.items()}
    moves, by_place = [], defaultdict(list)
    for i, r in enumerate(rows):
        by_place[r[0], r[1]].append(i)
    moved = {}
    for i, (book, a, z, source, text) in enumerate(rows):
        to = right_line(book, a, z, text, lines)
        if to:
            moved[i] = to
            for j in range(i + 1, len(rows)):  # (what follows it in its section, without a lemma)
                if rows[j][:2] != [book, a] or rows[j][3] != source or LEMMA.match(rows[j][4]):
                    break
                moved[j] = to
    for i, to in list(moved.items()):
        m = LEMMA.match(rows[i][4])
        start = words(m[2])[:5] if m else []
        for j in by_place[rows[i][0], rows[i][1]] if len(start) == 5 else []:
            if j not in moved and words(rows[j][4])[:5] == start:
                moved[j] = to
    for i, to in sorted(moved.items()):
        r = rows[i]
        moves.append((r[0], r[1], to, r[3], r[4]))
        r[1], r[2] = to, to
    return moves


def last_line(line, to):
    """The last line of a range as printed, its number often short: 610–4 is 610 to 614."""
    if to < line:
        to = int(str(line)[:-len(str(to))] + str(to)) if len(str(to)) < len(str(line)) else line
    return max(line, to)
