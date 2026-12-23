"""Orthodox lectionary calendar, daily readings, and hymns helpers for serve.py."""
import datetime
import http.client
import json
import os
import re
import sqlite3
import tempfile
import threading
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ElementTree
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LECTIONARY = "https://onlinechapel.goarch.org/daily.asp?date={d.month}/{d.day}/{d.year}"
LECTIONARY_CACHE = ROOT / "data" / "raw" / "lectionary"
MAX_LECTIONARY_BYTES = 512 * 1024
_lectionary_lock = threading.Lock()

HYMNS = "hymns"
HYMNS_TITLE = "Ἀπολυτίκια καὶ Κοντάκια"

READING_KINDS = {"MG": "Εὐαγγέλιον τοῦ Ὄρθρου", "E": "Ἀπόστολος", "G": "Εὐαγγέλιον", "OT": "Ἀνάγνωσμα"}
READING_NAMES = {"Twelve Gospels": "Τὰ Δώδεκα Εὐαγγέλια τῶν Παθῶν"}
ORDINALS = {"first": "1", "second": "2", "third": "3", "fourth": "4", "1": "1", "2": "2", "3": "3", "4": "4",
            "i": "1", "ii": "2", "iii": "3", "iv": "4"}
SEPTUAGINT_NAMES = {"1samuel": "1kingdoms", "2samuel": "2kingdoms", "1kings": "3kingdoms", "2kings": "4kingdoms"}

DAYS = {"M": "Monday", "T": "Tuesday", "W": "Wednesday", "Th": "Thursday", "F": "Friday", "SA": "Saturday", "S": "Sunday"}
DAY_CODES = {v: k for k, v in DAYS.items()}
ORDINAL_WORDS = {"First": 1, "Second": 2, "Third": 3, "Fourth": 4, "Fifth": 5, "Sixth": 6}
CYCLE_DAYS = {
    "PASCHA": ("Pascha", "Τὸ Ἅγιον Πάσχα"),
    "1PEM": ("Monday of the Holy Spirit", "Τῇ Δευτέρᾳ τοῦ Ἁγίου Πνεύματος"),
    "1PES": ("Sunday of All Saints", "Κυριακὴ τῶν Ἁγίων Πάντων"),
    "4PW": ("Mid-Pentecost", "Τῇ Τετάρτῃ τῆς Μεσοπεντηκοστῆς"),
    "6PW": ("Leavetaking of Pascha", "Ἀπόδοσις τοῦ Πάσχα"),
    "6PTh": ("Ascension", "Ἡ Ἀνάληψις τοῦ Κυρίου"),
    "1LENTM": ("Clean Monday", "Καθαρὰ Δευτέρα"),
    "6LENTSA": ("Lazarus Saturday", "Τὸ Σάββατον τοῦ Λαζάρου"),
    "HWSA": ("Holy Saturday", "Τῷ Ἁγίῳ καὶ Μεγάλῳ Σαββάτῳ"),
    "MEATSA": ("Saturday of Souls", "Ψυχοσάββατον"),
    "PUBLICANS": ("Sunday of the Publican and the Pharisee", "Κυριακὴ τοῦ Τελώνου καὶ τοῦ Φαρισαίου"),
    "PRODIGALS": ("Sunday of the Prodigal Son", "Κυριακὴ τοῦ Ἀσώτου"),
    "MEATS": ("Meatfare Sunday", "Κυριακὴ τῆς Ἀπόκρεω"),
    "CHEESES": ("Forgiveness Sunday", "Κυριακὴ τῆς Τυροφάγου"),
    "4ECS": ("Sunday of the Fathers of the 4th Ecumenical Council", "Κυριακὴ τῶν Ἁγίων Πατέρων τῆς Δʹ Οἰκουμενικῆς Συνόδου"),
    "SBE": ("Sunday before Epiphany", "Κυριακὴ πρὸ τῶν Φώτων"),
    "SAE": ("Sunday after Epiphany", "Κυριακὴ μετὰ τὰ Φῶτα"),
    "SBN": ("Sunday before Nativity", "Κυριακὴ πρὸ τῆς Χριστοῦ Γεννήσεως"),
    "SAN": ("Sunday after Nativity", "Κυριακὴ μετὰ τὴν Χριστοῦ Γέννησιν"),
    "SBHC": ("Sunday before Holy Cross", "Κυριακὴ πρὸ τῆς Ὑψώσεως"),
    "SAHC": ("Sunday after Holy Cross", "Κυριακὴ μετὰ τὴν Ὕψωσιν"),
    "SABE": ("Saturday before Epiphany", "Τῷ Σαββάτῳ πρὸ τῶν Φώτων"),
    "SAAE": ("Saturday after Epiphany", "Τῷ Σαββάτῳ μετὰ τὰ Φῶτα"),
    "SABN": ("Saturday before Nativity", "Τῷ Σαββάτῳ πρὸ τῆς Χριστοῦ Γεννήσεως"),
    "SAAN": ("Saturday after Nativity", "Τῷ Σαββάτῳ μετὰ τὴν Χριστοῦ Γέννησιν"),
    "SABHC": ("Saturday before Holy Cross", "Τῷ Σαββάτῳ πρὸ τῆς Ὑψώσεως"),
    "SAAHC": ("Saturday after Holy Cross", "Τῷ Σαββάτῳ μετὰ τὴν Ὕψωσιν"),
}
PASCHA_SUNDAYS = [
    ("Thomas Sunday", "Κυριακὴ τοῦ Θωμᾶ"), ("Sunday of the Myrrh-Bearing Women", "Κυριακὴ τῶν Μυροφόρων"),
    ("Sunday of the Paralytic", "Κυριακὴ τοῦ Παραλύτου"), ("Sunday of the Samaritan Woman", "Κυριακὴ τῆς Σαμαρείτιδος"),
    ("Sunday of the Blind Man", "Κυριακὴ τοῦ Τυφλοῦ"),
    ("Sunday of the Fathers of the 1st Ecumenical Council", "Κυριακὴ τῶν Ἁγίων Πατέρων τῆς Αʹ Οἰκουμενικῆς Συνόδου"),
    ("Pentecost", "Ἡ Πεντηκοστή"),
]
PASCHA_WEEKS = ["τῆς Διακαινησίμου", "τοῦ Θωμᾶ", "τῶν Μυροφόρων", "τοῦ Παραλύτου", "τῆς Σαμαρείτιδος", "τοῦ Τυφλοῦ",
                "τῶν Ἁγίων Πατέρων"]
