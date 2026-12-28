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
| ByzMin (version 0.841) | `byzmin-0841-400` | [OFL-byzmin.txt](OFL-byzmin.txt) |
| Menologion (version 0.921) | `menologion-0921-400` | [OFL-menologion.txt](OFL-menologion.txt) |
| Basil (version 0.100) | `basil-0100-400` | [OFL-basil.txt](OFL-basil.txt) |
| Kalamos, Kalamos Close, Kalamos Fine and Kalamos Upright (version 0.150; Fine, 0.180) | `kalamos-0150-400`, `kalamos-close-0150-400`, `kalamos-fine-0180-400`, `kalamos-fine-ink-0181-400`, `kalamos-upright-0150-400` | [OFL-kalamos.txt](OFL-kalamos.txt) |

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

ByzMin, Menologion, Basil and Kalamos are four drawings of a Byzantine minuscule after the hand of Vat. gr. 1613,
from one project (`byz_min`, `fonts/*.woff2`, unchanged): ByzMin (that project's branch `main`) is
plainer, Menologion (branch `hand`) closer to the manuscript, Basil (branch `basil`, a working name)
has ByzMin's smooth strokes in Menologion's forms and widths, Kalamos (branch `kalamos`, a working
name too) is Basil as a blunt reed writes it, Kalamos Close the same set closer, Kalamos Fine that with a thinner pen, and Kalamos Upright closer set and without the slant.
Kalamos Fine Ink is Kalamos Fine with tones in its ink (a colour font, COLR version 1, in the colour of the text; `src/colour.py`), for the
Aa menu's Ink: Shaded, where the browser can draw it. At first the first two were Menologion 1
and 2, and their values in the settings are still `menologion` and `menologion2`; Basil's is
`menologion3` and Kalamos's `menologion4` (upright, `menologion5`; close, `menologion6`; fine, `menologion7`), so that what the site does for the others it does for these. Each is one file, not
split by script: its letters join, and wouldn't across two files. The version is in the file's name:
a newer one is added under its own, and named in `../fonts.css` and `../boot.js`.

`metrical-400.woff2` is this site's own: one sign, ⏑ (U+23D1, a short syllable), which none of
the fonts has, drawn as wide as Gentium's en dash (the long one) and level with it.

All but the metrical sign are under the SIL Open Font License 1.1, which allows them to be bundled and
redistributed with software.
