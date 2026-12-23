#!/usr/bin/env python3
"""Each lemma's definition, as the search, the references and the flashcards give it, and the
notes that say how Homer and the Bible use it where that differs:

    δόξα     opinion, expectation; reputation, honour, glory     (data/lemma_definitions.tsv)
    αἱρέω    to take, (mid.) to choose
             Homer: to take, take hold of, grasp; to kill, slay   (Cunliffe)
    εὐλογέω  to speak well of, praise, honour
             Bible: to praise, bless                              (STEPBible)

The definition (lemmas.definition) is, first, ours where data/lemma_definitions.tsv has one
(the commonest lemmas whose short definition misleads); else the short definitions' (LSJ's,
as library.py matched them), where that is a homonym that shares nothing with how our texts
use the word (κύριος: "having power"), the numbered homonym that does ("a lord, master");
else as library.py made it; a Homeric word's (one LSJ cites from Homer and the epic poets after him only:
μεταυδάω, ἐπορούω, δουρικλειτός) is Homer's, alone, and labelled Homeric. The notes (lemma_notes) are a Homer one, from Cunliffe's
Lexicon of the Homeric Dialect (else Autenrieth's Homeric Dictionary), and a Bible one, from
Dodson's New Testament lexicon (else STEPBible's brief lexicon, TBESG), each where the lemma's words are read in that part of the
library (Homer: the texts cited by line; the Bible: the Septuagint, the New Testament, the
Fathers and the services, all but Plato; three words at least) and the
note adds a word the card hasn't yet; the Biblical first, then the Homeric (the definition
itself being the Classical: the word card's order, Classical, Biblical, Homeric). Names have none.

Where no rule reads Cunliffe's entry well (the main sense far down it, uses described and not
translated, "epithet of ships" alone, a slip of the scan), Homer's line is written by hand from
the entry, in data/homeric_definitions.tsv.

The sources are fetched once into data/raw/definitions/:
  STEPBible TBESG (Tyndale House, CC BY 4.0), github.com/STEPBible/STEPBible-Data
  Cunliffe 1924 (public domain; the Internet Archive's text, as cleaned at github.com/jtauber/cunliffe)
  Autenrieth 1876 (public domain; Perseus's TEI, CC BY-SA)

library.py runs this after making the lemma index; it can be run alone too, on the library
as it is:  python3 scripts/lemma_definitions.py [--show λόγος δόξα …]
"""
import argparse
import html
import json
import re
import sqlite3
import sys
import unicodedata
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / "data" / "library.sqlite"
RAW = ROOT / "data" / "raw" / "definitions"
OVERRIDES = ROOT / "data" / "lemma_definitions.tsv"
HOMERIC = ROOT / "data" / "homeric_definitions.tsv"  # Homer's senses written by hand, from the lexicons' entries
SOURCES = {
    "tbesg.txt": "https://raw.githubusercontent.com/STEPBible/STEPBible-Data/master/Lexicons/"
                 "TBESG%20-%20Translators%20Brief%20lexicon%20of%20Extended%20Strongs%20for%20Greek%20-%20STEPBible.org%20CC%20BY.txt",
    "cunliffe.txt": "https://raw.githubusercontent.com/jtauber/cunliffe/master/cunliffe.txt",
    "autenrieth.xml": "https://www.perseus.tufts.edu/hopper/dltext?doc=Perseus%3Atext%3A1999.04.0073",
}
GREEK = "Ͱ-Ͽἀ-῿"
NOTE_MIN = 3  # (words in that part of the library, at least, for its note)
# A sense that describes the word's grammar, not its meaning ("interrog.", "negative particle"; "see" isn't
# one: "to perceive, mark, see")
GRAMMAR = re.compile(r"\b(particle|interrog|prep\.|genit|intrans|trans\.|adv\.|conj\.|pron\.|cf|ablative|genitive|dative|"
                     r"accusative|nominative|vocative|this form|form of)\b|[（）]", re.I)  # (θεός: "this form as ablative")
FUNCTION_WORD = re.compile(r"\b(particle|conjunction|preposition|pronoun|article)\b", re.I)
WORD = re.compile(r"[a-z]{3,}")
STOP = set("the with from into its his her their being thing things".split())


def nfc(s):
    return unicodedata.normalize("NFC", s)


def plain(s):
    """Without Cunliffe's and Wiktionary's marks of length (ῡ, ᾰ)."""
    return nfc("".join(c for c in unicodedata.normalize("NFD", s) if c not in "̄̆"))


def content(s):
    """A gloss's content words, as stems, to tell whether another says anything new."""
    return {w[:5] for w in WORD.findall((s or "").lower()) if w not in STOP}


def fetch(name):
    path = RAW / name
    if not path.exists():
        RAW.mkdir(parents=True, exist_ok=True)
        print(f"fetching {name} …", file=sys.stderr)
        req = urllib.request.Request(SOURCES[name], headers={"User-Agent": "acroaterium (library build)"})
        with urllib.request.urlopen(req, timeout=300) as r:
            path.write_bytes(r.read())
    return path.read_text(encoding="utf-8")


def variants(lemma):
    """Other spellings to look a lemma up by in a lexicon: without an iota subscript
    (ἀποθνῄσκω) or diaeresis, Koine γιν- for γιγν-, -σσ- for -ττ-, Homer's -η (ἡμέρη), …"""
    d = unicodedata.normalize("NFD", lemma)
    out = [lemma, nfc(d.replace("ͅ", "")), nfc(d.replace("̈", ""))]
    for a, b in (("γιγν", "γιν"), ("ττ", "σσ"), ("ρρ", "ρσ"), ("ναῦς", "νηῦς"), ("παῖς", "πάϊς"), ("ἴσος", "ἶσος")):
        out += [lemma.replace(a, b), lemma.replace(b, a)]  # (one at a time)
    out.append(re.sub(r"α(ς?)$", r"η\1", lemma))
    if lemma.endswith("ομαι"):  # (a lexicon's active for our middle: μεθορμάομαι, Cunliffe's μεθορμάω)
        out.append(lemma[:-4] + "ω")
    return list(dict.fromkeys(out))


def lookup(table, lemma):
    return next((table[v] for v in variants(lemma) if v in table), None)


