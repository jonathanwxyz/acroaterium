#!/usr/bin/env python3
"""The apolytikia and kontakia of the year, in polytonic Greek, from the AGES Initiatives'
library of the service books (the text behind the GOA's Digital Chant Stand):
https://github.com/AGES-Initiatives/ages-alwb-library-gr-gr-cog (no licence stated; the
hymns themselves are old, a few recent: Gerasimos Mikragiannanites's).

Tables in data/library.sqlite (the server picks a day's: serve.py hymn_days):
  hymn_days  (day, n, title)                        a day of a service book, its number, its heading
  hymns      (day, seq, kind, mode, poet, text, english, dedication)  its apolytikia (troparia),
                                                    then its kontakia, with Fr. Seraphim Dedes's
                                                    English, and whose each is (dedicate)
  hymn_words (text, div, seq, word_index, …)        their words' parsing, as auto_words (text
                                                    "hymns", div: the day's n), from
                                                    scripts/lemmatise_hymns.py: run it, then this again

A day is the book's own name for it:
  me.m11.d25   the Menaion's 25th of November; me.m12.dFF and the like, its Sundays in a
               stretch of days (the Forefathers, before and after the Nativity, the Fathers
               of the 4th and 7th Councils)
  tr.d001-070  the Triodion, from the Sunday of the Publican and the Pharisee (70 days
               before Pascha) to Holy Saturday
  pe.d071-127  the Pentecostarion, from Pascha to All Saints
  oc.m1-8      the Octoechos's Sunday (resurrectional) hymns of each mode, 5-8 the plagal

Each is the book's apolytikia (Vespers; Pascha's and Holy Week's troparia, Matins), then
its kontakia (Matins, the Liturgy), the alternatives the book gives (alt1., …) after its
own; a hymn given twice is kept once.

The files are fetched once (shallow, sparse git clones, ~45 MB each) into data/raw/ages_gr/,
and the English, the same keys' in AGES's library of Fr. Seraphim Dedes's translations
(ages-alwb-library-en-us-dedes, CC BY-NC-SA 4.0), into data/raw/ages_en_dedes/.
AGES's text is carefully accented; data/hymn_corrections.tsv mends its few slips, in the
hymns and the days' headings (a breathing typed for an accent, σὐ; a missing iota
subscript; a heading in capitals). A micro sign (µ) is written μ, and ῤῥ ρρ, as the
library's other texts write it. --check lists the words that still look wrong.
"""
import argparse
import html
import re
import sqlite3
import subprocess
import unicodedata
import urllib.request
from collections import Counter
from pathlib import Path

import library  # (its auto_words: the lemmatiser's parsing as rows)

ROOT = Path(__file__).resolve().parent.parent
# (repository, clone, its library's folder, its files' suffix): the Greek, and Fr. Seraphim
# Dedes's English of it (the same keys: CC BY-NC-SA 4.0)
GREEK = ("https://github.com/AGES-Initiatives/ages-alwb-library-gr-gr-cog.git", ROOT / "data" / "raw" / "ages_gr",
         "net.ages.liturgical.workbench.library_gr_GR_cog", "_gr_GR_cog")
ENGLISH = ("https://github.com/AGES-Initiatives/ages-alwb-library-en-us-dedes.git", ROOT / "data" / "raw" / "ages_en_dedes",
           "net.ages.liturgical.workbench.library_en_US_dedes", "_en_US_dedes")
PARTS = ["Books-Collections/Menaion", "Books-Collections/Triodion", "Books-Collections/Pentecostarion",
         "Books-Collections/Octoechos", "Books-Collections/Heirmologion", "Constants"]
CORRECTIONS = ROOT / "data" / "hymn_corrections.tsv"
DB = ROOT / "data" / "library.sqlite"

# The day's heading, by book (the first found)
HEADINGS = ["DA.commemoration.full", "DA.commemoration.short"]
# A hymn's key: [alt1.]meVE.Apolytikion2ger.text → (alternative, section, kind, number)
# (Pascha's and Holy Week's troparia: a Troparion alone, its halves 1a, 1b left out)
HYMN_KEY = re.compile(r"(?:(alt\d+)\.)?(?:me|tr|pe|oc)(VE|MA|LI)\.(?:(Apolytikion|Kontakion)(\d*)[a-z]*|(Troparion))$")
KINDS = {"Apolytikion": "Ἀπολυτίκιον", "Troparion": "Τροπάριον", "Kontakion": "Κοντάκιον"}


