// Shared by the library (home.js) and the reader (app.js): short book labels, the book
// last opened in each text, bookmarks, and the text in majuscule.

// Majuscule in scriptio continua (the Aa menu's Script, theme.js): Greek in capitals without
// accents or breathings (an iota subscript written beside, ΤΩΙ), and without spaces or
// punctuation between the words. Only what's shown is turned: each text node keeps what it
// was (shownText reads that back), and the words stay where they were, to be tapped.
const printed = new WeakMap();  // text node -> its text as printed
// The whole of it (the reader's verses).
const carve = (s) => s.normalize("NFD").replace(/\u0345/g, "ι").replace(/[^\p{L}]/gu, "").toUpperCase();
// Its Greek only, a run of Greek words at a time, leaving the rest (a book's number) as it
// is: "Ῥαψῳδία Α (1)" -> "ΡΑΨΩΙΔΙΑΑ (1)" (the library's names).
const carveGreek = (s) => s.replace(/[\p{Script=Greek}][\p{Script=Greek}\p{M}\s’'᾽·.,;:!]*[\p{Script=Greek}\p{M}]|\p{Script=Greek}/gu, carve);
// (Not in a Byzantine minuscule, which is for its small letters: the menu leaves the Script out
// then, and what was chosen for the other fonts waits.)
const byHand = () => document.documentElement.dataset.font === "menologion";
const carving = () => document.documentElement.dataset.letters === "capitals" && !byHand();
// In a Byzantine minuscule a title is in capitals, as its scribes wrote one: without accents
// or breathings, an iota subscript written beside (ΡΑΨΩΙΔΙΑ), its spaces and stops kept. A letter at a
// time, whatever's next to it (printedAt counts on it).
const inCapitals = (s) => s.replace(/[\p{Script=Greek}\u0300\u0301\u0313\u0314\u0342\u0345]/gu,
  (c) => c.normalize("NFD").replace(/\u0345/g, "ι").replace(/[\u0300\u0301\u0313\u0314\u0342]/g, "").normalize("NFC").toUpperCase());
const titled = (s) => (byHand() ? inCapitals(s) : s);
// Where in a title's text as printed a place in what's shown is.
function printedAt(node, i) {
  const was = printed.get(node);
  let at = 0;
  for (let shown = 0; at < was.length && shown < i; at++) shown += inCapitals(was[at]).length;
  return at;
}
function carveIn(root, how) {  // (how: a text node -> what turns it, or null)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const turn = printed.has(n) ? null : how(n);
    if (!turn) continue;
    printed.set(n, whole(n.nodeValue));
    n.nodeValue = turn(n.nodeValue);
  }
}
function uncarveIn(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!printed.has(n)) continue;
    n.nodeValue = printed.get(n);
    printed.delete(n);
  }
}
// The text nodes under root that accept() takes, turned (how: carve or carveGreek) while
// the Script is majuscule, and those in `titles` (a selector) in capitals while the font is a
// Byzantine minuscule: now, as either is chosen, and as more is drawn.
function keepCarved(root, accept, how, titles = null) {
  const turn = (n) => (carving() && accept(n) ? how : titles && byHand() && n.parentElement.closest(titles) ? inCapitals : null);
  const turning = () => carving() || (titles && byHand());
  new MutationObserver((changes) => {
    if (!turning()) return;
    for (const c of changes) {
      for (const n of c.addedNodes) {
        if (n.nodeType === 1) carveIn(n, turn);
        else if (n.nodeType === 3 && n.parentNode) carveIn(n.parentNode, turn);
      }
    }
  }).observe(root, { childList: true, subtree: true });
  let was = "false false";
  const again = () => {
    if (was === (was = `${carving()} ${byHand()}`)) return;
    uncarveIn(root);
    if (turning()) carveIn(root, turn);
  };
  for (const setting of ["letterschange", "sizechange"]) document.addEventListener(setting, again);  // (sizechange: the font, too)
  again();
}
// In Menologion's scriptio continua the lines are filled, as a scribe's are: a word goes on
// in the next line from any syllable, without a hyphen. A soft hyphen (style.css: drawn as
// nothing) marks where it may: before a consonant and its vowel, or before the consonants
// that can begin a word, a mute and μ or ν among them (ἄ-στυ, πρᾶ-γμα, ἐλ-πίς); between
// vowels that aren't a diphthong. Never one letter alone.
const SOFT = "\u00ad";
const BEGIN = new Set("βδ βλ βρ γδ γλ γμ γν γρ δμ δν δρ θλ θμ θν θρ κλ κμ κν κρ κτ μν πλ πν πρ πτ σβ σγ σθ σκ σμ σπ στ σφ σχ τλ τμ τν τρ φθ φλ φν φρ χθ χλ χμ χν χρ".split(" "));
const DIPHTHONGS = new Set("αι ει οι υι αυ ευ ου ηυ ωυ".split(" "));
function syllables(word) {
  const letters = word.match(/\p{L}\p{M}*/gu), marks = letters.map((l) => l.normalize("NFD"));
  const bare = marks.map((l) => l[0].toLowerCase()), vowel = bare.map((l) => "αεηιουω".includes(l));
  const cuts = new Set();
  for (let i = vowel.indexOf(true); i >= 0;) {
    let end = i + 1;  // (after the vowel, or the diphthong: no accent on its first, no diaeresis on its second)
    if (DIPHTHONGS.has(bare[i] + bare[end]) && !/[\u0300\u0301\u0313\u0314\u0342]/.test(marks[i]) && !marks[end].includes("\u0308")) end++;
    const next = vowel.indexOf(true, end);
    if (next < 0) break;
    let cut = Math.max(end, next - 1);
    while (cut > end && BEGIN.has(bare[cut - 1] + bare[cut])) cut--;
    if (cut > 1 && cut < letters.length - 1) cuts.add(cut);
    i = next;
  }
  return letters.map((l, i) => (cuts.has(i) ? SOFT + l : l)).join("");
}
// A line is filled as the scribe fills his (fitLines): its letters stand a little further apart, joined
// and unjoined ones alike, and its stops have a little more room after them. The ordinary spaces are those
// after stops; the ones between words, closed up, are thin (THIN, which the font has for this).
const THIN = "\u2009";
// A browser takes ʼ (U+02BC, some texts' mark of elision) for no Greek character, and shapes it apart from its word, so that the
// font can't set it close: it's shown as ’, behind a word joiner, by which it's told from a text's own.
const ELIDED = "\u2060’";
const whole = (s) => s.replaceAll(SOFT, "").replaceAll(ELIDED, "ʼ").replaceAll(THIN, " ");
const breakable = (s, before = "") => whole(s)
  .replace(/(?<=[\p{Script=Greek}\p{M}])ʼ/gu, ELIDED)
  .replace(/(?:(?=\p{L})\p{Script=Greek}\p{M}*){4,}/gu, syllables)
  .replace(/ /g, (_, i, all) => (/[.,:;·\u0387\u037e)»]/.test(i ? all[i - 1] : before) ? " " : THIN));