# What a definition can't end with: a comma cut there leaves a phrase open ("of, pertaining to", "to trust in, rely")
DANGLING = re.compile(r"(?:^|\s)(?:of|to|for|in|with|by|from|into|upon|on|at|a|an|the|or|and|as|that|which|not|its|one's|some|any|"
                      r"such|is|be|than|between|against|over|about|through|pertaining|whether \S+.*|(?:a|an|the|one's) (?:more or less|very))$", re.I)


def shorten(x, room, longest):
    """A sense's words, as many of its commas' as fit in room letters, never cut where that leaves a
    phrase open ("of, pertaining to, intended for, a horse"): then whole, if within longest."""
    x = x.strip(" ,")
    if len(x) <= room:
        return x
    parts = x.split(",")
    while len(parts) > 1:
        parts.pop()
        cut = ",".join(parts).strip()
        if len(cut) <= room and not DANGLING.search(cut) and cut.count("(") == cut.count(")"):
            return cut
    return x if len(x) <= longest else None


def fill(senses, limit=60, most=3, item=40):
    """A note from a lexicon's senses: each sense's first item, then its second, as fit
    (about limit letters, most items); an item's commas as fit. The first sense is always there,
    though it be long: a note without it would give a by-meaning as the word's."""
    def bare(x):
        return re.sub(r"^(?:to|a|an|the) ", "", x.strip().lower())

    items = []
    for k, s in enumerate(senses):
        its = [shorten(re.sub(r"^(?:(?:thus|hence|app\.|adv\.|neut\. as adv|neut\. pl\. as adv|fem\. adj\. as adv|adj\. as adv)[, ]+)+|,? *(?:and )?hence$", "", x.strip(" ,")), item - 8 if k else item + 4, item if k else 90) for x in s.split(";")]
        items.append([x for x in its if x and meaningful(x)])  # (not a fragment the cut left: "thus", "to")
    chosen, seen = [], set()
    for depth in range(2):
        for its in items:
            if depth < len(its) and len(chosen) < most and its[depth].lower() not in seen:
                if chosen and len("; ".join(chosen + [its[depth]])) > limit:
                    continue
                item_words = its[depth]
                said = {bare(p) for c in chosen for p in c.split(",")}
                rest = item_words.split(",")
                while rest and bare(rest[0]) in said:
                    rest.pop(0)  # (said already: "to destroy; to destroy, lay waste" is "to destroy; to lay waste")
                if not rest or not meaningful(",".join(rest)):
                    continue
                if len(rest) < len(item_words.split(",")):
                    item_words = ("to " if item_words.startswith("to ") and not rest[0].strip().startswith("to ") else "") + ",".join(rest).strip()
                chosen.append(item_words)
                seen.add(its[depth].lower())
    return "; ".join(chosen) or None


# ---------------------------------------------------------------- the lexicons

def stepbible():
    """{lemma: brief gloss} from STEPBible's TBESG ("lord: God", "to praise, bless")."""
    out = {}
    for line in fetch("tbesg.txt").splitlines():
        r = line.split("\t")
        if re.match(r"^G\d", r[0]) and len(r) > 6 and r[6].strip():
            gloss = r[6].strip().replace("/", ", ").replace("?!", "?")
            if gloss[:1].isupper() and not gloss[1:2].isupper():
                gloss = gloss[0].lower() + gloss[1:]  # ("Three"; a name's own capital stays: its lemma's is upper)
            out.setdefault(nfc(r[3]), gloss)
    return out


def cunliffe(follow=True):
    """{headword: [entry text]}: an entry from its headword at the left margin to the row of asterisks."""
    out, cur = {}, None
    for line in fetch("cunliffe.txt").splitlines():
        if line.startswith("****"):
            cur = None
            continue
        m = re.match(rf"^[†*]*([{GREEK}̀-ͯ]+)", line)
        if m and cur is None:
            cur = plain(m[1])
            out.setdefault(cur, []).append([])
        if cur:
            out[cur][-1].append(line.strip())
    out = {k: [" ".join(e) for e in v] for k, v in out.items()}
    # (an entry that only sends to another, "πολύς. See πολλός.", "οἶδα, pf. εἴδω (C).", is that one's)
    # (follow: not for the forms, scripts/homeric_forms.py: πάσσων isn't declined as παχύς)
    for k, entries in list(out.items()) if follow else ():
        if len(entries) == 1 and (m := re.fullmatch(rf"[†*]*[{GREEK}̀-ͯ]+(?:\.\s+See|,[^:]{{0,40}}?\s(?:pf|aor|comp|superl)\.)\s+([{GREEK}̀-ͯ]+)"
                                                    r"(?:\s*\([^)]*\))*\.?\s*", entries[0])) and plain(m[1]) != k and plain(m[1]) in out:
            out[k] = out[plain(m[1])]
    return out


def meaningful(sense):
    """Whether a sense says what the word means: not a cross-reference ("= prec.", "= next"), an
    abbreviation ("app.", "pple."), or a stray word ("thus", "to")."""
    sense = sense.strip(" ,;.")
    words = re.findall(r"[A-Za-z]{2,}", sense)
    return bool(words) and not re.match(r"^(=|app\b|pple\b|prob\b|perh\b|see\b|cf\b|sc\b|i\.e\b|v\.\s)", sense) \
        and not (len(words) == 1 and words[0].lower() in {"thus", "so", "as", "to", "on", "in", "of", "by", "with", "for", "at",
                                                          "the", "subj", "opt", "imp", "inf", "ind", "gen", "dat", "acc", "nom",
                                                          "voc", "pf", "aor", "fut", "mid", "pass", "app", "pple", "genit",
                                                          "contr", "sim", "pl", "sing", "fem", "masc", "neut", "pres", "impf",
                                                          "plupf", "comp", "superl", "adv", "adj", "act", "also"}) \
        and any(len(w) >= 3 for w in words)


# A parenthesis that is the verb's object ("To hold (an assembly)", "To provide (a meal)"), kept; the others are
# notes on the use.
OBJECT = re.compile(r"^(?:a|an|the|one's|it|him|her|them|something|oneself|another|horses|wine|tears|clothes|wrath|food|fire|water|"
                    r"cattle|meat|mist|waves|trees|metal|troops|speech|sleep|milk|dogs|with something|from something|to something|"
                    r"into something|upon it|on to something|against something)\b[a-z' ]*$")
