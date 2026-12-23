"""Greek morphological tag decoders (AGDT treebank, Robinson NT, CATSS LXX, Morpheus)
and dependency relation labels, shared by serve.py. Static lookup tables live in
web/local/morph.json so Python and the offline JS API share one source of truth."""
import json
from pathlib import Path

from greek import letters  # noqa: F401

_MORPH = json.loads((Path(__file__).resolve().parent.parent / "web" / "local" / "morph.json").read_text(encoding="utf-8"))

RELATIONS = _MORPH["RELATIONS"]
POSTAG = [(name, table) for name, table in _MORPH["POSTAG"]]
ROBINSON_POS = _MORPH["ROBINSON"]["POS"]
ROBINSON_CASE = _MORPH["ROBINSON"]["CASE"]
ROBINSON_NUMBER = _MORPH["ROBINSON"]["NUMBER"]
ROBINSON_GENDER = _MORPH["ROBINSON"]["GENDER"]
ROBINSON_PERSON = _MORPH["ROBINSON"]["PERSON"]
ROBINSON_TENSE = _MORPH["ROBINSON"]["TENSE"]
ROBINSON_VOICE = _MORPH["ROBINSON"]["VOICE"]
ROBINSON_MOOD = _MORPH["ROBINSON"]["MOOD"]
ROBINSON_SUFFIX = _MORPH["ROBINSON"]["SUFFIX"]
CATSS_TYPE = _MORPH["CATSS"]["TYPE"]
CATSS_CASE = _MORPH["CATSS"]["CASE"]
CATSS_NUMBER = _MORPH["CATSS"]["NUMBER"]
CATSS_GENDER = _MORPH["CATSS"]["GENDER"]
CATSS_DEGREE = _MORPH["CATSS"]["DEGREE"]
CATSS_TENSE = _MORPH["CATSS"]["TENSE"]
CATSS_VOICE = _MORPH["CATSS"]["VOICE"]
CATSS_MOOD = _MORPH["CATSS"]["MOOD"]
CATSS_PERSON = _MORPH["CATSS"]["PERSON"]
MORPHEUS_WORDS = _MORPH["MORPHEUS_WORDS"]
UPOS_WORDS = _MORPH["UPOS_WORDS"]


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


def postag_morph(postag):
    """["verb", "3rd", "singular", "aorist", ...] for an AGDT postag, in word_json's order."""
    m = {name: table.get(c) for c, (name, table) in zip((postag or "").ljust(9, "-"), POSTAG)}
    order = (("pos", "person", "number", "tense", "mood", "voice", "gender", "gram_case", "degree") if m["person"]
             else ("pos", "tense", "mood", "voice", "gender", "number", "gram_case", "degree"))
    return [m[k] for k in order if m[k]]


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