// The character before a text node, in what it's a part of (a word is often in a span of its own);
// none after a speaker's name, whose stop isn't the text's.
function charBefore(n, root) {
  while (n !== root && !n.previousSibling) n = n.parentNode;
  const last = n === root ? null : n.previousSibling;
  return !last || last.classList?.contains("speaker") ? "" : last.textContent.slice(-1);
}
// Each space after a stop is in a span of its own (.stop), each high stop after a word (.high), and
// each closed space between words (.gap; an elision's, open, is .elided), which parts them; each
// low stop that a line may end with too (.low), to stand outside. (Not
// those in the middle of a title's text, whose node is kept whole for what it was: printed.)
// (before: the character before the node.) A word that has no span of its own (.w) gets one (.word).
const KINDS = { " ": "stop", [THIN]: "gap" };
function markWord(n) {
  if (!/\p{Script=Greek}/u.test(n.nodeValue) || n.parentElement.closest(".w, .word")) return;
  const span = document.createElement("span");
  span.className = "word";
  n.replaceWith(span);
  span.append(n);
}
function markStops(n, before) {
  if (n.parentElement.matches(".stop, .high, .low, .gap, .elided")) return;
  if (printed.has(n) && n.length > 1) return;
  // (An elision's space is parted from its word too: the font can't see it once the word has an element of its own, and would close it.)
  for (let m; (m = / |\u2009|(?<=\S)[·\u0387]|(?<=\S)[.,;\u037e](?=[ \u2009]|$)/.exec(n.nodeValue));) {
    const mark = m.index ? n.splitText(m.index) : n;
    const rest = mark.length > 1 ? mark.splitText(1) : null;
    const span = document.createElement("span");
    const elided = m[0] === THIN && /[’'᾽᾿ʼ]/.test(m.index ? n.nodeValue.at(-1) : before);
    span.className = elided ? "elided" : KINDS[m[0]] ?? (/[·\u0387]/.test(m[0]) ? "high" : "low");
    mark.replaceWith(span);
    span.append(mark);
    if (mark !== n) markWord(n);
    if (!rest) return;
    before = m[0];
    n = rest;
  }
  markWord(n);
}
// How much wider a word is where its line is filled the most, in ems: measured once, off the page. (The font
// has an axis of width, along which joins and the spaces between letters grow, and the letters stay as they are.)
// And how wide it is, for how much the one sign for a last ου saves: `signed` are measured with it, too.
const gains = new Map();
// (Measured before the letters had loaded, they were another font's.)
document.fonts.addEventListener("loadingdone", () => gains.clear());
let gauge = null;
function measureGains(texts, signed, block) {
  const { fontFamily, fontVariantAlternates, fontStretch } = getComputedStyle(block);
  const key = (text, sign) => `${fontFamily} ${fontVariantAlternates} ${fontStretch} ${sign ? "ου " : ""}${text}`;
  const fresh = new Map([...texts.map((text) => [text, false]), ...signed.map((text) => [text, true])].map((t) => [key(...t), t]).filter(([k]) => !gains.has(k)));
  if (fresh.size) {
    if (!gauge) {
      gauge = document.createElement("div");
      gauge.setAttribute("aria-hidden", "true");
      gauge.style.cssText = "position: fixed; top: 0; left: 0; visibility: hidden; white-space: nowrap; font-size: 100px; text-rendering: geometricPrecision; contain: strict;";
      document.body.append(gauge);
    }
    Object.assign(gauge.style, { fontFamily, fontVariantAlternates });
    const pairs = [...fresh].map(([k, [text, sign]]) => [k, ...[0, STEPS].map((steps) => {
      const span = document.createElement("span");
      span.style.cssText = "position: absolute;";
      span.style.fontStretch = stretched(fontStretch, steps);
      if (sign) span.dataset.ou = "";
      span.textContent = text;
      return span;
    })]);
    gauge.append(...pairs.flatMap(([, a, b]) => [a, b]));
    for (const [k, a, b] of pairs) {
      const width = a.getBoundingClientRect().width / 100;
      gains.set(k, { width, gain: b.getBoundingClientRect().width / 100 - width });
    }
    gauge.replaceChildren();
  }
  return {
    gain: (text, sign = false) => gains.get(key(text, sign)).gain,
    saved: (text) => gains.get(key(text, false)).width - gains.get(key(text, true)).width,
  };
}
// Whether a word ends in ου (not οϋ).
const endsInOu = (text) => text.normalize("NFD").replace(/\u00ad|(?!\u0308)\p{M}/gu, "").endsWith("ου");
// What of a word's text is on its first line, and what on the next; null if that can't be told.
function halves(word) {
  const range = document.createRange(), chars = [];
  const walker = document.createTreeWalker(word, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) for (let i = 0; i < n.length; i++) chars.push([n, i]);
  const top = (i) => {
    range.setStart(...chars[i]);
    range.setEnd(chars[i][0], chars[i][1] + 1);
    const r = [...range.getClientRects()].at(-1);  // (the first of a line has one at the end of the line before, too)
    return r?.width ? r.top + r.height / 2 : null;
  };
  const text = chars.map(([n, i]) => n.data[i]).join("");
  let first = null;
  for (let i = 0; i < chars.length; i++) {
    if (/[\p{M}\u00ad]/u.test(text[i])) continue;
    const y = top(i);
    if (y === null) continue;
    if (first === null) first = y;
    else if (y > first + 4) return [text.slice(0, i), text.slice(i)];
  }
  return null;
}
// The lines of these blocks filled. What a line lacks is shared in one proportion among all that gives on it: its
// letters, which stand up to MOST.letters wider (hundredths of a line's usual width), and its stops, with up to so
// much (em) after each, and before a high one. That's how the scribe of Vat. gr. 1613 does it: of what his lines give, nine
// tenths are in the letters, a join giving .6 of what a gap does, and the breaks between words are nothing
// special. A word on two lines goes between the two; a paragraph's last line is as the others are on the whole.
// A stop that ends a line stands outside, as his mostly do.
// A whole word that ends in ου and ends its line has the two in one sign (data-ou), which other scribes of his time
// keep for that place. It's narrower: where the line then couldn't be filled any more, they stay two letters.
// The lines are to break where they did. But a syllable may be counted wider, as a line is broken,
// than it's then drawn (its last letter would run into the next; so in Firefox): where that moves one, the
// block is done again, made wider for its lines to be broken in, by less than any syllable needs (WIDER, em);
// and then with less asked of the first line that still breaks elsewhere (less), or in the end not at all.
const MOST = { letters: 9, stop: 0.45, high: 0.2 }, ROOM = 0.02, WIDER = 0.22, TRIES = 14;
const STEPS = MOST.letters * 4;  // (a quarter of a hundredth: the browsers keep no finer widths)
const stretched = (base, steps) => `${parseFloat(base) + steps / 4}%`;
const USUAL = 2 / MOST.letters;  // (a line by itself: as wide as text whose lines aren't filled, style.css)
function fitLines(blocks, tries = 0, less = new Map()) {
  const all = blocks.map((block) => ({ block, marks: [...block.querySelectorAll(".stop, .high, .low, .word, .w:not(.lw)")] })).filter((b) => b.marks.length);
  for (const { marks } of all) for (const m of marks) if (m.style.length) for (const p of ["--gap", "padding-left", "letter-spacing", "font-stretch"]) m.style.removeProperty(p);
  for (const { marks } of all) for (const m of marks) if ("ou" in m.dataset) delete m.dataset.ou;
  for (const { block } of all) if (block.style.marginRight) block.style.marginRight = "";
  if (tries === TRIES) return;
  const range = document.createRange(), was = new Map(), found = [], widen = [], signs = [];
  const places = ({ block, marks }) => {
    const top = block.getBoundingClientRect().top;
    return marks.map((m) => {
      const r = m.getBoundingClientRect();
      return `${Math.round(r.top - top)} ${Math.round(r.bottom - top)}`;
    });
  };
  for (const b of all) {  // (all measured, then all set: one layout)
    const { block, marks } = b;
    const box = block.getBoundingClientRect(), style = getComputedStyle(block);
    if (!box.width) continue;
    was.set(b, places(b));
    const edge = box.right - parseFloat(style.paddingRight), em = parseFloat(style.fontSize);
    const lines = [], split = [];
    b.lineOf = new Map();
    const lineAt = (r) => {
      const y = (r.top + r.bottom) / 2;
      let line = lines.at(-1);
      if (!line || Math.abs(line.y - y) >= r.height / 2) lines.push(line = { y, stops: [], words: [], right: 0, hang: 0 });
      return line;
    };
    for (const m of marks) {
      const kind = /^(stop|high|low)$/.test(m.className) ? m.className : "word";
      const rects = m.getClientRects(), r = rects[0], z = rects[rects.length - 1];  // (a break within it, too, has one: no wider than nothing)
      if (!r) continue;
      const line = lineAt(r);
      b.lineOf.set(m, lines.length - 1);
      if (kind === "high" || kind === "low") line.final = [m, r];
      if (kind === "high" || kind === "stop") line.stops.push([m, kind, r.left]);
      else if (kind === "low") continue;
      else if (z.top < r.bottom - r.height / 2) line.words.push([m, m.textContent]);
      else {
        const parts = halves(m);
        if (parts) split.push([m, parts, line, lineAt(z)]);
      }
    }
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let at = 0;
    for (let n = walker.nextNode(); n && at < lines.length; n = walker.nextNode()) {
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        while (at < lines.length && lines[at].y < r.top) at++;
        if (at < lines.length && lines[at].y <= r.bottom) lines[at].right = Math.max(lines[at].right, r.right);
      }
    }
    range.selectNodeContents(block);
    const last = [...range.getClientRects()].at(-1);
    for (const [i, line] of lines.entries()) {
      line.ends = !last || (line.y >= last.top && line.y <= last.bottom);
      line.stops = line.stops.filter(([, kind, left]) => kind === "high" || left < line.right - 0.5);  // (not a space it ends with)
      const [final, r] = line.final ?? [];
      line.final = final && !line.ends && line.right - r.right < 1 ? final : null;
      if (line.final) line.hang = r.width;
      line.room = (edge + line.hang - line.right) / em - ROOM - (less.get(block)?.get(i) ?? 0);
    }
    found.push({ block, em, lines, split });
  }
  for (const { block, em, lines, split } of found) {
    const goesOn = new Set(split.map(([, , line]) => line));
    const lastOu = new Map();
    if (tries < 3) for (const line of lines) {  // (where the lines won't come out right, without)
      const word = line.words.at(-1);
      if (word && !line.ends && !goesOn.has(line) && endsInOu(word[1])) lastOu.set(line, word);
    }
    const { gain, saved } = measureGains([...lines.flatMap(({ words }) => words.map(([, text]) => text)), ...split.flatMap(([, parts]) => parts)], [...lastOu.values()].map(([, text]) => text), block);
    const base = getComputedStyle(block).fontStretch;
    for (const line of lines) {
      const gives = () => line.words.reduce((sum, [, text, sign]) => sum + gain(text, sign), 0) + line.stops.reduce((sum, [, kind]) => sum + MOST[kind], 0);
      line.gives = gives();
      line.parts = 0;
      const word = lastOu.get(line);
      if (!word) continue;
      word[2] = true;
      const withSign = gives(), room = line.room + saved(word[1]);
      if (room <= withSign) {
        line.gives = withSign;
        line.room = room;
        signs.push(word[0]);
      } else word[2] = false;
    }
    for (const [, parts, a, b] of split) { a.parts += gain(parts[0]); b.parts += gain(parts[1]); }
    const share = (room, gives) => gives > 0.001 ? Math.max(0, Math.min(1, room / gives)) : 0;
    const full = lines.filter((line) => !line.ends);
    for (const line of full) line.share = share(line.room, line.gives + line.parts);
    const mean = full.length ? full.reduce((sum, line) => sum + line.share, 0) / full.length : USUAL;
    for (const line of lines) if (line.ends) line.share = Math.min(mean, share(line.room, line.gives + line.parts));
    // A word on two lines, first: between the two, or more where one would be left short, and no more than
    // either has room for. What's left is for the others.
    for (const line of lines) {
      line.least = line.ends || !line.parts ? 0 : (line.room - line.gives) / line.parts;
      line.most = line.parts > 0.001 ? line.room / line.parts : 1;
    }
    for (const [m, parts, a, b] of split) {
      const steps = Math.max(0, Math.floor(Math.min(1, a.most, b.most, Math.max((a.share + b.share) / 2, a.least, b.least)) * STEPS));
      a.room -= gain(parts[0]) * steps / STEPS;
      b.room -= gain(parts[1]) * steps / STEPS;
      if (steps) widen.push([m, "font-stretch", stretched(base, steps)]);
    }
    for (const line of lines) {
      const s = line.ends ? Math.min(line.share, share(line.room, line.gives)) : share(line.room, line.gives);
      const steps = Math.floor(s * STEPS);
      let rest = s * line.gives;
      for (const [m, kind] of line.stops) {
        widen.push([m, kind === "stop" ? "--gap" : "padding-left", `${(MOST[kind] * s * em).toFixed(2)}px`]);
        rest -= MOST[kind] * s;
      }
      for (const [, text, sign] of line.words) rest -= gain(text, sign) * steps / STEPS;
      for (const [m, text, sign] of line.words) {  // (what's left of a step, to the first words)
        const more = steps < STEPS && gain(text, sign) / STEPS <= rest ? 1 : 0;
        rest -= more * gain(text, sign) / STEPS;
        if (steps + more) widen.push([m, "font-stretch", stretched(base, steps + more)]);
      }
      if (line.final) widen.push([line.final, "letter-spacing", `${-line.hang}px`]);
    }
  }
  for (const [m, property, by] of widen) m.style.setProperty(property, by);
  for (const m of signs) m.dataset.ou = "";
  if (tries) for (const { block, em } of found) block.style.marginRight = `${(parseFloat(getComputedStyle(block).marginRight) - WIDER * em).toFixed(2)}px`;
  const moved = [];
  for (const [b, before] of was) {
    const now = places(b), at = now.findIndex((place, i) => place !== before[i]);
    if (at < 0) continue;
    moved.push(b.block);
    if (!tries) continue;
    const by = less.get(b.block) ?? new Map(), line = b.lineOf.get(b.marks[at]);
    less.set(b.block, by.set(line, by.has(line) ? by.get(line) * 2 : 0.25));
  }
  if (moved.length) fitLines(moved, tries + 1, less);
}
const filling = () => {
  const { font, handContinua } = document.documentElement.dataset;
  return font === "menologion" && handContinua !== "off";
};
// The text under root, of the elements fills() takes, so marked while that's the setting:
// now, as it changes, and as more is drawn.
// A block's lines are fitted as it's first laid out (which is as it's scrolled near) and as its size changes.
const fillers = [];  // (each root's observer, and what it does with what it saw)
// Changes to the page that leave its text as it is (a word put in a span of its own as it's tapped, and taken
// out again): its lines aren't fitted anew for them, which would move the letters under the finger.
function unfilled(change) {
  for (const [observer, see] of fillers) see(observer.takeRecords());
  const result = change();
  for (const [observer] of fillers) observer.takeRecords();
  return result;
}
function keepFilled(root, fills) {
  const sizes = new ResizeObserver((changes) => { if (filling()) fitLines(changes.map((c) => c.target)); });
  const refit = (blocks) => {
    for (const b of blocks) { sizes.unobserve(b); sizes.observe(b); }
  };
  const BLOCK = ".text, .para-body, .sch";
  const filled = () => [...root.querySelectorAll(BLOCK)].filter(fills);
  const fillIn = (node) => {
    const nodes = [], blocks = new Set();
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    for (const n of nodes) {
      const fill = filling() && fills(n.parentElement);
      const before = fill && /^[ \u2009]/.test(n.nodeValue) ? charBefore(n, root) : "";
      const s = fill ? breakable(n.nodeValue, before) : whole(n.nodeValue);
      if (s !== n.nodeValue) n.nodeValue = s;
      if (!fill) continue;
      const block = n.parentElement.closest(BLOCK);
      markStops(n, before);
      if (block) blocks.add(block);
    }
    refit(blocks);
    drawn.takeRecords();  // (its own changes)
  };
  const see = (changes) => {
    if (!filling()) return;
    for (const c of changes) {
      for (const n of c.addedNodes) {
        if (n.nodeType === 1) fillIn(n);
        else if (n.nodeType === 3 && n.parentNode) fillIn(n.parentNode);
      }
    }
  };
  const drawn = new MutationObserver(see);
  fillers.push([drawn, see]);
  drawn.observe(root, { childList: true, subtree: true });
  let was = null;
  const again = () => {
    if (was !== (was = `${filling()} ${carving()}`)) {
      if (!filling()) for (const b of root.querySelectorAll(BLOCK)) b.style.marginRight = "";  // (fitLines')
      fillIn(root);
    }
    else if (filling()) refit(filled());  // (other letterforms, another size)
  };
  document.fonts.addEventListener("loadingdone", () => { if (filling()) refit(filled()); });
  for (const setting of ["letterschange", "sizechange"]) document.addEventListener(setting, again);
  again();
}
// Copied, the words are whole again.
document.addEventListener("copy", (e) => {
  const text = String(window.getSelection?.() ?? "");
  if (e.defaultPrevented || whole(text) === text) return;
  e.clipboardData.setData("text/plain", whole(text));
  e.preventDefault();
});

