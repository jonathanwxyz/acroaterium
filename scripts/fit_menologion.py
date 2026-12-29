"""Fit Menologion, as byz_min's src/release.py writes it, for the reader's filled lines
(with byz_min's Python, and the local reader running, for the words of its texts):

    ../byz_min/.venv/bin/python scripts/fit_menologion.py release.woff2 web/fonts/menologion-NNNN-400.woff2

A filled line is widened after its stops first, at its ordinary spaces. So web/shared.js
(breakable) writes a thin space (U+2009) between words, where a line isn't to give. Here the
font gets it: its word space, and treated as that in all its rules.

And what the stops can't take goes between letters that don't join (shared.js: fitStops). Which
they are depends on the forms the font chooses, so it's the font that opens them: ss11, ss12 and
ss13 by 1, 2 and 4 STEPs, added up. The pairs are found by drawing the texts' words: letters
either touch or stand well apart.
"""
import io
import json
import re
import sys
import urllib.request
from collections import defaultdict
from functools import lru_cache

import uharfbuzz as hb
from fontTools.otlLib import builder
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables
from shapely import affinity
from shapely.geometry import LineString, MultiLineString

STEP = 35  # (of 3540 to the em: 7 of them, 0.07em, is the most, a third more than is between them)
APART = 200  # (joined letters are 0 from each other, others 240 or more)
TEXTS = {"republic": 10, "gerontikon": 21, "iliad": 7, "matthew": 28, "crito": 1, "symposium": 1, "phaedrus": 1, "isaiah": 5}
FORMS = [{}, {"dlig": 1}, {"ss02": 1}, {"ss03": 1}]  # (the Aa menu's)


def library_words():
    words = set()

    def walk(o):
        if isinstance(o, str):
            words.update(re.findall(r"[\u0370-\u03ff\u1f00-\u1fff\u0300-\u0345’'᾽]+", o))
        elif isinstance(o, (dict, list)):
            for v in o.values() if isinstance(o, dict) else o:
                walk(v)

    for text, books in TEXTS.items():
        for n in range(1, books + 1):
            with urllib.request.urlopen(f"http://localhost:8000/api/text/{text}/{n}") as r:
                walk(json.load(r))
    return sorted(words)


def stem(name):  # (a letter's variants, v2 and v3, join alike)
    return re.sub(r"\.v\d$", "", name)


def pairs_apart(font, words):
    """The pairs of glyphs (by stem) that never touch where they follow each other."""
    glyphs, order = font.getGlyphSet(), font.getGlyphOrder()
    classes = font["GDEF"].table.GlyphClassDef.classDefs
    data = io.BytesIO()
    font.flavor = None
    font.save(data)
    shaper = hb.Font(hb.Face(data.getvalue()))

    @lru_cache(None)
    def outline(name):
        pen, lines, at = DecomposingRecordingPen(glyphs), [], []
        glyphs[name].draw(pen)
        for op, args in pen.value:
            if op == "moveTo":
                at = [args[0]]
            elif op == "lineTo":
                at.append(args[0])
            elif op == "curveTo":
                p = (at[-1], *args)
                for t in (k / 6 for k in range(1, 7)):
                    b = ((1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t**3)
                    at.append(tuple(sum(w * q[i] for w, q in zip(b, p)) for i in (0, 1)))
            elif len(at) > 2:
                lines.append(LineString([*at, at[0]]))
        return MultiLineString(lines)

    @lru_cache(None)
    def apart(a, b, dx, dy):
        return outline(a).distance(affinity.translate(outline(b), dx * 10, dy * 10))

    near = defaultdict(lambda: float("inf"))
    for forms in FORMS:
        for word in words:
            buffer = hb.Buffer()
            buffer.add_str(word)
            buffer.guess_segment_properties()
            hb.shape(shaper, buffer, {"ss01": 1, **forms})
            x, last = 0, None
            for info, pos in zip(buffer.glyph_infos, buffer.glyph_positions):
                name = order[info.codepoint]
                if classes.get(name) != 3:
                    here = (x + pos.x_offset, pos.y_offset)
                    if last and not outline(last[0]).is_empty and not outline(name).is_empty:
                        d = apart(last[0], name, round((here[0] - last[1][0]) / 10), round((here[1] - last[1][1]) / 10))
                        pair = stem(last[0]), stem(name)
                        near[pair] = min(near[pair], d)
                    last = name, here
                x += pos.x_advance
    return {p for p, d in near.items() if d > APART and "apostrophe" not in p}


def open_pairs(font, pairs):
    """ss11 to ss13: pairs opened by 1, 2 and 4 STEPs."""
    forms = defaultdict(list)
    for name in font.getGlyphOrder():
        forms[stem(name)].append(name)
    # Letters that are apart from the same ones go together, before and after.
    after = defaultdict(set)
    for a, b in pairs:
        after[b].add(a)
    seconds = defaultdict(list)
    for b, before in after.items():
        seconds[frozenset(before)].append(b)
    firsts = defaultdict(list)
    for a in {a for a, _ in pairs}:
        firsts[frozenset(before for before in seconds if a in before)].append(a)
    glyphs = lambda stems: tuple(sorted(g for s in stems for g in forms[s]))
    table = font["GPOS"].table
    for tag, steps in (("ss11", 1), ("ss12", 2), ("ss13", 4)):
        values = {}
        for groups, a in firsts.items():
            for before in groups:
                values[glyphs(a), glyphs(seconds[before])] = (builder.buildValue({"XAdvance": steps * STEP}), None)
        subtable = builder.buildPairPosClassesSubtable(values, font.getReverseGlyphMap())
        lookup = builder.buildLookup([subtable], flags=8)  # (accents passed over)
        table.LookupList.Lookup.append(lookup)
        record = otTables.FeatureRecord()
        record.FeatureTag, record.Feature = tag, otTables.Feature()
        record.Feature.FeatureParams = None
        record.Feature.LookupListIndex = [len(table.LookupList.Lookup) - 1]
        table.FeatureList.FeatureRecord.append(record)
        for script in table.ScriptList.ScriptRecord:
            for system in [script.Script.DefaultLangSys, *(r.LangSys for r in script.Script.LangSysRecord)]:
                if system:
                    system.FeatureIndex.append(len(table.FeatureList.FeatureRecord) - 1)
    table.LookupList.LookupCount = len(table.LookupList.Lookup)
    table.FeatureList.FeatureCount = len(table.FeatureList.FeatureRecord)


font = TTFont(sys.argv[1])
for table in font["cmap"].tables:
    if table.isUnicode():
        table.cmap[0x2009] = table.cmap[0x20]
pairs = pairs_apart(font, library_words())
open_pairs(font, pairs)
print(len(pairs), "pairs of letters apart")
font.flavor = "woff2"
font.save(sys.argv[2])
