"""Greek morphological tag decoders (AGDT treebank, Robinson NT, CATSS LXX, Morpheus)
and dependency relation labels, shared by serve.py."""
import unicodedata

from import_treebank import POSTAG

# AGDT dependency labels; suffixes _CO (coordinated) and _AP (in apposition).
RELATIONS = {
    "PRED": "predicate", "SBJ": "subject", "OBJ": "object", "ATR": "attribute",
    "ADV": "adverbial", "ATV": "complement", "AtvV": "complement", "PNOM": "predicate nominal",
    "OCOMP": "object complement", "COORD": "coordinator", "APOS": "apposition",
    "AuxP": "preposition", "AuxC": "subordinating conjunction", "AuxY": "sentence particle",
    "AuxZ": "emphasizing particle", "AuxV": "auxiliary verb", "AuxX": "comma", "AuxK": "end punctuation",
    "AuxG": "bracket", "ExD": "external (e.g. vocative, ellipsis)", "XSEG": "word fragment",
}


def relation_label(rel):
    if not rel:
        return None
    base, *suffixes = rel.split("_")
    label = RELATIONS.get(base, base)
    if "AP" in suffixes:
        label += ", in apposition"
    if "CO" in suffixes:
        label += ", coordinated"
    return label


# Robinson's morphology codes (the New Testament's parsing).
ROBINSON_POS = {
    "N": "noun", "A": "adjective", "T": "article", "V": "verb", "P": "personal pronoun",
    "R": "relative pronoun", "C": "reciprocal pronoun", "D": "demonstrative pronoun",
    "K": "correlative pronoun", "I": "interrogative pronoun", "X": "indefinite pronoun",
    "Q": "correlative or interrogative pronoun", "F": "reflexive pronoun", "S": "possessive pronoun",
    "ADV": "adverb", "CONJ": "conjunction", "COND": "conditional", "PRT": "particle",
    "PREP": "preposition", "INJ": "interjection", "ARAM": "Aramaic word", "HEB": "Hebrew word",
}
ROBINSON_CASE = {"N": "nominative", "G": "genitive", "D": "dative", "A": "accusative", "V": "vocative"}
ROBINSON_NUMBER = {"S": "singular", "P": "plural"}
ROBINSON_GENDER = {"M": "masculine", "F": "feminine", "N": "neuter"}
ROBINSON_PERSON = {"1": "1st person", "2": "2nd person", "3": "3rd person"}
ROBINSON_TENSE = {"P": "present", "I": "imperfect", "F": "future", "A": "aorist", "R": "perfect", "L": "pluperfect"}
ROBINSON_VOICE = {
    "A": "active", "M": "middle", "P": "passive", "E": "middle or passive",
    "D": "middle deponent", "O": "passive deponent", "N": "middle or passive deponent",
    "Q": "impersonal active", "X": "no voice",
}
ROBINSON_MOOD = {
    "I": "indicative", "S": "subjunctive", "O": "optative", "M": "imperative",
    "N": "infinitive", "P": "participle", "R": "imperative participle",
}
ROBINSON_SUFFIX = {
    "C": "comparative", "S": "superlative", "N": "negative", "I": "interrogative",
    "K": "crasis", "ATT": "Attic form", "ABB": "abbreviated", "PRI": "proper name, indeclinable",
    "NUI": "numeral, indeclinable", "LI": "letter, indeclinable", "OI": "indeclinable",
}


def robinson_morph(code):
    """["verb", "aorist", "active", "indicative", "3rd person", "singular"] for V-AAI-3S."""
    head, *rest = code.split("-")
    out = [ROBINSON_POS.get(head, head)]

    def cng(part):  # case, number, gender
        return [m[c] for m, c in zip((ROBINSON_CASE, ROBINSON_NUMBER, ROBINSON_GENDER), part) if c in m]

    if head == "V" and rest:
        tvm = rest[0]
        second = tvm[0] == "2"
        tvm = tvm[1:] if second else tvm
        if len(tvm) >= 3:
            out += [("second " if second else "") + ROBINSON_TENSE.get(tvm[0], tvm[0]),
                    ROBINSON_VOICE.get(tvm[1], tvm[1]), ROBINSON_MOOD.get(tvm[2], tvm[2])]
        for part in rest[1:]:
            if part[:1] in ROBINSON_PERSON:
                out += [ROBINSON_PERSON[part[0]], *(ROBINSON_NUMBER[c] for c in part[1:] if c in ROBINSON_NUMBER)]
            elif part in ROBINSON_SUFFIX:
                out.append(ROBINSON_SUFFIX[part])
            else:
                out += cng(part)
        return out
    for part in rest:
        if part in ROBINSON_SUFFIX:
            out.append(ROBINSON_SUFFIX[part])
        elif head == "S" and part[:1] in ROBINSON_PERSON:  # S-1SNSM: person, possessor's number, then CNG
            out += [ROBINSON_PERSON[part[0]], f"{ROBINSON_NUMBER.get(part[1:2], '')} possessor".strip(), *cng(part[2:])]
        elif part[:1] in ROBINSON_PERSON:  # P-1GS: person, then case and number
            out += [ROBINSON_PERSON[part[0]], *cng(part[1:])]
        else:
            out += cng(part)
    return out