LENT_SUNDAYS = [
    ("Sunday of Orthodoxy", "Κυριακὴ τῆς Ὀρθοδοξίας"), ("Sunday of St. Gregory Palamas", "Κυριακὴ Βʹ τῶν Νηστειῶν"),
    ("Sunday of the Holy Cross", "Κυριακὴ τῆς Σταυροπροσκυνήσεως"), ("Sunday of St. John Climacus", "Κυριακὴ Δʹ τῶν Νηστειῶν"),
    ("Sunday of St. Mary of Egypt", "Κυριακὴ Εʹ τῶν Νηστειῶν"), ("Palm Sunday", "Κυριακὴ τῶν Βαΐων"),
]
DATIVE = {"M": "Τῇ Δευτέρᾳ", "T": "Τῇ Τρίτῃ", "W": "Τῇ Τετάρτῃ", "Th": "Τῇ Πέμπτῃ", "F": "Τῇ Παρασκευῇ", "SA": "Τῷ Σαββάτῳ"}
HOLY_WEEK = {
    "M": "Τῇ Ἁγίᾳ καὶ Μεγάλῃ Δευτέρᾳ", "T": "Τῇ Ἁγίᾳ καὶ Μεγάλῃ Τρίτῃ", "W": "Τῇ Ἁγίᾳ καὶ Μεγάλῃ Τετάρτῃ",
    "Th": "Τῇ Ἁγίᾳ καὶ Μεγάλῃ Πέμπτῃ", "F": "Τῇ Ἁγίᾳ καὶ Μεγάλῃ Παρασκευῇ",
}
FEASTS = {
    "The Theophany": "Τὰ Ἅγια Θεοφάνεια", "The Nativity of Our Lord": "Ἡ κατὰ σάρκα Γέννησις τοῦ Χριστοῦ",
    "The Elevation of the Venerable": "Ἡ Ὕψωσις τοῦ Τιμίου Σταυροῦ",
    "Circumcision of Our Lord": "Ἡ κατὰ σάρκα Περιτομὴ τοῦ Χριστοῦ",
    "The Presentation of Our Lord": "Ἡ Ὑπαπαντὴ τοῦ Χριστοῦ", "Annunciation of the Theotokos": "Ὁ Εὐαγγελισμὸς τῆς Θεοτόκου",
    "Holy Transfiguration": "Ἡ Μεταμόρφωσις τοῦ Χριστοῦ", "The Transfiguration": "Ἡ Μεταμόρφωσις τοῦ Χριστοῦ",
    "Dormition of": "Ἡ Κοίμησις τῆς Θεοτόκου", "The Dormition": "Ἡ Κοίμησις τῆς Θεοτόκου",
    "Nativity of the Theotokos": "Τὸ Γενέσιον τῆς Θεοτόκου", "The Nativity of the Theotokos": "Τὸ Γενέσιον τῆς Θεοτόκου",
    "The Entry of the Theotokos": "Τὰ Εἰσόδια τῆς Θεοτόκου", "Entry of the Theotokos": "Τὰ Εἰσόδια τῆς Θεοτόκου",
}