// An element's text as printed, whatever's shown (the word card's heading, a bookmark's
// words), leaving out what's within `skip`.
function shownText(node, skip) {
  let out = "";
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!skip || !n.parentElement.closest(skip)) out += printed.get(n) ?? whole(n.nodeValue);
  }
  return out;
}

// A book's short name: the numeral letter at the end of its label with its number
// ("Ῥαψῳδία Α" -> "Α (1)"), a chapter's number ("Κεφάλαιον 5" -> "5"), else the label
// itself (or the number).
function shortLabel(label, n) {
  const m = label?.match(/\s(\p{Script=Greek}{1,2})$/u);
  if (m) return `${m[1]} (${n})`;
  return label?.match(/\s(\d+)$/)?.[1] ?? label ?? String(n);
}

// A book's full name, numbered where its label is a numeral letter ("Ῥαψῳδία Α (1)"):
// for menus, and the top bar on wider screens.
function longLabel(label, n) {
  if (!label) return String(n);
  return /\s\p{Script=Greek}{1,2}$/u.test(label) ? `${label} (${n})` : label;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// (i): Bootstrap Icons' info-circle (MIT, The Bootstrap Authors), its circle its own.
const INFO_ICON = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14m0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16"/>'
  + '<path d="m8.93 6.588-2.29.287-.082.38.45.083c.294.07.352.176.288.469l-.738 3.468c-.194.897.105 1.319.808 1.319.545 0 1.178-.252 1.465-.598l.088-.416'
  + 'c-.2.176-.492.246-.686.246-.275 0-.375-.193-.304-.533zM9 4.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0"/></svg>';

// The dictionaries a definition's lines come from (scripts/lemma_definitions.py), by their label.
const DEFINITION_SOURCES = {
  Classical: "Liddell–Scott–Jones, A Greek–English Lexicon (LSJ), in the short definitions of Perseus and Logeion",
  Biblical: "Dodson’s Greek–English lexicon for the New Testament’s words; for others, STEPBible’s brief lexicon (Tyndale House, CC BY 4.0)",
  Homeric: "Cunliffe, A Lexicon of the Homeric Dialect (1924); for a few words, Autenrieth’s Homeric Dictionary or LSJ",
};
// An (i) by a word's definitions (the references page's; not the word card's, where it'd be in the
// way each time for what's read once): those dictionaries in a little box by it, after a click or a
// tap, not as it's hovered, until one elsewhere.
const sourceInfo = (() => {
  let tip = null, shown = null, at = "";
  const where = (info) => { const r = info.getBoundingClientRect(); return `${r.left},${r.top}`; };
  function hide() {
    if (!shown) return;
    shown.removeAttribute("aria-describedby");
    shown.setAttribute("aria-expanded", "false");
    shown = null;
    try { tip.hidePopover(); } catch {}
    tip.hidden = true;
  }
  function show(info) {
    hide();
    if (!tip) {
      tip = el("div", "source-pop");
      tip.id = "source-tip";
      tip.setAttribute("role", "tooltip");
      tip.popover = "manual";
      for (const [name, source] of Object.entries(DEFINITION_SOURCES)) {
        const line = el("div");
        line.append(el("span", "source-name", capitals(tr(name))), tr(source));
        tip.append(line);
      }
      tip.append(el("div", "source-note", tr("A single definition without a label: the meaning is the same in every period where our texts use the word.")));
      document.addEventListener("pointerdown", (e) => { if (!shown?.contains(e.target)) hide(); }, true);
      document.addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== " ") hide(); }, true);
      document.addEventListener("scroll", () => { if (shown && where(shown) !== at) hide(); }, true);
      window.addEventListener("resize", hide);
    }
    shown = info;
    at = where(info);
    document.body.append(tip);
    tip.hidden = false;
    try { tip.showPopover(); } catch {}
    info.setAttribute("aria-describedby", tip.id);
    info.setAttribute("aria-expanded", "true");
    // Above the (i), its pointer at it; below, where there's no room above.
    const r = info.getBoundingClientRect(), t = tip.getBoundingClientRect();
    const middle = r.left + r.width / 2, below = r.top - t.height - 10 < 8;
    const left = Math.max(8, Math.min(middle - t.width / 2, document.documentElement.clientWidth - t.width - 8));
    tip.classList.toggle("below", below);
    tip.style.left = `${left}px`;
    tip.style.top = `${below ? r.bottom + 8 : r.top - t.height - 8}px`;
    tip.style.setProperty("--arrow", `${middle - left}px`);
  }
  return () => {
    const info = el("button", "source-info round-icon");
    info.type = "button";
    info.innerHTML = INFO_ICON;
    info.setAttribute("aria-label", tr("Where the definitions come from"));
    info.setAttribute("aria-expanded", "false");
    info.addEventListener("blur", () => { if (shown === info) hide(); });
    info.addEventListener("click", () => (shown === info ? hide() : show(info)));
    return info;
  };
})();