# CATSS's morphology codes (the Septuagint's parsing).
CATSS_TYPE = {
    "N": "noun", "A": "adjective", "RA": "article", "RD": "demonstrative pronoun", "RI": "interrogative or indefinite pronoun",
    "RP": "personal pronoun", "RR": "relative pronoun", "RX": "indefinite relative pronoun", "C": "conjunction",
    "X": "particle", "I": "interjection", "M": "numeral", "P": "preposition", "D": "adverb", "V": "verb",
}
CATSS_CASE = {"N": "nominative", "G": "genitive", "D": "dative", "A": "accusative", "V": "vocative"}
CATSS_NUMBER = {"S": "singular", "D": "dual", "P": "plural"}
CATSS_GENDER = {"M": "masculine", "F": "feminine", "N": "neuter"}
CATSS_DEGREE = {"C": "comparative", "S": "superlative"}
CATSS_TENSE = {"P": "present", "I": "imperfect", "F": "future", "A": "aorist", "X": "perfect", "Y": "pluperfect"}
CATSS_VOICE = {"A": "active", "M": "middle", "P": "passive"}
CATSS_MOOD = {"I": "indicative", "D": "imperative", "S": "subjunctive", "O": "optative", "N": "infinitive", "P": "participle"}
CATSS_PERSON = {"1": "1st person", "2": "2nd person", "3": "3rd person"}


def catss_morph(code):
    """["verb", "aorist", "active", "indicative", "3rd person", "singular"] for V.AAI3S."""
    types, _, parse = code.partition(".")
    out = [" + ".join(CATSS_TYPE.get(t, t) for t in types.split("+"))]
    if types == "N" and not parse:
        return out + ["proper name, indeclinable"]

    def cng(p):  # case, number, gender, degree
        return [m[c] for m, c in zip((CATSS_CASE, CATSS_NUMBER, CATSS_GENDER, CATSS_DEGREE), p) if c in m]

    if types.endswith("V") and len(parse) >= 3:
        out += [m[c] for m, c in zip((CATSS_TENSE, CATSS_VOICE, CATSS_MOOD), parse) if c in m]
        rest = parse[3:]
        if parse[2] == "P":
            out += cng(rest)
        elif rest[:1] in CATSS_PERSON:
            out += [CATSS_PERSON[rest[0]], *[CATSS_NUMBER[c] for c in rest[1:2] if c in CATSS_NUMBER]]
    else:
        out += cng(parse)
    return out


def letters(word):
    """A word's letters, without accents or breathings, lowercase: Δαυίδ and Δαυιδ alike."""
    return "".join(c for c in unicodedata.normalize("NFD", word.lower()) if unicodedata.category(c)[0] == "L")


def postag_morph(postag):
    """["verb", "3rd", "singular", "aorist", ...] for an AGDT postag, in word_json's order."""
    m = {name: table.get(c) for c, (name, table) in zip((postag or "").ljust(9, "-"), POSTAG)}
    order = (("pos", "person", "number", "tense", "mood", "voice", "gender", "gram_case", "degree") if m["person"]
             else ("pos", "tense", "mood", "voice", "gender", "number", "gram_case", "degree"))
    return [m[k] for k in order if m[k]]


# Morpheus's abbreviations, spelled out as the treebanks' parsing is.
MORPHEUS_WORDS = {
    "pres": "present", "imperf": "imperfect", "fut": "future", "aor": "aorist", "perf": "perfect",
    "plup": "pluperfect", "futperf": "future perfect", "ind": "indicative", "subj": "subjunctive",
    "opt": "optative", "imperat": "imperative", "inf": "infinitive", "part": "participle",
    "act": "active", "mid": "middle", "pass": "passive", "mp": "middle/passive", "sg": "singular",
    "pl": "plural", "dual": "dual", "nom": "nominative", "gen": "genitive", "dat": "dative",
    "acc": "accusative", "voc": "vocative", "masc": "masculine", "fem": "feminine", "neut": "neuter",
    "comp": "comparative", "superl": "superlative", "indeclinable": None, "adverbial": "adverbial",
}
UPOS_WORDS = {
    "NOUN": "noun", "PROPN": "proper noun", "VERB": "verb", "AUX": "verb", "ADJ": "adjective",
    "ADV": "adverb", "PRON": "pronoun", "DET": "article", "ADP": "preposition", "CCONJ": "conjunction",
    "SCONJ": "conjunction", "PART": "particle", "INTJ": "interjection", "NUM": "numeral",
}


def morpheus_morph(pos, readings):
    """["verb", "aorist", "indicative", ...]: a part of speech and Morpheus's reading(s),
    spelled out; readings the context couldn't decide between joined by "or"."""
    out = [UPOS_WORDS[pos]] if pos in UPOS_WORDS else []
    for k, reading in enumerate(r for rs in readings for r in rs.split(" | ")):
        if k:
            out.append("or")
        out += [" or ".join(MORPHEUS_WORDS.get(p, p) for p in w.split("/")) for w in reading.split()
                if MORPHEUS_WORDS.get(w, w) is not None]  # (nom/voc: nominative or vocative)
    return out