# The Menaion's Sundays in a stretch of days, numbered after its days in their month
SUNDAYS = ["AC", "BC", "FF", "HF"]


def day_number(day):
    """A day's number, for the parsing of its words (div, as a library text's: data/raw/
    lemmatised/hymns.json): the Menaion's MMDD (its Sundays MM40-MM43), the Triodion's
    2001-2070, the Pentecostarion's 3071-3127, the Octoechos's 4001-4008."""
    if m := re.fullmatch(r"me\.m(\d\d)\.d(\d\d)", day):
        return int(m[1]) * 100 + int(m[2])
    if m := re.fullmatch(r"me\.m(\d\d)\.d(\w\w)", day):
        return int(m[1]) * 100 + 40 + SUNDAYS.index(m[2])
    book, k = re.fullmatch(r"(tr|pe|oc)\.[dm](\d+)", day).groups()
    return {"tr": 2000, "pe": 3000, "oc": 4000}[book] + int(k)


def fetch(source):
    repo, clone, lib, _ = source
    if (clone / lib).exists():
        return
    clone.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse", repo, str(clone)], check=True)
    subprocess.run(["git", "-C", str(clone), "sparse-checkout", "set", *(f"{lib}/{p}" for p in PARTS)], check=True)


def parse(path, suffix):
    """A .ares file as {key: ("text", value) | ("ref", resource, key)}: lines key = "text"
    or key = resource.key, // and /* */ comments."""
    src = re.sub(r"/\*.*?\*/", "", path.read_text(encoding="utf-8"), flags=re.S)
    out = {}
    for line in src.splitlines():
        m = re.match(r'\s*([\w.\-]+)\s*=\s*(?:"(.*)"|([\w.\-]+))?\s*(?://.*)?$', line)
        if not m or m[1] == "A_Resource_Whose_Name":
            continue
        if m[2] is not None:
            out[m[1]] = ("text", m[2])
        elif m[3] and suffix in m[3]:
            resource, _, key = m[3].partition(suffix + ".")
            out[m[1]] = ("ref", resource, key)
    return out


class Library:
    """The AGES files, read as needed, references followed."""

    def __init__(self, source=GREEK):
        _, clone, lib, self.suffix = source
        self.paths = {p.name.removesuffix(self.suffix + ".ares"): p for part in PARTS for p in (clone / lib / part).rglob("*.ares")}
        self.files = {}

    def file(self, resource):
        if resource not in self.files:
            self.files[resource] = parse(self.paths[resource], self.suffix) if resource in self.paths else {}
        return self.files[resource]

    def get(self, resource, key, depth=0):
        v = self.file(resource).get(key)
        if v is None or depth > 10:
            return None
        if v[0] == "text":
            return v[1].strip() or None
        return self.get(v[1], v[2], depth + 1)


def nfc(s):
    return unicodedata.normalize("NFC", s)


def tidy(text):
    """AGES's spelling as the library's: ῤῥ as ρρ, a micro sign (µ, in a few hymns) as μ,
    the verse marks (*) left out, a space after the upper stop, spaces single."""
    text = nfc(text).replace("ῤῥ", "ρρ").replace("Ῥῥ", "Ρρ").replace("\u00b5", "μ").replace("*", " ")
    text = re.sub(r"·(?=\S)", "· ", text)
    return re.sub(r"\s+", " ", text).strip()


def day_hymns(lib, resource):
    """[(kind, mode, poet, text, keys)] of a day: apolytikia, then kontakia; its own, then the
    alternatives; each text once (keys: every key it's under)."""
    keys = [k[:-len(".text")] for k in lib.file(resource) if k.endswith(".text")]
    found = []
    for k in keys:
        m = HYMN_KEY.fullmatch(k)
        if not m:
            continue
        alt, section, kind, n, troparion = m.groups()
        kind = kind or troparion
        found.append((kind == "Kontakion", bool(alt), "VE MA LI".split().index(section), int(n or 0), kind, k))
    out, seen = [], {}
    for *_, kind, k in sorted(found):
        text = lib.get(resource, k + ".text")
        if not text or not re.search(r"[\u0370-\u03ff\u1f00-\u1fff]", text):
            continue
        if tidy(text) in seen:  # (given again: its key kept too, where its English may be)
            out[seen[tidy(text)]][4].append(k)
            continue
        seen[tidy(text)] = len(out)
        mode = lib.get(resource, k + ".mode")
        ref = lib.file(resource).get(k + ".mode")
        if ref and ref[0] == "ref":  # the mode without its full stop: "Ἦχος πλ. αʹ"
            mode = lib.get(ref[1], ref[2] + ".naked") or mode
        out.append((KINDS[kind], mode and mode.rstrip(". "), lib.get(resource, k + ".poet"), tidy(text), [k]))
    return out