# Words before a sense that say when it holds, not what it is: "Absol.", "In mid.,", "With acc. and infin.,",
# "In reference to things,", …
ABBR = r"(?:pl|dual|sing|mid|pass|act|aor|pf|plupf|impf|pres|fut|neut|fem|masc|comp|superl|voc|imp|pple|infin|genit|dat|acc|" \
       r"indic|subj|opt|neg|gen|sigmatic|impers|double|sim|3)"
QUALIFIER = re.compile(
    rf"^(?:(?:and |or )?(?:Absol|App|Sim|Fig|Impers|Intrans|Trans|Esp)\.,?\s*|(?:More )?(?:[Ss]pecifically|Collectively|[Gg]enerally|Properly|Hence),\s+|"
    rf"(?:So |Also |Only |App\. )?[Ii]n (?:the )?(?:{ABBR}\b\.?,?\s*(?:and |or |form )?)+(?:construction|sense)?[,.]*\s*|"
    rf"[Ww]ith (?:this |cognate |complementary |a )?(?:{ABBR}\b\.?,?\s*(?:and |or )?)+(?:of [^,.:]*)?[,.]*\s*|"
    r"In (?:reference to|regard to|respect of|relation to)\s[^,]*,\s*(?:etc\.,\s*)?|"
    r"In (?:a |an |the )?(?:more or less |more |less |somewhat |purely )?(?:hostile|moral|sinister|bad|good|concrete|collective|generalized|local|temporal|causal|"
    r"pregnant|physical|material|wider|narrower|restricted|general|weakened|milder|friendly|stronger|extended|particular|special|depreciatory|"
    r"negative or conditional) (?:sense|contexts?),\s*|As (?:sb|adj|adv)\.,?\s*|Passing into [^,]*,\s*|By extension,\s*|Intensively with [^,]*,\s*|Indeclinable\.?,?\s*)")
# "Of persons, to command": the like, but not "Of gold, golden", "Of mean birth, …"
OF = re.compile(r"^(?:(?:Epithet |Applied |Said |Used |As epithet |An epithet )(?:of|to)|Of)\s([^,]*(?:, etc\.)?),\s*(?:and their adjuncts,\s*)?(?:of general commendation,\s*)?")
OF_MEANING = re.compile(r"^(?:gold|silver|bronze|copper|iron|stone|wood|oak|ash|leather|hide|fig|such|good|great|mean|high|low|noble|divine|many|much|one|"
                        r"a surety|one's own|equal|like|the same|or |evil|ill|old|long|fair|little|no |small|large|late|early|two|three|four|"
                        r"all|every|ox|wool|linen|marble|ivory|cypress|cedar|olive|elm|pine|horn|flesh|pertaining|belonging|that|from|wide|deep)")
MIDDLE = re.compile(r"^\s*(?:So |Also |Absol\. )?In (?:the )?(?:[\w.]+ (?:and|or) )?(?:mid|pass|pf|plupf)\b")
# What's left when it describes the use alone
USAGE = re.compile(
    r"^(?:and\b|or\b|alone$|absol|repeated|introduc|indicat|strengthen|follow(?:ing the|ed by)|qualif|applied|referring|as (?:sb|adj|adv|epithet|relative|a mere|quasi|predicat|title|"
    r"an? (?:general|vague|mere|epithet))|used\b|said of|(?:a |an |vague |general |conventional |mere |the )*epithet|elliptic|predicat|adverbial|adjectival|personif|pure$|pleonast|"
    r"connoting|in (?:the same|a like|this|these|similar|various|apposition|reference|combination|imprecation|address|object|final|conditional|"
    r"negative|questions?|oratio|general sense|clauses|relative|sim|orig|hostile|correl|voc|reply)\b|in (?:nom|genit|dat|acc|mid|pass|pple|neut|fem|masc|pl|sing)\b|"
    r"with (?:sb|the (?:notion|article|sense)|dependent|clause|a (?:sb|collective|proper|vb|qualif|numeral|personal|neg)|an (?:adj|imm)|article|another numerals?|vbs?|preps?|adj|adv|"
    r"personal|immaterial|implied|notion|locative|ablative|indirect|expressed|words|local|local words|pl|sing|acc|dat|genit|infin|pple|fut|subj|opt|indic|imp|neg|"
    r"similar|sim|this|cognate|double|object|adjectives|adverbs|numerals|names?|ethnic)\b|"
    r"with (?:nouns|other (?:numerals?|vbs?|words)|emphasis|adject\w*|reference|words|backward|suppressed|ellipse|or without|special|strengthen\w*|interrog\w*|relative|a (?:relative|comp|prep|numer|vocat)|"
    r"persons?|impf|aor|pres|plupf|constr|clauses?|partitive|two|both|masc|fem|vocat|nom|voc|negative|prec|its|anteced|comp|superl)\b|(?:usually |often |mostly |esp )?(?:of|w)\.? (?:the )?(?:persons|first person|second person|third person)|"
    r"in (?:[a-z-]+ ){1,5}(?:sense|address|remonstrance|reproof|use|uses|clauses?|constructions?|contexts?|phrases?|relation|speech)\b|in the (?:first|second|sense|former|latter|phrase|constr|protasis|apodosis|principal)|"
    r"as (?:the|above|a|an|title|if personified|exclam|subject|obj)\b|this\b|these\b|carrying on|motion not|without the (?:notion|help|good will)|where we|or (?:perh|simply)|instances? of|her office|not implied|including|"
    r"to (?:the )?(?:taste|ear|eye|sense|birth|one's home-coming)\b|local sense|(?:decisively|ironically|derisively|rather exclam|periphrast)|(?:the )?reference (?:is|being|to)|not (?:always|distinguishable|to be distinguished)|"
    r"(?:fig|etc|impers|orig|gen|indecl\w*|complementary \w+|(?:neut|masc|fem)\.? dual|dual|(?:nom|acc|dat|gen)\.? sing|then|thus|also|too|esp)$|orig\b|always (?:in|with)|no (?:nom|sing|pl)|continuing an|"
    r"of (?:unknown|doubtful|uncertain) |addressed to|without (?:expressed|construction|infin|case|dependent|such|sb|vb)|in a (?:more or less|number|few)\b|"
    r"joined\b(?! with)|coupled with|combined with|construed|constr\b|only in|only with|also in|also with|so (?:in|with|of|also)\b|like prec|as prec|sim\b|the (?:word|first|second|force)\b|"
    r"particle|adversative|sentence|part of speech|enclitic|quasi|correlative|resumptive|resuming|copulative|emphasi[sz]|prefixed to|denoting|expressing|marking|"
    r"first syllable|peculiar|distinguished|gender|masculine|feminine|considered|(?:given|attributed) to|sometimes|formerly|see\b|cf\b|prob\b|app\b|app\.|perh|"
    r"specifically$|properly$|collectively$|generally$|hence$|then$|subst|sb\b|instance of this|vague|rather\b.*word|name of|proper name)", re.I)