MENAION_SUNDAYS = {
    (7, 13, 19): "me.m07.dHF",
    (10, 11, 17): "me.m10.dHF",
    (12, 11, 17): "me.m12.dFF",
    (12, 18, 24): "me.m12.dBC",
    (12, 26, 31): "me.m12.dAC",
}
NOT_RESURRECTIONAL = {64, 71, 78, 120}
LORDS_FEASTS = {(1, 6), (8, 6), (9, 14), (12, 25)}
AFTERFEASTS = {
    (9, 8): ((9, 12), "τῶν Γενεθλίων τῆς Θεοτόκου"), (9, 14): ((9, 21), "τῆς Ὑψώσεως τοῦ Τιμίου Σταυροῦ"),
    (11, 21): ((11, 25), "τῶν Εἰσοδίων τῆς Θεοτόκου"), (12, 25): ((12, 31), "τῶν Χριστουγέννων"),
    (1, 6): ((1, 14), "τῶν Θεοφανείων"), (2, 2): ((2, 9), "τῆς Ὑπαπαντῆς"),
    (3, 25): ((3, 26), "τοῦ Εὐαγγελισμοῦ"), (6, 24): ((6, 25), "τοῦ Γενεσίου τοῦ Προδρόμου"),
    (8, 6): ((8, 13), "τῆς Μεταμορφώσεως"), (8, 15): ((8, 23), "τῆς Κοιμήσεως τῆς Θεοτόκου"),
    (8, 29): ((8, 30), "τῆς Ἀποτομῆς τοῦ Προδρόμου"),
}
MOVABLE_AFTERFEASTS = {
    71: (109, "τοῦ Πάσχα"), 95: (102, "τῆς Μεσοπεντηκοστῆς"),
    110: (118, "τῆς Ἀναλήψεως"), 120: (126, "τῆς Πεντηκοστῆς"),
}
LXX_TO_ENGLISH = {"Joel": [(3, 1, 5, 2, 27), (4, 1, 99, 3, 0)], "Malachi": [(3, 19, 24, 4, -18)]}


