# Fonts

The fonts for the Greek text, served from this site rather than from Google Fonts, so the
page doesn't wait on another server before it can draw. The files are Google Fonts' WOFF2
builds, split by script (Greek, Greek Extended, Latin, Latin Extended); the top of `../style.css`
declares them, and a browser downloads only the parts a page uses.

| Font | Files | Licence |
| --- | --- | --- |
| Gentium Book Plus (SIL International) | `gentium-book-plus-*` | [OFL-gentiumbookplus.txt](OFL-gentiumbookplus.txt) |
| EB Garamond (The EB Garamond Project Authors) | `eb-garamond-*` | [OFL-ebgaramond.txt](OFL-ebgaramond.txt) |
| GFS Didot (Greek Font Society) | `gfs-didot-*` | [OFL-gfsdidot.txt](OFL-gfsdidot.txt) |
| GFS Neohellenic (Greek Font Society) | `gfs-neohellenic-*` | [OFL-gfsneohellenic.txt](OFL-gfsneohellenic.txt) |
| GFS Porson (Greek Font Society) | `gfs-porson-*` | [OFL-gfsporson.txt](OFL-gfsporson.txt) |
| GFS Decker (Greek Font Society) | `gfs-decker2-*` | [OFL-gfsdecker.txt](OFL-gfsdecker.txt) |
| GFS Complutum (Greek Font Society) | `gfs-complutum-*` | [OFL-gfscomplutum.txt](OFL-gfscomplutum.txt) |
| Alegreya (The Alegreya Project Authors) | `alegreya-*` | [OFL-alegreya.txt](OFL-alegreya.txt) |
| Menologion (version 0.199) | `menologion-0199b-400`, `menologion-slim-0199b-400`, `menologion-narrow-0199b-400`, and `menologion[-slim\|-narrow]-dark-0199b-400` | [OFL-menologion.txt](OFL-menologion.txt) |

GFS Didot's bold and italic, GFS Porson, GFS Decker and GFS Complutum aren't on Google
Fonts: they're the Greek Font Society's own (`GFSDidotBold.otf`, `GFSDidotItalic.otf`,
`GFSPorson.otf` and Complutum's `GFSPolyglot.otf` from CTAN's `fonts/greek/gfs/`;
`GFSDecker.otf` from the Society's `GFS_Decker.zip`), split the same way with fontTools'
`pyftsubset --layout-features='*' --flavor=woff2`.
GFS Decker gives its figures and some signs (" # % & * § « » …) and the Greek question mark
blank glyphs: they're left out of its files (`gfs-decker2-*`), so the browser takes them
from the next font, Gentium. A font file is never changed under the same name (the
service worker and the app keep them for good): a corrected one gets a new name.
GFS Complutum draws ) ] > to the left of their place: its files leave out the brackets and
< >, for Gentium's.

Menologion is a Byzantine minuscule after the hand of Vat. gr. 1613, from a project of its own
(`byz_min`, branch `kalamos`), where its name is Kalamos Fine: `src/release.py` there writes the file
with this name in it, and with a thin space that the filled lines need. It has an axis of width (`wdth`, 92 to 114; 100 is
the width it had up to version 0.180, 107 the scribe's own), along which the joins and the spaces between letters grow and the
letters stay as they are: each width of letters has its own place on it (`../style.css`: `--hand-width`), and filled lines are fitted by it (`../shared.js`: fitLines). Up to December 2026 there were other drawings of the hand here, ByzMin and an
earlier Menologion, whose values in the settings (`menologion`, `menologion2`) now both mean this one
(`../boot.js`). It is one file, not split by script: its letters join, and wouldn't across two files.
`menologion-slim-*` is the same with narrower letters, and the one shown unless another is chosen (the Aa menu's Width: Normal; built and released with `SLIM=.87`); `menologion-*` is Wide, and `menologion-narrow-*` Narrow (`SLIM=.75`; its axis goes to 118, and isn't meant to be used below 100). The `-dark-` ones, for dark pages, have thinner strokes but every letter in the same place (`DARK=.87`; build the usual font first).
The version is in the file's name: a newer one is added under its own, and named in `../fonts.css` and `../boot.js`.

`metrical-400.woff2` is this site's own: one sign, ⏑ (U+23D1, a short syllable), which none of
the fonts has, drawn as wide as Gentium's en dash (the long one) and level with it.

All but the metrical sign are under the SIL Open Font License 1.1, which allows them to be bundled and
redistributed with software.