// Create a modal <dialog> with backdrop click-to-close and standard header/close button.
function createDialog(id) {
  const d = el("dialog");
  if (id) d.id = id;
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  return d;
}

// Two-tap destructive button confirmation: first click arms the button for timeoutMs,
// second click executes onConfirm.
function wireArmedAction(btn, { onArm, onReset, onConfirm, timeoutMs = 4000 }) {
  let armed = null;
  btn.addEventListener("click", () => {
    if (!armed) {
      btn.classList.add("armed");
      onArm();
      armed = setTimeout(() => { armed = null; btn.classList.remove("armed"); onReset(); }, timeoutMs);
      return;
    }
    clearTimeout(armed);
    armed = null;
    onConfirm();
  });
}

// Same-origin HTTP(S) URL validation for API-provided media/image paths.
function safeLocalUrl(u) {
  if (typeof u !== "string" || !u) return null;
  try {
    const parsed = new URL(u, location.href);
    return parsed.origin === location.origin && (parsed.protocol === "http:" || parsed.protocol === "https:") ? parsed.href : null;
  } catch {
    return null;
  }
}

// The reader's address for a text's book, /iliad/1, optionally at a verse or range
// (?v=40, ?v=17a-18c), and with whatever else is given ({plan, day, part}).
function readerHref(slug, book, v, extra = {}) {
  const safeSlug = typeof slug === "string" && /^[\w-]+$/.test(slug) ? slug : "";
  if (!safeSlug) return "./";
  const parsedBook = Number(book);
  const safeBook = Number.isInteger(parsedBook) && parsedBook > 0 ? String(parsedBook) : encodeURIComponent(String(book ?? 1));
  const q = new URLSearchParams({ ...(v ? { v } : {}), ...extra }).toString()
    .replace(/%2C/g, ",").replace(/%3A/g, ":");  // (as they're written: ?v=33-40,12.1-2)
  return `/${encodeURIComponent(safeSlug)}/${safeBook}${q && `?${q}`}`;
}
// What a link to the reader in the old form (read.html?text=iliad&book=1&v=…: the API's,
// for the day's readings) names: {text, book, v}, or null if invalid.
function oldReaderLink(href) {
  if (typeof href !== "string") return null;
  const q = new URLSearchParams(href.split("?")[1]);
  const text = q.get("text");
  const book = Number(q.get("book"));
  if (!text || !/^[\w-]+$/.test(text) || !Number.isInteger(book) || book < 1) return null;
  return { text, book, v: q.get("v") };
}
// A category's name ("Ὅμηρος · Homer"): in Greek alone, in a Greek interface.
const categoryName = (name) => (UI_LANG === "en" ? name : name.split(" · ")[0]);