def nth(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def greek_numeral(n):
    """17 → ΙΖʹ (6 as ΣΤ, as the service books write it)."""
    tens, ones = divmod(n, 10)
    return "ΙΚΛΜΝ"[tens - 1:tens] * (tens > 0) + ["", "Α", "Β", "Γ", "Δ", "Ε", "ΣΤ", "Ζ", "Η", "Θ"][ones] + "ʹ"


def cycle_code(title):
    """The chapel's code for a day it gives only a title: "Tuesday of the 10th Week" → 10LT."""
    day = r"(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)"
    num = r"(\d+)(?:st|nd|rd|th)|(First|Second|Third|Fourth|Fifth|Sixth)"
    if m := re.fullmatch(r"(Saturday|Sunday) (before|after) (Epiphany|Nativity|Holy Cross)", title):
        return f"{DAY_CODES[m[1]]}{m[2][0].upper()}{''.join(w[0] for w in m[3].split())}"
    for pattern, cycle in ((rf"{day} of the (?:{num}) Week", "L"), (rf"(?:{num}) {day} after Pentecost", "PE"),
                           (rf"(?:{num}) {day} after Pascha", "P"), (rf"(?:{num}) {day} of Lent", "LENT"),
                           (rf"{day} of Publican and Pharisee", "PUBLICAN"), (rf"{day} of Prodigal Son", "PRODIGAL"),
                           (rf"Meatfare {day}", "MEAT"), (rf"Cheesefare {day}", "CHEESE")):
        if m := re.match(pattern, title):
            d = next(g for g in m.groups() if g in DAY_CODES)
            n = next((g for g in m.groups() if g and g.isdigit()), None) or ORDINAL_WORDS.get(
                next((g for g in m.groups() if g in ORDINAL_WORDS), None), "")
            return f"{n}{cycle}{DAY_CODES[d]}"
    return None


def cycle_name(code):
    """10LW → ("Wednesday of the 10th Week of Luke", "Τῇ Τετάρτῃ τῆς Ιʹ Ἑβδομάδος τοῦ Λουκᾶ")."""
    if code in CYCLE_DAYS:
        return CYCLE_DAYS[code]
    m = re.fullmatch(r"(\d*)(L|PE|P|LENT|HW|PUBLICAN|PRODIGAL|MEAT|CHEESE)(M|T|W|Th|F|SA|S)", code or "")
    if not m:
        return None
    n, cycle, day = int(m[1] or 0), m[2], m[3]
    if cycle in ("L", "PE", "P", "LENT") and not n:
        return None
    if day == "S":
        if cycle == "L":
            return f"{nth(n)} Sunday of Luke", f"Κυριακὴ {greek_numeral(n)} Λουκᾶ"
        if cycle == "PE":
            return f"{nth(n)} Sunday of Matthew", f"Κυριακὴ {greek_numeral(n)} Ματθαίου"
        if cycle == "P" and n <= len(PASCHA_SUNDAYS):
            return PASCHA_SUNDAYS[n - 1]
        if cycle == "LENT" and n <= len(LENT_SUNDAYS):
            return LENT_SUNDAYS[n - 1]
        return None
    en, gr = DAYS[day], DATIVE[day]
    if cycle == "HW":
        return f"Holy {en}", HOLY_WEEK.get(day, gr)
    week = f"τῆς {greek_numeral(n)} Ἑβδομάδος"
    return {"L": (f"{en} of the {nth(n)} Week of Luke", f"{gr} {week} τοῦ Λουκᾶ"),
            "PE": (f"{en} of the {nth(n)} Week after Pentecost", f"{gr} {week}"),
            "P": (f"Renewal {en}" if n == 1 else f"{en} of the {nth(n)} Week after Pascha",
                  f"{gr} {PASCHA_WEEKS[n - 1]}" if n <= len(PASCHA_WEEKS) else f"{gr} {week} ἀπὸ τοῦ Πάσχα"),
            "LENT": (f"{en} of the {nth(n)} Week of Lent", f"{gr} {week} τῶν Νηστειῶν"),
            "PUBLICAN": (f"{en} of the Publican and the Pharisee", f"{gr} πρὸ τοῦ Τελώνου καὶ Φαρισαίου"),
            "PRODIGAL": (f"{en} of the Prodigal Son", f"{gr} τῆς Ἑβδομάδος τοῦ Τελώνου καὶ Φαρισαίου"),
            "MEAT": (f"Meatfare {en}", f"{gr} τῆς Ἀπόκρεω"),
            "CHEESE": (f"Cheesefare {en}", f"{gr} τῆς Τυροφάγου")}[cycle]


def day_name(root):
    """The day's place in the year of readings, (English, Greek), from the chapel's XML."""
    title = re.sub(r"\s+", " ", root.findtext("lectionarytitle") or "").strip() or None
    code = next((m[1] for u in root.iter("url") if (m := re.search(r"[?&]PCode=([^&]+)", u.text or ""))), None)
    return (cycle_name(code) or cycle_name(cycle_code(title or ""))
            or (title, next((gr for start, gr in FEASTS.items() if (title or "").startswith(start)), None)))


def pascha(year):
    """Orthodox Easter (the Julian computus), as a date of the civil calendar (1900-2099)."""
    a, b, c = year % 4, year % 7, year % 19
    d = (19 * c + 15) % 30
    e = (2 * a + 4 * b - d + 34) % 7
    month, day = divmod(d + e + 114, 31)
    return datetime.date(year, month, day + 1) + datetime.timedelta(days=13)


def afterfeasts(date, n):
    out = []
    for feast, (last, name) in MOVABLE_AFTERFEASTS.items():
        if feast < n <= last:
            out.append((f"pe.d{feast:03}", n == last, name))
    for (m, d), ((lm, ld), name) in AFTERFEASTS.items():
        feast = datetime.date(date.year, m, d)
        if feast < date <= datetime.date(date.year, lm, ld) and not ((m, d) == (2, 2) and 22 <= n <= 70):
            out.append((f"me.m{m:02}.d{d:02}", date == datetime.date(date.year, lm, ld), name))
    return [(day, f"Ἀπόδοσις τῆς Ἑορτῆς {name}" if last else f"Μεθέορτα {name}") for day, last, name in out]


def hymn_days(date):
    easter = pascha(date.year)
    n = (date - easter).days + 71
    days = [f"tr.d{n:03}" if n <= 70 else f"pe.d{n:03}"] if 1 <= n <= 127 else []
    if date.weekday() == 6 and n not in NOT_RESURRECTIONAL and (date.month, date.day) not in LORDS_FEASTS:
        thomas = (easter if date >= easter + datetime.timedelta(days=7) else pascha(date.year - 1)) + datetime.timedelta(days=7)
        days.append(f"oc.m{(date - thomas).days // 7 % 8 + 1}")
    days = [(day, None) for day in days] + afterfeasts(date, n)
    if date.weekday() == 6:
        days += [(day, None) for (m, a, b), day in MENAION_SUNDAYS.items() if date.month == m and a <= date.day <= b]
    return days + [(f"me.m{date.month:02}.d{date.day:02}", None)]


def hymns_of(con, date, cols_fn=None):
    if not 1900 <= date.year <= 2099:
        return []
    out, seen = [], set()
    try:
        cols = cols_fn(con, "hymns") if cols_fn else {r[1] for r in con.execute("PRAGMA table_info(hymns)")}
        ded_col = "h.dedication" if "dedication" in cols else "NULL"
        for day, heading in hymn_days(date):
            rows = con.execute(
                f"SELECT h.kind, h.mode, h.poet, h.text, d.n, h.seq, h.english, {ded_col}, d.title "
                "FROM hymns h JOIN hymn_days d USING (day) WHERE day = ? ORDER BY h.seq",
                (day,),
            ).fetchall()
            rows = [r for r in rows if r[3] not in seen]
            seen.update(r[3] for r in rows)
            if rows:
                out.append({"title": heading or rows[0][8], "hymns": [
                    dict(zip(("kind", "mode", "poet", "text", "n", "seq", "english", "dedication"), r)) for r in rows]})
    except sqlite3.OperationalError:
        return []
    return out


def hymn_name(h):
    d = h.get("dedication")
    if not d:
        return h["kind"]
    return f"{h['kind']} {d}" if re.match(r"(?:τοῦ|τῆς|τῶν)\s", d) else f"{h['kind']} · {d}"


def hymn_lines(con, n, cols_fn=None):
    try:
        date = datetime.datetime.strptime(str(n), "%Y%m%d").date()
    except ValueError:
        return {}
    hymns = [h for g in hymns_of(con, date, cols_fn=cols_fn) for h in g["hymns"]]
    return {i + 1: (h["n"], h["seq"], h["text"]) for i, h in enumerate(hymns)}


def hymn_lemmas(con, n, cols_fn=None):
    out = []
    for line, (day, seq, _) in hymn_lines(con, n, cols_fn=cols_fn).items():
        out += con.execute(
            "SELECT ?, w.word_index, l.lemma FROM hymn_words w JOIN lemma_forms f ON f.form = w.lemma "
            "JOIN lemmas l ON l.id = f.lemma WHERE w.div = ? AND w.seq = ? ORDER BY w.word_index",
            (line, day, seq),
        ).fetchall()
    return out


def lectionary_settings(con):
    try:
        row = con.execute("SELECT value FROM settings WHERE key = 'lectionary'").fetchone()
    except sqlite3.OperationalError:
        return None
    return json.loads(row[0]) if row else None


def book_slug(name, slugs, aliases):
    if name in aliases:
        return aliases[name]
    m = re.match(r"(?:St\.?\s+(\w+)['’]s?\s+)?(.*)", name)
    author, rest = (m[1] or "").lower(), m[2].lower()
    words = re.findall(r"[a-z0-9]+", rest)
    ordinal = next((ORDINALS[w] for w in words if w in ORDINALS), "")
    words = [w for w in words if w not in ORDINALS]
    plain = [w for w in words if w not in ("letter", "universal", "epistle", "to", "the", "of", "according", "gospel")]
    for guess in ("".join(words), "".join(plain), plain[0] if plain else "", author):
        for slug in (ordinal + guess, guess):
            slug = slug if slug in slugs else SEPTUAGINT_NAMES.get(slug, slug)
            if guess and slug in slugs:
                return slug
    return None


def selection(con, slug, book, refs):
    ranges, chapter = [], None
    for part in re.split(r"\s*[,;]\s*", refs.strip()):
        m = re.fullmatch(r"(?:(\d+):)?(\d+)[a-z]?(?:\s*[-–]\s*(?:(\d+):)?(\d+)[a-z]?)?", part)
        if not m or (m[1] is None and chapter is None):
            return None
        chapter = int(m[1]) if m[1] else chapter
        first = (chapter, int(m[2]))
        if m[4]:
            chapter = int(m[3]) if m[3] else chapter
        ranges.append((first, (chapter, int(m[4] or m[2]))))
    verses = con.execute("SELECT div, ref FROM segments WHERE text = ? AND seq > 0 ORDER BY div, seq", (slug,)).fetchall()

    def english(div, ref):
        if m := re.fullmatch(r"(\d+):(\d+)[a-z]*", ref or ""):
            return int(m[1]), int(m[2])
        if not (m := re.fullmatch(r"(\d+)[a-z]*", ref or "")):
            return None
        c, v = div, int(m[1])
        for ch, a, b, to, shift in LXX_TO_ENGLISH.get(book, []):
            if c == ch and a <= v <= b:
                return to, v + shift
        return c, v

    pieces = []
    for a, b in ranges:
        hit = [i for i, (div, ref) in enumerate(verses) if (e := english(div, ref)) and a <= e <= b]
        for i in hit:
            if pieces and pieces[-1][1] == i - 1:
                pieces[-1][1] = i
            else:
                pieces.append([i, i])
    if not pieces:
        return None

    def place(div, ref):
        return ref if ":" in ref else f"{div}:{ref}"

    shown, last = [], None
    for i, j in pieces:
        a, b = place(*verses[i]), place(*verses[j])
        start = a.split(":")[1] if a.split(":")[0] == last else a
        shown.append(start if i == j else f"{start}-{b.split(':')[1] if a.split(':')[0] == b.split(':')[0] else b}")
        last = b.split(":")[0]
    out, current = [], verses[pieces[0][0]][0]
    for i, j in pieces:
        (d1, r1), (d2, r2) = verses[i], verses[j]
        text = (f"{d1}." if d1 != current or ":" in r1 else "") + r1
        if j > i:
            text += "-" + (f"{d2}." if d2 != d1 or ":" in r2 else "") + re.sub(r"^(\d+)[a-z]+$", r"\1", r2)
        out.append(text)
        current = d2
    return verses[pieces[0][0]][0], ",".join(out), ", ".join(shown)


def build_lectionary(con, day, cols_fn=None):
    """Build /api/lectionary/<YYYY-MM-DD> response dict for an open LIBRARY connection."""
    try:
        date = datetime.date.fromisoformat(day)
    except ValueError:
        return None
    if abs((date - datetime.date.today()).days) > 731:
        return None
    settings = lectionary_settings(con)
    titles = dict(con.execute("SELECT slug, title FROM texts"))
    if not settings:
        return None
    hymns = [{"kind": None, "label": HYMNS_TITLE, "href": f"read.html?text={HYMNS}&book={date:%Y%m%d}"}] \
        if hymns_of(con, date, cols_fn=cols_fn) else []
    path = LECTIONARY_CACHE / f"{date.isoformat()}.xml"
    if not path.exists():
        with _lectionary_lock:
            if not path.exists():
                try:
                    req = urllib.request.Request(LECTIONARY.format(d=date), headers={"User-Agent": "Mozilla/5.0 (acroaterium)"})
                    with urllib.request.urlopen(req, timeout=20) as r:
                        body = r.read(MAX_LECTIONARY_BYTES + 1)
                    if len(body) > MAX_LECTIONARY_BYTES:
                        raise OSError("lectionary response too large")
                    ElementTree.fromstring(body)
                except (OSError, http.client.HTTPException, ElementTree.ParseError):
                    return {"date": date.isoformat(), "readings": hymns, "error": "The readings couldn't be fetched."}
                path.parent.mkdir(parents=True, exist_ok=True)
                with tempfile.NamedTemporaryFile(dir=path.parent, prefix=path.name + ".", suffix=".tmp", delete=False) as tf:
                    tf.write(body)
                    tmp_path = tf.name
                try:
                    os.replace(tmp_path, path)
                except BaseException:
                    Path(tmp_path).unlink(missing_ok=True)
                    raise
    try:
        root = ElementTree.parse(path).getroot()
    except ElementTree.ParseError:
        path.unlink(missing_ok=True)
        return {"date": date.isoformat(), "readings": hymns, "error": "The readings couldn't be read."}
    readings = []
    for r in root.iter("reading"):
        kind = r.findtext("type") or ""
        title = next((t.strip() for t in (r.findtext("translation/shorttitle"), r.findtext("translation/title"))
                      if t and re.search(r"\d:\d", t)), (r.findtext("translation/title") or "").strip())
        title = re.sub(r"(\d):\s+(?=\d+:)", r"\1; ", title)
        for part in re.split(r"[;,]\s*(?=[A-Za-z])", title):
            m = re.match(r"(.*?)\s+(\d+:\d.*)$", part)
            slug = book_slug(m[1], titles, settings.get("aliases", {})) if m else None
            sel = selection(con, slug, m[1], m[2]) if slug else None
            readings.append({
                "kind": READING_KINDS.get(kind, "Ἀνάγνωσμα"),
                "order": list(READING_KINDS).index(kind) if kind in READING_KINDS else len(READING_KINDS),
                "label": f"{titles[slug]} {sel[2]}" if sel else READING_NAMES.get(part, part),
                "href": f"read.html?{urllib.parse.urlencode({'text': slug, 'book': sel[0], 'v': sel[1]})}" if sel else None,
            })
    readings.sort(key=lambda x: x.pop("order"))
    return {"date": date.isoformat(), "title": settings.get("title"),
            **dict(zip(("day", "day_gr"), day_name(root))), "readings": readings + hymns}