# "Of the sea" may say what an adjective means; "Of persons", "Of a river" doesn't
CONTEXT = re.compile(r"^(?:of|to|for|from|on|by|in|at|with|among)\s+(?:(?:a|an|the|one's|such|other|inanimate|immaterial|two|something|single)\s+)*(?:persons?|things?|m[ae]n|wom[ae]n|animals?|"
                     r"beasts?|birds?|horses?|gods?|goddess(?:es)?|objects?|abstractions?|inanimate|immaterial|places?|cities|city|rivers?|ships?|weapons?|"
                     r"words?|speech|sounds?|feelings?|mind|winds?|fire|sleep|time|feet|heart|voice|house|houses|hair|garments?|position|animate|"
                     r"parts?|material|hostile|a |an )\b", re.I)


def without_notes(s):
    """Without its parentheses, nested ones too ("Copper, but (sometimes impossible to say …: …)": their
    colons and references would end the sense), but a verb's object."""
    out, depth, start = [], 0, 0
    for k, c in enumerate(s):
        if c == "(":
            if depth == 0:
                out.append(s[start:k])
                start = k + 1
            depth += 1
        elif c == ")" and depth:
            depth -= 1
            if depth == 0:
                if OBJECT.match(s[start:k]) and len(s[start:k]) < 40:
                    out.append(f"({s[start:k]})")
                start = k + 1
    if depth:  # (one never closed, a slip of the text: read on from it)
        return without_notes("".join(out) + " " + s[start:].replace("(", " ", 1))
    out.append(s[start:])
    return re.sub(r"\s+([,.:;])", r"\1", re.sub(r"\s+", " ", "".join(out)))


def sense_of(bit, verb, nominal, main, first=False):
    """(a sense's English, whether it's only what the word is an epithet of), or None: from "2. In
    mid., to pick out, choose: ἄνδρας Α5" "to pick out, choose". main: a numbered sense's own words,
    not a use under it; first: the entry's first."""
    t = re.split(rf"\s[{GREEK}]\d{{1,3}}\b|:|\b[Cc]f\.|\(cf|--|\s[{GREEK}]\.\s", " " + bit)[0]
    t = re.sub(r"(?<![A-Za-z])['‘’]|['‘’](?![A-Za-z])", "", t)  # (quotation marks, not one's)
    t = re.sub(r"\s+", " ", t).strip(" ,;")
    epithet = None
    for s in re.split(r"(?<=[a-z)])\.\s+(?=[A-Z])(?<!\bv\.\s)", t):
        s = s.strip(" ,;.")
        while True:
            m = QUALIFIER.match(s) or (OF.match(s) if (o := OF.match(s)) and not OF_MEANING.match(o[1]) and
                                       (not verb or re.match(r"to\s", s[o.end():])) and not (o[1].startswith("or ")) and len(o[1]) < 60
                                       and (verb or main or not s.startswith("To ")) else None)
            if not m or not m.end():
                break
            s = s[m.end():].strip(" ,;.")
            if s:
                s = s[0].upper() + s[1:]
        s = re.sub(r"\s+in gen\b\.?", "", s)
        s = re.sub(r",?\s*(?:or the like|and the like|etc)\b\.?", "", s)
        s = re.sub(r"\s*\.\.\.", " …", s).strip(" ,;.…")
        s = re.sub(r"[,;]\s*(?:or (?:poss|perh|prob)\.?|and hence|hence|and|or)$", "", s)
        s = re.sub(r"^(?:The|A|An)\s+", "", s)
        if nominal and re.match(r"Thus,\s+\w", s):  # (what the word's parts come to: "Thus, one year old")
            s = s[6].upper() + s[7:]
        if re.search(r"^(?:\w+ )*epithet of [a-zA-Z]", s, re.I):
            epithet = epithet or s
            continue
        if not s or re.search(rf"[{GREEK}\d]", s) or not re.search(r"[a-z]{3}", s, re.I) or len(s) > 170 or (USAGE.match(s) and not (verb and s.startswith("To ")) and not (s == "Fig" and re.match(r"\s*A fig\b", bit))) \
                or not meaningful(s) or GRAMMAR.search(s) or (CONTEXT.match(s) and not verb and not (first and not nominal)) \
                or (nominal and re.match(r"(?:To|On|By|For|At|In|From|Among)\s", s) and not (main and nominal == "adj")) \
                or (not verb and re.match(r"Of\s", s) and not OF_MEANING.match(s[3:]) and not (main and first)) \
                or (not verb and re.match(r"To (?:[A-Z]|(?:the )?(?:gods?|persons?|things?|women)\b)", s)) \
                or (nominal and not main and re.match(r"(?:Of|With)\s", s)) or (verb and not re.match(r"(?:To (?![A-Z]|sheep$|goats$|horses$|the sea$)|It |There |Be )", s)):
            continue
        return s if s[:2].isupper() else s[0].lower() + s[1:], False
    return (epithet[0].lower() + epithet[1:], True) if epithet else None