// The references to a lemma (refs.html): every word of it in the library, by text.
// (within: part of the library only, as a reading plan names it: "category:<name>",
// "collection:<name>", a text's slug, or "<slug>:3-5")
function refsHref(lemma, within) {
  const q = new URLSearchParams({ lemma });
  if (within) q.set("in", within);
  return `refs.html?${q}`;
}

// Where reading got to in each book of the Iliad was kept as place:book<N> before the Iliad
// joined the library: now place:iliad:<N>, as every text's. Moved over once.
try {
  for (let i = localStorage.length; i--;) {
    const key = localStorage.key(i), m = key?.match(/^place:book(\d+)$/);
    if (!m) continue;
    if (localStorage.getItem(`place:iliad:${m[1]}`) == null) localStorage.setItem(`place:iliad:${m[1]}`, localStorage.getItem(key));
    localStorage.removeItem(key);
  }
} catch {}

// Safe localStorage access (storage may be unavailable or refused).
const store = {
  get(k, fallback = null) { try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

// Cascading 5-select picker for a part of the library (category -> text/collection ->
// collection member -> book/chapter range), shared by home.js (plans, Anki) and refs.js.
function createLibraryPicker(categories, {
  selectClass = "",
  allTop = null,
  formatOption = (label) => label,
  ariaLabels = null,
  onChange = null,
  onBooksChange = null,
  onMemberToggle = null,
} = {}) {
  const cats = categories.map((c) => {
    if (c.items) return c;
    const items = c.texts.map((x) => (x.collection
      ? { collection: x.collection, title: x.title ?? x.collection, members: x.texts.map((t) => ({ text: t })) }
      : { text: x }));
    return { name: c.name, items };
  }).filter((c) => c.items.length);

  const pick = (i) => {
    const s = el("select", selectClass);
    if (ariaLabels?.[i]) s.setAttribute("aria-label", ariaLabels[i]);
    return s;
  };
  const [cat, item, member, from, to] = [0, 1, 2, 3, 4].map(pick);
  const opt = (label, node, value) => new Option(formatOption(label, node), value);
  if (allTop) cat.append(opt(allTop.label, allTop, ""));
  cats.forEach((c, i) => cat.append(opt(categoryName(c.name), c, i)));

  const category = () => cats[cat.value];
  const chosenItem = () => category()?.items.find((x) => (x.collection ? `collection:${x.collection}` : x.text.slug) === item.value);
  const chosenText = () => {
    const x = chosenItem();
    if (!x) return null;
    if (x.text) return x.text;
    return x.members.find((m) => m.text.slug === member.value)?.text ?? null;
  };
  const fillItems = () => {
    const c = category();
    item.hidden = !c;
    if (c) {
      item.replaceChildren(
        opt(tr("All"), c, `category:${c.name}`),
        ...c.items.map((x) => (x.collection
          ? opt(x.title ?? x.collection, x, `collection:${x.collection}`)
          : opt(x.text.title, x, x.text.slug))),
      );
    }
  };
  const fillMembers = () => {
    const x = chosenItem();
    const hidden = !x?.collection;
    member.hidden = hidden;
    onMemberToggle?.(hidden);
    if (!hidden) {
      member.replaceChildren(opt(tr("All"), x, item.value), ...x.members.map((m) => opt(m.text.title, m, m.text.slug)));
    }
  };
  const syncBooks = () => {
    const t = chosenText();
    const hidden = !(t?.books.length > 1);
    const chapters = !hidden && t.books.every((b) => /\d$/.test(b.label ?? ""));
    onBooksChange?.({ hidden, chapters, text: t });
    return { t, hidden, chapters };
  };
  const fillBooks = () => {
    const { t, hidden, chapters } = syncBooks();
    if (hidden) return;
    for (const s of [from, to]) s.replaceChildren(...t.books.map((b) => new Option(chapters ? String(b.n) : shortLabel(b.label, b.n), b.n)));
    from.value = t.books[0].n;
    to.value = t.books.at(-1).n;
  };
  const target = () => {
    if (!category()) return null;
    const t = chosenText();
    if (!t) return member.hidden ? item.value : member.value;
    if (t.books.length < 2 || (Number(from.value) === t.books[0].n && Number(to.value) === t.books.at(-1).n)) return t.slug;
    return `${t.slug}:${from.value}-${to.value}`;
  };
  const select = (part) => {
    if (!part) return;
    const [, kind, name] = part.match(/^(category|collection):(.*)$/) ?? [];
    const [, slug, a, b] = kind ? [] : part.match(/^([\w-]+)(?::(\d+)(?:-(\d+))?)?$/) ?? [];
    const has = (x) => (kind === "collection" ? x.collection === name
      : x.text?.slug === slug || x.members?.some((m) => m.text.slug === slug));
    const k = cats.findIndex((c) => (kind === "category" ? c.name === name : c.items.some(has)));
    if (k < 0) return;
    cat.value = k;
    fillItems();
    if (kind === "category") { fillMembers(); fillBooks(); return; }
    const x = category().items.find(has);
    item.value = x.collection ? `collection:${x.collection}` : x.text.slug;
    fillMembers();
    if (x.collection && !kind) member.value = slug;
    fillBooks();
    if (a && chosenText()?.books.length > 1) {
      from.value = a;
      to.value = b ?? a;
    }
  };

  fillItems();
  fillMembers();
  fillBooks();
  const sync = () => { onMemberToggle?.(member.hidden); syncBooks(); };
  const notify = () => onChange?.(target());
  cat.addEventListener("change", () => { fillItems(); fillMembers(); fillBooks(); notify(); });
  item.addEventListener("change", () => { fillMembers(); fillBooks(); notify(); });
  member.addEventListener("change", () => { fillBooks(); notify(); });
  from.addEventListener("change", () => { if (Number(to.value) < Number(from.value)) to.value = from.value; notify(); });
  to.addEventListener("change", () => { if (Number(to.value) < Number(from.value)) from.value = to.value; notify(); });
  return { cat, item, member, from, to, inputs: [cat, item, member, from, to], target, chosenText, select, sync };
}

// The book last opened in each text, and the text last opened in each collection (a
// Testament): the library's titles go back there. Kept per browser.
const lastBook = (slug) => Number(store.get(`lastBook:${slug}`)) || null;
const lastText = (collection) => store.get(`lastText:${collection}`);
function rememberVisit(slug, book, collection) {
  store.set(`lastBook:${slug}`, book);
  if (collection) store.set(`lastText:${collection}`, slug);
}

// Bookmarks and reading plans are kept on this device, in its browser: each device has
// its own, seen by no one else (and lost with the browser's data). The calls are async,
// as they were when the server kept them, and fail (throw) where the browser won't store.
const deviceStore = {
  get(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key));
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  },
  set(key, items) {
    localStorage.setItem(key, JSON.stringify(items));  // (throws where storage is refused)
  },
};
const newId = () => `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 6)}`;