def heading(lib, resource):
    """The day's heading: the book's full one, or (that in capitals) its short one; in
    capitals only if both are (unaccented then, as capitals are written)."""
    book = resource[:2]
    found = [tidy(t) for h in HEADINGS if (t := lib.get(resource, book + h))]
    return next((t for t in found if not t.isupper()), found[0] if found else None)


# --- whose each hymn is, on a day of several commemorations (the Menaion's): a part of the
# day's heading, as the book words it ("τῆς Ἁγίας Μεγαλομάρτυρος … Αἰκατερίνης")
GOARCH_SAINTS = ROOT / "data" / "raw" / "goarch_saints"  # (the GOA's chapel: a saint's hymns, Greek)
LECTIONARY_CACHE = ROOT / "data" / "raw" / "lectionary"  # (serve.py's: the saints of each day)
FEASTS = re.compile(r"Προεόρτι|Μεθεόρτι|Ἀπόδοσις")
NOT_NAMES = ("της του των αγ αγιου αγιας αγιων οσιου οσιας οσιων μαρτυρος μαρτυρων μνημη και εν αποστολου "
             "αποστολων προφητου ιεραρχου μεγαλομαρτυρος ιερομαρτυρος ιερομαρτυρων οσιομαρτυρος νεομαρτυρος "
             "πατρος πατερων ημων αγιοις ομολογητου ομολογητων δικαιου επισκοπου αρχιεπισκοπου ευαγγελιστου "
             "θεοφορου μεγαλου θαυματουργου χριστου κυριου θεου σωτηρος θεοτοκου υπεραγιας παρθενου")


def plain(s):
    """Letters only, unaccented, lower case (ς as σ): for comparing."""
    return re.sub(r"[^α-ω]", "", "".join(c for c in unicodedata.normalize("NFD", s.lower())
                                       if not unicodedata.combining(c)).replace("ς", "σ"))


NOT_NAMES = {plain(w) for w in NOT_NAMES.split()}


def commemorations(title):
    """The commemorations a heading names: "Μνήμη τῆς Ἁγίας … Αἰκατερίνης· καὶ τοῦ Ἁγίου …
    Μερκουρίου." → ["τῆς Ἁγίας … Αἰκατερίνης", "τοῦ Ἁγίου … Μερκουρίου"]; split at an upper
    stop and at "καὶ" (or a comma) before another (τοῦ, τῆς, τῶν and a name: not "καὶ τῶν
    σὺν αὐτῷ", "Ἰουλιανῆς, τῆς ἐν Νικομηδείᾳ")."""
    pieces = re.split(r"(\s*·\s*|,?\s+καὶ\s+(?=(?:τοῦ|τῆς|τῶν|[Μμ]νήμη|Τὰ|[Ἡἡ]|Προεόρτια|Μεθεόρτια|Ἀπόδοσις)\s)"
                      r"|,\s+(?=(?:τοῦ|τῆς|τῶν)\s))", title or "")
    parts = []
    for sep, p in zip([""] + pieces[1::2], pieces[::2]):
        p = re.sub(r"^(?:καὶ\s+)?(?:[Μμ]νήμη\s+)?", "", p.strip(" .,"))
        # (still the one before: an epithet after a comma, "Ἰουλιανῆς, τῆς ἐν Νικομηδείᾳ"; "καὶ τῶν σὺν αὐτῷ")
        if parts and (sep.strip() == "," and re.match(r"(?:τοῦ|τῆς|τῶν)\s+[^\W\d_]", p) and p.split()[1][0].islower()
                      or p.startswith("τῶν σὺν")):
            parts[-1] += sep.rstrip() + " " + p
        elif p:
            parts.append(p)
    return parts


def names(part):
    """A commemoration's names, each as its stem (plain, its case ending left off):
    Αἰκατερίνης → αικατερι, Παρθενίου → παρθενι (not Παρθένε's)."""
    return {plain(w)[:-2] for w in re.findall(r"[\u0370-\u03ff\u1f00-\u1fff]+", part)
            if w[0].isupper() and plain(w) not in NOT_NAMES and len(plain(w)) >= 6}