def in_sequence(pieces):
    """An entry split at its numbers, those that aren't a sense's put back: a line's number that ends a
    sentence ("Β701, 42. Aor. …") doesn't follow on from the last."""
    out, last = pieces[:1], {}
    for label, text in zip(pieces[1::2], pieces[2::2]):
        kind = "1" if label.isdigit() else "a" if label.islower() else "A" if label in "ABCD" and label != "I" else "I"
        value = int(label) if kind == "1" else ord(label) - 96 if kind == "a" else ord(label) - 64 if kind == "A" else \
            {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8}.get(label, 0)
        if value == 1 or value == last.get(kind, 0) + 1 or (value == last.get(kind, 0) + 2 and value > 2):  # (one lost in the scan)
            last[kind] = value
            out += [label, text]
        else:
            out[-1] += f" {label}.{text}"
    return out


def references(s):
    """How much of Homer an entry's part covers: its references, "etc." for many more."""
    return len(re.findall(r"\d+", s)) + 12 * len(re.findall(r"\betc\.", s))


def cunliffe_senses(entry):
    """The English of each sense, without its references and quotations, in Cunliffe's order, but the
    commonest first where his first is a rare one (δόλος: "bait for catching fish", once)."""
    entry = re.sub(r"\b([Ii])n(reference|final)\b", r"\1n \2", entry).replace("BriseÃ¯s", "Briseis").replace("treetrunk", "tree-trunk").replace("lowlying", "low-lying") \
        .replace("colosely", "closely").replace("uttet", "utter").replace("with out ", "without ").replace("dancing- places", "dancing-places") \
        .replace("with in one,", "within one,").replace("wide- stretching", "wide-stretching").replace("fine spun", "fine-spun").replace("pos sessed", "possessed")
    entry = re.sub(r"(?<=[a-z])- (?=[a-z])(?!- (?:and|or)\b)", "-", entry)  # ("bright- tressed")
    body = re.sub(r"\[[^\]]*\]", " ", entry)  # (the etymology first: it may have stops of its own)
    head = re.match(rf"^[†*]*([{GREEK}\u0300-\u036f]+)", entry)
    verb = bool(head) and plain(head[1]).endswith(("ω", "μαι", "μι"))
    start = body[:90]
    nominal = None if verb else "adj" if re.search(rf",\s*-?(?:[ηήᾱ]|ον|όν|ές|εσσα)\b|-ον\b|-όν\b|-ές\b|,\s*ονος\b", start) and not re.search(r",\s*(?:ὁ|ἡ|τό)\b", start) \
        else "noun" if re.search(r",\s*(?:ὁ|ἡ|τό|οἱ|αἱ|τά)\b", start) else "noun" if plain(head[1] if head else "").endswith(("ος", "ός")) else None
    body = without_notes(re.sub(rf"^[†*]*[{GREEK}\u0300-\u036f]+", "", body))
    pieces = re.split(r"(?:^|\s)([IVX]+|[A-D]|\d{1,2}|[a-h])\.(?=\s)", body)
    pieces = in_sequence(pieces)
    numbered = len(pieces) > 1
    passive = set()  # (a verb's senses in the middle or the passive: never put first for being commoner)
    found = []  # [sense, references, whether an epithet only]
    # Before the numbers: the forms, then perhaps its meaning, the whole entry's where there are none
    first, *more = pieces[0].split("--")
    for x in re.split(r"(?<=[.;])\s+(?=[A-Z])", first):
        if re.match(rf"^\s*[{GREEK}]", x) or re.match(r"^\s*(?:Also|Only|Comp|Superl|Fut|Aor|Pf|Pl|Dat|Acc|Voc|Nom|Adv|Imp|Infin|Pple|Opt|Subj|Mid|Pass)\b", x):
            continue
        r = sense_of(x, verb, nominal, True, True)
        if r and not (numbered and (r[1] or len(r[0]) > 60)):
            found.append([r[0], 1000 if numbered else references(first), r[1]])
            if not numbered and not r[1]:
                break
    if not numbered:
        for x in more:
            if r := sense_of(x, verb, nominal, False):
                found.append([r[0], references(x), r[1]])
    middle = section = False  # (whether a numbered sense, and the section it's in, "II. In mid. and pass.", are)
    number = None  # (the numbered sense the letters under it count towards)
    for label, text in zip(pieces[1::2], pieces[2::2]):
        lettered = label.islower()
        if not lettered:
            if not label.isdigit():
                section = bool(MIDDLE.match(text))
            number, middle = None, section or bool(MIDDLE.match(text))
        if label.isalpha() and label.isupper() and not text.strip():
            continue
        if lettered and number:
            number[1] += references(text)
        for k, x in enumerate(text.split("--")):
            r = sense_of(x, verb, nominal, k == 0 and not (lettered and number), k == 0 and not found)
            if not r:
                continue
            f = [r[0], references(text if k == 0 else x), r[1]]
            if verb and (middle or MIDDLE.match(x)):
                passive.add(r[0])
            if k == 0 and not lettered:
                number = f
            found.append(f)
    senses = [f for f in found if not f[2]] or found[:1]
    if senses:
        top = max(senses, key=lambda f: f[1] * (f[0] not in passive))
        if top[1] >= 12 and senses[0][1] * 4 < top[1]:
            senses.remove(top)
            senses.insert(0, top)
    return list(dict.fromkeys(f[0] for f in senses))