const bookmarksApi = {
  async list() {
    return deviceStore.get("bookmarks");
  },
  // A bookmark ({text, book, ref, at?, title, label, snippet, plan?}), or the one already on
  // that verse (at: the place in a prose section, "line" or "line.sentence").
  async add(mark) {
    const items = deviceStore.get("bookmarks");
    const have = items.find((b) => b.text === mark.text && b.book === mark.book && b.ref === mark.ref
      && (b.at ?? null) === (mark.at ?? null));
    if (have) return have;
    const made = { ...mark, id: newId(), created: Math.floor(Date.now() / 1000) };
    deviceStore.set("bookmarks", [made, ...items]);
    return made;
  },
  async remove(id) {
    deviceStore.set("bookmarks", deviceStore.get("bookmarks").filter((b) => b.id !== id));
  },
};

// The grammars' sections bookmarked (app.js's openGrammar), by number, Benner's from 1001, Smyth's from 10001.
const grammarMarks = {
  list: () => deviceStore.get("grammarMarks").filter(Number.isInteger).sort((a, b) => a - b),
  has: (n) => grammarMarks.list().includes(n),
  set(n, on) {  // (throws where the browser won't store)
    const others = grammarMarks.list().filter((m) => m !== n);
    deviceStore.set("grammarMarks", on ? [...others, n] : others);
  },
};

