"""Shared polytonic Greek Unicode normalization and Perseus Beta Code utilities."""
import re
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


# Its v that is a misprint for n (dave/oisin, ve/mesin), not a digamma: before or after these letters.
V_FOR_N = re.compile(r"(?<![a-z])v(?=eike/sw|e/mesi/?n|i/khs|ekr|ew/teron|ei=sqai|i/zeto|ai/ou|ai/oi|ikh/s|eikei/es|o/sfin)|(?<=\bmar)v(?=ame/n)|(?<=pa/li)v\b"
                     r"|(?<=\*da)v(?=aoi)|(?<=fro)v(?=e/wn)|(?<=\*\)a)v(?=qemi/d)|(?<=faei)v(?=w=)")


def perseus_beta(text):
    """beta_to_unicode for Perseus's commentaries, which have more in their Beta Code: vowels
    marked long or short (a_/, a^), v for digamma, and an elision's apostrophe often typed as a
    breathing (a)/lge) e)/qhke): one after an accent, or ending a word with a consonant in it."""
    text = V_FOR_N.sub("n", text)
    text = re.sub(r"(?<=\s)\)(?=[b-df-gj-np-tx-z])", "'", text)  # ("tou= )neka")
    # (after its accent: the breathing out of its order, if the word has none, "au=)te")
    text = re.sub(r"(?<!\S)(\*?[aehiouw]{1,2})([/\\=])\)(?=(\s|$)?)", lambda m: m[1] + ")" + m[2] + ("'" if m[3] is not None else ""), text)
    text = re.sub(r"(?<=[/\\=|])\)", "'", text)
    text = re.sub(r"(?<!\S)(?!\()(\*?[^\s,.;:&\u2014]*[bcdfgjklmnpqrstvxyz][^\s,.;:&\u2014]*)(?<=[a-z_^])\)(?=[\s,.;:]|$)", r"\1'", text)
    text = re.sub(r"s(?=')", "s1", text)
    marks = r"[)(/\\=|+]*"
    text = re.sub(rf"([a-z]{marks})([_^])({marks})", lambda m: m[1] + m[3] + {"_": "\ue000", "^": "\ue001"}[m[2]], text)
    text = re.sub(r"(?<=[a-z/\\=)(+|])>(?=[a-z])", "", text)
    out = beta_to_unicode(text.replace("v", "\u03dd").replace("V", "\u03dc"))
    # (the length mark before the breathing and accent, as Unicode orders those of a letter)
    out = re.sub(r"(.)([\u0300-\u036f]*)([\ue000\ue001])", lambda m: _with_length(m[1] + m[2], m[3]), out)
    return unicodedata.normalize("NFC", out)


def _with_length(letter, sign):
    d = unicodedata.normalize("NFD", letter)
    return d[0] + ("\u0304" if sign == "\ue000" else "\u0306") + d[1:]