def mentions(stems, words):
    """Whether any of the words (plain) begins with any of the stems."""
    return any(w.startswith(s) for s in stems for w in words)


def goarch_hymns():
    """{a hymn's first 40 letters (plain): [(the saint's name, (month, day))]}, from the GOA's
    chapel (a saint's hymns: data/raw/goarch_saints/, fetched once for the saints of the days
    serve.py has cached the readings of)."""
    ids = sorted({int(i) for f in LECTIONARY_CACHE.glob("*.xml") for i in re.findall(r"<id>(\d+)</id>", f.read_text())})
    GOARCH_SAINTS.mkdir(parents=True, exist_ok=True)
    for i in ids:
        path = GOARCH_SAINTS / f"{i}.xml"
        if not path.exists():
            try:
                req = urllib.request.Request(f"https://onlinechapel.goarch.org/saints.asp?contentid={i}&language=el",
                                             headers={"User-Agent": "Mozilla/5.0 (acroaterium)"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    body = r.read(2 << 20)
                tmp = path.with_suffix(".xml.tmp")
                tmp.write_bytes(body)
                tmp.replace(path)
            except OSError:
                pass
    out = {}
    for path in GOARCH_SAINTS.glob("*.xml"):
        xml = html.unescape(path.read_text(encoding="utf-8", errors="replace"))
        name, date = re.search(r"<title>(.*?)</title>", xml), re.search(r"<date>(\d+)/(\d+)</date>", xml)
        for body in re.findall(r"<hymn>.*?<translation[^>]*lang=\"el\"[^>]*>\s*<body>(.*?)</body>", xml, re.S):
            out.setdefault(plain(body)[:40], []).append((name and name[1].strip(), date and (int(date[1]), int(date[2]))))
    return out


def dedicate(day, parts, text, goarch, elsewhere):
    """Which of a day's commemorations (parts) a hymn is for, or None: the one it names
    (Αἰκατερῖναν), or those, a hymn of several; else the one whose name the GOA's chapel gives the hymn on that date;
    else, a hymn sung on another day too (the feast's), the day's forefeast or afterfeast;
    else, a hymn to the Theotokos, a commemoration of hers."""
    words = {plain(w) for w in re.findall(r"[\u0370-\u03ff\u1f00-\u1fff]+", text)}
    named = [p for p in parts if mentions(names(p), words)]
    if named:  # (a hymn of two: both)
        return " καὶ ".join(named)
    m = re.fullmatch(r"me\.m(\d\d)\.d(\d\d)", day)
    hits = goarch.get(plain(text)[:40], [])
    hits = [h for h in hits if m and h[1] == (int(m[1]), int(m[2]))] or hits
    goa = [p for p in parts if any(mentions(names(p), {plain(w) for w in (h[0] or "").split()})
                                   or mentions(names(h[0] or ""), {plain(w) for w in p.split()}) for h in hits)]
    if len(goa) == 1:
        return goa[0]
    feasts = [p for p in parts if FEASTS.search(p)]
    if elsewhere and len(feasts) == 1:
        return feasts[0]
    ours = [p for p in parts if "Θεοτόκου" in p]  # (last: a feast of hers, a hymn to her)
    if len(ours) == 1 and mentions({"θεοτοκ"}, words):
        return ours[0]
    return None


def load_corrections():
    """{day: [(wrong, right)]}; a line: day (* for every day), wrong, right[, note]."""
    out = {}
    if CORRECTIONS.exists():
        for line in CORRECTIONS.read_text(encoding="utf-8").splitlines():
            if line.strip() and not line.startswith("#"):
                day, wrong, right = line.split("\t")[:3]
                out.setdefault(day, []).append((nfc(wrong), nfc(right)))
    return out


fixes_used = set()  # (day, wrong) of the corrections that found their word


def correct(text, fixes, day):
    for wrong, right in fixes:
        pattern = rf"(?<![\ẁ-ͯ]){re.escape(wrong)}(?![\ẁ-ͯ])"
        text, n = re.subn(pattern, right, text)
        if n:
            fixes_used.update({(day, wrong), ("*", wrong)})
    return text



# --- the check: words a careful polytonic text wouldn't have
PROCLITICS = set("ὁ ἡ οἱ αἱ ἐν εἰς ἐς ἐκ ἐξ οὐ οὐκ οὐχ ὡς εἰ".split())
ENCLITICS = set("μου μοι με σου σοι σε τις τι τινος τινι τινα τινες τινας τινων τισι τισιν πως που ποτε πω "
                "γε τε περ τοι εστι εστιν εισι εισιν ειμι εσμεν εστε φημι φησι φησιν".split())
DIPHTHONGS = {"αι", "ει", "οι", "υι", "αυ", "ευ", "ου", "ηυ"}
CRASIS = {"προὔθηκεν"}  # (a coronis looks like a breathing)
WORD = re.compile(r"[Ͱ-Ͽἀ-῿̀-ͯ]+['’ʼ᾽]?")


def bare(w):
    return "".join(c for c in unicodedata.normalize("NFD", w) if not unicodedata.combining(c)).lower().rstrip("'’ʼ᾽")


def suspicious(text):
    """[(word, why)]: Latin letters in a Greek word; a vowel-initial word without a breathing; a word without an accent
    (not a proclitic or an enclitic); a breathing inside a word (crasis apart); an acute on
    the last syllable before another word (a grave belongs there)."""
    out = [(m[0], "Latin letters in a Greek word") for m in re.finditer(r"\S*(?:[A-Za-zµ][\u0370-\u03ff\u1f00-\u1fff]|[\u0370-\u03ff\u1f00-\u1fff][A-Za-zµ])\S*", text)]
    toks = re.findall(r"[Ͱ-Ͽἀ-῿̀-ͯ]+['’ʼ᾽]?|[^\sͰ-Ͽἀ-῿]+", text)
    for i, w in enumerate(toks):
        if (not WORD.fullmatch(w) or not any(c.islower() for c in w) or toks[i + 1:i + 2] in (["ʹ"], ["\u0374"])
                or w[-1] in "ʹ\u0374" or (w == "πλ" and toks[i + 1:i + 2] == ["."])):
            continue  # (capitals, unaccented; a numeral, αʹ; πλ. of a plagal mode)
        d = unicodedata.normalize("NFD", w)
        letters = [(j, c) for j, c in enumerate(d) if not unicodedata.combining(c)]
        accents = [c for c in d if c in "́̀͂"]
        breathings = [j for j, c in enumerate(d) if c in "̓̔"]
        start = bare(w)[:2]
        if d[0].lower() in "αεηιουω" and not breathings:
            out.append((w, "no breathing"))
        for j in breathings:  # (on the first letter, or the second of a diphthong; crasis apart)
            before = sum(1 for k, _ in letters if k < j)
            if (before > 2 or (before == 2 and start not in DIPHTHONGS)) and nfc(w).lower() not in CRASIS:
                out.append((w, "breathing inside the word"))
        elided = w[-1] in "'’ʼ᾽᾿"
        if not accents and not elided and w.lower() not in PROCLITICS and bare(w) not in ENCLITICS and len(bare(w)) > 1:
            out.append((w, "no accent"))
        nxt = toks[i + 1] if i + 1 < len(toks) else ""
        last = re.search(r"([^̀-ͯ])([̀-ͯ]*)$", d)
        if (last and "́" in last[2] and len(accents) == 1 and WORD.fullmatch(nxt or "-")
                and bare(nxt) not in ENCLITICS and bare(w) not in ("τις", "τι")):
            out.append((f"{w} {nxt}", "acute before another word"))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="list the words that look wrong, and change nothing")
    args = ap.parse_args()
    fetch(GREEK)
    fetch(ENGLISH)
    lib, english = Library(GREEK), Library(ENGLISH)
    days = sorted(r for r in lib.paths if re.fullmatch(r"(me\.m\d\d\.d\w\w|tr\.d\d{3}|pe\.d\d{3})", r))
    days += [f"oc.m{m}.d1" for m in range(1, 9)]
    corrections = load_corrections()
    rows, titles = [], []
    for resource in days:
        hymns = day_hymns(lib, resource)
        if not hymns:
            continue
        day = resource.removesuffix(".d1") if resource.startswith("oc.") else resource
        fixes = corrections.get(day, []) + corrections.get("*", [])
        title = f"Ἀναστάσιμα, {hymns[0][1]}" if day.startswith("oc.") else heading(lib, resource)
        titles.append((day, day_number(day), title and correct(title, fixes, day)))
        for seq, (kind, mode, poet, text, keys) in enumerate(hymns):
            # (not a placeholder: "[Text of Apolytikion for …]")
            en = next((t for k in keys if (t := english.get(resource, k + ".text")) and not re.fullmatch(r"\[.*\]", t.strip())), None)
            rows.append((day, seq, kind, mode, poet, correct(text, fixes, day), en and tidy(en)))
    # Whose each hymn is, where the day keeps several (the Menaion's)
    goarch, days_of = goarch_hymns(), {}
    for day, _, _, _, _, text, _ in rows:
        days_of.setdefault(plain(text)[:40], set()).add(day)
    heads = {day: title for day, _, title in titles}
    dedications = []
    for day, _, _, _, _, text, _ in rows:
        parts = commemorations(heads[day]) if day.startswith("me.") else []
        dedications.append(dedicate(day, parts, text, goarch, len(days_of[plain(text)[:40]]) > 1) if len(parts) > 1 else None)
    # A hymn the English leaves blank on its day, given on another (the Fathers' apolytikion): that English.
    known = {text: en for *_, text, en in rows if en}
    rows = [(*r[:6], r[6] or known.get(r[5]), d) for r, d in zip(rows, dedications)]
    unused = [(d, w) for d, fixes in corrections.items() for w, _ in fixes if (d, w) not in fixes_used]
    if args.check:
        flagged = [(day, w, why) for day, text in [(r[0], r[5]) for r in rows] + [(t[0], t[2]) for t in titles if t[2]]
                   for w, why in suspicious(text)]
        for day, w, why in flagged:
            print(f"{day}\t{w}\t{why}")
        print(f"{len(rows)} hymns, {len(flagged)} words to look at: {dict(Counter(f[2] for f in flagged))}")
    for d, w in unused:
        print(f"correction not applied (no such word): {d}\t{w}")
    if args.check:
        return
    con = sqlite3.connect(DB)
    con.executescript("""
        DROP TABLE IF EXISTS hymn_days;
        DROP TABLE IF EXISTS hymns;
        CREATE TABLE hymn_days (            -- a day of a service book (scripts/import_hymns.py)
            day   TEXT PRIMARY KEY,         --   me.m11.d25, tr.d014, pe.d110, oc.m5
            n     INTEGER NOT NULL UNIQUE,  --   its number (day_number): 1125, 2014, 3110, 4005
            title TEXT                      --   its heading, "Μνήμη τῆς Ἁγίας …"
        );
        CREATE TABLE hymns (                -- its apolytikia, then its kontakia
            day   TEXT NOT NULL REFERENCES hymn_days,
            seq   INTEGER NOT NULL,
            kind  TEXT NOT NULL,            --   Ἀπολυτίκιον, Τροπάριον, Κοντάκιον
            mode  TEXT,                     --   Ἦχος πλ. αʹ
            poet  TEXT,                     --   Ποίημα Γερασίμου.
            text  TEXT NOT NULL,
            english TEXT,                   --   Fr. Seraphim Dedes's (none for a few: Gerasimos's)
            dedication TEXT,                --   on a day of several commemorations, which it's for
                                            --   (as the heading has it: "τῆς Ἁγίας … Αἰκατερίνης")
            PRIMARY KEY (day, seq)
        );""")
    con.executemany("INSERT INTO hymn_days VALUES (?, ?, ?)", titles)
    con.executemany("INSERT INTO hymns VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rows)
    # The lemmatiser's parsing of their words (scripts/lemmatise_hymns.py), as library.py
    # takes a text's: a hymn's, where it still reads as it was lemmatised.
    numbers = {day: n for day, n, _ in titles}
    words = library.auto_words("hymns", [(numbers[day], seq, None, text) for day, seq, _, _, _, text, *_ in rows], set())
    con.execute("DROP TABLE IF EXISTS hymn_words")
    con.execute(con.execute("SELECT sql FROM sqlite_master WHERE name = 'auto_words'").fetchone()[0]
                .replace("CREATE TABLE auto_words", "CREATE TABLE hymn_words", 1))
    con.executemany(f"INSERT INTO hymn_words VALUES ({', '.join('?' * 13)})", words)
    con.commit()
    con.close()
    parsed = {(w[1], w[2]) for w in words}
    several = sum(1 for r in rows if r[0].startswith("me.") and len(commemorations(dict((t[0], t[2]) for t in titles)[r[0]])) > 1)
    print(f"{len(titles)} days, {len(rows)} hymns ({sum(1 for r in rows if r[6])} in English; "
          f"{sum(1 for r in rows if r[7])} of {several} on days of several commemorations said whose; "
          f"{len(parsed)} with their words parsed: {len(words)} words)")


if __name__ == "__main__":
    main()