// Reading plans: a text (or a Testament) in so many days, a reading a day ({portions:
// [{label, parts: [{text, book, v, label}]}], start, days, done}). The server works out
// the days (/api/plans/preview); the plan is kept here.
const plansApi = {
  async list() {
    return deviceStore.get("plans");
  },
  // The plan with a day marked read (or not).
  async mark(id, day, done = true) {
    const plans = deviceStore.get("plans");
    const plan = plans.find((p) => p.id === id);
    if (!plan) throw new Error("no such plan");
    plan.done = done ? [...new Set([...plan.done, day])].sort((a, b) => a - b) : plan.done.filter((d) => d !== day);
    deviceStore.set("plans", plans);
    return plan;
  },
  async create(target, days, start) {
    const r = await fetch(`/api/plans/preview?${new URLSearchParams({ target, days })}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const split = await r.json();
    const plan = { id: newId(), target, title: split.title, start, days: split.portions.length,
                   created: Math.floor(Date.now() / 1000), portions: split.portions, done: [],
                   ...(split.text ? { text: split.text } : {}) };
    deviceStore.set("plans", [...deviceStore.get("plans"), plan]);
    return plan;
  },
  async remove(id) {
    deviceStore.set("plans", deviceStore.get("plans").filter((p) => p.id !== id));
  },
};

// Where reading got to in a plan ({day, part, at}: at, the time in the recording, or
// the place in the text as app.js has it, middlePlace), kept per browser: a day is opened again at it.
function planPlace(id) {
  try { return JSON.parse(store.get(`planPlace:${id}`)); } catch { return null; }
}
const setPlanPlace = (id, place) => store.set(`planPlace:${id}`, JSON.stringify(place));

// A plan's day (1…) and part of it (0…) in the reader; without a part, the part reading got
// to in that day (else its first).
function planHref(plan, day, part, extra) {
  if (part == null) {
    const at = planPlace(plan.id);
    part = at?.day === day && at.part < plan.portions[day - 1].parts.length ? at.part : 0;
  }
  const p = plan.portions[day - 1].parts[part];
  return readerHref(p.text, p.book, p.v, { plan: plan.id, day, part, ...extra });
}
// The day a date (YYYY-MM-DD, local) falls on: today, the plan's first is 1, before it 0 or less.
function isoDate(d = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
function planDayOf(plan, date = isoDate()) {
  const at = (s) => Date.UTC(...s.split("-").map((x, i) => Number(x) - (i === 1 ? 1 : 0)));
  return Math.round((at(date) - at(plan.start)) / 864e5) + 1;
}
// The date of a plan's day, as a short date ("16 Oct").
function planDate(plan, day) {
  const [y, m, d] = plan.start.split("-").map(Number);
  return new Date(y, m - 1, d + day - 1).toLocaleDateString(UI_LOCALE, { day: "numeric", month: "short" });
}
// A day of the readings (YYYY-MM-DD), as a date said after its name (which gives the
// weekday): "25th of November" ("25 Νοεμβρίου").
function longDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  if (UI_LOCALE) return date.toLocaleDateString(UI_LOCALE, { day: "numeric", month: "long" });
  const th = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
  return `${d}${th} of ${date.toLocaleDateString("en", { month: "long" })}`;
}
// Its name in the year of readings ("Wednesday of the 10th Week of Luke"), in Greek in a
// Greek interface (as the service books head the day: "Τῇ Τετάρτῃ τῆς Ιʹ Ἑβδομάδος τοῦ Λουκᾶ").
// The day's readings last fetched, kept on the device: drawn at once with the page, in the library and
// above a reading opened from it, where they're the day's asked for.
const keptReadings = {
  get() { try { return JSON.parse(store.get("readings")); } catch { return null; } },
  set(data) { if (!data.error && Array.isArray(data.readings)) store.set("readings", JSON.stringify(data)); },
};
// A promise's value, or null if it fails or is longer than so many ms coming: for what's drawn with
// the rest of a page where it's there, and mustn't hold it up.
const inTime = (promise, ms) => Promise.race([Promise.resolve(promise).catch(() => null), new Promise((r) => setTimeout(r, ms, null))]);
const lectionaryDay = (data) => (UI_LANG !== "en" && data.day_gr) || data.day;
// The first day not yet read (null: all read).
function planNext(plan) {
  const done = new Set(plan.done);
  for (let d = 1; d <= plan.days; d++) if (!done.has(d)) return d;
  return null;
}
// A day's reading, as a plan lists it: in a plan of one text (or some of its books), without
// the text's name (Γένεσις 1–3 is "1–3"; Ἰλιάς Α · Β is "Α · Β").
function planLabel(plan, day) {
  const label = plan.portions[day - 1].label;
  const text = plan.text ?? (plan.target.includes(":") ? null : plan.title);  // (plans made before "text")
  return text && label.startsWith(`${text} `) ? label.slice(text.length + 1).replaceAll(` · ${text} `, " · ") : label;
}

// A passing message, in the page's #toast: a line (a bookmark added, the end mode in words),
// or with long, a few lines held longer (the library's name, what it means).
let toastTimer = 0;
function toast(text, { long = false } = {}) {
  const box = document.getElementById("toast");
  if (!box) return;
  box.textContent = text;
  box.classList.toggle("long", long);
  box.hidden = false;
  box.classList.remove("out");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.classList.add("out");
    toastTimer = setTimeout(() => { box.hidden = true; }, 250);
  }, long ? 5000 : 1800);
}

// Usage, counted by the server (POST /api/usage, scripts/serve.py; read in
// Grafana, https://acroaterium.com/stats/): pages viewed, books opened, recordings played and downloads
// started, each with the time it happened and a random id this browser makes for itself,
// so visitors can be counted (no name or address; the server keeps no IP). Events wait in
// localStorage while offline, or while the books come from the device, and go when the
// server can be reached; each has an id of its own, so one sent twice is counted once.
// (Called as window.usage?.track: a page whose shared.js is an older copy goes on without it.)
window.usage = (() => {
  const QUEUE = "usage:queue", ID = "usage:id", MAX = 500, BATCH = 100;
  const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  let memory = [];  // (where storage is refused: this page's only)
  const load = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(QUEUE));
      return Array.isArray(parsed) ? parsed : [];
    } catch { return memory; }
  };
  const save = (q) => { memory = q; store.set(QUEUE, JSON.stringify(q)); };
  let visitor = store.get(ID);
  if (!visitor) store.set(ID, visitor = rand());
  const page = window.readerAt ? "read" : location.pathname.replace(/^\/|\.html$/g, "") || "index";  // (readerAt: read.html)

  let sending = false, timer = 0;
  async function flush() {
    clearTimeout(timer);
    if (sending || navigator.onLine === false) return;
    const batch = load().slice(0, BATCH);
    if (!batch.length) return;
    sending = true;
    try {
      const r = await fetch("/api/usage", {
        method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visitor, events: batch }),
      });
      if (!r.ok) return;
      const sent = new Set(batch.map((e) => e.id));
      const rest = load().filter((e) => !sent.has(e.id));  // (another page may have added some)
      save(rest);
      if (rest.length) timer = setTimeout(flush, 1000);
    } catch {
      // (Offline, or the server out of reach: kept for later.)
    } finally {
      sending = false;
    }
  }

  // event: "view" | "open" | "play" | "download"; data: {text, book} where it's about one.
  function track(event, data = {}) {
    const q = load();
    q.push({ id: rand(), t: Date.now(), e: event, page, app: window.nativeApp ? 1 : 0,
             lang: typeof UI_LANG === "string" ? UI_LANG : null, online: navigator.onLine !== false, ...data });
    save(q.slice(-MAX));  // (the oldest dropped, past so many unsent)
    clearTimeout(timer);
    timer = setTimeout(flush, 2000);  // (a page's first few together)
  }

  addEventListener("online", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  track("view");
  return { track, flush };
})();