def autenrieth():
    """{headword: entry text}: Perseus's TEI, headwords in Beta Code."""
    from import_commentaries import beta_to_unicode
    out = {}
    for m in re.finditer(r'<entryFree[^>]*key="([^"]+)"[^>]*>(.*?)</entryFree>', fetch("autenrieth.xml"), re.S):
        key = plain(beta_to_unicode(re.sub(r"\d+$", "", m[1])))
        out.setdefault(key, re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", m[2]))).strip())
    return out


def autenrieth_senses(entry, verb=False):
    """The English of Autenrieth's entry, before its first reference ("Il. 4.472", "†"): read a
    comma's chunk at a time, those with its Greek (in Beta Code: "sun - a/gnu_mi", "aor. -e/aca")
    or only grammar ("only ipf.") or doubt left out; "epith. of X" as "epithet of X"."""
    t = entry.split("):", 1)[1] if "):" in entry[:90] else entry
    t = re.sub(r"^[^:,]*(?:,\s*[a-z]+\s*)+:", " ", t)  # (its headword and genitive: "pi/wn, onos :")
    t = re.sub(r"\bepith\.\s+of\b", "epithet of", t)
    t = re.split(r"[,;]?\s*\b(?:Il|Od|Hes|h\.\s*\w+)\.\s*\d|†|\bcf\.|\bv\.\s", t)[0]  # (to its first reference)
    t = re.sub(r"\([^)]*\)|[‘’“”]", " ", t)
    kept = []
    for chunk in re.split(r"[,;:]", t):
        chunk = re.sub(r"\s+", " ", chunk).strip(" .")
        if not chunk or re.search(r"[)(/\\=|+_*]|\d|^-|\s-|-\s", chunk) or not re.search(r"[a-z]{3}", chunk):
            continue  # (its Greek, a number, a stem's hyphen)
        if re.match(r"^(only|freq|ipf|aor|perf|pres|fut|mid|pass|act|adv|subst|pl|sing|dual|ep|poet|also|w\.|abs|"
                    r"doubtful word|foll|w|trans|intrans|interjection|indeclinable|according to|(?:usually|often|mostly) (?:of|w)|prob|perh|i\.e|fig|lit|sc|esp|usu|cf)\b\.?", chunk):
            continue  # (grammar, doubt)
        if len(chunk.split()) == 1 and len(chunk) < 4:
            continue  # (a stray syllable)
        kept.append(chunk)
    t = re.sub(r"\s+(from|of|by|in|with|to|and|or)$", "", ", ".join(k for k in kept if meaningful(k)))
    t = re.sub(r"(?:\s|^)(?:or|from|of|by|in|with|to|and),?$", "", t).strip(" ,")
    if verb and t and not re.match(r"(?:to|be|it|there|epithet|as|spoke|stood|went|have|has|part)\b|\w+(?:ed|ing)\b", t):
        t = "to " + t  # (as Cunliffe and the short definitions have them)
    elif verb and t.startswith("be "):
        t = "to " + t
    return [t] if t and meaningful(t) and not re.fullmatch(r"(epith|epithet)", t) else []


# ---------------------------------------------------------------- epic words (LSJ)

LSJ_FILES = [f"grc.lsj.perseus-eng{i}.xml" for i in range(1, 28)]
LSJ_URL = "https://raw.githubusercontent.com/PerseusDL/lexica/master/CTS_XML_TEI/perseus/pdllex/grc/lsj/{}"
# Homer (0012) and the epic poets after him, by TLG number as LSJ's citations give it: the
# Hymns, Hesiod, Apollonius, Quintus, Nonnus, Oppian, Aratus, the Orphica, Tryphiodorus,
# Musaeus, the Batrachomyomachia, Callimachus, Theocritus, Moschus, Bion, the epic fragments.
EPIC_TLG = {"0012", "0013", "0020", "0001", "2046", "2045", "0023", "0024", "0653", "0579", "0647", "0576",
            "1220", "0533", "0005", "0035", "0036", "1444", "1445"}
# The same, cited without a number (h.Cer., Hes.Th.); and those who cite Homer's words as his:
# the scholia, Eustathius, the grammarians and lexica (Sch. Od. 17.407 is a scholion on that line).
EPIC_AUTHOR = re.compile(r"^(h\.|Hom|Il\.|Od\.|Hes\.|A\.R\.|Q\.S\.|Nonn|Opp|Arat|Orph|Tryph|Musae|Colluth|Batr|Call\.|Theoc|"
                         r"Mosch|Bion|Epic|Cypr|Id\.|ib\.)")
COMMENTATOR = re.compile(r"\b(Sch|Eust|Hsch|EM|Suid|Phot|Gramm|Et\.Gud|Et\.Magn|Apollon|Hdn|A\.D|Aristarch|Zenod|Ammon|Poll|Gal)\.?"
                         r"(\s*(ad|in)?\s*)?$")


def lsj_epic():
    """The lemmas LSJ cites from Homer and the epic poets after him only (the scholia and
    grammarians aside, who cite Homer's words as his), every entry of the headword so; not one
    whose entry says "etc." or "freq.", which may hide others. {lemma: "homer" (Homer alone) or
    "epic"}. The files are fetched once into data/raw/definitions/lsj/ (Perseus, CC BY-SA)."""
    from import_commentaries import beta_to_unicode
    verdicts = {}
    for name in LSJ_FILES:
        path = RAW / "lsj" / name
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            print(f"fetching LSJ {name} …", file=sys.stderr)
            with urllib.request.urlopen(LSJ_URL.format(name), timeout=300) as r:
                path.write_bytes(r.read())
        for key, body in re.findall(r'<entryFree[^>]*key="([^"]+)"[^>]*>(.*?)</entryFree>', path.read_text(encoding="utf-8"), re.S):
            lemma = plain(beta_to_unicode(re.sub(r"\d+$", "", key)))
            kinds = set()
            for m in re.finditer(r"<bibl\b([^>]*)>(.*?)</bibl>", body, re.S):
                before = re.sub(r"<[^>]+>", "", body[max(0, m.start() - 60):m.start()])[-16:]
                tlg = re.search(r"urn:cts:greekLit:tlg(\d{4})", m[1])
                author = re.search(r"<author[^>]*>([^<]+)", m[2])
                if COMMENTATOR.search(before) or (author and COMMENTATOR.match(author[1].strip() + ".")):
                    continue
                if tlg:
                    kinds.add("homer" if tlg[1] == "0012" else "epic" if tlg[1] in EPIC_TLG else "other")
                elif author and EPIC_AUTHOR.match(author[1].strip()):
                    kinds.add("homer" if re.match(r"^(Hom|Il\.|Od\.)", author[1].strip()) else "epic")
                elif author or m[2].strip():
                    kinds.add("other")
            text = re.sub(r"<[^>]+>", " ", body)
            verdict = None if "other" in kinds or "homer" not in kinds or re.search(r"\b(etc|freq)\.", text) \
                else "homer" if kinds == {"homer"} else "epic"
            verdicts.setdefault(lemma, []).append(verdict)
    return {k: ("homer" if all(v == "homer" for v in vs) else "epic") for k, vs in verdicts.items() if all(vs)}


def overrides():
    """{lemma: (definition, front)} from data/lemma_definitions.tsv (front: "" as made, "-" the lemma alone)."""
    out = {}
    if OVERRIDES.exists():
        for line in OVERRIDES.read_text(encoding="utf-8").splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            lemma, definition, *front = line.split("\t") + [""]
            if lemma != "lemma":
                out[nfc(lemma.strip())] = (definition.strip(), front[0].strip())
    return out


def homeric_by_hand():
    """{lemma: its Homeric line} from data/homeric_definitions.tsv, for the entries no rule reads well."""
    if not HOMERIC.exists():
        return {}
    rows = [line.split("\t") for line in HOMERIC.read_text(encoding="utf-8").splitlines() if line.strip() and not line.startswith("#")]
    return {nfc(r[0].strip()): r[1].strip() for r in rows if len(r) > 1 and r[0] != "lemma"}


# ---------------------------------------------------------------- the library's

def usage_glosses(con):
    """{lemma: the glosses our texts give its words} (the New Testament's lexicon, the Septuagint's)."""
    out = {}
    for lemma, gloss in con.execute("SELECT coalesce(l.lemma, w.lemma), coalesce(l.gloss, w.gloss) FROM words w "
                                    "LEFT JOIN lexicon l ON l.strongs = w.strongs WHERE coalesce(l.gloss, w.gloss) IS NOT NULL"):
        if lemma:
            out.setdefault(lemma, set()).add(gloss)
    return {k: " ".join(v) for k, v in out.items()}


def parts_of_speech(con):
    """{lemma: its usual part of speech, a letter as the treebanks' (n, v, a, d, r, c, p, g, l, …)}."""
    from collections import Counter
    pos = {}
    upos = {"NOUN": "n", "VERB": "v", "ADJ": "a", "ADV": "d", "ADP": "r", "CCONJ": "c", "SCONJ": "c", "PRON": "p",
            "DET": "l", "PART": "g", "INTJ": "i", "NUM": "m"}
    for lemma, p, n in con.execute("SELECT lemma, substr(postag, 1, 1), count(*) FROM treebank WHERE lemma IS NOT NULL "
                                   "AND postag IS NOT NULL GROUP BY 1, 2"):
        pos.setdefault(re.sub(r"\d+$", "", lemma), Counter())[p] += n
    for lemma, p, n in con.execute("SELECT lemma, pos, count(*) FROM auto_words WHERE lemma IS NOT NULL GROUP BY 1, 2"):
        if p in upos:
            pos.setdefault(lemma, Counter())[upos[p]] += n
    return {k: c.most_common(1)[0][0] for k, c in pos.items()}


def text_periods(con):
    """{text: its period, for the reader's word card}: "homer" (cited by line), "classical" (Plato:
    by Stephanus sections, 172a), "bible" (by verse: the Septuagint, the New Testament), else
    "church" (the Fathers, the services)."""
    stephanus = {slug for (slug,) in con.execute(
        "SELECT DISTINCT text FROM segments WHERE text IN (SELECT slug FROM texts WHERE cite = 'section') "
        "AND ref GLOB '[0-9]*[a-e]'")}
    return {slug: "homer" if cite == "line" else "classical" if slug in stephanus else "bible" if cite == "verse" else "church"
            for slug, cite in con.execute("SELECT slug, cite FROM texts")}


def where_read(con, periods):
    """{lemma id: (words in Homer, in the Bible's Greek and the Church's after it: the Septuagint,
    the New Testament, the Fathers, the services)}."""
    out = {}
    for lid, slug, n in con.execute("SELECT lemma, text, count(*) FROM lemma_words GROUP BY lemma, text"):
        h, b = out.get(lid, (0, 0))
        out[lid] = (h + n, b) if periods.get(slug) == "homer" else (h, b + n) if periods.get(slug) in ("bible", "church") else (h, b)
    return out


def dodson(con):
    """{lemma: Dodson's brief gloss} (the New Testament's lexicon), of a lemma's Strong's numbers the
    one our texts use most."""
    best = {}
    for lemma, gloss, n in con.execute("SELECT l.lemma, l.gloss, count(w.strongs) FROM lexicon l LEFT JOIN words w "
                                       "ON w.strongs = l.strongs WHERE l.gloss IS NOT NULL GROUP BY l.strongs"):
        lemma = nfc(lemma)
        if lemma not in best or n > best[lemma][1]:
            best[lemma] = (re.sub(r"^I ", "to ", gloss.strip().rstrip(".")), n)  # ("I bless": "to bless", as the others)
    return {k: v[0] for k, v in best.items()}


def apply(con, show=(), fresh=False, verbose=False):
    """Rewrite lemmas.definition and lemma_notes (see above)."""
    from import_shortdefs import load_list, matcher
    defs = load_list()
    match = matcher(defs)
    step, cun, aut, ours = stepbible(), cunliffe(), autenrieth(), overrides()
    by_hand = homeric_by_hand()
    periods = text_periods(con)
    usage, counts, pos, nt = usage_glosses(con), where_read(con, periods), parts_of_speech(con), dodson(con)
    epic = lsj_epic()
    # The definitions as library.py made them, kept: run again, this starts from them, not from its
    # own (an override taken out gives the list's back). Made again with the lemma index (fresh).
    count = con.execute("SELECT count(*) FROM lemmas").fetchone()[0]
    has = con.execute("SELECT name FROM sqlite_master WHERE name = 'lemma_base_definitions'").fetchone()
    if fresh or not has or con.execute("SELECT count(*) FROM lemma_base_definitions").fetchone()[0] != count:
        con.executescript("""
            DROP TABLE IF EXISTS lemma_base_definitions;
            CREATE TABLE lemma_base_definitions (lemma INTEGER PRIMARY KEY, definition TEXT);
            INSERT INTO lemma_base_definitions SELECT id, definition FROM lemmas;""")
    con.executescript("""
        DROP TABLE IF EXISTS lemma_notes;
        CREATE TABLE lemma_notes (       -- how Homer and the Bible use a lemma (scripts/lemma_definitions.py)
            lemma   INTEGER PRIMARY KEY REFERENCES lemmas,
            notes   TEXT,                -- the flashcards': JSON [[label, text], …] ("Biblical", "Homeric"), where they
                                         --   add to the definition
            front   TEXT,                -- the flashcards' front, where ours: "-" the lemma alone (μήν: two words)
            homer   TEXT,                -- Homer's sense (Cunliffe, else Autenrieth), for the word card
            bible   TEXT,                -- the Bible's (Dodson, else STEPBible), likewise
            homer_n INTEGER,             -- its words in Homer; in the Bible, the Fathers and the services
            bible_n INTEGER,
            ours    INTEGER,             -- 1: lemmas.definition is ours (data/lemma_definitions.tsv)
            epic    INTEGER,             -- 1: a Homeric word (LSJ cites it from Homer and the epic poets only):
                                         --   its definition Homer's, labelled so
            card    TEXT);               -- the flashcards' definition, where a period's line says all lemmas.definition
                                         --   says and more (it's then not among the notes)
        DROP TABLE IF EXISTS text_periods;
        CREATE TABLE text_periods (      -- a text's period, for the word card's order: homer, classical, bible, church
            text   TEXT PRIMARY KEY,
            period TEXT NOT NULL);
    """)
    con.executemany("INSERT INTO text_periods VALUES (?, ?)", periods.items())
    changed, repaired, rows = 0, 0, []
    for lid, lemma, definition, now in con.execute("SELECT l.id, l.lemma, b.definition, l.definition FROM lemmas l "
                                                   "JOIN lemma_base_definitions b ON b.lemma = l.id").fetchall():
        homer = lookup(cun, lemma)
        # (of homonyms, the one Homer has oftener first: καταλέγω, "to recount", then "to lay down")
        homer_senses = [s for e in sorted(homer or [], key=references, reverse=True) for s in cunliffe_senses(e)]
        from_cunliffe = bool(homer_senses)
        if not homer_senses or not fill([s for s in homer_senses if not GRAMMAR.search(s)]):
            a = lookup(aut, lemma)
            homer_senses = autenrieth_senses(a, pos.get(lemma) == "v") if a else []
        # (an entry that calls the word a particle, conjunction, preposition, … before its senses
        # describes a function word's uses, not a meaning: none, rather than a later sense's "not
        # yet, never yet" for οὐ, "Negative particle")
        function_entry = any(FUNCTION_WORD.search(re.split(r"\s1\.\s", e, maxsplit=1)[0]) for e in (homer or []))
        homer_note = by_hand[lemma] if lemma in by_hand else None if function_entry else fill([s for s in homer_senses if not GRAMMAR.search(s)])
        bible_note = lookup(nt, lemma) or lookup(step, lemma)  # (Dodson: fuller, for the New Testament's words)
        used = content(" ".join(x for x in (usage.get(lemma), bible_note, homer_note) if x))
        main, front = definition, None
        if lemma in ours:
            main, front = ours[lemma][0] or definition, ours[lemma][1] or None
        elif not lemma[:1].isupper() and (m := match(lemma)) and m[1] and definition == m[0] and used \
                and not content(definition) & used:  # (not a name: Ἄργος isn't Argus)
            for i in range(2, 6):  # (a numbered homonym that does: κύριος2)
                alt = defs.get(f"{m[1]}{i}")
                if alt and content(alt) & used:
                    main, repaired = alt, repaired + 1
                    if verbose:
                        print(f"  repaired {lemma}: {definition!r} -> {alt!r}")
                    break
        h, b = counts.get(lid, (0, 0))
        # A Homeric word (LSJ's citations Homer's and the epic poets' only; not one our library
        # has outside them, nor a name, nor ours): its definition Homer's, alone, with room for
        # more of it; no other period's.
        is_epic = bool(lookup(epic, lemma) and not b and not lemma[:1].isupper() and lemma not in ours
                       and (homer_senses or lemma in by_hand))
        # (from Cunliffe; else LSJ's short definition, which for such a word is Homer's sense, rather
        # than Autenrieth's, who glosses a verb Homer has only as a participle as one: "starting after")
        if is_epic and lemma in by_hand:
            main = by_hand[lemma]
        elif is_epic and (from_cunliffe or not main):
            main = fill([s for s in homer_senses if not GRAMMAR.search(s)], limit=90, most=4, item=60) or main
        if main != now:
            con.execute("UPDATE lemmas SET definition = ? WHERE id = ?", (main, lid))
        changed += main != definition
        notes = []
        function = pos.get(lemma) and pos[lemma] in "rcgpl"
        if not lemma[:1].isupper() and not is_epic:  # (names: none; a Homeric word: its definition is Homer's)
            seen = content(main)
            # (no Homer note for a preposition, particle, conjunction, pronoun or the article: Cunliffe
            # describes their uses, "into something, and", rather than giving a meaning)
            for label, n, text in (("Biblical", b or 0, bible_note), ("Homeric", 0 if function else h or 0, homer_note)):  # (always so)
                if text and n >= NOTE_MIN and text != main and content(text) - seen:
                    notes.append([label, text])
                    seen |= content(text)
        # A period's line that says all the definition says and more takes its place on the card
        # (καί: "and, even, also, namely", not "and, also" with it below): the card's own definition.
        card = None
        for k, (label, text) in enumerate(notes):
            if content(main) and content(main) <= content(text):
                card = notes.pop(k)[1]
                break
        homer_card = None if function or lemma[:1].isupper() else main if is_epic else homer_note
        if notes or front or homer_card or bible_note or lemma in ours or card:
            rows.append((lid, json.dumps(notes, ensure_ascii=False) if notes else None, front, homer_card,
                         None if lemma[:1].isupper() else bible_note, h or 0, b or 0, int(lemma in ours), int(is_epic), card))
        if lemma in show:
            print(f"{lemma}: {main}" + (f"  (card: {card})" if card else "") + "".join(f"\n    {k}: {v}" for k, v in notes) + (f"\n    (front: {front})" if front else ""))
    con.executemany("INSERT INTO lemma_notes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)
    print(f"definitions: {changed} changed ({len(ours)} ours, {repaired} homonyms repaired, "
          f"{sum(r[8] for r in rows)} Homeric words Homer's); notes for {sum(1 for r in rows if r[1])} lemmas")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--show", nargs="*", default=(), help="lemmas to print as made")
    ap.add_argument("-v", action="store_true", help="list the homonyms repaired")
    args = ap.parse_args()
    con = sqlite3.connect(LIBRARY)
    apply(con, {nfc(x) for x in args.show}, verbose=args.v)
    con.commit()
    con.close()


if __name__ == "__main__":
    main()
