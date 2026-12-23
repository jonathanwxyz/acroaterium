"""Shared polytonic Greek Unicode normalization and Perseus Beta Code utilities."""
import unicodedata

BETA_LETTERS = dict(zip("abgdezhqiklmncoprstufxyw", "αβγδεζηθικλμνξοπρστυφχψω"))
BETA_MARKS = {")": "̓", "(": "̔", "+": "̈", "/": "́", "\\": "̀", "=": "͂", "|": "ͅ"}
MARK_ORDER = ")(+/\\=|"  # breathing, diaeresis, accent, iota subscript (Unicode's order)
BETA_PUNCT = {":": "·", "'": "’", "#": "ʹ"}


def nfc(s):
    return unicodedata.normalize("NFC", s)


def acute(s):
    """Replace grave accents with acute accents, returning NFC."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFD", s).replace("\u0300", "\u0301"))


def letters(word):
    """A word's letters, without accents or breathings, lowercase: Δαυίδ and Δαυιδ alike."""
    return "".join(c for c in unicodedata.normalize("NFD", word.lower()) if unicodedata.category(c)[0] == "L")


def search_key(word):
    """Lowercase, combining marks removed, final sigma folded to medial (ς -> σ)."""
    return "".join(c for c in unicodedata.normalize("NFD", word.lower()) if not unicodedata.combining(c)).replace("ς", "σ")


def suda_key(word):
    """Suda headword lookup key: lowercase, grave -> acute, ς -> σ, letters and marks only."""
    s = unicodedata.normalize("NFD", word.lower()).replace("\u0300", "\u0301")
    out = "".join(c for c in s if unicodedata.category(c)[0] in ("L", "M")).replace("ς", "σ")
    return unicodedata.normalize("NFC", out)


def beta_to_unicode(text):
    """Perseus Beta Code (mh=nin, *)axilleu/s) -> NFC polytonic Greek."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c == "*":  # capital: marks come between * and the letter
            j = i + 1
            while j < n and text[j] in BETA_MARKS:
                j += 1
            if j < n and text[j].lower() in BETA_LETTERS:
                marks = sorted(text[i + 1:j], key=MARK_ORDER.index)
                out.append(BETA_LETTERS[text[j].lower()].upper() + "".join(BETA_MARKS[m] for m in marks))
                i = j + 1
                continue
            i += 1
            continue
        low = c.lower()
        if low in BETA_LETTERS:
            j = i + 1
            while j < n and text[j] in BETA_MARKS:
                j += 1
            marks = sorted(text[i + 1:j], key=MARK_ORDER.index)
            letter = BETA_LETTERS[low]
            if low == "s":  # final sigma at a word's end; s1/s2 force medial/final
                if j < n and text[j] in "123":
                    letter = "ς" if text[j] == "2" else "σ"
                    j += 1
                elif j >= n or not text[j].isalpha():
                    letter = "ς"
            out.append(letter + "".join(BETA_MARKS[m] for m in marks))
            i = j
            continue
        out.append(BETA_PUNCT.get(c, c))
        i += 1
    return unicodedata.normalize("NFC", "".join(out))
