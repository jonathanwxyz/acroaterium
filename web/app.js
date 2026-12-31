// Reader: shows one book of a text and, where there is a recording, highlights the verse
// being recited. read.html, at /<slug>/<n> (the Iliad by default). Each text
// has what its data offers (data.features: the Iliad, Gaza's paraphrase, translations,
// scholia and parsing); prose (Plato) is set as paragraphs with its sections (Stephanus) marked.
//
// &v= opens the book at a verse, a line ("40", or "1.40") or a section ("17a"; "17" is its
// first), or shows a range of them alone ("40-60", "17a-18c": "18" ends after all of 18).
const PARAMS = new URLSearchParams(location.search);
let TEXT = readerAt.text;  // (moves on in place to the next text: carryOn)
let BOOK = readerAt.book;  // (moves on in place to the next chapter: carryOn)
let V_FROM, V_TO;  // ?v=: a verse, or the ends of a range (moves on in place: a reading plan's next part)
// &at=: carried on from the chapter before, playing (the chapters of a book of the Bible
// share one recording): start there, and play.
const CARRY_AT = Number(PARAMS.get("at")) || null;
let RANGE = null;  // {from, to}: the refs of the first and last verse shown, when showing a range
// A selection of verses in pieces, maybe across chapters (a reading of the lectionary):
// "20-21,40-52", "33-40,12.1-2", "2-5.7". Each end is a verse or chapter.verse; a verse
// alone is in the chapter last named (at first, the book's). A verse numbered from
// another chapter keeps its own ref ("24.31:8", Rahlfs's Proverbs: with a chapter before it,
// as "2:4" alone is chapter 2, verse 4, like "2.4"); "start" and "end" are
// a chapter's first and last (a reading plan's: "3.start-5.end"). Bible texts only.
let SELECTION = null;
function setSpec(spec) {
  [V_FROM, V_TO] = spec.split(/[-–]/).map((s) => s.trim());
  SELECTION = selectionOf(spec);
}
function selectionOf(spec) {
  if (!/[,;:]|[-–]\s*\d+\.\d|\.(start|end)\b/.test(spec)) return null;
  let ch = BOOK;
  const end = (s) => {
    const cv = s.trim().match(/^(\d+):(\d+[a-z]?)$/);  // chapter:verse, as chapter.verse
    if (cv) s = `${cv[1]}.${cv[2]}`;
    const m = s.trim().match(/^(?:(\d+)\.)?(\d+(?::\d+)?[a-z]?|start|end)$/);
    if (!m) return null;
    if (m[1]) ch = Number(m[1]);
    return { ch, v: m[2] };
  };
  const pieces = [];
  for (const part of spec.split(/[,;]/)) {
    const [a, b, extra] = part.split(/[-–]/);
    const from = end(a), to = b == null ? from : end(b);
    if (!from || !to || extra != null || to.ch < from.ch) return null;
    pieces.push({ from, to });
  }
  return pieces;
}
setSpec(PARAMS.get("v") ?? "");
// Old links (read.html?text=iliad&book=N, or ?book=N alone) and a text's alone (/iliad) show
// the full address, /iliad/N, with whatever else they had (a plan's day, a reading's date).
if (!readerAt.full || CARRY_AT) {
  const { text, book, v, at, ...extra } = Object.fromEntries(PARAMS);
  history.replaceState(null, "", readerHref(TEXT, BOOK, v, extra) + location.hash);
}
// A credit's text, its "[name](https://…)" pieces as links
function linkCredit(p, text) {
  const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    const a = el("a", null, m[1]);
    a.href = m[2];
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    p.append(text.slice(at, m.index), a);
    at = m.index + m[0].length;
  }
  p.append(text.slice(at));
}
const apiFor = (n, text = TEXT) => `/api/text/${encodeURIComponent(text)}/${n}`;
const API = apiFor(BOOK);
let hasScholia = false;  // known once the book has loaded
const FEATURES = ["audio", "paraphrase", "psellos", "doukas", "modern", "latin", "translation", "scholia", "words"];
// Speaker icon shown beside a verse on hover: clicking the row (not a word) goes to it.
const SEEK_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">' +
  '<path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4z"/>' +
  '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
  'd="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/></svg>';
// Below the width that fits the scholia column, a button on each verse with scholia opens
// them in a popup instead.
const SCHOLIA_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">' +
  '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M4 5h16v11H10l-4 3.5V16H4z"/>' +
  '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M8 9h8M8 12.3h5"/></svg>';

const audio = window.nativeApp?.audio() ?? document.getElementById("audio");  // (native.js: in the app)
const list = document.getElementById("verses");

// Majuscule in scriptio continua (the Aa menu's Script: shared.js): the verses' text, the
// verse numbers, section marks and speakers aside. In a Byzantine minuscule the titles are in
// capitals: those read before the text, a part's name, and the menus' (the top bar's: fitTopbar).
keepCarved(list, (n) => n.parentElement.closest(".text") && !n.parentElement.closest(".num, .ref-mark, .speaker"), carve,
           ".verse.title .text, .para-heading, .part-name");
for (const id of ["title-menu", "book-menu"]) keepCarved(document.getElementById(id), () => false, carve, "a");
// In Menologion's (shared.js), prose fills its lines, and Doukas's paraphrase; so do the
// Greek σχόλια (below).
keepFilled(list, (e) => !!e.closest(".para-body") || (!carving() && list.classList.contains("prose") && !!e.closest(".text")));
const position = document.getElementById("position");
const follow = document.getElementById("follow");
const showParaphrase = document.getElementById("show-paraphrase");
const showTranslation = document.getElementById("show-translation");
const showModern = document.getElementById("show-modern");
const showLatin = document.getElementById("show-latin");
const showPsellos = document.getElementById("show-psellos");
const showDoukas = document.getElementById("show-doukas");
const showMain = document.getElementById("show-main");
const showParagraphs = document.getElementById("show-paragraphs");
const gloss = document.getElementById("gloss");
const holdOnHover = document.getElementById("hold-on-hover");
const focused = document.getElementById("focused");
// Focused mode as it is (the page's class), not as it's set: it's off where it can't be
// (prose, or no recording) whatever the checkbox says.
const focusedMode = () => document.body.classList.contains("focused");
const endMode = document.getElementById("end-mode");  // at the end of a chapter: continue, repeat, stop (its data-mode)
const card = document.getElementById("card");
const cardBody = document.getElementById("card-body");
const bookPicker = document.getElementById("book-picker");
const bookSelect = document.getElementById("book-select");
const bookMenu = document.getElementById("book-menu");

let DATA = null;   // the book as loaded
let verses = [];   // {line, text, start, speechEnd, end, el}, timed ones in recording order
let refs = [];     // {ref, div, el, entry}: every line or section start, for the position box (div: its chapter)
let prologue = null;  // {el, entry}: prose's start before its first section, typed as 0
let current = -1;  // index into verses
let playCounted = false;  // this book's recording counted as played (usage, shared.js): once, however often paused
let lastUserScroll = 0;
let passages = [];    // {from, to, el}: Murray's English passages, a paraphrase's paragraphs
let activePassages = [];
let paragraphs = [];  // {li, gap, first, last}: a paraphrase's paragraphs, and the rows each goes with

// Pause on hover: hold playback at the end of the verse whose text the pointer is on.
const entryOf = new WeakMap();  // verse <li> -> its entry in verses
let hovered = null;   // verse entry under the pointer
let heldBy = null;    // verse we paused at because it was hovered
let released = null;  // verse the reader resumed by hand while hovering: don't hold it again

// The Bible in paragraphs (the "paragraphs" toggle), where the library has them (a verse that
// begins none: scripts/library.py, paragraphed): laid out as prose, each verse a sentence of it,
// numbered in the text, and timed as one.
let LOADED = null;  // the book as it came: DATA, or what DATA lays out in paragraphs
const canParagraph = (data) => data.cite === "verse" && data.form === "verse" && data.verses.some((v) => v.line > 0 && !v.para);
function inParagraphs(data) {
  let div, opens = true;  // (a selection's piece, or another chapter's verses, open one)
  return { ...data, form: "prose", paragraphs: true, verses: data.verses.map(({ start, speechEnd, end, cut, ...v }) => {
    const para = opens || !!v.para || v.div !== div;
    div = v.div;
    opens = !!v.jump || v.line <= 0;
    return { ...v, para, ...(start != null ? { parts: [{ text: v.text, start, speechEnd, end, cut }] } : {}) };
  }) };
}
const asShown = (data) => (showParagraphs.checked && canParagraph(data) ? inParagraphs(data) : data);

function clearText() {
  verses = []; refs = []; passages = []; paragraphs = []; prologue = null;
  current = -1; focusIdx = -1; activePassages = [];
  landed = false;
  hovered = heldBy = released = null;
  if (selected) closeCard();
  list.replaceChildren();
}
function layOut(data, has) {
  // Focused mode shows whole rows: not for prose, where a sentence is what plays.
  document.body.classList.toggle("prose-text", data.form === "prose");
  if (!has.has("audio") || data.form === "prose") document.body.classList.remove("focused");
  list.classList.toggle("prose", data.form === "prose");
  if (data.form === "prose") renderProse(data, has);
  else renderVerse(data, has);
  // (the first rows, drawn at their true heights from the first frame: style.css, content-visibility)
  for (const li of [...list.children].slice(0, 30)) li.style.contentVisibility = "visible";
  markBare();
  applyScholia();
}
// The toggle changed: the same verses laid out the other way, the recording left as it is, and
// the verse at the middle of the screen kept there.
function layOutAgain() {
  if (!LOADED || !canParagraph(LOADED)) return;
  const was = focusedMode() ? null : placeAtMiddle();
  const playing = verses[current] ?? null, held = !!heldBy;
  endGlide();
  clearRange();
  clearText();
  tappedRow = null;
  DATA = asShown(LOADED);
  layOut(DATA, new Set(DATA.features ?? []));
  try {
    const key = `meta:${TEXT}`;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), form: DATA.form }));
  } catch {}
  if (DATA.form === "verse" && focused.checked && DATA.audio) document.body.classList.add("focused");
  lastUserScroll = Date.now();  // (the view stays: it isn't the recording's to move just now)
  update();
  if (held) playAudio();  // (it was only held: the pointer has left its verse for the toggle)
  showMarks();
  if (focusedMode()) return window.scrollTo(0, 0);
  document.body.classList.add("steady");  // (every row drawn, at its true height)
  const el = was ? shownFor(was.line) : playing && shownFor(playing.line);
  if (el) window.scrollBy({ top: el.getBoundingClientRect().top - (was?.top ?? innerHeight / 2), behavior: "instant" });
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("steady")));
}

function render(data) {
  // (Again for the next chapter, carried on in place: nothing of the last one kept.)
  clearText();  // (or the loading skeleton)
  scholiaCache.clear(); scholiaLoaded.clear(); wordCache.clear(); wordLoaded.clear();
  list.classList.remove("loading");
  if (V_TO && !(SELECTION && data.cite === "verse")) applyRange(data);  // (a book's lines: 3.20-3.40)
  LOADED = data;
  document.body.classList.toggle("has-paragraphs", canParagraph(data));
  DATA = data = asShown(data);
  rememberVisit(TEXT, BOOK, data.collection);
  window.usage?.track("open", { text: TEXT, book: BOOK });
  playCounted = false;
  // (What the next visit shows before the book comes: read.html and the loading below.)
  try {
    const old = JSON.parse(localStorage.getItem(`meta:${TEXT}`)) ?? {};
    localStorage.setItem(`meta:${TEXT}`, JSON.stringify({
      title: data.title, eyebrow: data.eyebrow, short: data.short, books: data.books, text: data.text,
      features: data.features ?? [], bookFeatures: { ...old.bookFeatures, [BOOK]: data.features ?? [] }, form: data.form, downloads: { ...old.downloads, [BOOK]: data.download ?? null },
      collectionTexts: data.collectionTexts ?? null,  // (the title's menu, its chevron drawn at once)
      paragraphs: canParagraph(LOADED),
      paraView: hasParagraphs(data),  // (the paraphrase's toggle with its menu, likewise)
      bar: old.bar,  // (as last fitted: keepBar)
      usualFeatures: old.usualFeatures, featuresAsked: old.featuresAsked,  // (keepFeatures)
    }));
  } catch {}
  document.body.classList.remove("features-unknown");
  const has = new Set(data.features ?? []);
  for (const f of FEATURES) document.body.classList.toggle(`no-${f}`, !has.has(f));
  document.body.classList.toggle("has-para-view", hasParagraphs(data));
  // (the menu of views goes with whichever toggle shows the passages)
  passagesBox().closest(".split-toggle").prepend(paraButton);
  applyPassages();
  applyMain();
  document.body.classList.toggle("named-parts", data.cite === "label");  // (the prayers: no position box)
  showTitle(data.eyebrow ?? data.title, data.title, data.short);
  fillTitles(data.collectionTexts);
  const bookLabel = data.books.find((b) => b.n === data.book)?.label;
  document.title = `${data.title}${bookLabel ? ` · ${bookLabel}` : ""} - ${tr("Acroaterium")}`;
  fillBooks(data.books);
  document.getElementById("credits").replaceChildren(...(data.credits ?? []).map((c) => {
    const p = el("p", "credit");
    linkCredit(p, c.text ?? "");
    if (c.id) p.id = c.id;
    return p;
  }));
  hasScholia = has.has("scholia");
  scholiaFirst = null;
  fillScholiaMenu(data.noteSources ?? [], !!data.collection);
  scholiaCredit.textContent = data.notesCredit ?? "";
  // (The same recording, a chapter carried on in place: left playing as it is.)
  const audioUrl = safeLocalUrl(data.audio);
  if (audioUrl && audio.src !== audioUrl) {
    audio.preload = mustAskToStream() ? "none" : "metadata";  // (its index alone can be over 1 MB)
    audio.src = audioUrl;
  }
  showDownloadButton(data, bookLabel);
  fitTopbar();  // (now, with all that's in the bar, rather than a frame after it's drawn)
  layOut(data, has);
  const first = refs.find((r) => r.ref && r.ref !== "0")?.ref;
  if (!data.audio) position.placeholder = data.cite === "section" ? tr("go to {ref}", { ref: first })
    : data.cite === "label" ? tr("go to a part") : tr("go to line");
  if (data.cite === "section") position.title = tr("Type a section (e.g. {ref}) and press Enter", { ref: first });
  if (data.cite === "label") position.title = tr("Type a part's name (e.g. {ref}), in Greek or English, and press Enter", { ref: first });
  showEndMode();  // (continue, only where there's a next)
  showChapterNav();
}

// At the foot of a chapter or book (not a range): the one before and the one after (the
// text's previous or next book, else the collection's previous or next text).
function prevPlace() {
  if (!DATA) return null;
  const i = DATA.books.findIndex((b) => b.n === BOOK);
  if (i > 0) return { text: TEXT, book: DATA.books[i - 1].n };
  const members = DATA.collectionTexts ?? [];
  const k = members.findIndex((m) => m.slug === TEXT);
  if (k > 0) return { text: members[k - 1].slug, book: members[k - 1].last ?? 1 };
  return null;
}
function placeName(p) {
  if (p.text !== TEXT) {
    const m = DATA.collectionTexts?.find((x) => x.slug === p.text);
    return p.book > 1 || m?.last > 1 ? `${m?.title ?? p.text} ${p.book}` : m?.title ?? p.text;
  }
  const b = DATA.books.find((x) => x.n === p.book);
  return `${DATA.title} ${shortLabel(b?.label, p.book)}`;
}
function showChapterNav() {
  document.querySelector(".chapter-nav")?.remove();
  if (RANGE || !DATA) return;
  const prev = prevPlace(), next = nextPlace();
  if (!prev && !next) return;
  const nav = el("nav", "chapter-nav");
  nav.setAttribute("aria-label", tr("Chapters"));
  for (const [p, cls, text] of [[prev, "prev", (n) => `‹ ${n}`], [next, "next", (n) => `${n} ›`]]) {
    if (!p) { nav.append(el("span", cls)); continue; }
    const a = el("a", cls, text(placeName(p)));
    a.href = readerHref(p.text, p.book);
    nav.append(a);
  }
  list.after(nav);
}

// The book's download (offline.js), in the top bar beside the bookmark: this book of
// the Iliad or Odyssey, the whole book a chapter of the Bible is in (they share a
// recording), or the dialogue; as the library shows it, and with the same control.
function showDownloadButton(data, bookLabel) {
  const slot = document.getElementById("download-slot");
  if (!slot || typeof downloadButton !== "function") return;
  const d = data.download;
  const name = !d ? "" : d.books > 1 ? tr("{title} (all {n} chapters)", { title: data.title, n: d.books })
    : bookLabel ? `${data.title} ${longLabel(bookLabel, data.book)}` : data.title;
  const b = d && downloadButton([[`${data.text}/${d.n}`, d.size]], name, { compact: true });
  slot.replaceChildren(...(b ? [b] : []));
  slot.hidden = !b;
  for (let i = downloadButtons.length; i--;) if (!downloadButtons[i].b.isConnected) downloadButtons.splice(i, 1);
  if (b) refreshDownloads();
}

// A range (?v=40-60): keep only its verses, and say so above them, with a way back to the
// whole book. A range that doesn't match is ignored.
function applyRange(data) {
  const prose = data.cite === "section";
  let section = null;  // prose: the section each segment falls in
  const cites = data.verses.map((v) => (v.line > 0 ? (section = v.ref ?? (prose ? section : String(v.line))) : null));
  const matches = (typed) => {
    if (prose) {
      const m = typed.toLowerCase().replace(/[\s.§]+/g, "").match(/^(\d+)([a-e]?)$/);
      return m && ((c) => c != null && (m[2] ? c === m[1] + m[2] : c.replace(/[a-e]$/, "") === m[1]));
    }
    const m = typed.match(/^(?:(\d+)[.:])?(\d+)$/);
    // (a verse takes in its additions: 18 is 18a-d too)
    return m && (!m[1] || Number(m[1]) === BOOK) && ((c) => c != null && /^\d+[a-z]*$/.test(c) && parseInt(c, 10) === Number(m[2]));
  };
  const isFrom = matches(V_FROM), isTo = matches(V_TO);
  if (!isFrom || !isTo) return;
  const from = cites.findIndex(isFrom);
  let to = cites.findLastIndex(isTo);
  if (to < 0 && !prose && Number(V_TO.split(".").at(-1)) > Number(cites.at(-1))) to = cites.length - 1;  // past the end
  if (from < 0 || to < from) return;
  const first = cites[from], last = cites[to];
  const fromStart = from === cites.findIndex((c) => c != null), toEnd = to === cites.findLastIndex((c) => c != null);
  // (from the book's start: with its titles, read before it)
  data.verses = data.verses.slice(fromStart ? 0 : from, to + 1);
  const [lo, hi] = [data.verses.find((v) => v.line > 0)?.line, data.verses.at(-1).line];  // (prose: by its segments)
  const inRange = (p) => (prose ? p.to >= lo && p.from <= hi : p.to >= Number(first) && p.from <= Number(last));
  data.translation = (data.translation ?? []).filter(inRange);
  data.paraphrasePassages = (data.paraphrasePassages ?? []).filter(inRange);
  if (!fromStart) delete data.paraphraseArgument;
  RANGE = { from: first, to: last };
  const verse = data.cite === "verse";  // the Bible: chapter:verse, in its chapter
  const span = first === last ? first : `${first}–${last}`;
  // Named with its text (and book): "Γένεσις 26", "Γένεσις 2:4–9", "Ἰλιάς Β 1–299", "Κρίτων 43a–47a".
  const label = data.books.find((b) => b.n === BOOK)?.label;
  const book = verse ? String(BOOK) : data.books.length > 1 ? shortLabel(label, BOOK).replace(/ \(\d+\)$/, "") : "";
  const where = fromStart && toEnd ? book : verse ? `${BOOK}:${span}` : `${book} ${span}`.trim();
  const note = el("p", "range-note");
  note.append(greekName(`${data.title} ${where}`.trim()), " · ");
  const whole = el("a", null, verse ? tr("whole chapter") : tr("whole book"));
  whole.href = readerHref(TEXT, BOOK);
  note.append(whole);
  document.getElementById("verses").before(note);
}

// A name in Greek in a line of the interface: in the Greek font (a breathing at its start
// crowds what comes before it in the interface's).
function greekName(text) {
  return el("span", "greek-name", text);
}

// A selection: its pieces' verses, from as many chapters as they reach (the chapters of a
// book share one recording), in order; the last verse of a piece is marked cut, so the
// recording goes straight on to the next piece. One that doesn't match shows the chapter.
async function select(data) {
  const chapters = new Map([[BOOK, data]]);
  for (const { from, to } of SELECTION) {
    for (let c = from.ch; c <= to.ch; c++) {
      if (!chapters.has(c)) {
        const r = await fetch(`/api/text/${encodeURIComponent(TEXT)}/${c}`);
        if (!r.ok) return data;
        chapters.set(c, await r.json());
      }
    }
  }
  // "12" is verse 12 and its additions (12a, 12b); "12a" or "31:10" just that ref.
  const at = (end) => (v) => (end.v === "start" || end.v === "end" ? true
    : /^\d+$/.test(end.v) ? v.ref?.match(/^\d+/)?.[0] === end.v && !v.ref.includes(":") : v.ref === end.v);
  const picked = [], runs = [];
  for (const { from, to } of SELECTION) {
    for (let c = from.ch; c <= to.ch; c++) {
      const all = chapters.get(c).verses, vs = all.filter((v) => v.line > 0);
      const i = c === from.ch ? vs.findIndex(at(from)) : 0;
      const j = c === to.ch ? vs.findLastIndex(at(to)) : vs.length - 1;
      if (i < 0 || j < i) return data;
      const before = picked.length ? picked.at(-1).div ?? BOOK : BOOK;
      // A chapter read from its start: with its titles (the book's, the chapter's), as read.
      if (i === 0 && (c > from.ch || from.v === "start")) {
        for (const v of all.filter((x) => x.line <= 0)) picked.push({ ...v, ...(c !== BOOK ? { div: c } : {}) });
      }
      vs.slice(i, j + 1).forEach((v, k) => picked.push({
        ...v, ...(c !== BOOK ? { div: c } : {}),
        ...(k === 0 && c !== before && !v.ref.includes(":") ? { label: `${c}:${v.ref}` } : {}),  // where another chapter begins
      }));
      picked.at(-1).jump = true;  // (the next piece is elsewhere: skipSilence goes straight to it)
      // (each run: its first and last verse, and whether it begins and ends with a chapter's)
      if (c === from.ch) runs.push([picked.length - (j - i + 1), picked.length - 1, i === 0, j === vs.length - 1]);
      else Object.assign(runs.at(-1), { 1: picked.length - 1, 3: j === vs.length - 1 });
    }
  }
  delete picked.at(-1).jump;
  data.verses = picked;
  data.translation = [];
  data.paraphrasePassages = [];
  delete data.paraphraseArgument;
  RANGE = { from: picked.find((v) => v.line > 0).ref, to: picked.at(-1).ref };
  // The note: the pieces as chapter:verse, a piece's end without its chapter where it's the same.
  const place = (v) => (v.ref.includes(":") ? v.ref : v.ref ? `${v.div ?? BOOK}:${v.ref}` : String(v.div ?? BOOK));
  // Whole chapters as their numbers: "26", "26–27".
  const shown = runs.map(([a, b, startWhole, endWhole], k) => {
    const [p, q] = [place(picked[a]), place(picked[b])];
    if (startWhole && endWhole) {
      const [c, d] = [picked[a].div ?? BOOK, picked[b].div ?? BOOK];
      return c === d ? String(c) : `${c}–${d}`;
    }
    // (a chapter named once: "4:5–11, 14–18")
    const from = k > 0 && p.split(":")[0] === place(picked[runs[k - 1][1]]).split(":")[0] && p.includes(":") ? p.split(":")[1] : p;
    return a === b ? from : `${from}–${p.split(":")[0] === q.split(":")[0] ? q.split(":")[1] : q}`;
  }).join(", ");
  const note = el("p", "range-note");
  note.append(greekName(`${data.title} ${shown}`), " · ");
  const whole = el("a", null, tr("whole chapter"));
  whole.href = readerHref(TEXT, BOOK);
  note.append(whole);
  document.getElementById("verses").before(note);
  return data;
}

function renderVerse(data, has) {
  const frag = document.createDocumentFragment();
  for (const v of data.verses) {
    const li = document.createElement("li");
    li.className = "verse" + (v.line <= 0 ? " title" : "") + (v.start == null ? " untimed" : "");
    const ref = v.ref ?? String(v.line);
    const num = document.createElement("span");
    // Every verse of the Bible is numbered; lines of poetry, every fifth.
    const shown = data.cite === "verse" || (Number(ref) % 5 === 0 && Number(ref) > 0);
    num.className = "num" + (shown ? "" : " hidden");
    num.textContent = v.line > 0 ? v.label ?? ref : "";
    const text = document.createElement("span");
    text.className = "text";
    if ((v.line > 0 || v.parsed) && has.has("words")) {
      // One span per whitespace chunk; chunk indices match word_links/paraphrase_links.word_index.
      v.text.split(" ").forEach((chunk, i) => {
        if (i) text.append(" ");
        const w = document.createElement("span");
        w.className = "w";
        w.textContent = chunk;
        w.dataset.line = v.line;
        w.dataset.index = i;
        if (v.div) w.dataset.div = v.div;
        if (v.glosses) w.dataset.gloss = v.glosses[i] ?? "—";
        if (v.groups?.[i] != null) w.dataset.group = v.groups[i];
        text.append(w);
      });
    } else if (v.line <= 0) {
      titleWords(text, v.text);
    } else {
      text.textContent = v.text;
    }
    if (v.start != null) {
      const icon = document.createElement("span");
      icon.className = "seek-icon";
      icon.innerHTML = SEEK_ICON;
      li.append(icon);
    }
    li.append(num, text);
    if (v.line > 0) li.dataset.ref = ref;
    if (v.div) li.dataset.div = v.div;  // a selection's verse from another chapter
    setNoteKey(li, v.line, v.line, v.line <= 0 ? "" : data.books.length > 1 ? `${v.div ?? BOOK}.${ref}` : ref);
    if (v.scholia) li.append(scholiaButton(li, tr("line {ref}", { ref }), v.scholia));
    if (v.paraphrase) {
      const para = document.createElement("span");
      para.className = "para";
      para.lang = "grc";
      para.textContent = v.paraphrase;
      paraWords(para, "paraphrase", v.line, v.div);
      li.append(para);
    }
    if (v.psellos) {  // (the Iliad's second paraphrase, Psellos's: the first, Gaza's, is .para)
      const ps = document.createElement("span");
      ps.className = "ps";
      ps.lang = "grc";
      ps.textContent = v.psellos;
      paraWords(ps, "psellos", v.line, v.div);
      li.append(ps);
    }
    if (v.modern) {
      const mt = document.createElement("span");
      mt.className = "mt";
      mt.lang = "el";
      mt.textContent = v.modern;
      li.append(mt);
    }
    if (v.latin) {  // (the Didot Latin: words the translator supplied, _so_, in italics)
      const la = document.createElement("span");
      la.className = "la";
      la.lang = "la";
      v.latin.split(/_([^_]+)_/).forEach((part, k) => la.append(k % 2 ? el("i", "", part) : part));
      li.append(la);
    }
    if (v.english) {
      const en = document.createElement("span");
      en.className = "en";
      en.lang = "en";
      en.textContent = v.english;
      li.append(en);
    }
    const entry = { ...v, el: li };
    entryOf.set(li, entry);
    if (v.line > 0) refs.push({ ref, div: v.div ?? BOOK, el: li, entry: v.start != null ? entry : null });
    if (v.start != null) {
      li.addEventListener("click", () => seekTo(verses.indexOf(entry)));
      verses.push(entry);
    }
    frag.append(li);
  }
  list.append(frag);
  verses.sort((a, b) => a.start - b.start);

  // Each English passage goes after the last verse it translates.
  const verseEl = new Map(data.verses.map((v, i) => [v.line, list.children[i]]));
  const lastRow = (p) => verseEl.get(p.to) ?? verseEl.get(Math.max(...[...verseEl.keys()].filter((l) => l <= p.to)));
  addPassages(data, lastRow, true);
  // A paraphrase in paragraphs: each after its last line too, before the English.
  addPassages(data, lastRow, true, "paraphrase");
  addParagraphs(data, lastRow);
  addArgument(data);
}

// Where a paraphrase's words are, for their cards (lookupAt): the element holding a line's or
// passage's text, the paraphrase (as the library names it), its line or its first, the book,
// and how many of its words come before the element's (at).
function paraWords(holder, lang, seq, div, at = 0) {
  holder.dataset.words = `${div ?? BOOK}/${lang}/${seq}`;
  if (at) holder.dataset.at = at;
}
// (paraphrasePassages: the text's paraphrase, or beside one line by line the Iliad's Doukas)
const passagesLang = (data) => (data.features?.includes("doukas") ? "doukas" : "paraphrase");

// A paraphrase's summary of the book (Doukas's ὑπόθεσις), before the first line, under the
// title; shown with the paraphrase.
function addArgument(data) {
  if (!data.paraphraseArgument) return;
  const li = el("li", "para-argument");
  li.lang = "grc";
  const body = el("div", "para-body", data.paraphraseArgument);
  paraWords(body, passagesLang(data) === "doukas" ? "doukas-argument" : "argument", 0);
  li.append(el("div", "para-heading", "Ὑπόθεσις"), body);
  const title = [...list.children].findLast((x) => x.classList.contains("title"));
  title ? title.after(li) : list.prepend(li);
}

// The English in passages (Murray's Homer; a parallel text's paragraphs), each after the row
// that ends it (after(p)); verse names the lines it covers. Or, with kind "paraphrase", a
// paraphrase's paragraphs (data.paraphrasePassages), in Greek, shown with the paraphrase.
function addPassages(data, after, numbered, kind) {
  const paraphrase = kind === "paraphrase";
  for (const p of (paraphrase ? data.paraphrasePassages : data.translation) ?? []) {
    const row = after(p);
    if (!row) continue;
    const li = el("li", paraphrase ? "trans para-passage" : "trans");
    li.lang = paraphrase ? "grc" : "en";
    // (a paraphrase's in a box of its own, under its lines)
    const body = paraphrase ? li.appendChild(el("div", "para-body")) : li;
    // (the lines it covers, where several: one is plain, under it)
    if (numbered && p.from !== p.to) body.append(el("span", "lines", `${p.from}–${p.to}`));
    body.append(p.text);
    if (paraphrase) paraWords(body, passagesLang(data), p.from);
    li.addEventListener("click", () => {
      const i = verses.findIndex((v) => v.line >= p.from);
      if (i >= 0) seekTo(i);
    });
    row.after(li);
    passages.push({ ...p, el: li });
  }
}

// A paraphrase in passages finer than its paragraphs (Doukas's: a newline where a paragraph
// of his begins) can be read in its paragraphs too: with the original hidden and nothing
// else showing (.para-alone), or beside the text (.para-side, chosen on its toggle). Each
// goes after its last line, or beside its lines (placeParagraphs); a passage is a span of
// its own, lit up as its lines play.
const hasParagraphs = (data) => (data.paraphrasePassages ?? []).some((p) => p.text.includes("\n"));
function addParagraphs(data, after) {
  const ps = data.paraphrasePassages ?? [];
  if (!hasParagraphs(data)) return;
  const rows = [...list.children].filter((x) => x.classList.contains("verse") && Number(x.dataset.from) > 0);
  let li = null, body = null, from = null, to = null, done = 0;  // (done: the last line of the paragraph before)
  const close = () => {
    const row = li && after({ to });
    if (row) {
      body.prepend(el("span", "lines", from === to ? `${from}` : `${from}–${to}`), " ");
      row.after(li);
      // (its first line of its own: none where it begins and ends in the passage the last ended in)
      const first = rows.find((x) => Number(x.dataset.from) > done && Number(x.dataset.from) <= to) ?? null;
      const gap = first && el("li", "para-gap");
      if (gap) { gap.setAttribute("aria-hidden", "true"); first.before(gap); }
      paragraphs.push({ li, gap, first, last: row });
      done = to;
    }
    li = null;
  };
  for (const p of ps) {
    let opens = !li, at = 0;
    p.text.split("\n").forEach((part, k) => {
      part = part.trim();
      opens ||= k > 0;
      if (!part) return;
      if (opens) {
        close();
        li = el("li", "para-paragraph");
        li.lang = "grc";
        body = li.appendChild(el("div", "para-body"));
        from = p.from;
        opens = false;
      } else body.append(" ");
      const sent = body.appendChild(el("span", "para-sent", part));
      paraWords(sent, passagesLang(data), p.from, null, at);
      at += part.split(/\s+/).length;
      sent.addEventListener("click", () => {
        const i = verses.findIndex((v) => v.line >= p.from);
        if (i >= 0) seekTo(i);
      });
      passages.push({ ...p, el: sent });
      to = p.to;
    });
  }
  close();
  placeParagraphs();
}

// Beside the text (.para-beside), a paragraph floats at the right of its lines, so it comes
// before the first of them, with a gap before it that clears the last one's; otherwise it
// comes after its last line.
function placeParagraphs() {
  const beside = document.body.classList.contains("para-beside");
  let at = null;  // the paragraph before
  for (const p of paragraphs) {
    if (!beside) { if (p.last.nextElementSibling !== p.li) p.last.after(p.li); }
    else if (p.gap) { if (p.gap.nextElementSibling !== p.li) p.gap.after(p.li); }
    else if (at && at.li.nextElementSibling !== p.li) at.li.after(p.li);
    at = p;
  }
}

// Lines with nothing to show but the original (no paraphrase or translation of their own
// showing) go with it: marked "bare", as the toggles change.
function markBare() {
  const keep = ".num, .seek-icon, .text, .sch-btn";
  for (const li of list.children) {
    if (!li.classList.contains("verse") || li.classList.contains("prose-para")) continue;
    if (Number(li.dataset.to) <= 0) continue;  // (the title: it stays, with the original hidden)
    li.classList.toggle("bare", ![...li.children].some((c) => !c.matches(keep) && getComputedStyle(c).display !== "none"));
  }
}

// A title's words (the lines read before the first), a span for each: where they're not among
// the parsed words (as the Gerontikon's are: "parsed"), their cards are looked up (/api/lookup, fetchWord). A number isn't one (Κεφάλαιον
// ΣΤʹ, Ῥαψῳδία Α).
function titleWords(node, str) {
  let last = "";
  str.split(/\s+/).filter(Boolean).forEach((chunk, i) => {
    if (i) node.append(" ");
    const [, lead, word, tail] = /^(\P{L}*)(.*?)([^\p{L}\p{M}’'᾽ʼ]*)$/u.exec(chunk);
    if (!/\p{Script=Greek}/u.test(word) || /^[ʹ\u0374]/.test(tail) || (last === "Ῥαψῳδία" && /^\p{Lu}$/u.test(word))) {
      node.append(chunk);
    } else {
      const w = el("span", "w", word);
      w.dataset.lookup = word;
      node.append(lead, w, tail);
    }
    last = word;
  });
}

// Prose: a paragraph per speech (or the editor's paragraph), speaker first. Where a
// section begins, its number stands in the margin if the paragraph opens with it, and
// in the text otherwise. Parts named rather than numbered ("cite": label, the prayers):
// each opens with its name as a heading, in English too in the English interface; a
// line kept as a line (br) starts on a new line of its paragraph.
function renderProse(data, has) {
  const labelled = data.cite === "label";
  const frag = document.createDocumentFragment();
  let li = null, text = null, num = null, lastRef = null, lastDiv, notes = 0, refsIn = [], breakNext = false;
  // The Bible in paragraphs: each one's translations under it, a span for each verse, numbered.
  const under = [["modern", "mt", "el"], ["latin", "la", "la"], ["english", "en", "en"]];
  let translated = [];  // the paragraph's verses
  const translate = () => {
    for (const [key, cls, lang] of data.paragraphs ? under : []) {
      const own = translated.filter((v) => v[key]);
      if (!own.length) continue;
      const box = el("span", cls);
      box.lang = lang;
      for (const v of own) {
        const part = el("span", "of-verse");
        if (v.ref && translated.length > 1) part.append(el("span", "ref-mark", v.label ?? v.ref), "\u00a0");
        part.append(v[key]);
        if (box.childNodes.length) box.append(v.br && !v.para ? document.createElement("br") : " ");
        box.append(part);
        passages.push({ from: v.line, to: v.line, el: part });
      }
      li.append(box);
    }
    translated = [];
  };
  // A long speech's English comes in passages: the Greek breaks where each ends (after a
  // segment, or after its word wordTo), so each passage stands under its own part.
  const breaks = new Set(), cutsIn = new Map(), cutRow = new Map();
  for (const p of data.translation ?? []) {
    if (p.wordTo == null) breaks.add(p.to);
    else cutsIn.set(p.to, [...(cutsIn.get(p.to) ?? []), p.wordTo].sort((a, b) => a - b));
  }
  const close = () => {  // the paragraph's notes key: its first to last segment
    if (!li) return;
    let label = refsIn.length > 1 ? `${refsIn[0]}–${refsIn.at(-1)}` : refsIn[0] ?? lastRef ?? "";
    if (data.paragraphs && label && data.books.length > 1) label = `${li.dataset.div ?? BOOK}.${label}`;
    translate();
    setNoteKey(li, Number(li.dataset.from), Number(li.dataset.to), label);
    if (notes) li.append(scholiaButton(li, label, notes));
  };
  const open = (v, ref) => {
    close();
    li = el("li", "verse prose-para untimed" + (v.line <= 0 ? " title" : ""));  // (lines 0, -1…: a heading read first)
    li.dataset.from = li.dataset.to = v.line;
    if (v.div) li.dataset.div = v.div;  // a selection's verses from another chapter
    li.addEventListener("click", proseMarginClick);
    num = el("span", "num");
    text = el("span", "text");
    li.append(num, text);
    frag.append(li);
    notes = 0;
    refsIn = lastRef && !(ref && ref !== lastRef) ? [lastRef] : [];
  };
  for (const v of data.verses) {
    const part = labelled && v.ref && v.ref !== lastRef;
    if (part) {
      close();
      li = text = null;
      frag.append(partHeading(v.ref, data.refLabels?.[v.ref]));
    }
    if (v.div !== lastDiv) lastRef = null;  // (another chapter's verse 1)
    lastDiv = v.div;
    const opens = v.para || !text || breakNext;
    if (!opens && v.br) text.append(document.createElement("br"));
    if (opens) open(v, v.ref);
    li.dataset.to = v.line;
    notes += v.scholia ?? 0;
    if (data.paragraphs) translated.push(v);
    if (v.ref && v.ref !== lastRef) refsIn.push(v.ref);
    if (v.speaker) text.append(el("span", "speaker", v.speaker), " ");
    let seg = el("span", "seg");
    if (v.mark) seg.append(el("span", "ref-mark edition-mark", v.mark), " ");  // (an edition's column: Migne's)
    let sectionRef = null;
    if (v.ref && v.ref !== lastRef) {
      if (labelled) {}  // (its heading names it)
      else if (opens) num.textContent = v.label ?? v.ref;
      else seg.append(el("span", "ref-mark", v.label ?? v.ref), data.paragraphs ? "\u00a0" : " ");  // (a verse's number: not left at a line's end)
      sectionRef = { ref: v.ref, div: v.div ?? BOOK, el: opens && !data.paragraphs ? text.parentNode : seg, entry: null };
      refs.push(sectionRef);
      lastRef = v.ref;
    } else if (!v.ref && !lastRef && v.line > 0 && !prologue && !labelled && !data.paragraphs) {
      sectionRef = prologue = { el: li, entry: null };
    }
    // (for a bookmark: the segment's line, and its section, "0" before the first: the prologue)
    const tagSeg = (s) => {
      Object.assign(s.dataset, { line: v.line, ref: data.paragraphs ? v.ref ?? "" : lastRef ?? "0" });
      if (!data.paragraphs) return;
      // (a verse's notes are its own, for the panel to follow the recording)
      setNoteKey(s, v.line, v.line, !v.ref ? "" : data.books.length > 1 ? `${v.div ?? BOOK}.${v.ref}` : v.ref);
      if (v.scholia) s.dataset.scholia = v.scholia;
    };
    tagSeg(seg);
    // A passage ending within the segment: the rest of it goes on in a paragraph of its own.
    const cuts = [...(cutsIn.get(v.line) ?? [])];
    breakNext = breaks.has(v.line);
    const cutAfter = (lastWord) => {  // the words up to lastWord are in: cut there if a passage ends by then
      const done = [];
      while (cuts.length && cuts[0] <= lastWord) done.push(cuts.shift());
      if (!done.length) return;
      for (const c of done) cutRow.set(`${v.line}:${c}`, li);
      text.append(seg, " ");
      open(v, null);
      seg = el("span", "seg");
      tagSeg(seg);
    };
    // Parsed words: a span per whitespace chunk, numbered through the segment (as the server's word_index).
    let wordIndex = 0;
    const fill = (node, str) => {
      if (v.line <= 0 && !v.parsed) return titleWords(node, str);
      if (!has.has("words")) return node.append(str);
      str.split(/\s+/).filter(Boolean).forEach((chunk, i) => {
        if (i) node.append(" ");
        const w = el("span", "w", chunk);
        w.dataset.line = v.line;
        w.dataset.index = wordIndex++;
        if (v.div) w.dataset.div = v.div;
        node.append(w);
      });
    };
    if (v.parts) {
      // With a recording: each sentence is timed, and is what lights up, follows and seeks.
      // (A cut within a sentence waits for its end.)
      let words = 0;
      v.parts.forEach((part, k) => {
        if (k && seg.childNodes.length) seg.append(" ");
        const sent = el("span", "sent");
        sent.dataset.part = k;
        if (data.paragraphs) sent.append(...seg.childNodes);  // (the verse's number: lit and tapped with it)
        fill(sent, part.text);
        const entry = { line: v.line, ref: data.paragraphs ? v.ref : lastRef, start: part.start, speechEnd: part.speechEnd, end: part.end,
                        cut: part.cut, el: sent, row: li, ...(v.div ? { div: v.div } : {}), ...(v.jump ? { jump: true } : {}),
                        ...(data.paragraphs ? { scholia: v.scholia, notes: seg } : {}) };
        entryOf.set(sent, entry);
        sent.addEventListener("click", (e) => {
          if (e.target.closest(".w")) return;
          seekTo(verses.indexOf(entry));
        });
        verses.push(entry);
        if (sectionRef && !sectionRef.entry) sectionRef.entry = entry;
        seg.append(sent);
        words += part.text.split(/\s+/).filter(Boolean).length;
        if (k < v.parts.length - 1) cutAfter(words - 1);
      });
    } else if (cuts.length) {
      const words = v.text.split(/\s+/).filter(Boolean);
      let from = 0;
      for (const c of [...cuts]) {
        fill(seg, words.slice(from, c + 1).join(" "));
        from = c + 1;
        cutAfter(c);
      }
      fill(seg, words.slice(from).join(" "));
    } else {
      fill(seg, v.text);
    }
    if (cuts.length) {  // (cut in the segment's last sentence: after it)
      for (const c of cuts) cutRow.set(`${v.line}:${c}`, li);
      breakNext = true;
    }
    if (data.paragraphs) seg.append(" ");  // (in the verse: no gap where it and the next are lit together)
    text.append(seg, data.paragraphs ? "" : " ");
  }
  close();
  list.append(frag);
  verses.sort((a, b) => a.start - b.start);
  // A parallel text's English: each passage after the paragraph it ends in.
  const paras = [...list.querySelectorAll(".prose-para")];
  addPassages(data, (p) => p.wordTo != null ? cutRow.get(`${p.to}:${p.wordTo}`)
    : paras.findLast((li) => Number(li.dataset.from) <= p.to && p.to <= Number(li.dataset.to)), false);
}

// Prose with a recording: a tap in the paragraph's margin (beside the text, not on it, where
// every word opens its card) goes to the sentence on that line; where a line holds more
// than one, the one the line starts with.
function proseMarginClick(e) {
  if (e.target.closest(".text, .sch-btn")) return;
  let best = null, bestDist = Infinity;
  for (const sent of this.querySelectorAll(".sent")) {
    for (const r of sent.getClientRects()) {
      const dist = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0;
      if (dist < bestDist || (dist === bestDist && best && r.left < best.left)) {
        bestDist = dist;
        best = { sent, left: r.left };
      }
    }
  }
  const entry = best && entryOf.get(best.sent);
  if (!entry) return;
  noteTap(this, e.clientY);
  seekTo(verses.indexOf(entry));
}

// Each row knows which segments its notes are on (for the scholia panel and popup).
// A timed entry's row: the verse itself, or for prose the paragraph its sentence is in.
const rowOf = (entry) => entry.row ?? entry.el;
// What its notes are on: its row, or in the Bible's paragraphs the verse itself.
const notesOf = (entry) => entry.notes ?? rowOf(entry);

function setNoteKey(li, from, to, label) {
  Object.assign(li.dataset, { from, to, label });
}
function noteKey(li) {
  return li && { from: Number(li.dataset.from), to: Number(li.dataset.to), label: li.dataset.label, li };
}
function scholiaButton(li, what, count) {
  const b = el("button", "sch-btn");
  b.innerHTML = SCHOLIA_ICON;
  b.title = tr("Notes on {what} ({n})", { what, n: count });
  b.setAttribute("aria-label", b.title);
  b.addEventListener("click", (e) => { e.stopPropagation(); openScholiaPopup(noteKey(li)); });
  // Start fetching as the finger or button goes down: often there by the click.
  b.addEventListener("pointerdown", () => prefetchScholia(li));
  li.dataset.scholia = count;
  return b;
}

// Index of the verse whose span [start, end) contains t (binary search). A position a
// hair before a verse's start counts as that verse: browsers snap a seek to the nearest
// audio frame, which can land just short of the time asked for.
const SEEK_SLACK = 0.05;  // seconds
function verseAt(t) {
  let lo = 0, hi = verses.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (verses[mid].start <= t + SEEK_SLACK) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

// Focused mode shows verses[focusIdx] with its neighbours (the first verse before playback).
// Stepping one verse animates the change: lines that stay visible glide (and grow or
// shrink) from their old place to their new one, the incoming line fades in from the
// direction of travel and the outgoing one fades out the other way.
const FOCUS_MS = 450;
const FOCUS_EASE = "cubic-bezier(0.2, 0.7, 0.2, 1)";
let focusIdx = -1;

function setFocus(i) {
  if (i === focusIdx) return;
  const dir = i - focusIdx;
  const animate = document.body.classList.contains("focused") && focusIdx >= 0 && Math.abs(dir) === 1
    && typeof Element.prototype.animate === "function"
    && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const before = new Map();  // el -> {rect, font, opacity} for the lines visible before the change
  if (animate) {
    for (const k of [focusIdx - 1, focusIdx, focusIdx + 1]) {
      const el = verses[k]?.el;
      if (el) {
        const cs = getComputedStyle(el);
        before.set(el, { rect: el.getBoundingClientRect(), font: parseFloat(cs.fontSize), opacity: cs.opacity });
      }
    }
  }

  for (const k of [focusIdx - 1, focusIdx, focusIdx + 1]) verses[k]?.el.classList.remove("f-prev", "f-cur", "f-next");
  focusIdx = i;
  // (Focused mode: what follows the text, the next chapter and a reading plan's next step,
  // only once its last verse is reached.)
  document.body.classList.toggle("at-last", i >= verses.length - 1);
  verses[i - 1]?.el.classList.add("f-prev");
  verses[i]?.el.classList.add("f-cur");
  verses[i + 1]?.el.classList.add("f-next");
  // (and under it, the passage of a paraphrase in passages that covers it: Doukas's)
  list.querySelector(".f-para")?.classList.remove("f-para");
  const line = verses[i]?.line;
  passages.find((p) => p.el.classList.contains("para-passage") && line >= p.from && line <= p.to)?.el.classList.add("f-para");
  if (!animate) return;

  const now = [i - 1, i, i + 1].map((k) => verses[k]?.el).filter(Boolean);
  for (const el of now) {
    const b = before.get(el);
    if (b) {  // stays visible: invert the move and size change, then play it forward
      const r = el.getBoundingClientRect();
      const s = b.font / parseFloat(getComputedStyle(el).fontSize);
      el.animate([
        { transformOrigin: "top left", transform: `translate(${b.rect.left - r.left}px, ${b.rect.top - r.top}px) scale(${s})` },
        { transformOrigin: "top left", transform: "none" },
      ], { duration: FOCUS_MS, easing: FOCUS_EASE });
    } else {  // incoming
      el.animate([
        { opacity: 0, transform: `translateY(${dir * 28}px)` },
        { opacity: getComputedStyle(el).opacity, transform: "none" },
      ], { duration: FOCUS_MS, easing: FOCUS_EASE });
    }
  }
  for (const [el, b] of before) {
    if (now.includes(el)) continue;
    // Outgoing: it is hidden now, so animate a copy left where it was.
    const ghost = el.cloneNode(true);
    ghost.querySelector("#card")?.remove();  // (the card stays with the verse, not its ghost)
    ghost.classList.remove("current", "pausing", "held", "with-card");
    Object.assign(ghost.style, {
      position: "fixed", left: `${b.rect.left}px`, top: `${b.rect.top}px`, width: `${b.rect.width}px`,
      margin: "0", fontSize: `${b.font}px`, pointerEvents: "none", zIndex: "1",
    });
    ghost.setAttribute("aria-hidden", "true");
    document.body.append(ghost);
    ghost.animate([
      { opacity: b.opacity, transform: "none" },
      { opacity: 0, transform: `translateY(${-dir * 28}px)` },
    ], { duration: FOCUS_MS, easing: FOCUS_EASE }).onfinish = () => ghost.remove();
  }
}

// Bring a verse (or a section in prose) to the middle of the screen. Verses off screen
// count as a guessed height until drawn (content-visibility in style.css), so the rows
// passed on the way change size as they are drawn: a long jump goes at once rather than
// gliding, and either way the view settles on the verse once its neighbours are drawn.
// Moving to a place far off: rows not yet drawn stand at a guessed height (style.css,
// content-visibility), and as they're drawn the page would shift under the reader. So those about
// the place are drawn first. (Not all: with Menologion, whose lines are each filled, a book takes seconds.)
let landed = false;  // since the text was laid out: until then even a near row's height is a guess
function drawAbout(el) {
  const row = el.closest("#verses > li");
  const rows = [...list.children], at = rows.indexOf(row);
  if (at >= 0) for (const li of rows.slice(Math.max(at - 20, 0), at + 20)) li.style.contentVisibility = "visible";
}
function landing(el, move) {
  landed = true;
  drawAbout(el);
  move();
  // (and again as its lines are filled: that's done after the text is laid out, keepFilled)
  const asked = Date.now();
  const again = () => { if (lastUserScroll <= asked) move(); };
  requestAnimationFrame(() => { again(); requestAnimationFrame(again); });
}
let cancelSettle = null;  // the last centerRow's pending correction
function centerRow(el, smooth = false) {
  // (a line gone with the original: its paraphrase or translation instead, as shown)
  if ((!el.getClientRects().length || (DATA?.paragraphs && document.body.classList.contains("hide-main"))) && entryOf.has(el)) {
    const line = entryOf.get(el).line;
    el = passages.find((q) => line >= q.from && line <= q.to && q.el.getClientRects().length)?.el ?? el;
  }
  cancelSettle?.();
  cancelSettle = null;
  const far = Math.abs(el.getBoundingClientRect().top - innerHeight / 2) > innerHeight * 2;
  const glide = smooth && !far;
  const move = () => el.scrollIntoView({ block: "center", behavior: glide ? "smooth" : "instant" });
  if (!glide && (far || !landed)) landing(el, move);
  else move();
  const asked = Date.now();
  const settle = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (lastUserScroll > asked) return;  // the reader has scrolled since: leave the view to them
    const r = el.getBoundingClientRect();
    if (Math.abs(r.top + r.height / 2 - innerHeight / 2) > 40) el.scrollIntoView({ block: "center", behavior: "instant" });
  }));
  if (!glide) return settle();
  // After the glide; a glide that doesn't move (already there) never ends, so not for long.
  const done = () => { cancelSettle?.(); cancelSettle = null; settle(); };
  const timer = setTimeout(done, 1000);
  addEventListener("scrollend", done);
  cancelSettle = () => { clearTimeout(timer); removeEventListener("scrollend", done); };
}

function update() {
  const t = audio.currentTime;
  const i = verseAt(t);
  if (verses.length) {
    setFocus(Math.max(i, 0));
    showScholiaFor(noteKey(notesOf(verses[focusIdx])));
  }
  if (i !== current) {
    if (current >= 0) verses[current].el.classList.remove("current", "pausing");
    current = i;
    if (DATA) queueMarkButton();
    if (i >= 0) {
      const el = verses[i].el;
      el.classList.add("current");
      if (follow.checked && !focusedMode() && Date.now() - lastUserScroll > 4000) {
        centerRow(el, true);
      }
    }
  }
  const line = i >= 0 ? verses[i].line : null;
  const ps = passages.filter((q) => line >= q.from && line <= q.to);  // (English, paraphrase)
  for (const q of activePassages) if (!ps.includes(q)) q.el.classList.remove("active");
  for (const q of ps) q.el.classList.add("active");
  activePassages = ps;
  if (i >= 0) holdIfHovered(verses[i], t);
  // A range plays to the end of its last verse and stops there.
  // The chapter's (or the range's) end: as the end button says (atEnd). The next chapter
  // is fetched as the last verse begins, to be there when it's wanted.
  if (endMode.dataset.mode === "continue" && current >= verses.length - 1) prefetchNext();
  if (!audio.paused && verses.length && t >= verses.at(-1).end - 0.05) atEnd();
  skipSilence(i, t);
  document.body.classList.toggle("playing", isPlaying());
  showTimeline(audio.currentTime);
  // (focused mode: the selected word's verse stepped out of view)
  if (selected && focusedMode() && !selected.getClientRects().length) closeCard();
  if (i >= 0) {
    const v = verses[i];
    v.el.classList.toggle("pausing", t >= v.speechEnd);
    // (prose before its first section, as a Life's prefatory letter: the prologue)
    const r = v.ref ?? (DATA.cite === "section" ? tr("prologue") : v.line);
    showPosition((v.line <= 0 ? tr("title") : DATA.books.length > 1 ? `${v.div ?? BOOK}${DATA.cite === "verse" ? ":" : "."}${r}` : r) + (heldBy === v ? ` · ${tr("held")}` : ""));
  } else {
    showPosition(verses.length ? "—" : "");  // no recording: the box is just for jumping
  }
}

function holdIfHovered(v, t) {
  if (released && released !== v) released = null;
  if (holdOnHover.checked && !audio.paused && v === hovered && v !== released && t >= v.speechEnd) {
    audio.pause();
    heldBy = v;
    v.el.classList.add("held");
  }
}

function clearHold() {
  heldBy?.el.classList.remove("held");
  heldBy = null;
}

// A hover-hold is not a pause: logically the recording is still playing and will go on
// when the pointer moves off. Pressing pause during a hold makes it a real pause instead.
function isPlaying() {
  return !audio.paused || heldBy !== null;
}

function togglePlay() {
  if (heldBy) { clearHold(); update(); }  // stay stopped; moving off the word won't resume
  else if (audio.paused && RANGE && verses.length && audio.currentTime >= verses.at(-1).end - 0.05) seekTo(0, { play: true });
  else if (audio.paused) playAudio();
  else audio.pause();
}

// Streaming on Wi-Fi only, unless chosen otherwise (theme.js's wifiOnly): elsewhere nothing of a
// recording is fetched until it's played, and playing asks first. "Only once" lasts until
// the page is left or Wi-Fi is back. A downloaded recording is never asked about.
let streamAnyway = false;
let streamDialog = null;
function mustAskToStream() {
  if (!window.wifiOnly?.on || !window.wifiOnly.away || streamAnyway || !DATA?.audio) return false;
  const d = DATA.download;
  return !(d && downloadStatuses.get(`${DATA.text}/${d.n}`)?.state === "done");
}
function playAudio() {
  if (!mustAskToStream()) return audio.play();
  askToStream();
  return Promise.resolve();
}
function askToStream() {
  if (!streamDialog) {
    streamDialog = createDialog("stream-dialog");
    const head = el("div", "dl-head"), foot = el("div", "dl-foot");
    const close = el("button", "dl-close", "×");
    close.setAttribute("aria-label", tr("Close"));
    close.addEventListener("click", () => streamDialog.close());
    const title = el("h2", null, tr("Not on Wi-Fi"));
    title.id = "stream-title";
    streamDialog.setAttribute("aria-labelledby", title.id);
    head.append(title, close);
    const change = el("button", null, tr("Change setting"));
    change.addEventListener("click", () => { streamDialog.close(); window.openStreamSetting(); });
    const once = el("button", "plan-create", tr("Only once"));
    once.addEventListener("click", () => {
      streamAnyway = true;
      streamDialog.close();
      if (!isPlaying()) togglePlay();
    });
    foot.append(change, once);
    streamDialog.append(head, el("p"), foot);
    document.body.append(streamDialog);
  }
  const size = DATA.download?.size;
  streamDialog.querySelector("p").textContent = tr("Recordings are set to stream on Wi-Fi only. Play this one anyway?")
    + (size ? ` ${tr("(The whole recording: {size}.)", { size: formatSize(size) })}` : "");
  if (!streamDialog.open) streamDialog.showModal();
}
function stopStreaming() {
  clearHold();
  audio.pause();
  update();
}
window.wifiOnly?.onConnection(() => {
  if (!window.wifiOnly.away) streamAnyway = false;
  if (mustAskToStream()) {
    if (isPlaying()) { stopStreaming(); askToStream(); }  // (Wi-Fi lost while playing)
  } else {
    streamDialog?.close();
    if (audio.preload === "none") audio.preload = "metadata";
  }
});
document.addEventListener("wifionlychange", () => {
  streamAnyway = false;
  if (mustAskToStream() && isPlaying()) stopStreaming();
});

// The recording plays as it was read, its pauses as they are: each jump is a seek, which
// phones (iPhones above all) make heard, a moment of the old place, a stop, then the new.
// Only an exceptionally long silence (over LONG_GAP: a recording's lead-in, a long break)
// is cut short, to GAP_KEEP after the verse and LEAD_IN before the next. Speech outside the
// text (a verse marked cut: "part 1 of 3", a LibriVox notice, a repeated title) goes at
// once, if it's long enough to be one (CUT_MIN: a shorter stretch is likelier the reader's
// own wording of the verse than an announcement); after the last verse, playback stops
// there. Between the pieces of a selection (jump), it goes straight on to the next.
const LONG_GAP = 4;    // seconds: a silence longer than this is cut short…
const GAP_KEEP = 1.5;  // …to this after the verse…
const LEAD_IN = 0.6;   // …and this before the next
const CUT_MIN = 3.5;   // seconds: speech outside the text this long is an announcement
const CUT_KEEP = 0.1;  // seconds kept after a verse before an announcement…
const CUT_LEAD = 0.2;  // …and before the verse after it
function skipSilence(i, t) {
  if (audio.paused || !verses.length) return;
  const v = i >= 0 ? verses[i] : null, next = verses[i + 1];
  const quietSince = v ? v.speechEnd : 0;
  if (!next) {
    if (v?.cut && !DATA?.next && t > v.speechEnd + CUT_KEEP) atEnd();  // (a closing notice: not played)
    return;
  }
  const gap = next.start - quietSince;
  const announced = v?.jump || (v?.cut && gap >= CUT_MIN);
  if (!announced && gap <= LONG_GAP) return;  // a pause as read
  const keep = announced ? CUT_KEEP : GAP_KEEP, lead = announced ? CUT_LEAD : LEAD_IN;
  if (t > quietSince + keep && next.start - t > lead + 0.05) audio.currentTime = next.start - lead;
}

// Jumping keeps the play state by default: a paused reader stays paused on the new verse.
// (Evaluated before clearHold, so a hover-hold counts as playing.)
function seekTo(i, { play = isPlaying() } = {}) {
  if (i < 0 || i >= verses.length) return;
  clearHold();
  released = null;  // replaying a verse while hovering it should hold at its end again
  audio.currentTime = verses[i].start;
  lastUserScroll = 0;  // a deliberate jump: let the view follow again
  update();
  if (play && audio.paused) playAudio();
}

// Position box: shows the current line; type a line ("40", "1.40" or "1:40") and Enter to jump.
function showPosition(text) {
  if (document.activeElement !== position) position.value = text;
}

// A line or verse ("40"; "1.40" or "1:40": in book or chapter 1, of those shown: a selection
// may show several), or for prose a section ("172a"; "172" is its first). A verse alone is
// in the chapter playing (else the first shown); "12" is 12 or its first addition (12a).
// Past the end of a chapter: its last line.
function findLine(typed) {
  const m = typed.replace(/\s+/g, "").match(/^(?:(\d+)[.:])?(\d+)([a-z]?)$/i);
  if (!m) return null;
  const numbered = refs.filter((r) => /^\d/.test(r.ref));
  const div = m[1] ? Number(m[1]) : (current >= 0 ? verses[current].div ?? BOOK : numbered[0]?.div ?? BOOK);
  const lines = numbered.filter((r) => r.div === div);
  const line = Number(m[2]), exact = m[2] + m[3].toLowerCase();
  const found = lines.find((r) => r.ref === exact) ?? (m[3] ? null : lines.find((r) => parseInt(r.ref, 10) === line));
  if (found) return found;
  if (!m[1] && !m[3]) {  // (not in the chapter playing: the first chapter shown that has it)
    const other = numbered.find((r) => parseInt(r.ref, 10) === line);
    if (other) return other;
  }
  const last = lines.at(-1);
  return last && !m[3] && line > parseInt(last.ref, 10) ? last : null;
}
// A part's heading: its name, and in the English interface its English name beside it.
// A tap picks the part (lit as the verse playing is), for the bookmark button; again, lets
// it go.
let pickedHead = null;
function partHeading(ref, english) {
  const h = el("li", "part-head");
  h.dataset.ref = ref;
  const name = el("span", "part-label");
  name.append(el("span", "part-name", ref));
  if (english && UI_LANG === "en") name.append(el("span", "part-en", english));
  h.append(name);
  h.addEventListener("click", () => pickPart(pickedHead === h ? null : h));
  return h;
}
function pickPart(h) {
  pickedHead?.classList.remove("picked");
  pickedHead = h;
  pickedHead?.classList.add("picked");
  showMarkButton();
}

// A part, by its name in Greek or English, typed with or without accents and in part:
// the one named so, else the first whose name starts so, else the first that has it.
const plainName = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function findLabel(typed) {
  const t = plainName(typed);
  if (!t) return null;
  const names = refs.map((r) => [r, [r.ref, DATA.refLabels?.[r.ref]].filter(Boolean).map(plainName)]);
  for (const test of [(n) => n === t, (n) => n.startsWith(t), (n) => n.includes(t)]) {
    const hit = names.find(([, ns]) => ns.some(test));
    if (hit) return hit[0];
  }
  return null;
}

function findSection(typed) {
  const m = typed.toLowerCase().replace(/[\s.§]+/g, "").match(/^(\d+)([a-e]?)$/);
  if (!m) return null;
  if (Number(m[1]) === 0 && !m[2]) return prologue;
  return refs.find((r) => r.ref === m[1] + (m[2] || "a")) ?? refs.find((r) => r.ref.startsWith(m[1])) ?? null;
}

function jumpToTyped() {
  const typed = position.value.trim();
  const target = DATA?.cite === "section" ? findSection(typed) : DATA?.cite === "label" ? findLabel(typed) : findLine(typed);
  // Another chapter or book of the text, not shown here: open it there.
  const other = !target && DATA?.cite !== "section" && DATA?.cite !== "label" && typed.replace(/\s+/g, "").match(/^(\d+)[.:](\d+[a-z]?)$/i);
  if (other && DATA.books.some((b) => b.n === Number(other[1]))) {
    location.href = readerHref(TEXT, Number(other[1]), other[2]);
    return;
  }
  if (!target) {
    position.classList.add("invalid");
    position.select();
    return;
  }
  position.blur();
  if (target.entry) seekTo(verses.indexOf(target.entry), { play: false });
  centerRow(target.el, true);
  locate(target.el);
}

position.addEventListener("focus", () => { position.select(); });
position.addEventListener("input", () => position.classList.remove("invalid"));
position.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); jumpToTyped(); }
  else if (e.key === "Escape") { e.preventDefault(); position.blur(); }
});
position.addEventListener("blur", () => { position.classList.remove("invalid"); update(); });

// Smooth highlighting while playing; timeupdate alone fires only ~4 times a second.
function tick() {
  update();
  if (!audio.paused) requestAnimationFrame(tick);
}
audio.addEventListener("play", () => {
  if (mustAskToStream()) { stopStreaming(); askToStream(); return; }  // (played from outside the page: a notification)
  if (heldBy) { released = heldBy; clearHold(); }  // resumed by hand while still hovering
  if (!playCounted) { playCounted = true; window.usage?.track("play", { text: TEXT, book: BOOK }); }
  update();
  requestAnimationFrame(tick);
});
audio.addEventListener("seeked", update);
audio.addEventListener("timeupdate", update);
audio.addEventListener("pause", update);

// Companion text toggles, remembered per browser (storage may be unavailable).
function bindToggle(box, key, cls, { defaultOn = false, invert = false, onApply } = {}) {
  const saved = store.get(key);
  box.checked = defaultOn ? saved !== "0" : saved === "1";
  const apply = (changed) => {
    if (cls) document.body.classList.toggle(cls, invert ? !box.checked : box.checked);
    if (changed) store.set(key, box.checked ? "1" : "0");
    onApply?.(changed);
  };
  box.addEventListener("change", () => apply(true));
  apply(false);
}
// A paraphrase's passages (and its summary) go with its toggle: Doukas's own, where he is
// beside a paraphrase line by line (the Iliad's Gaza).
const passagesBox = () => (document.body.classList.contains("no-doukas") ? showParaphrase : showDoukas);
const applyPassages = () => document.body.classList.toggle("hide-passages", !passagesBox().checked);

bindToggle(showParaphrase, "showParaphrase", "hide-paraphrase", {
  defaultOn: true, invert: true, onApply: (changed) => { gloss.hidden = true; if (changed) applyPassages(); },
});
bindToggle(showTranslation, "showTranslation", "show-translation");
bindToggle(showModern, "showModern", "show-modern");
bindToggle(showLatin, "showLatin", "show-latin");
bindToggle(showPsellos, "showPsellos", "show-psellos");
bindToggle(showParagraphs, "bibleParagraphs", null, { onApply: (changed) => { if (changed) layOutAgain(); } });
bindToggle(showDoukas, "showDoukas", null, { onApply: (changed) => { if (changed) applyPassages(); } });

// The text itself can be hidden, but only while something else shows in its place: a
// paraphrase or translation the text has. Otherwise the toggle is off limits and shown on
// (the reader's choice kept for when it's free again), and the text shows.
// The paraphrase's view, where it has paragraphs (Doukas's): line for line under the text,
// or in its paragraphs beside it (under their lines, on a screen too narrow for two columns).
const paraButton = document.getElementById("para-view");
const paraMenu = document.getElementById("para-menu");
const paraRoom = window.matchMedia?.("(min-width: 56rem)");
let paraView = store.get("paraView") === "side" ? "side" : "lines";
function nameParaView() {
  for (const li of paraMenu.children) li.setAttribute("aria-selected", String(li.dataset.view === paraView));
  paraMenu.querySelector('[data-view="side"] button').textContent = tr(paraRoom?.matches ? "Side by side" : "In paragraphs");
}
nameParaView();
// Its menu, as the book's: over the bar, above the pill (outside the row of pills, which
// scrolls and would clip it).
function openParaMenu() {
  paraMenu.hidden = false;
  paraButton.setAttribute("aria-expanded", "true");
  const r = paraButton.getBoundingClientRect(), m = paraMenu.getBoundingClientRect();
  paraMenu.style.top = `${Math.max(8, r.top - 6 - m.height)}px`;
  paraMenu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 8 - m.width))}px`;
  paraMenu.querySelector('[aria-selected="true"] button').focus({ preventScroll: true });
}
function closeParaMenu() {
  paraMenu.hidden = true;
  paraButton.setAttribute("aria-expanded", "false");
}
paraButton.addEventListener("click", () => (paraMenu.hidden ? openParaMenu() : closeParaMenu()));
paraMenu.addEventListener("click", (e) => {
  const view = e.target.closest("li")?.dataset.view;
  if (!view) return;
  closeParaMenu();
  keepViewGliding();
  paraView = view;
  store.set("paraView", view);
  nameParaView();
  const box = passagesBox();  // (choosing a view shows it)
  if (!box.checked) { box.checked = true; box.dispatchEvent(new Event("change")); }
  applyMain();
});
paraMenu.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeParaMenu(); paraButton.focus(); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    e.stopPropagation();  // (not a step through the verses)
    const items = [...paraMenu.querySelectorAll("button")];
    items[Math.min(Math.max(items.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1), 0), items.length - 1)].focus();
  }
});
paraMenu.addEventListener("focusout", (e) => {
  if (e.relatedTarget && e.relatedTarget !== paraButton && !paraMenu.contains(e.relatedTarget)) closeParaMenu();
});
document.addEventListener("pointerdown", (e) => {
  if (!paraMenu.contains(e.target) && !paraButton.contains(e.target)) closeParaMenu();
});
window.addEventListener("resize", closeParaMenu);
document.querySelector(".controls").addEventListener("scroll", closeParaMenu, { passive: true });
paraRoom?.addEventListener?.("change", () => { nameParaView(); applyMain(); });

let mainWanted = store.get("showMain") !== "0";
function applyMain() {
  const b = document.body.classList;
  const alt = [[showParaphrase, "paraphrase"], [showPsellos, "psellos"], [showDoukas, "doukas"], [showModern, "modern"],
               [showLatin, "latin"], [showTranslation, "translation"]];
  const free = !b.contains("features-unknown") && alt.some(([box, f]) => box.checked && !b.contains(`no-${f}`));
  // (a paraphrase the only thing showing in its place: read in its paragraphs, addParagraphs)
  const shown = alt.filter(([box, f]) => box.checked && !b.contains(`no-${f}`)).map(([, f]) => f);
  const passagesOf = b.contains("no-doukas") ? "paraphrase" : "doukas";
  b.toggle("para-alone", shown.length === 1 && shown[0] === passagesOf);
  showMain.disabled = !free;
  showMain.checked = free ? mainWanted : true;
  markBare();
  b.toggle("hide-main", !showMain.checked);
  // (the paraphrase in paragraphs with the text; with nothing beside it, it has the page)
  b.toggle("para-side", paraView === "side" && b.contains("has-para-view") && shown.includes(passagesOf)
    && !(b.contains("para-alone") && b.contains("hide-main")));
  b.toggle("para-beside", b.contains("para-side") && !!paraRoom?.matches);
  placeParagraphs();
}
showMain.addEventListener("change", () => {
  mainWanted = showMain.checked;
  store.set("showMain", mainWanted ? "1" : "0");
  applyMain();
});
for (const box of [showParaphrase, showPsellos, showDoukas, showModern, showLatin, showTranslation]) box.addEventListener("change", applyMain);

// As the text, a paraphrase or a translation is shown or hidden, the view stays where it is:
// what was at the middle of the screen (a line, or what stands for it once its row is
// hidden) is put back where it was, before the change is drawn.
const COMPANIONS = [showMain, showParaphrase, showPsellos, showDoukas, showModern, showLatin, showTranslation];
document.querySelector(".controls").addEventListener("change", (e) => {
  if (COMPANIONS.includes(e.target)) keepViewGliding();
}, true);

// And where the paraphrase goes beside the text, or from there, the page moves over to its new
// layout: the lines about the screen slide from where they were, the paraphrase fades in at the
// right or out (a copy of it, as it's gone from the page), and the σχόλια's column takes its new
// width. Any other change is made at once.
const SLIDE = { duration: 240, easing: "cubic-bezier(0.2, 0, 0, 1)" };
const canSlide = () => typeof Element.prototype.animate === "function"
  && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const besideNow = () => document.body.classList.contains("para-beside");
const PARA_ROWS = ".para-passage, .para-paragraph";
let glides = [], ghosts = [];  // the animations under way, the copies fading out
let glidePending = false;
function endGlide() {
  for (const a of glides) a.cancel();
  for (const g of ghosts) g.remove();
  glides = [];
  ghosts = [];
}
// The rows on the screen or near it, as they stand: row -> its box.
function rowsNear() {
  const rows = new Map();
  for (const li of list.children) {
    const r = li.getBoundingClientRect();
    if (r.height && r.bottom > -innerHeight && r.top < 2 * innerHeight) rows.set(li, r);
  }
  return rows;
}
const inView = (r) => !!r && r.bottom > 0 && r.top < innerHeight;
function ghostOf(li, r) {
  const g = li.cloneNode(true), was = getComputedStyle(li);
  for (const k of ["fontFamily", "fontSize", "fontStyle", "lineHeight", "color", "padding", "borderLeft"]) g.style[k] = was[k];
  Object.assign(g.style, { position: "fixed", zIndex: 1, margin: 0, boxSizing: "border-box", listStyle: "none", display: "block",
    pointerEvents: "none", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  g.setAttribute("aria-hidden", "true");
  return g;
}
function keepViewGliding() {
  if (glidePending) return;  // (a view chosen on the menu turns its toggle on too: one change)
  if (focusedMode() || !canSlide()) return keepView();
  const beside = besideNow(), before = rowsNear(), width = scholiaPanel.offsetWidth, host = cardHost;
  const copies = new Map();
  for (const [li, r] of before) if (li.matches(PARA_ROWS) && inView(r)) copies.set(li, ghostOf(li, r));
  endGlide();  // (one under way: on from where it had come to)
  keepView();
  glidePending = true;
  requestAnimationFrame(() => {  // (after keepView's: the view in its place, not yet drawn)
    glidePending = false;
    if (besideNow() === beside || focusedMode()) return;
    placeCard();
    const after = rowsNear();
    const run = (el, frames, more) => { const a = el.animate(frames, { ...SLIDE, ...more }); glides.push(a); return a; };
    const shift = (li) => {
      const a = before.get(li), b = after.get(li);
      return a && b ? `translate(${a.left - b.left}px, ${a.top - b.top}px)` : null;
    };
    for (const [li, r] of after) {
      if (!inView(r) && !inView(before.get(li))) continue;
      if (li.matches(PARA_ROWS)) run(li, [{ opacity: 0, transform: besideNow() ? "translateX(2rem)" : "none" }, { opacity: 1, transform: "none" }]);
      else if (shift(li)) run(li, [{ transform: shift(li) }, { transform: "none" }]);
    }
    for (const [, g] of copies) {
      document.body.append(g);
      ghosts.push(g);
      run(g, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: beside ? "translateX(2rem)" : "none" }], { fill: "forwards" });
    }
    // (an open card goes with its line)
    if (cardHost && cardHost === host && shift(host)) run(card, [{ transform: shift(host) }, { transform: "none" }]);
    if (width && scholiaPanel.offsetWidth !== width && document.body.classList.contains("show-scholia")) {
      run(scholiaPanel, [{ width: `${width}px` }, { width: `${scholiaPanel.offsetWidth}px` }]);
    }
    const now = glides;
    Promise.all(now.map((a) => a.finished)).then(() => { if (glides === now) { endGlide(); placeCard(); } }, () => {});
  });
}
function keepView() {
  if (focusedMode()) return;
  const was = placeAtMiddle();
  if (!was) return;
  // (after every listener of the change, with every row drawn: their true heights, not the
  // estimates of rows off screen, style.css; then as before, each keeping its height)
  document.body.classList.add("steady");
  requestAnimationFrame(() => {
    const el = shownFor(was.line);
    if (el) {
      cancelSettle?.();
      window.scrollBy({ top: el.getBoundingClientRect().top - was.top, behavior: "instant" });
    }
    requestAnimationFrame(() => document.body.classList.remove("steady"));
  });
}
// The line at the middle of the screen, and the top of what shows it: {line, top}.
function placeAtMiddle() {
  const mid = innerHeight / 2;
  for (const li of list.children) {
    const r = li.getBoundingClientRect();
    if (!r.height || r.bottom < mid) continue;
    // (a paragraph beside its lines: the line there)
    if (li.classList.contains("para-paragraph") && document.body.classList.contains("para-beside")) continue;
    // (the Bible's: the verse there, or its translation)
    if (DATA?.paragraphs) {
      const own = [...li.querySelectorAll(document.body.classList.contains("hide-main") ? ".of-verse, .sent, .seg" : ".sent, .seg")]
        .find((x) => x.getClientRects().length && x.getBoundingClientRect().bottom >= mid);
      const at = own && (entryOf.get(own)?.line ?? passages.find((p) => p.el === own)?.from ?? Number(own.dataset.line));
      if (Number.isFinite(at)) return { line: at, top: own.getBoundingClientRect().top };
    }
    // (a paraphrase's paragraph: the sentence there)
    const sent = li.classList.contains("para-paragraph")
      && [...li.querySelectorAll(".para-sent")].find((x) => x.getBoundingClientRect().bottom >= mid);
    const el = sent || li;
    const line = entryOf.get(el)?.line ?? passages.find((p) => p.el === el)?.from ?? (el.dataset.ref ? Number(el.dataset.from) : null);
    if (line != null) return { line, top: el.getBoundingClientRect().top };
  }
  return null;
}
// What shows a line: its row, or (gone with the text) the passage covering it.
function shownFor(line) {
  const row = DATA?.paragraphs ? !document.body.classList.contains("hide-main") && list.querySelector(`.seg[data-line="${line}"]`)
    : [...list.children].find((li) => entryOf.get(li)?.line === line || (li.dataset.ref && Number(li.dataset.from) === line));
  if (row && row.getClientRects().length) return row;
  return passages.find((q) => line >= q.from && line <= q.to && q.el.getClientRects().length)?.el ?? null;
}
applyMain();

// Scholia panel: the ancient notes on the current verse, grouped by manuscript. Sources
// the reader has folded stay folded (remembered per browser).
const showScholia = document.getElementById("show-scholia");
const scholiaPanel = document.getElementById("scholia");
const scholiaBody = document.getElementById("scholia-body");
const scholiaCredit = document.querySelector(".sch-credit");  // (after the last note, scrolling with them: renderScholia)
keepFilled(scholiaBody, (e) => !!e.closest(".sch-src[lang=grc] .sch"));
const scholiaLine = document.getElementById("scholia-line");
let scholiaRow = null;  // the verse the panel shows: its number, clicked, brings it back into view
scholiaLine.addEventListener("click", () => {
  if (!scholiaRow?.isConnected) return;
  lastUserScroll = 0;  // (let the view follow again)
  clickedAt = Date.now();  // (the panel stays on it as the page scrolls)
  centerRow(scholiaRow, canSlide());
});
const scholiaCache = new Map();  // "from-to" -> response promise
const scholiaLoaded = new Map(); // "from-to" -> response, once it has arrived
let scholiaShown = null;         // "from-to" of the line(s) the panel shows
let scholiaFirst = null;         // the first shown since the text was opened: not chosen by the reader
// Said where there are no notes: before a passage is chosen (a title, or where the text opened), to choose one.
const noNotes = (title = false) => tr(title || scholiaShown === scholiaFirst ? "Select a passage with commentary" : "No notes here.");
let scholiaFolded = new Set();
try { scholiaFolded = new Set(JSON.parse(localStorage.getItem("scholiaFolded")) ?? []); } catch {}

let scholiaHidden = new Set();   // the authors hidden, and the groups hidden whole ("group:…")
try { scholiaHidden = new Set(JSON.parse(localStorage.getItem("scholiaHidden")) ?? []); } catch {}
// A source's name, in the interface's language, and the collection it's from ("name | collection": a catena's
// commentators), as the library has it: what's hidden is remembered by it.
const sourceName = (src) => { const [name, from = null] = src.name.split(" | "); return [tr(name), from]; };
// Its group, in the panel and its menu: a collection, or on Homer the scholia or the commentaries.
const HOMER_NOTES = { grc: "Greek scholia", en: "English commentaries" };
const sourceGroup = (src) => (HOMER.has(TEXT) ? HOMER_NOTES[src.lang] : sourceName(src)[1]) ?? null;
const isHidden = (src) => scholiaHidden.has(src.id) || scholiaHidden.has(`group:${sourceGroup(src)}`);

function fetchScholia(key) {
  const id = `${key.from}-${key.to}`;
  if (!scholiaCache.has(id)) {
    scholiaCache.set(id, fetch(`/api/notes/${encodeURIComponent(TEXT)}/${BOOK}/${id}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => { scholiaLoaded.set(id, data); return data; })
      .catch((err) => { scholiaCache.delete(id); throw err; }));
  }
  return scholiaCache.get(id);
}

// The verses a note on several is about: tapped, they're shown, marked in the text beside the
// column, or together at the top of the popup; tapped again, no longer.
let rangeShown = null;  // the label tapped
// (In the Bible's paragraphs the verses themselves, not the paragraphs they're in: marked there,
// or alone at the top of the popup. There a note on one verse has a label too.)
const rowsAt = ([from, to]) => [...list.querySelectorAll(DATA?.paragraphs ? "li.verse:not([data-div]) .seg" : "li.verse")]
  .filter((li) => Number(li.dataset.from) > 0 && Number(li.dataset.from) <= to && Number(li.dataset.to) >= from);
function noteRange(n) {
  const rows = n.at ? rowsAt(n.at) : [], one = n.from == null;
  const label = one ? rows[0]?.dataset.ref ?? "" : `${n.from}–${n.to}`;
  if (rows.length < (DATA?.paragraphs ? 1 : 2)) return el("span", "range", label);  // (within one paragraph)
  const b = el("button", "range", label);
  b.title = one ? tr("Show verse {ref}", { ref: label }) : tr("Show verses {range}", { range: label });
  b.setAttribute("aria-label", b.title);
  b.setAttribute("aria-pressed", "false");
  b.addEventListener("mousedown", (e) => e.preventDefault());  // (Space stays play/pause)
  b.addEventListener("click", () => (rangeShown === b ? clearRange() : showRange(b, rowsAt(n.at))));
  return b;
}
let lineFades = [];  // the margin's line fading, in or out
function endLine() {  // (at once: as if it had never been)
  for (const a of lineFades) a.cancel();
  lineFades = [];
  for (const li of list.querySelectorAll(".in-range")) li.classList.remove("in-range", "range-end");
}
function fadeLine(rows, frames, done) {
  lineFades = rows.map((li) => li.animate({ opacity: frames }, { ...SLIDE, fill: "forwards", pseudoElement: "::after" }));
  if (done && lineFades.length) lineFades[0].onfinish = done;
}
function clearRange() {
  if (!rangeShown) return;
  rangeShown.setAttribute("aria-pressed", "false");
  rangeShown = null;
  if (document.body.classList.contains("scholia-popup")) spreadVerse(null);
  const rows = [...list.querySelectorAll(".in-range")];
  if (!canSlide() || DATA?.paragraphs) return endLine();
  for (const a of lineFades) a.cancel();
  fadeLine(rows, [1, 0], endLine);
}
function showRange(b, rows) {
  rangeShown?.setAttribute("aria-pressed", "false");
  rangeShown = b;
  b.setAttribute("aria-pressed", "true");
  if (document.body.classList.contains("scholia-popup")) return spreadVerse(rows);
  endLine();
  for (const li of rows) li.classList.add("in-range");
  rows.at(-1).classList.add("range-end");
  if (canSlide() && !DATA?.paragraphs) fadeLine(rows, [0, 1]);
  // Its beginning out of sight: brought in (the panel staying on its verse).
  const top = rows[0].getBoundingClientRect().top;
  if (top < 70 || top > innerHeight * 0.75) {
    clickedAt = Date.now();
    centerRow(rows[0], canSlide());
  }
}

// A footnote in a note: its number, raised; tapped, the footnote over it, till a tap elsewhere or Escape.
const footPop = el("div", "foot-pop");
footPop.popover = "auto";
scholiaPanel.append(footPop);
let footMark = null;  // the mark whose footnote shows
footPop.addEventListener("toggle", (e) => {
  if (e.newState === "open") return;
  footMark?.setAttribute("aria-expanded", "false");
  footMark = null;
});
scholiaBody.addEventListener("scroll", () => footPop.hidePopover(), { passive: true });
document.addEventListener("keydown", (e) => {  // (it alone, not the panel with it)
  if (e.key !== "Escape" || !footMark) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  footPop.hidePopover();
}, true);
// A note's text, its paragraphs apart (an empty line between them in the library; one line's end only:
// where a long one is cut, to go with its translation, bitByBit).
const noteText = (text) => text.split(/(\n+)/).filter(Boolean).map((part) => (part[0] !== "\n" ? part
  : part.length > 1 ? el("span", "sch-break") : el("span", "sch-cut", " ")));
// A note (p) and its translation (q) shown bit by bit, each bit's translation under it, where both are cut into
// as many: the paragraphs they're then in. Those that aren't: whole, one under the other.
function bitByBit(p, q) {
  const bits = (whole) => {
    const out = [[]];
    out.breaks = [];
    for (const node of [...whole.childNodes]) {
      if (node.classList?.contains("sch-break") || node.classList?.contains("sch-cut")) {
        out.breaks.push(node.className === "sch-break");
        out.push([]);
      } else out.at(-1).push(node);
    }
    return out;
  };
  const a = bits(p), b = bits(q);
  if (a.length !== b.length || a.length === 1) return [p, q];
  return a.flatMap((nodes, k) => [[p, nodes], [q, b[k]]].map(([whole, own]) => {
    const bit = whole.cloneNode(false);
    if (k < a.length - 1 && !a.breaks[k] && !b.breaks[k]) bit.classList.add("goes-on");
    bit.append(...own);
    return bit;
  }));
}
function footnoteMark(number, runs, lang) {
  const b = el("button", "foot-mark", number);
  b.type = "button";
  b.lang = "en";  // (a figure, not the Greek hand's)
  b.setAttribute("aria-label", `${tr("Footnote")} ${number}`);
  b.setAttribute("aria-expanded", "false");
  let open = false;  // (the press itself closes it, before the click)
  b.addEventListener("pointerdown", () => { open = footMark === b; });
  b.addEventListener("mousedown", (e) => e.preventDefault());  // (Space stays play/pause)
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (open) { open = false; footPop.hidePopover(); return; }
    footPop.hidePopover();
    footPop.lang = lang;
    footPop.replaceChildren(...runs.map(([kind, text]) => (kind === "i" ? el("i", null, text) : text)));
    footPop.showPopover();
    footPop.scrollTop = 0;
    const at = b.getBoundingClientRect(), box = footPop.getBoundingClientRect(), gap = 8;
    const above = at.top - gap - box.height;
    footPop.style.left = `${Math.max(gap, Math.min(at.left + at.width / 2 - box.width / 2, innerWidth - gap - box.width))}px`;
    footPop.style.top = `${above >= gap ? above : Math.max(gap, Math.min(at.bottom + gap, innerHeight - gap - box.height))}px`;
    b.setAttribute("aria-expanded", "true");
    footMark = b;
  });
  return b;
}

function renderScholia(data) {
  clearTimeout(scholiaWait);
  footPop.hidePopover();
  clearRange();
  scholiaBody.replaceChildren();
  scholiaBody.scrollTop = 0;
  const sources = data.sources.filter((s) => !isHidden(s));
  if (!sources.length) scholiaBody.append(el("p", "note", data.sources.length ? tr("This passage has notes, but only by commentators you have hidden.") : noNotes()));
  let last = null;  // (a group's sources under a line naming it: a catena, on Homer the scholia or the commentaries)
  // (a translation, "X/en", goes under X's notes, each under its own; X hidden, by itself)
  const under = new Map(sources.filter((s) => s.id.endsWith("/en")).map((s) => [s.id.slice(0, -3), s]));
  for (const src of sources) {
    if (src.id.endsWith("/en") && sources.some((s) => s.id === src.id.slice(0, -3))) continue;
    const [name] = sourceName(src), group = sourceGroup(src);
    if (group && group !== last) scholiaBody.append(el("p", "sch-from", tr(group)));
    last = group;
    const box = el("details", "sch-src");
    box.open = !scholiaFolded.has(src.id);
    box.dataset.src = src.id;
    box.lang = src.lang;
    const sum = el("summary");
    sum.append(el("span", "siglum", src.siglum), name, el("span", "count", src.notes.length));
    box.append(sum);
    // (the English commentaries refer to Monro's Homeric Grammar: links to its sections)
    const linked = src.lang === "en" && !src.id.endsWith("/en") ? (runs) => withGrammarLinks(runs, src.id === "Benner") : (runs) => runs;
    const english = under.get(src.id)?.notes ?? [];
    let over = null;  // (the note a translation is of)
    for (const [n, tongue] of src.notes.flatMap((n, k) => (english[k] ? [[n, src.lang], [english[k], "en"]] : [[n, src.lang]]))) {
      const translated = tongue !== src.lang;
      const p = el("p", translated ? "sch-en" : "sch");
      if (translated) p.lang = tongue;
      let feet = 0;
      if (translated) ;  // (its verses are over the Greek)
      else if (n.from != null || (n.at && DATA?.paragraphs)) p.append(noteRange(n));
      if (n.parts) {  // a commentary note: styled runs (l = lemma, i = italic, t = text)
        // (the grammar's sections on the line, monro_lines.py: s = the section, h = its heading, q = what it says there)
        const grammar = n.parts[0]?.[0] === "s";
        if (grammar) p.classList.add("sch-grammar");
        for (const [kind, text, section] of grammar ? n.parts : linked(n.parts)) {
          if (kind === "s") p.append(grammarLink(Number(text.replace(/\D/g, "")), text, openGrammarHere), " ");
          else if (kind === "h" || kind === "q") p.append(el("span", kind === "h" ? "heading" : "quote", text));
          else if (kind === "f") p.append(footnoteMark(++feet, section, tongue));
          else p.append(section ? grammarLink(section, text) : kind === "l" ? el("span", "lemma", text) : kind === "i" ? el("i", null, text) : "", ...(section || kind === "l" || kind === "i" ? [] : noteText(text)));
        }
      } else {
        if (n.lemma) p.append(el("span", "lemma", `${n.lemma}]`), " ");
        for (const [, text, section] of linked([["t", n.text]])) p.append(...(section ? [grammarLink(section, text)] : noteText(text)));
      }
      if (translated) over.replaceWith(...bitByBit(over, p));
      else box.append(over = p);
    }
    box.addEventListener("toggle", () => {
      box.open ? scholiaFolded.delete(src.id) : scholiaFolded.add(src.id);
      try { localStorage.setItem("scholiaFolded", JSON.stringify([...scholiaFolded])); } catch {}
    });
    scholiaBody.append(box);
  }
  scholiaBody.append(scholiaCredit);
}

// Whose notes show: the panel's menu lists the authors the text has (a book of the Bible, its
// own), each with how many notes it has there, to be hidden or shown, or a whole group of them
// (a catena, Homer's scholia). Remembered by author, so one hidden in a book of the Bible is
// hidden in all of them, whichever others each has; a group hidden whole is too, with those of
// its authors that this text hasn't.
const scholiaMenu = document.getElementById("scholia-menu");
const scholiaAuthors = document.getElementById("scholia-authors");
const authorKey = (s) => sourceName(s)[0].replace(/^(St|Ἅγ)\. /, "");
function fillScholiaMenu(sources, byName = false) {
  showScholiaMenu(false);
  if (byName) {  // (the Bible's: the commentaries of their own, then a catena's)
    sources = [...sources].sort((a, b) => !!sourceGroup(a) - !!sourceGroup(b)
      || (a.id === "Catena") - (b.id === "Catena")  // (the unnamed last)
      || authorKey(a).localeCompare(authorKey(b), UI_LOCALE));
  }
  scholiaAuthors.hidden = sources.length < 2 && !sources.some(isHidden);
  const groups = new Map();  // its heading (none: null) -> its sources
  for (const s of sources) {
    const group = sourceGroup(s);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(s);
  }
  const boxes = [];  // [checkbox, the sources it's for]
  const changed = () => {
    try { localStorage.setItem("scholiaHidden", JSON.stringify([...scholiaHidden])); } catch {}
    mark();
    if (scholiaLoaded.has(scholiaShown)) renderScholia(scholiaLoaded.get(scholiaShown));
  };
  const every = (label, show) => {  // (a button for all of them at once)
    const b = el("button", null, tr(label));
    b.type = "button";
    b.addEventListener("mousedown", (e) => e.preventDefault());  // (Space stays play/pause)
    b.addEventListener("click", () => {
      for (const [group, own] of groups) {
        for (const s of own) show || group ? scholiaHidden.delete(s.id) : scholiaHidden.add(s.id);
        if (group) show ? scholiaHidden.delete(`group:${group}`) : scholiaHidden.add(`group:${group}`);
      }
      changed();
    });
    return b;
  };
  const row = (own, group, ...content) => {  // (group: the one it stands for, or its author is in)
    const whole = `group:${group}`;
    const label = el("label"), box = el("input");
    box.type = "checkbox";
    box.addEventListener("change", () => {
      const all = groups.get(group);
      if (own === all && group) {
        for (const s of all) scholiaHidden.delete(s.id);
        box.checked ? scholiaHidden.delete(whole) : scholiaHidden.add(whole);
      } else {
        // (one shown again out of a hidden group: the rest of it here stays hidden)
        if (scholiaHidden.delete(whole)) for (const s of all) scholiaHidden.add(s.id);
        box.checked ? scholiaHidden.delete(own[0].id) : scholiaHidden.add(own[0].id);
      }
      changed();
    });
    boxes.push([box, own]);
    label.append(box, ...content);
    return label;
  };
  const mark = () => {
    for (const [box, own] of boxes) {
      const shown = own.filter((s) => !isHidden(s)).length;
      box.checked = shown > 0;
      box.indeterminate = shown > 0 && shown < own.length;
    }
    scholiaAuthors.classList.toggle("some-hidden", sources.some(isHidden));
    selectAll.disabled = !sources.some(isHidden);
    clearAll.disabled = sources.every(isHidden);
  };
  const selectAll = every("Select all", true), clearAll = every("Clear", false), both = el("div", "sch-every");
  both.append(selectAll, clearAll);
  scholiaMenu.replaceChildren(both, ...[...groups].map(([group, own]) => {
    const part = el("div", group ? "sch-group" : null);
    if (group) part.append(row(own, group, el("span", "sch-group-name", tr(group))));
    for (const s of own) part.append(row([s], group, el("span", "siglum", s.siglum), el("span", null, sourceName(s)[0]),
      ...(s.count != null ? [el("span", "count", s.count.toLocaleString(UI_LOCALE))] : [])));
    return part;
  }));
  mark();
}
function showScholiaMenu(on) {
  scholiaMenu.hidden = !on;
  scholiaAuthors.setAttribute("aria-expanded", String(on));
}
scholiaAuthors.addEventListener("click", () => showScholiaMenu(scholiaMenu.hidden));
document.addEventListener("pointerdown", (e) => {
  if (!scholiaMenu.hidden && !scholiaMenu.contains(e.target) && !scholiaAuthors.contains(e.target)) showScholiaMenu(false);
}, true);
// (before the panel's own Escape; Enter ticks a box, Space being play/pause)
document.addEventListener("keydown", (e) => {
  if (scholiaMenu.hidden) return;
  if (e.key === "Escape") { e.stopImmediatePropagation(); showScholiaMenu(false); scholiaAuthors.focus(); }
  else if (e.key === "Enter" && scholiaMenu.contains(e.target)) { e.preventDefault(); e.target.click(); }
}, true);

// Without the scholia column (its toggle off, or the screen too narrow for it: the breakpoint
// matches style.css), a button on each verse opens its notes in a popup.
const scholiaPopupMode = window.matchMedia?.("(max-width: 75.99rem)");
const popupMode = () => !!scholiaPopupMode?.matches;

let notedRow = null;  // without a recording: the row the notes are on, marked in the text
let scholiaWait = 0;  // the grey lines to come, if the notes don't first
function fillScholia(node) {  // (in the notes' place; the credit stays at the foot)
  clearTimeout(scholiaWait);
  scholiaBody.replaceChildren(node, scholiaCredit);
  scholiaBody.scrollTop = 0;
}
function loadScholia(key) {
  const id = `${key.from}-${key.to}`;
  clearRange();
  scholiaShown = id;
  scholiaFirst ??= id;
  notedRow?.classList.remove("noted");
  notedRow = DATA && !DATA.audio ? key.li : null;
  notedRow?.classList.add("noted");
  scholiaLine.textContent = key.label;
  scholiaRow = key.li;
  scholiaLine.disabled = document.body.classList.contains("scholia-popup");  // (the popup has its verse at its top)
  if (!(key.to > 0)) {  // a title, read before the text
    fillScholia(el("p", "note", noNotes(true)));
    return;
  }
  // Already here: shown at once. Otherwise the column keeps the notes of the verse before for
  // the moment they usually take (grey lines at once would flicker), then grey lines until
  // they come. The popup, opening, has grey lines from the start (style.css: seen after as long).
  if (scholiaLoaded.has(id)) return renderScholia(scholiaLoaded.get(id));
  const skel = el("div", "sch-skel");
  for (let i = 0; i < 4; i++) skel.append(el("span"));
  clearTimeout(scholiaWait);
  if (document.body.classList.contains("scholia-popup") || !scholiaBody.querySelector(".sch-src, .note")) fillScholia(skel);
  else scholiaWait = setTimeout(() => fillScholia(skel), 250);
  fetchScholia(key)
    .then((data) => { if (scholiaShown === id) renderScholia(data); })
    .catch((err) => {
      if (scholiaShown === id) fillScholia(el("p", "note", tr("Could not load: {error}", { error: err.message })));
    });
}

// The panel follows the current verse (toggle mode, wider screens); without a recording,
// the line or paragraph at the reading position, or the one last clicked.
function showScholiaFor(key) {
  if (!hasScholia || !showScholia.checked || popupMode() || !key || `${key.from}-${key.to}` === scholiaShown) return;
  loadScholia(key);
  // Fetch the next verses' notes too, so the panel keeps up with the recitation.
  if (key.li) {
    let next = key.li;
    for (let n = 0; n < 2 && (next = next.nextElementSibling); ) {
      if (!next.matches(".verse, .seg")) continue;
      n++;
      if (next.dataset.scholia) prefetchScholia(next);
    }
  }
}
function prefetchScholia(li) {
  const key = noteKey(li);
  if (key && key.from) fetchScholia(key).catch(() => {});
}

function readingRow() {
  const r = list.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, innerHeight * 0.4)?.closest?.("li.verse");
  return hit && list.contains(hit) ? hit : null;
}
let clickedAt = 0;
window.addEventListener("scroll", () => {
  if (DATA && !DATA.audio && Date.now() - clickedAt > 1500) showScholiaFor(noteKey(readingRow()));
}, { passive: true });
list.addEventListener("click", (e) => {
  if (!DATA || DATA.audio || e.target.closest(".sch-btn")) return;
  const li = e.target.closest("li.verse");
  if (!li) return;
  clickedAt = Date.now();
  showScholiaFor(noteKey(li));
});

// Popup (the column not showing): pauses the recording, as reading them takes a while.
function openScholiaPopup(key) {
  if (heldBy) { clearHold(); update(); }
  else if (!audio.paused) audio.pause();
  closeCard();
  endSlides();
  endLeaving();
  document.body.classList.add("scholia-popup");
  scholiaPanel.hidden = false;
  showScholiaVerse(key.li);
  loadScholia(key);
}

// The verse (or paragraph) the popup's notes are on, above them, as the popup covers it: its
// words open their cards, as in the text.
const scholiaVerse = document.getElementById("scholia-verse");
keepCarved(scholiaVerse, (n) => !n.parentElement.closest(".at, .ref-mark, .speaker"), carve);
function versePart(row, own) {
  const text = row?.querySelector(":scope > .text");
  if (!text) return null;
  const p = el("p", own ? "own" : null);
  if (!own) p.append(el("span", "at", row.dataset.label));  // (its own is in the header)
  p.append(...verseCopy(text));
  return p;
}
let verseShown = null;  // its row
function showScholiaVerse(li) {
  verseShown = li;
  endSpread();
  const own = versePart(li, true);
  scholiaVerse.replaceChildren(...(own ? [own] : []));
  scholiaVerse.classList.remove("several");
  scholiaVerse.hidden = !own;
  scholiaVerse.scrollTop = 0;
}
// The other verses of a note's range unfold about it, or (null) fold away: it slides to its
// new place as the box grows or shrinks, its own lines never broken anew.
let spreads = [];  // the animations under way
function endSpread() {
  for (const a of spreads) a.cancel();
  spreads = [];
  scholiaVerse.classList.remove("moving");
}
// In the Bible's paragraphs: only the note's verses, or (null) the whole paragraph again.
function pickVerses(rows) {
  const box = scholiaVerse, from = box.offsetHeight;
  endSpread();
  if (selected && box.contains(selected)) closeCard(true);
  const parts = [];
  let li = null;
  for (const seg of rows ?? []) {
    const row = seg.closest("li.verse");
    if (row !== li) parts.push(el("p", "own"));  // (a paragraph's verses together)
    li = row;
    // (the first of a paragraph has its number in the margin there)
    if (!seg.querySelector(".ref-mark")) parts.at(-1).append(el("span", "ref-mark", seg.dataset.ref), "\u00a0");
    parts.at(-1).append(...verseCopy(seg), " ");
  }
  if (!rows) parts.push(versePart(verseShown, true) ?? el("p", "own"));
  box.replaceChildren(...parts);
  box.scrollTop = 0;
  if (!canSlide()) return;
  const to = box.offsetHeight;
  box.classList.add("moving");
  for (const p of parts) spreads.push(p.animate({ opacity: [0, 1] }, SLIDE));
  const grow = box.animate({ height: [`${from}px`, `${to}px`] }, SLIDE);
  spreads.push(grow);
  grow.onfinish = endSpread;
}
function spreadVerse(rows) {
  if (DATA?.paragraphs) return pickVerses(rows);
  const box = scholiaVerse, own = box.querySelector(".own");
  if (!own) return;
  const others = () => [...box.children].filter((p) => p !== own);
  const place = () => ({ height: box.offsetHeight, top: own.getBoundingClientRect().top - box.getBoundingClientRect().top });
  const from = place();  // (halfway, if turned again)
  const seen = others().length ? Number(getComputedStyle(others()[0]).opacity) : 0;
  endSpread();
  if (selected && box.contains(selected) && !own.contains(selected)) closeCard(true);
  const alone = () => {
    for (const p of others()) p.remove();
    box.classList.remove("several");
    box.scrollTop = 0;
  };
  let to, shift, rest = null;
  if (rows) {
    alone();
    const at = rows.indexOf(verseShown);
    own.before(...rows.slice(0, Math.max(at, 0)).map((row) => versePart(row)).filter(Boolean));
    own.after(...rows.slice(at + 1).map((row) => versePart(row)).filter(Boolean));
    box.classList.add("several");
    // From the first, unless the verse itself would be out of sight.
    const below = own.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
    if (below > 0) box.scrollTop = below + 8;
    to = place();
    shift = [from.top - to.top, 0];
  } else {
    if (!canSlide()) return alone();
    // Measured as it will be, then kept as it is until folded.
    const scroll = box.scrollTop, here = place().top;
    for (const p of others()) p.hidden = true;
    box.classList.remove("several");
    box.scrollTop = 0;
    to = place();
    for (const p of others()) p.hidden = false;
    box.classList.add("several");
    box.scrollTop = scroll;
    shift = [from.top - here, to.top - here];
    rest = alone;
  }
  if (!canSlide()) return;
  box.classList.add("moving");
  const run = (node, frames) => { const a = node.animate(frames, { ...SLIDE, fill: "forwards" }); spreads.push(a); return a; };
  for (const p of box.children) {
    run(p, { transform: shift.map((y) => `translateY(${y}px)`), ...(p === own ? {} : { opacity: rows ? [0, 1] : [seen, 0] }) });
  }
  run(box, { height: [`${from.height}px`, `${to.height}px`] }).onfinish = () => { rest?.(); endSpread(); };
}
function verseCopy(text) {
  const copy = text.cloneNode(true);
  const from = document.createTreeWalker(text, NodeFilter.SHOW_TEXT), to = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  while (from.nextNode() && to.nextNode()) to.currentNode.nodeValue = printed.get(from.currentNode) ?? from.currentNode.nodeValue;
  for (const w of copy.querySelectorAll(".w")) w.className = "w";  // (not lit as in the text)
  for (const s of copy.querySelectorAll(".sent")) s.removeAttribute("class");
  return copy.childNodes;
}
scholiaVerse.addEventListener("click", (e) => {
  const w = e.target.closest(".w");
  if (w) w === selected ? closeCard(true) : openCard(w);
});

let popupLeaving = null;  // the popup and its backdrop fading out
function endLeaving() {
  for (const a of popupLeaving ?? []) a.cancel();
  popupLeaving = null;
}
function closeScholia() {
  showScholiaMenu(false);
  if (selected && scholiaPanel.contains(selected)) closeCard(true);  // (a note's word's card goes with them)
  notedRow?.classList.remove("noted");
  notedRow = null;
  if (document.body.classList.contains("scholia-popup")) {
    if (popupLeaving) return;
    const done = () => {
      endLeaving();
      document.body.classList.remove("scholia-popup");
      applyScholia();
    };
    if (!canSlide()) return done();
    const opts = { duration: 150, easing: "ease-in", fill: "forwards" };
    popupLeaving = [scholiaPanel.animate({ opacity: 0, translate: "0 6px" }, opts),
      document.body.animate({ opacity: 0 }, { ...opts, pseudoElement: "::after" })];
    popupLeaving[0].onfinish = done;
  } else switchScholia(false);
}

// The column turned on or off by hand: the text slides over to its new place as the column
// slides in from the left, or out. Laid out in one go (the text's lines aren't broken again
// at every frame): only moved, from where it was. Turned again halfway, it goes on from there.
const mainBox = list.parentElement;
let scholiaSlides = [];  // the animations under way
function endSlides() {
  for (const a of scholiaSlides) a.cancel();
  scholiaSlides = [];
  scholiaPanel.classList.remove("leaving");
}
function switchScholia(on) {
  if (!on && selected && scholiaPanel.contains(selected)) closeCard(true);
  const moves = canSlide();
  const left = mainBox.getBoundingClientRect().left;
  const { opacity, transform } = getComputedStyle(scholiaPanel);
  const away = { opacity: 0, transform: "translateX(-2rem)" }, there = { opacity: 1, transform: "none" };
  const from = scholiaSlides.length ? { opacity, transform } : on ? away : there;
  keepView();
  showScholia.checked = on;
  applyScholia();
  if (!moves) return;
  if (!on) {  // (seen until it's gone)
    scholiaPanel.hidden = false;
    scholiaPanel.classList.add("leaving");
  }
  // (once an open card has been put in its new place, cardMoves: it's measured unmoved)
  queueMicrotask(() => {
    if (showScholia.checked !== on || scholiaSlides.length) return;
    const dx = left - mainBox.getBoundingClientRect().left;
    const panel = scholiaPanel.animate([from, on ? there : away], { ...SLIDE, fill: "forwards" });
    scholiaSlides = [panel];
    // (moved, the text is a layer of its own: above the column, for a card in it, as at rest)
    if (Math.abs(dx) >= 1) {
      scholiaSlides.push(mainBox.animate([{ transform: `translateX(${dx}px)`, zIndex: 3 }, { transform: "none", zIndex: 3 }], SLIDE));
    }
    panel.onfinish = () => {
      endSlides();
      if (!on) scholiaPanel.hidden = true;
    };
  });
}

function applyScholia() {
  endSlides();
  clearRange();
  const panel = hasScholia && showScholia.checked && !popupMode();
  if (panel) document.body.classList.remove("scholia-popup");
  document.body.classList.toggle("show-scholia", panel);
  scholiaPanel.hidden = !panel && !document.body.classList.contains("scholia-popup");
  try { localStorage.setItem("showScholia", showScholia.checked ? "1" : "0"); } catch {}
  if (panel) {
    scholiaShown = null;
    if (focusIdx >= 0) showScholiaFor(noteKey(notesOf(verses[focusIdx])));
    else if (DATA && !DATA.audio) showScholiaFor(noteKey(readingRow() ?? list.querySelector("li.verse")));
    if (scholiaShown == null) {  // (a recording not begun)
      scholiaLine.textContent = "";
      fillScholia(el("p", "note", noNotes(true)));
    }
  }
}
try { showScholia.checked = localStorage.getItem("showScholia") === "1"; } catch {}
showScholia.addEventListener("change", () => switchScholia(showScholia.checked));
scholiaPopupMode?.addEventListener?.("change", applyScholia);
document.getElementById("scholia-close").addEventListener("click", closeScholia);
// A tap outside the popup closes it (and does nothing else, e.g. doesn't seek); with a card
// open for one of its words, the card first (as the Suda's dialog does), a tap on the card neither.
const noteCardOpen = () => !!selected && scholiaPanel.contains(selected);
document.addEventListener("click", (e) => {
  if (!document.body.classList.contains("scholia-popup") || scholiaPanel.contains(e.target)
      || e.target.closest?.(".sch-btn, .grammar-dialog") || (noteCardOpen() && card.contains(e.target))) return;
  noteCardOpen() ? closeCard(true) : closeScholia();
  e.stopImmediatePropagation();
  e.preventDefault();
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("scholia-popup")) noteCardOpen() ? closeCard(true) : closeScholia();
});
applyScholia();
// A folded source opens with a click; its summary shouldn't keep focus (Space is play/pause).
scholiaBody.addEventListener("mousedown", (e) => { if (e.target.closest("summary")) e.preventDefault(); });

// Word glosses: hovering a Homeric word shows Gaza's equivalent. Not on touch: a tap opens
// the card, which already has it.
// Words sharing a paraphrase word (e.g. κατὰ … ἔκηα → κατέκαυσα) light up together.
function linkGroup(w, on) {
  if (w.dataset.group == null) return;
  // In focused mode only the current line lights up, not a linked word in a neighbour.
  const scope = on && focusedMode() ? list.querySelector(".f-cur") ?? list : list;
  for (const el of scope.querySelectorAll(`.w[data-group="${CSS.escape(w.dataset.group)}"]`)) {
    el.classList.toggle("linked", on);
  }
}

list.addEventListener("pointerover", (e) => {
  const w = e.target.closest(".w");
  if (!w || w.dataset.gloss == null || e.pointerType === "touch") return;
  linkGroup(w, true);
  gloss.textContent = w.dataset.gloss;
  gloss.classList.toggle("none", w.dataset.gloss === "—");
  gloss.hidden = false;
  const r = w.getBoundingClientRect(), g = gloss.getBoundingClientRect();
  const left = Math.min(Math.max(8, r.left + r.width / 2 - g.width / 2), innerWidth - g.width - 8);
  const above = r.top - g.height - 8;
  gloss.style.left = `${left + scrollX}px`;
  gloss.style.top = `${(above > 8 ? above : r.bottom + 8) + scrollY}px`;
});
list.addEventListener("pointerout", (e) => {
  const w = e.target.closest(".w");
  if (!w) return;
  linkGroup(w, false);
  if (!e.relatedTarget?.closest?.(".w")) gloss.hidden = true;
});
window.addEventListener("scroll", () => { gloss.hidden = true; }, { passive: true });

// Pictures of words, from vocabulary decks (scripts/import_anki_images.py), where the word's
// lemma has some: resting the pointer on a word shows its best, its card too (cardPicture),
// as the Aa menu's Pictures says; on a touch screen its card does. A book's pictures (/api/images) come as the first is wanted,
// from the server; offline, the pictures downloaded are found by the word's card (savedPictures).
const pictures = window.wordPictures;  // where they're shown, as chosen (theme.js)
const wordPic = document.getElementById("word-pic");
const bookPictures = new Map();  // "text/div" -> promise of /api/images
function picturesOf(w) {
  if (navigator.onLine === false) return savedPictures(w);
  const div = w.dataset.div ?? BOOK, key = `${TEXT}/${div}`;
  if (!bookPictures.has(key)) {
    bookPictures.set(key, fetch(`/api/images/${encodeURIComponent(TEXT)}/${div}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((err) => { bookPictures.delete(key); throw err; }));
  }
  // (a word without pictures of its own may have its paraphrase's: [lemma, Gaza's word])
  return bookPictures.get(key).then((data) => {
    const e = data.lines[w.dataset.line]?.[Number(w.dataset.index)];
    if (e == null) return null;
    const [i, via] = Array.isArray(e) ? e : [e, null];
    return { ...data.lemmas[i], via, sources: data.sources };
  }, (err) => (err instanceof TypeError ? savedPictures(w) : Promise.reject(err)));  // (the server out of reach)
}
// Offline, of the pictures kept on this device (local/pictures.js), if they are: by the lemmas
// on the word's card, else by its paraphrase's words, as the server finds them.
let pictureIndex = null;
const PARA_PUNCT = /^[.,;·:—–“”‘’'"()[\]⟨⟩«»]+|[.,;·:—–“”‘’'"()[\]⟨⟩«»]+$/g;
async function savedPictures(w) {
  if (w.dataset.line == null || w.dataset.paraword) return null;
  pictureIndex ??= await caches.match("/__local/pictures-index", { cacheName: "pictures" }).then((r) => r?.json()) ?? null;
  if (!pictureIndex) return null;
  const { files, lemmas, words, sources } = pictureIndex, word = await fetchWord(w);
  let via = null, lemma = word.tokens?.map((t) => t.references?.lemma).find((l) => l && Object.hasOwn(lemmas, l));
  if (!lemma) {
    via = (word.gloss ?? "").split(" ").map((g) => g.replace(PARA_PUNCT, "")).find((g) => Object.hasOwn(words, g)) ?? null;
    lemma = via && words[via];
  }
  return lemma ? { lemma, via, sources, images: lemmas[lemma].map(([i, source, headword]) => ({ src: `/lemma-images/${files[i]}`, source, headword })) } : null;
}

let picWord = null, picTimer = null;
function hidePicture() {
  clearTimeout(picTimer);
  picWord = null;
  wordPic.hidden = true;
}
list.addEventListener("pointerover", (e) => {
  const w = e.target.closest(".w");
  if (!w || w === picWord || e.pointerType === "touch" || !pictures.onHover) return;
  hidePicture();
  picWord = w;
  // (a moment's rest on the word first: not a picture for every word the pointer crosses)
  picTimer = setTimeout(async () => {
    const pics = await picturesOf(w).catch(() => null);
    if (picWord !== w || !pics) return;
    const picSrc = safeLocalUrl(pics.images[0]?.src);
    if (!picSrc) return;
    const img = wordPic.querySelector("img");
    img.src = picSrc;
    img.alt = pics.lemma;
    wordPic.querySelector(".via").textContent = pics.via ? tr("by Gaza's {word}", { word: pics.via }) : "";
    await img.decode().catch(() => {});
    if (picWord !== w) return;
    wordPic.hidden = false;
    // Above the word; below it where Gaza's word is shown above, or there's no room.
    const r = w.getBoundingClientRect(), p = wordPic.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left + r.width / 2 - p.width / 2), innerWidth - p.width - 8);
    const above = r.top - p.height - 8;
    const room = document.getElementById("topbar").getBoundingClientRect().bottom + 8;
    const top = above > room && gloss.hidden ? above : r.bottom + 8;
    wordPic.style.left = `${left + scrollX}px`;
    wordPic.style.top = `${top + scrollY}px`;
  }, 250);
});
list.addEventListener("pointerout", (e) => {
  const w = e.target.closest(".w");
  if (w && w === picWord && !w.contains(e.relatedTarget)) hidePicture();
});
list.addEventListener("pointerdown", hidePicture);
window.addEventListener("scroll", hidePicture, { passive: true });

// In the word's card (on a touch screen, or as the Aa menu says): its best picture, at the end
// (before the last reading's automatic-parsing warning and its alternatives); a tap shows the
// next, if there are more.
async function cardPicture(w) {
  cardBody.querySelector(".card-pic")?.remove();
  if (!pictures.inCard || w.dataset.lookup != null) return;
  const pics = await picturesOf(w).catch(() => null);
  if (!pics || selected !== w || !cardBody.querySelector("h2") || cardBody.querySelector(".card-skel, .card-pic")) return;
  const fig = el("figure", "card-pic"), img = el("img"), cap = el("figcaption");
  let at = 0;
  const show = () => {
    const p = pics.images[at], deck = pics.sources[p.source] ?? p.source;
    const picSrc = safeLocalUrl(p.src);
    if (picSrc) img.src = picSrc;
    img.alt = pics.lemma;
    cap.textContent = [tr("Picture: {deck}", { deck }),
      pics.via && tr("by Gaza's {word}", { word: pics.via }),
      pics.images.length > 1 && tr("{i} of {n} (tap for the next)", { i: at + 1, n: pics.images.length }),
    ].filter(Boolean).join(" · ");
  };
  if (pics.images.length > 1) fig.addEventListener("click", () => { at = (at + 1) % pics.images.length; show(); });
  img.addEventListener("load", () => placeCard());
  show();
  fig.append(img, cap);
  const warning = cardBody.querySelector(".token:last-child > .note.auto");
  if (warning) warning.before(fig);
  else cardBody.append(fig);
}

// The Suda hidden or shown (the settings): an open card is a line shorter or taller. The cards
// had while it was hidden came without it: shown again, they're asked for again.
document.addEventListener("sudachange", () => {
  if (document.documentElement.dataset.suda !== "show") return placeCard({ again: true });
  wordCache.clear();
  wordLoaded.clear();
  chapterWords.clear();
  if (selected) openCard(selected);
});
document.addEventListener("pictureschange", () => {
  hidePicture();
  if (selected) cardPicture(selected);
});

// Parsing card: clicking a word shows its treebank analysis (instead of seeking).
let selected = null;

// A link's mark that it leaves the site (Logeion, ReadSuda): a box with an arrow out of it.
const EXTERNAL = '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path fill="none" stroke="currentColor" '
  + 'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="M9.5 2.5h4v4M13.5 2.5 8 8M7 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9"/></svg>';
function externalMark() {
  const m = el("span", "external");
  m.innerHTML = EXTERNAL;
  return m;
}

const MATCH_NOTES = Object.assign(Object.create(null), {
  orthographic: "Perseus spells it slightly differently",
  movable_nu: "Perseus prints it without movable ν",
  joined: "Perseus treats this and its neighbour as one word",
  variant: "Perseus has a different reading here",
});

// The parsing's grammar terms (as the server spells them out, in English: "aorist", "3rd
// person", "predicate, coordinated", "second aorist"), and its notes, translated.
function trTerm(s) {
  if (!s || I18N[UI_LANG]?.[s]) return tr(s);
  if (s.includes(", ")) return s.split(", ").map(trTerm).join(", ");
  const m = s.match(/^second (.+)$/);
  return m ? tr("second {tense}", { tense: trTerm(m[1]) }) : tr(s);
}
function trNote(s) {
  const m = s?.match(/^Automatic parsing, uncertain: perhaps (.+)\.$/);
  return m ? tr("Automatic parsing, uncertain: perhaps {other}.", { other: m[1] }) : tr(s);
}

function renderCard(data, body = cardBody) {  // (or the Suda's card's)
  body.replaceChildren();
  body.append(el("h2", null, data.word.replace(/^[^\p{L}]+|[^\p{L}’'᾽]+$/gu, "")));
  if (data.gloss) {
    const g = el("p", "gloss-line");
    g.append(el("span", "label", capitals(tr("Gaza"))), data.gloss);
    body.append(g);
  }
  if (!data.tokens.length) {
    body.append(el("p", "note", trNote(data.note ?? "Not in the Perseus treebank (its text leaves this line out).")));
  }
  for (const t of data.tokens) {
    const box = el("div", "token");
    // (The Iliad's words are matched to the Perseus treebank's text: its spelling, where it differs.)
    if (data.tokens.length > 1 || t.match === "variant") box.append(el("div", "form", t.match ? `Perseus: ${t.form}` : t.form));
    const lemma = el("div", "lemma", t.lemma ?? tr("(no lemma)"));
    if (t.lemma) {
      const a = el("a", null, "Logeion");
      a.append(externalMark());
      a.href = `https://logeion.uchicago.edu/${encodeURIComponent(t.lemma)}`;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      lemma.append(a);
    }
    // Every word of the lemma in the library's texts (refs.html), where the lemma index has it.
    if (t.references) {
      const a = el("a", "refs", tr("References"));
      a.href = refsHref(t.references.lemma);
      lemma.append(a);
    }
    // The New Testament's words: Strong's number, and Robinson's code under the parsing.
    if (t.strongs) lemma.append(el("code", "strongs", `G${t.strongs}`));
    box.append(lemma);
    if (t.definition) {
      const def = el("div", "definition");
      // (a Homeric word, LSJ's citations Homer's and the epic poets' only: its definition Homer's, labelled)
      if (t.register) def.append(el("span", "label register", capitals(tr(t.register))));
      // (which period's it is, where others' follow; alone, unlabelled: it may hold for them all)
      else if (t.period) def.append(el("span", "label", capitals(tr(t.period))));
      def.append(t.definition);
      box.append(def);
    }
    // How classical Greek, the Bible and Homer use the word, where it adds to the definition
    // (the server's compose_definition): always in that order, without the text's own.
    if (t.periods?.length) {
      const p = el("div", "periods");
      for (const [label, text] of t.periods) {
        const line = el("div", "period");
        line.append(el("span", "label", capitals(tr(label))), text);
        p.append(line);
      }
      box.append(p);
    }
    // The Suda's entries on the word (the server's suda_entries): on this very form first, a
    // line's gloss as Gaza's are, then on its lemma; one line, the rest in a dialog.
    if (t.suda?.length) box.append(sudaLine(t.suda));
    if (t.morph.length) {
      const m = el("div", "morph");
      for (const f of t.morph) m.append(el("span", null, trTerm(f)));
      if (t.code) m.append(el("code", null, t.code));
      box.append(m);
    }
    if (t.role) {
      const r = el("div", "role");
      r.append(el("span", "label", capitals(tr("role"))),
               t.root ? tr("{role} (main clause)", { role: trTerm(t.role) }) : t.head ? `${trTerm(t.role)} → ${t.head}` : trTerm(t.role),
               el("code", null, t.relation));
      box.append(r);
    }
    // Homer's: the sections of Monro's grammar that bear on its form and use (grammar.js).
    if (HOMER.has(TEXT) && body === cardBody && selected && !selected.classList.contains("lw")) {
      const sections = grammarOf(t);
      if (sections.length) box.append(grammarLine(sections, selected));
    }
    if (MATCH_NOTES[t.match]) box.append(el("div", "note", tr(MATCH_NOTES[t.match])));
    if (t.note) box.append(el("div", "note auto", trNote(t.note)));  // (automatic parsing: says so)
    // Automatic parsing in doubt: the other readings it thinks possible, each in full.
    if (t.also?.length) {
      const also = el("div", "also");
      also.append(el("div", "label", capitals(tr("Also possible"))));
      for (const a of t.also) {
        const row = el("div", "reading");
        const lemma = el("span", "lemma", a.lemma);
        const link = el("a", null, "Logeion");
        link.append(externalMark());
        link.href = `https://logeion.uchicago.edu/${encodeURIComponent(a.lemma)}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        lemma.append(link);
        row.append(lemma);
        if (a.definition) row.append(el("div", "definition", a.definition));
        if (a.morph?.length) {
          const m = el("div", "morph");
          for (const f of a.morph) m.append(el("span", null, trTerm(f)));
          row.append(m);
        }
        also.append(row);
      }
      box.append(also);
    }
    body.append(box);
  }
}

const HOMER = new Set(["iliad", "odyssey"]);
function grammarLine(sections, w) {
  const line = el("div", "monro");
  const label = el("button", "label", capitals(tr("Grammar")));  // (opens the grammars' contents)
  label.type = "button";
  label.title = tr("The grammars’ contents");
  label.addEventListener("click", (e) => { e.stopPropagation(); openGrammar(CONTENTS); });
  line.append(label);
  const seq = Number(w.dataset.line), place = { w: TEXT, b: BOOK, from: seq, to: seq };
  for (const [n, what] of sections) {
    const b = grammarLink(n, `§ ${n}`, () => openGrammar(n, place));
    const on = el("span", "on", ` ${what}`);
    on.lang = "en";  // (as the grammar is)
    b.append(on);
    line.append(b);
  }
  return line;
}

// The Suda on the card: one line, its first entry (cut short where it runs longer), always ending
// in a chevron, opening them all in a dialog, the Suda On Line's English folded under each (a
// click there counts as one on the card; its words can be looked up, the card then over it).
const SUDA_LETTERS = Object.assign(Object.create(null), { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ", eta: "η", theta: "θ",
  iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", rho: "ρ", sigma: "σ",
  tau: "τ", upsilon: "υ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω" });
const sudaRef = (adler) => { const [letter, n] = adler.split(","); return `${SUDA_LETTERS[letter] ?? letter} ${n}`; };
// (an entry on ReadSuda.org, which reads the Suda On Line's: /alpha/612)
const sudaHref = (adler) => { const [letter, n] = adler.split(","); return `https://readsuda.org/${encodeURIComponent(letter ?? "")}/${encodeURIComponent(n ?? "")}`; };
let sudaDialog = null;
let sudaEnglish = false;  // the dialog's English shown, as last left
try { sudaEnglish = !!localStorage.getItem("sudaEnglish"); } catch {}

function sudaLine(entries) {
  const line = el("div", "suda");
  line.tabIndex = 0;
  line.setAttribute("role", "button");
  line.title = tr("The whole entry, in English too");
  line.append(el("span", "label", capitals(tr("Suda"))), el("span", "text", entries[0].greek));
  if (entries.length > 1) line.append(el("span", "count", tr("· {n} entries", { n: entries.length })));
  line.append(el("span", "chevron", "›"));
  line.addEventListener("click", () => openSuda(entries));
  line.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openSuda(entries); } });
  return line;
}

function openSuda(entries) {
  closeSudaCard();  // (a word of the entries it replaces looked up)
  if (!sudaDialog) {
    sudaDialog = el("dialog", "suda-dialog");
    sudaDialog.setAttribute("aria-label", tr("Suda"));
    // A click off its card closes the card; else, outside the dialog (on the backdrop: not on its
    // own edge, which is the dialog too), the dialog.
    sudaDialog.addEventListener("click", (ev) => {
      if (sudaCard?.contains(ev.target) || closeSudaCard()) return;
      const r = sudaDialog.getBoundingClientRect();
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) sudaDialog.close();
    });
    sudaDialog.addEventListener("cancel", (ev) => { if (closeSudaCard()) ev.preventDefault(); });  // (Escape: its card first)
    sudaDialog.addEventListener("close", closeSudaCard);
    document.body.append(sudaDialog);  // (a click in it counts as one on the card: see below)
  }
  const close = el("button", "close", "×");
  close.setAttribute("aria-label", tr("Close"));
  close.addEventListener("click", () => sudaDialog.close());
  sudaDialog.replaceChildren(close);
  for (const e of entries) {
    const entry = el("section", "entry");
    entry.append(el("h3", null, e.headword), el("p", "greek", e.greek));
    // The English folded, opened if wanted (as last left, remembered per browser), its translator with it.
    if (e.english) {
      const english = el("details", "english");
      english.open = sudaEnglish;
      // (Greek writes a language's name small, as the toggles have it; a heading's first letter is large)
      const name = tr("English");
      english.append(el("summary", null, name[0].toUpperCase() + name.slice(1)));
      const text = el("p", null, e.english);
      text.lang = "en";
      english.append(text);
      if (e.translator) english.append(el("p", "translator", tr("tr. {name}", { name: e.translator })));
      english.addEventListener("toggle", () => {
        sudaEnglish = english.open;
        try { localStorage.setItem("sudaEnglish", sudaEnglish ? "1" : ""); } catch {}
      });
      entry.append(english);
    }
    const link = el("a", "meta", `${capitals(tr("Suda"))} ${sudaRef(e.adler)}`);
    link.append(externalMark());
    link.href = sudaHref(e.adler);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    entry.append(link);
    sudaDialog.append(entry);
  }
  // (the Greek Adler's edition, as the Suda On Line has it, and the English its translators':
  // credited, as its licence asks)
  const credit = el("p", "credit", tr("The Suda, ed. Ada Adler (1928–38); the text and translations from the "));
  const sol = el("a", null, "Suda On Line");
  sol.href = "https://www.cs.uky.edu/~raphael/sol/sol-html/";
  sol.target = "_blank";
  sol.rel = "noopener noreferrer";
  const licence = el("a", null, "CC BY-NC-SA");
  licence.href = "https://creativecommons.org/licenses/by-nc-sa/1.0/";
  licence.target = "_blank";
  licence.rel = "noopener noreferrer";
  credit.append(sol, " (", licence, ").");
  sudaDialog.append(credit);
  sudaDialog.showModal();
}

// Monro's Homeric Grammar, where the commentaries refer to it: "H. G. § 41", "Monro, H. G. §§ 316,
// 341", "Homeric Grammar^{2}, § 5" ("§ 243, 3" is one section, its third part; only after "§§" is
// what follows a comma another section).
const GRAMMAR_REF = /(?:H\.\s?G\.?|Homeric Grammar(?:\^\{2\}|²|2)?)[,;]?\s*((?:§\s?)?(\d{1,3})(?!\d)|§§\s?\d{1,3}(?!\d)(?:(?:\s?\(\w+\)|\s[a-z](?![a-z])|\sfoll?\.)*(?:,|;|\sand|\s?[-–])\s?(?:§+\s?)?\d{1,3}(?!\d))*)/g;
const GRAMMAR_LAST = 405;  // its last section
// Benner's notes refer to the grammar at the end of his own book: "form, § 149 (5)", "§ 61; 62, 2".
// Its sections are numbered from BENNER up (import_benner.py), after Monro's.
const BENNER_REF = /§+\s?\d{1,3}(?!\d)(?:(?:\.\d+|\s?\(\w+\))*(?:,|;|\sand|,\sand|\s?[-–])\s?(?:§+\s?)?\d{1,3}(?!\d))*/g;
const BENNER = 1000, BENNER_LAST = 213;
// Smyth's from SMYTH up (import_smyth.py): the grammar of the texts that aren't Homer's.
const SMYTH = 10000, SMYTH_LAST = 3048;
const GRAMMAR_BASES = [0, BENNER, SMYTH], GRAMMAR_LASTS = [GRAMMAR_LAST, BENNER_LAST, SMYTH_LAST];
const ofGrammar = (n) => (n > SMYTH ? 2 : n > BENNER ? 1 : 0);  // (which: as GRAMMAR_PARTS has them)
const ownNumber = (n) => n - GRAMMAR_BASES[ofGrammar(n)];  // (its number in its grammar)
const CONTENTS = 0;  // (in the dialog's trail: the grammars' contents)
const grammarNumber = (n) => (n === CONTENTS ? tr("Contents") : `§ ${ownNumber(n)}`);
const grammarTitle = (n) => tr(["Monro’s Homeric Grammar, § {n}", "Benner’s Short Homeric Grammar, § {n}", "Smyth’s Greek Grammar, § {n}"][ofGrammar(n)], { n: ownNumber(n) });

// A note's runs ([kind, text]), cut so that each such reference is a run of its own: [kind, text, section].
// (Looked for in the whole note: its "H. G." and "§ 41" are often runs apart, one italic.)
function withGrammarLinks(runs, benner = false) {
  const whole = runs.map((r) => r[1]).join(""), links = [];
  for (const m of whole.matchAll(GRAMMAR_REF)) {
    const from = m.index + m[0].length - m[1].length;
    for (const s of m[2] ? [[m[1], m[2]]] : grammarNumbers(m[1])) {
      const at = m[2] ? from : from + s.index, n = Number(s[1]);
      if (n >= 1 && n <= GRAMMAR_LAST) links.push([at, at + s[0].length, n]);
    }
  }
  if (benner) {  // (but where he cites Monro)
    const monro = [...links];
    for (const m of whole.matchAll(BENNER_REF)) {
      for (const s of grammarNumbers(m[0])) {
        const at = m.index + s.index, end = at + s[0].length, n = Number(s[1]);
        if (n >= 1 && n <= BENNER_LAST && !monro.some(([a, b]) => at < b && end > a)) links.push([at, end, BENNER + n]);
      }
    }
    links.sort((a, b) => a[0] - b[0]);
  }
  if (!links.length) return runs;
  const out = [];
  let start = 0;
  for (const [kind, text] of runs) {
    let at = start;
    const end = start + text.length;
    for (const [a, b, n] of links) {
      const from = Math.max(a, at), to = Math.min(b, end);
      if (from >= to) continue;
      if (from > at) out.push([kind, whole.slice(at, from)]);
      out.push([kind, whole.slice(from, to), n]);
      at = to;
    }
    if (at < end) out.push([kind, whole.slice(at, end)]);
    start = end;
  }
  return out;
}
// The sections of "§§ 116 (1), 119" (not the parts in brackets; "154-8" is linked as 154).
function grammarNumbers(text) {
  const found = [];
  for (const m of text.matchAll(/(?:§+\s?)?(?<![\d(])(\d{1,3})(?![\d)])/g)) {
    // (a lower number is a part of the one before, "62, 2", unless it has a § of its own or a semicolon before it)
    if (found.length && Number(m[1]) <= Number(found.at(-1)[1]) && m[0][0] !== "§" && !/;\s?$/.test(text.slice(0, m.index))) continue;
    found.push(m);
  }
  return found;
}

function grammarLink(n, text, open = openGrammar) {
  const b = el("button", "grammar-link", text);
  b.type = "button";
  b.title = grammarTitle(n);
  b.addEventListener("click", (e) => { e.stopPropagation(); open(n); });
  return b;
}

// Its dialog: a section, with those before and after it, the ones it refers to opening in its
// place (← back to the one it was opened from).
let grammarDialog = null;
let grammarWait = 0;  // (a timer: the grey lines, if a section is slow to come)
let grammarTrail = [];  // the sections opened, the one shown last
let grammarPlace = null;  // the line it was opened from, {w, b, from, to}: marked where the section cites it
function openGrammarHere(n) {
  const [from, to] = scholiaShown.split("-").map(Number);
  openGrammar(n, { w: TEXT, b: BOOK, from, to });
}
const grammarCache = new Map();  // section -> response promise
function fetchGrammar(n) {
  if (!grammarCache.has(n)) {
    grammarCache.set(n, fetch(`/api/grammar/${n}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((err) => { grammarCache.delete(n); throw err; }));
  }
  return grammarCache.get(n);
}
function openGrammar(n, place = null) {
  if (!grammarDialog) {
    grammarDialog = el("dialog", "suda-dialog grammar-dialog");
    grammarDialog.addEventListener("click", (ev) => {
      if (ev.target !== grammarDialog) return;
      const r = grammarDialog.getBoundingClientRect();
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) grammarDialog.close();
    });
    grammarDialog.tabIndex = -1;  // (focused as its section changes, so the arrows scroll it)
    // (the reader's keys, its arrows, the space bar and Escape, aren't the reader's while it's open)
    window.addEventListener("keydown", (ev) => { if (grammarDialog.open) ev.stopImmediatePropagation(); }, true);
    document.body.append(grammarDialog);
  }
  if (!heldBy && !audio.paused) audio.pause();  // (it takes a while to read)
  grammarTrail = [n];
  grammarPlace = place;
  showGrammar();
  if (!grammarDialog.open) grammarDialog.showModal();
}
// The ways on from a section, at the panel's foot (data null: it couldn't be had, only the ways back).
function grammarNav(n, data) {
  const go = (label, title, to) => {
    const b = el("button", "grammar-link", label);
    b.type = "button";
    b.title = title;
    b.addEventListener("click", to);
    return b;
  };
  const nav = el("p", "grammar-nav");
  if (grammarTrail.at(-2) !== CONTENTS) nav.append(go(tr("Contents"), tr("The grammars’ contents"), () => {
    grammarTrail.push(CONTENTS);
    contentsAt(n);
    showGrammar();
  }));
  const open = (to) => () => { grammarTrail.push(to); showGrammar(); };
  if (grammarTrail.length > 1) nav.append(go(`← ${grammarNumber(grammarTrail.at(-2))}`, tr("Back"), () => { grammarTrail.pop(); showGrammar(); }));
  // (one after another, or to any by its number)
  const step = el("span", "grammar-step");
  if (data?.previous) step.append(go(`‹ ${grammarNumber(data.previous)}`, tr("The section before"), open(data.previous)));
  step.append(grammarGoTo(n));
  if (data?.next) step.append(go(`${grammarNumber(data.next)} ›`, tr("The section after"), open(data.next)));
  nav.append(step);
  return nav;
}
// The section's number, in a box: another typed over it, and Enter, goes there. (A form, as the
// dialog keeps its keys from the page's listeners.)
function grammarGoTo(n) {
  const base = GRAMMAR_BASES[ofGrammar(n)], last = GRAMMAR_LASTS[ofGrammar(n)];
  const form = el("form", "grammar-goto", "§ "), input = el("input");
  input.type = "text";
  input.inputMode = "numeric";
  input.autocomplete = "off";
  input.value = n - base;
  input.title = tr("Go to a section: its number, 1–{last}", { last });
  input.setAttribute("aria-label", input.title);
  input.addEventListener("focus", () => input.select());
  input.addEventListener("input", () => input.classList.remove("invalid"));
  input.addEventListener("blur", () => { input.classList.remove("invalid"); if (grammarTrail.at(-1) === n) input.value = n - base; });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const typed = input.value.replace(/[§\s]/g, ""), to = /^\d+$/.test(typed) ? Number(typed) : 0;
    if (to < 1 || to > last) return input.classList.add("invalid");
    if (to + base === n) return grammarDialog.focus();
    grammarTrail.push(to + base);
    showGrammar();
  });
  form.append(input);
  return form;
}
// The bookmark beside a section's title (kept in the browser: shared.js's grammarMarks).
function grammarMarkButton(n) {
  const b = el("button", "grammar-mark");
  b.type = "button";
  b.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/></svg>';
  const show = () => {
    const on = grammarMarks.has(n);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? tr("Remove the bookmark on this section") : tr("Bookmark this section");
    b.setAttribute("aria-label", tr("Bookmark this section"));
  };
  b.addEventListener("click", () => {
    try {
      grammarMarks.set(n, !grammarMarks.has(n));
      show();
    } catch {
      b.title = tr("Couldn't save the bookmark");
    }
  });
  show();
  return b;
}
function grammarFoot(...inside) {
  const foot = el("div", "grammar-foot");
  foot.append(...inside);
  return foot;
}
async function showGrammar() {
  const n = grammarTrail.at(-1);
  if (n === CONTENTS) return showContents();
  const close = el("button", "close", "×");
  close.setAttribute("aria-label", tr("Close"));
  close.addEventListener("click", () => grammarDialog.close());
  const skel = el("div", "sch-skel");
  for (let i = 0; i < 4; i++) skel.append(el("span"));
  const foot = grammarDialog.querySelector(".grammar-foot");  // (the last section's, kept in its place till this one's comes)
  if (foot) foot.inert = true;
  // The page before stays till this one comes, so the text doesn't blink; if that takes a moment
  // (or the panel is just opening), grey lines.
  const loading = () => {
    clearTimeout(grammarWait);
    if (grammarTrail.at(-1) !== n || skel.isConnected) return;
    grammarDialog.setAttribute("aria-label", grammarTitle(n));
    grammarDialog.replaceChildren(close, el("h3", null, grammarNumber(n)), skel, ...(foot ? [foot] : []));
  };
  clearTimeout(grammarWait);
  if (grammarDialog.open) grammarWait = setTimeout(loading, 300);
  else loading();
  let data;
  try {
    data = await fetchGrammar(n);
  } catch (err) {
    if (grammarTrail.at(-1) !== n) return;
    loading();
    foot?.remove();
    skel.replaceWith(el("p", "note", tr("Could not load: {error}", { error: err.message })), grammarFoot(grammarNav(n, null)));
    return;
  }
  if (grammarTrail.at(-1) !== n) return;
  clearTimeout(grammarWait);
  grammarDialog.setAttribute("aria-label", grammarTitle(n));
  const title = el("h3", null, data.heading), head = el("div", "grammar-head");
  title.lang = "en";
  head.append(title, grammarMarkButton(n));
  const body = el("div", "grammar-body"), notes = [];
  body.lang = "en";
  for (const block of data.body) body.append(grammarNode(block, notes));
  if (notes.length) {
    const list = el("div", "grammar-notes");
    notes.forEach((note, i) => {
      const p = el("p");
      p.append(el("sup", null, i + 1), " ", ...note.slice(2).map((c) => grammarNode(c, [])));
      list.append(p);
    });
    body.append(list);
  }
  const credit = el("p", "credit", tr([
    "D. B. Monro, A Grammar of the Homeric Dialect (2nd ed., 1891); the text from ",
    "A. R. Benner, “A Short Homeric Grammar,” in Selections from Homer’s Iliad (1903); the text from ",
    "H. W. Smyth, A Greek Grammar for Colleges (1920); the text from "][ofGrammar(n)]));
  const out = (text, href) => {
    const a = el("a", null, text);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  };
  if (ofGrammar(n)) credit.append(out("Perseus", "https://www.perseus.tufts.edu/hopper/"), " (", out("CC BY-SA", "https://creativecommons.org/licenses/by-sa/3.0/us/"), ").");
  else credit.append(out("Dickinson College Commentaries", `https://dcc.dickinson.edu/grammar/monro/${encodeURIComponent(data.slug)}`),
    " (", out("CC BY-SA", "https://creativecommons.org/licenses/by-sa/4.0/"), ").");
  grammarDialog.replaceChildren(close, head, body, grammarFoot(grammarNav(n, data), credit));
  grammarDialog.scrollTop = 0;
  if (grammarDialog.open) grammarDialog.focus();
  body.querySelector(".grammar-here")?.scrollIntoView({ block: "center" });
  // (Where one is likely to go next, had already.)
  for (const m of [data.next, data.previous]) if (m) fetchGrammar(m).catch(() => {});
  fetchContents("contents").catch(() => {});
}

// The grammars' contents: Monro's chapters, Benner's parts and Smyth's chapters under his parts' names
// (each from its first section), folded, their headings opening the sections; and a search of them all, by a section's number or by words
// anywhere in it, accents aside. Kept as left, for ← from a section.
const GRAMMAR_PARTS = [
  ["Monro", [[1, "The Person-Endings"], [9, "The Tenses"], [79, "The Moods"], [87, "Accentuation of the Verb"],
    [90, "Nouns and Pronouns"], [113, "Formation of Nouns"], [131, "Use of the Cases"], [169, "Use of the Numbers"],
    [174, "The Prepositions"], [230, "The Verbal Nouns"], [247, "Use of Pronouns"], [273, "Use of the Moods"],
    [329, "The Particles"], [366, "Metre and Quantity"]]],
  ["Benner", [[1001, "The Dactylic Hexameter"], [1040, "Sounds and Orthography"], [1065, "Inflections and Word Formation"],
    [1162, "Prepositions and Adverbs"], [1169, "Syntax"]]],
  ["Smyth", [  // (null: a part's name, over its chapters)
    [null, "Letters, Sounds, Accent"], [10001, "The Letters"], [10046, "Euphony of Vowels"],
    [10077, "Euphony of Consonants"], [10138, "Syllables and Their Quantity"], [10149, "Accent"],
    [10188, "Punctuation"],
    [null, "Inflection"], [10189, "Declension"], [10211, "Substantives"], [10286, "Adjectives"],
    [10313, "Comparison of Adjectives"], [10325, "Pronouns"], [10341, "Adverbs"], [10347, "Numerals"],
    [10355, "Conjugation of the Verb"], [10423, "Accent, Augment, Reduplication, Endings"],
    [10474, "Formation of the Tense-Systems"], [10602, "ω-Verbs"], [10717, "μι-Verbs"],
    [null, "Formation of Words"], [10822, "Roots, Stems, and Suffixes"], [10838, "Substantives and Adjectives"],
    [10866, "Denominative Verbs"], [10869, "Compound Words"],
    [null, "Syntax of the Simple Sentence"], [10900, "The Sentence and Its Parts"], [10925, "Agreement"],
    [10996, "Number, Gender, and Person"], [11018, "Adjectives and Adverbs"], [11099, "The Article"],
    [11190, "Pronouns"], [11279, "The Cases; Vocative"], [11289, "Genitive"], [11450, "Dative"],
    [11551, "Accusative"], [11636, "Prepositions"], [11703, "Voices"], [11759, "Moods"], [11850, "Tenses"],
    [11966, "Infinitive"], [12039, "Participle"], [12149, "Verbal Adjectives; Summary of Forms"],
    [null, "Compound and Complex Sentences"], [12159, "Coördination and Subordination"],
    [12191, "Purpose and Object Clauses"], [12240, "Causal and Result Clauses"], [12280, "Conditional Clauses"],
    [12369, "Concessive Clauses"], [12383, "Temporal Clauses"], [12462, "Clauses of Comparison"],
    [12488, "Relative Clauses"], [12574, "Dependent Statements and Indirect Discourse"],
    [12636, "Questions and Exclamations"], [12688, "Negatives"], [12769, "Particles"],
    [13004, "Figures of Speech"]]],
];
const FOUND_MOST = 100;  // sections listed for a search
const grammarFold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ς/g, "σ").replace(/[’ʼ᾽]/g, "'");
let contents = null;  // {box, at(n), top}
const contentsData = {};  // "contents" / "text" -> response promise
function fetchContents(what) {
  contentsData[what] ??= fetch(`/api/grammar/${what}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .catch((err) => { delete contentsData[what]; throw err; });
  return contentsData[what];
}
// The section they were last opened from; at first, and from Homer to another text or back, the text's own grammar.
const ownGrammar = () => (HOMER.has(TEXT) ? 1 : SMYTH + 1);
let contentsFrom = null, contentsOwn = null;
function contentsAt(n) {
  contentsFrom = n;
  contentsOwn = ownGrammar();
  contents?.at(n);
}
async function showContents() {
  clearTimeout(grammarWait);
  if (contentsOwn !== ownGrammar()) contentsAt(ownGrammar());
  const close = el("button", "close", "×");
  close.setAttribute("aria-label", tr("Close"));
  close.addEventListener("click", () => grammarDialog.close());
  const head = el("h3", null, tr("Grammar"));
  const nav = el("p", "grammar-nav"), foot = grammarTrail.length > 1 ? [grammarFoot(nav)] : [];
  if (grammarTrail.length > 1) {
    const b = el("button", "grammar-link", `← ${grammarNumber(grammarTrail.at(-2))}`);
    b.type = "button";
    b.title = tr("Back");
    b.addEventListener("click", () => { grammarTrail.pop(); showGrammar(); });
    nav.append(b);
  }
  grammarDialog.setAttribute("aria-label", tr("The grammars’ contents"));
  if (!contents) {
    const skel = el("div", "sch-skel");
    for (let i = 0; i < 4; i++) skel.append(el("span"));
    grammarDialog.replaceChildren(close, head, skel, ...foot);
    try {
      const { sections } = await fetchContents("contents");
      contents ??= makeContents(sections);
    } catch (err) {
      if (grammarTrail.at(-1) === CONTENTS) skel.replaceWith(el("p", "note", tr("Could not load: {error}", { error: err.message })));
      return;
    }
    if (grammarTrail.at(-1) !== CONTENTS) return;
    contents.at(contentsFrom);
  }
  contents.refresh();  // (bookmarks made or removed since)
  grammarDialog.replaceChildren(close, head, contents.box, ...foot);
  grammarDialog.scrollTop = contents.top;
  if (!grammarDialog.open) return;
  // (not on a phone, whose keyboard would cover them)
  (matchMedia("(hover: hover)").matches ? contents.box.querySelector("input") : grammarDialog).focus({ preventScroll: true });
}
function makeContents(sections) {
  const box = el("div", "grammar-contents");
  const input = el("input");
  input.type = "search";
  input.placeholder = tr("Search the grammars");
  input.setAttribute("aria-label", input.placeholder);
  input.autocomplete = "off";
  input.spellcheck = false;
  const tabs = el("div", "grammar-tabs"), lists = el("div"), found = el("div", "grammar-found");
  found.setAttribute("aria-live", "polite");
  lists.lang = found.lang = "en";
  const MARKS = GRAMMAR_PARTS.length;  // (the bookmarks' tab, after the grammars')
  let shown = ofGrammar(ownGrammar()), grammar = shown, results = null;  // the tab shown; the last grammar shown; a search's sections, by grammar
  const self = { box, top: 0 };
  const order = () => (HOMER.has(TEXT) ? [0, 1, 2] : [2, 0, 1]);  // (the text's own first)
  const open = (n) => { self.top = grammarDialog.scrollTop; grammarTrail.push(n); showGrammar(); };
  const buttons = [...GRAMMAR_PARTS.map(([name]) => name), tr("Bookmarks")].map((name, g) => {
    const b = el("button", null, name);
    b.type = "button";
    b.addEventListener("click", () => { shown = g; draw(); });
    tabs.append(b);
    return b;
  });
  const row = (n, label, text) => {
    const b = el("button", "grammar-row");
    b.type = "button";
    b.append(el("span", "n", label), text);
    b.addEventListener("click", () => open(n));
    return b;
  };
  const title = el("h4", null, tr("Contents"));  // (over the chapters; a search's sections go without)
  const trees = GRAMMAR_PARTS.map(([, parts], g) => {
    const list = el("div");
    const own = sections.filter(([n]) => ofGrammar(n) === g);
    parts.forEach(([first, title], i) => {
      if (first == null) return list.append(el("h5", null, title));
      const tree = el("details");
      tree.dataset.first = first;
      tree.append(el("summary", null, title));
      const end = parts.slice(i + 1).find(([n]) => n != null)?.[0] ?? Infinity;
      const inside = own.filter(([n]) => n >= first && n < end);
      for (let k = 0; k < inside.length;) {  // (the sections under one heading together)
        let last = k;
        while (inside[last + 1]?.[1] === inside[k][1]) last++;
        const [n, heading] = inside[k];
        tree.append(row(n, last > k ? `${ownNumber(n)}–${ownNumber(inside[last][0])}` : `${ownNumber(n)}`, heading));
        k = last + 1;
      }
      list.append(tree);
    });
    lists.append(list);
    return list;
  });
  function drawMarks() {
    const marks = grammarMarks.list().filter((n) => headings.has(n));
    if (!marks.length) found.append(el("p", "note", tr("No bookmarks yet.")));
    GRAMMAR_PARTS.forEach(([name], g) => {
      const own = marks.filter((n) => ofGrammar(n) === g);
      if (own.length) found.append(el("h4", null, name));
      for (const n of own) {
        const line = el("div", "grammar-marked"), del = el("button", "mark-delete", "×");
        del.type = "button";
        del.title = tr("Delete this bookmark");
        del.setAttribute("aria-label", tr("Delete the bookmark {name}", { name: grammarTitle(n) }));
        del.addEventListener("click", () => {
          try { grammarMarks.set(n, false); } catch { return; }
          draw();
          grammarDialog.focus();
        });
        line.append(row(n, `${ownNumber(n)}`, headings.get(n)), del);
        found.append(line);
      }
    });
  }
  function draw() {
    if (shown !== MARKS) grammar = shown;
    buttons.forEach((b, g) => {
      b.setAttribute("aria-pressed", g === shown);
      if (g !== MARKS) b.replaceChildren(GRAMMAR_PARTS[g][0], ...(results ? [el("span", "count", results[g].length)] : []));
    });
    title.hidden = lists.hidden = !!results || shown === MARKS;
    trees.forEach((t, g) => { t.hidden = g !== shown; });
    found.replaceChildren();
    if (shown === MARKS) return drawMarks();
    if (!results) return;
    if (!results[shown].length) found.append(el("p", "note", tr("No section has this.")));
    for (const r of results[shown].slice(0, FOUND_MOST)) {
      const b = row(r.n, `${ownNumber(r.n)}`, r.heading);
      const at = r.at < 0 ? null : unfolded(r.text, r.at, r.length);
      if (at) {
        const [a, z] = at, from = a < 50 ? 0 : r.text.indexOf(" ", a - 50) + 1 || a;
        const p = el("span", "said");
        p.append((from ? "… " : "") + r.text.slice(Math.min(from, a), a), el("mark", null, r.text.slice(a, z)), `${r.text.slice(z, z + 90).replace(/\S*$/, "")}…`);
        b.append(p);
      }
      found.append(b);
    }
    if (results[shown].length > FOUND_MOST) found.append(el("p", "note", tr("and {n} more", { n: results[shown].length - FOUND_MOST })));
  }
  // Where in the text a stretch of its folded form is.
  function unfolded(text, at, length) {
    let k = 0, a = -1;
    for (let i = 0; i < text.length; i++) {
      if (k >= at + length && grammarFold(text[i])) return [a, i];
      if (a < 0 && k === at && grammarFold(text[i])) a = i;
      k += grammarFold(text[i]).length;
    }
    return [a, text.length];
  }
  const headings = new Map(sections);
  let folded = null;
  async function search() {
    const asked = input.value, words = grammarFold(asked).replace(/§/g, " ").trim().split(/\s+/).filter(Boolean);
    if (!words.length) { results = null; return draw(); }
    if (!folded) {
      let texts;
      try {
        texts = (await fetchContents("text")).sections;
      } catch (err) {
        if (input.value === asked) found.replaceChildren(el("p", "note", tr("Could not load: {error}", { error: err.message })));
        return;
      }
      folded ??= texts.map(([n, t]) => {
        const text = t.replace(/^\d+\.\*? ?/, "");
        return { n, text, heading: headings.get(n), plain: grammarFold(text), head: grammarFold(headings.get(n)) };
      });
      if (input.value !== asked) return;  // (typed on since: that search shows)
    }
    const number = words.length === 1 && /^\d+$/.test(words[0]) ? Number(words[0]) : null;
    // (a word's beginning: "dat" finds "dative", "οιο" "-οιο")
    const tests = words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u"));
    const ranked = GRAMMAR_PARTS.map(() => [[], [], []]);
    for (const s of folded) {
      const hits = tests.map((t) => t.exec(s.plain));
      const named = tests.every((t) => t.test(s.head)), g = ofGrammar(s.n);
      const is = ownNumber(s.n) === number;
      // (a number is a section's, not the lines cited by the hundred)
      if (number != null ? !is : !tests.every((t, i) => hits[i] || t.test(s.head))) continue;
      const hit = hits.find(Boolean);
      ranked[g][is ? 0 : named ? 1 : 2].push({ ...s, at: hit ? hit.index : -1, length: hit ? hit[0].length : 0 });
    }
    results = ranked.map((r) => r.flat());
    shown = grammar;  // (from the bookmarks: a search is of the grammars)
    if (!results[shown].length) shown = order().find((g) => results[g].length) ?? shown;
    draw();
  }
  input.addEventListener("input", search);
  // Enter on a section's number opens it: the grammar's shown, else another's.
  const form = el("form");
  form.append(input);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const typed = input.value.replace(/[§\s]/g, "");
    if (!/^\d+$/.test(typed)) return;
    const g = [grammar, ...order()].find((k) => Number(typed) <= GRAMMAR_LASTS[k] && headings.has(Number(typed) + GRAMMAR_BASES[k]));
    if (g != null) open(Number(typed) + GRAMMAR_BASES[g]);
  });
  self.refresh = () => { if (shown === MARKS) draw(); };
  // The contents afresh, the part with section n open.
  self.at = (n) => {
    input.value = "";
    results = null;
    self.top = 0;
    shown = ofGrammar(n);
    tabs.prepend(...order().map((g) => buttons[g]));
    const here = GRAMMAR_PARTS[shown][1].findLast(([first]) => first != null && first <= n)?.[0];
    for (const t of trees[shown].querySelectorAll("details")) t.open = Number(t.dataset.first) === here;
    draw();
  };
  box.append(form, tabs, title, lists, found);
  return self;
}
// A node of a section's tree (import_monro.py) as an element: only the tags it's made of.
const GRAMMAR_TAGS = new Set(["p", "i", "b", "br", "ul", "ol", "li", "table", "tr", "td", "sup", "sub"]);
function grammarNode(node, notes) {
  if (typeof node === "string") return document.createTextNode(node);
  const [tag, attrs, ...children] = node;
  if (tag === "fn") {
    notes.push(node);
    return el("sup", "grammar-fn", notes.length);
  }
  if (tag === "s") {
    return grammarLink(attrs.n, children.join(""), (n) => { grammarTrail.push(n); showGrammar(); });
  }
  if (tag === "v") {  // (a line of Homer)
    const here = grammarPlace && attrs.w === grammarPlace.w && attrs.b === grammarPlace.b
      && attrs.l <= grammarPlace.to && (attrs.to ?? attrs.l) >= grammarPlace.from;
    return here ? el("mark", "grammar-here", children.join("")) : document.createTextNode(children.join(""));
  }
  const e = GRAMMAR_TAGS.has(tag) ? el(tag) : el("span");
  if (attrs.indent) e.style.marginLeft = `${attrs.indent * 1.1}rem`;
  if (attrs.colspan) e.colSpan = attrs.colspan;
  if (attrs.rowspan) e.rowSpan = attrs.rowspan;
  e.append(...children.map((c) => grammarNode(c, notes)));
  return e;
}

// Words looked up: shown at once when tapped again. Fetching starts as the finger goes
// down, so on a slow connection it is often there by the tap.
const wordCache = new Map();   // "book/line/index" -> response promise
const wordLoaded = new Map();  // "book/line/index" -> response, once it has arrived
// (the book: a selection's verse from another chapter carries its own)
const wordId = (w) => (w.dataset.paraword ? `para/${w.dataset.paraword}` : w.dataset.lookup != null ? `lookup/${w.dataset.lookup}`
  : `${w.dataset.div ?? BOOK}/${w.dataset.line}/${w.dataset.index}`);
// Offline (or the server out of reach), a downloaded book's cards: all of a chapter's, as
// the download kept them (/api/words, answered from the cache by sw.js).
const chapterWords = new Map();  // "text/div" -> promise of {"line/index": card}
function savedWord(id) {
  const [div, line, index] = id.split("/");
  const key = `${TEXT}/${div}`;
  if (!chapterWords.has(key)) {
    chapterWords.set(key, fetch(`/api/words/${encodeURIComponent(TEXT)}/${div}`, { headers: window.cardHeaders() })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((err) => { chapterWords.delete(key); throw err; }));
  }
  return chapterWords.get(key).then((all) => all[`${line}/${index}`] ?? Promise.reject(new Error("not saved")));
}
function fetchWord(w) {
  const id = wordId(w);
  if (!wordCache.has(id)) {
    const asked = fetch(w.dataset.paraword
      ? `/api/paraword/${encodeURIComponent(TEXT)}/${w.dataset.paraword}`  // (a paraphrase's, parsed in its place: paraPlace)
      : w.dataset.lookup != null
      ? `/api/lookup?${new URLSearchParams({ w: w.dataset.lookup, text: TEXT })}`  // (worked out live: lookupAt)
      : `/api/lexword/${encodeURIComponent(TEXT)}/${id}`, { headers: window.cardHeaders() })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((err) => (err instanceof TypeError ? savedWord(id) : Promise.reject(err)))  // (offline)
      .then((data) => { if (wordCache.get(id) === asked) wordLoaded.set(id, data); return data; })
      .catch((err) => { if (wordCache.get(id) === asked) wordCache.delete(id); throw err; });
    wordCache.set(id, asked);
  }
  return wordCache.get(id);
}
list.addEventListener("pointerdown", (e) => {
  const w = e.target.closest(".w");
  if (w) fetchWord(w).catch(() => {});
});

async function openCard(w) {
  selected?.classList.remove("selected");
  if (selected !== w) unwrapLookup(selected);
  selected = w;
  w.classList.add("selected");
  card.hidden = false;
  const id = wordId(w);
  if (wordLoaded.has(id)) {
    renderCard(wordLoaded.get(id));
    cardPicture(w);
  } else {
    // Until it comes: the word itself and grey lines, never the last word's card.
    const skel = el("div", "card-skel");
    for (let i = 0; i < 5; i++) skel.append(el("span"));
    cardBody.replaceChildren(el("h2", null, shownText(w).replace(/^[^\p{L}]+|[^\p{L}’'᾽]+$/gu, "")), skel);
  }
  cardBody.scrollTop = 0;
  placeCard({ again: true });
  if (wordLoaded.has(id)) return;
  try {
    const data = await fetchWord(w);
    if (selected === w) { renderCard(data); cardPicture(w); placeCard(); }  // (on the side it opened on)
  } catch (err) {
    if (selected === w) {
      cardBody.replaceChildren(el("p", "note", navigator.onLine === false
        ? tr("This word isn't available offline yet.") : tr("Could not load: {error}", { error: err.message })));
    }
  }
}

// Small and medium screens: the card stands just above the selected word's verse (below it
// when there is more room there), centred on the word. It is put in the page (main), so it
// scrolls with the text as part of it (no lag, nothing to redo as the page moves), and it
// keeps the side it opened on: above, its lower edge by the verse, so as its parsing comes
// it grows upward, away from the text, rather than jumping. Wide screens keep it in the
// right-hand margin (CSS).
const cardFloats = window.matchMedia?.("(max-width: 75.99rem)");
// (The card is the first thing to give way as the screen narrows, before the σχόλια's column
// and a paraphrase beside the text: with either showing it needs a wider screen for the margin.)
const cardBesideScholia = window.matchMedia?.("(min-width: 96rem)");
const cardBesidePara = window.matchMedia?.("(min-width: 118rem)");
const cardInPage = () => {
  const b = document.body.classList;
  return !!(cardFloats?.matches
    || (b.contains("show-scholia") && !cardBesideScholia?.matches)
    || (b.contains("para-beside") && !focusedMode() && !cardBesidePara?.matches));
};
const CARD_GAP = 8;    // px between the card and the bars and edges
const CARD_SPACE = 20; // px between the card and the word's line
let cardHost = null;   // the verse (or paragraph) the card is in
let cardSide = null;   // {above, from: "verse" | "line", maxHeight}: chosen as it opens
function unhostCard() {
  cardHost?.classList.remove("with-card");
  cardHost = null;
  if (card.classList.contains("loose")) {
    try { card.hidePopover(); } catch {}
    card.removeAttribute("popover");
    card.classList.remove("loose");
  }
  if (card.parentElement !== document.body) document.body.append(card);
}
function placeCard({ again = false } = {}) {
  if (card.hidden || !selected) return;
  Object.assign(card.style, { left: "", top: "", bottom: "", maxHeight: "" });
  // A word looked up outside the text (the σχόλια, the Suda): over it, wherever it is.
  if (!list.contains(selected)) return placeLoose(again);
  // (a paraphrase's word: in its verse, or in its paragraph's row)
  const host = selected.closest("li.verse, li.trans, li.para-paragraph, li.para-argument");
  if (!cardInPage() || !host) return unhostCard();
  const r = selected.getBoundingClientRect();
  if (!r.width && !r.height) return closeCard();  // its verse is hidden (focused mode)
  if (cardHost !== host) {
    unhostCard();
    host.classList.add("with-card");
    // (in the page, beside the list, not in the verse's row: a row is drawn contained, and its
    // text set a pixel differently were it not, as it would have to be to let the card out)
    list.parentElement.append(card);
    cardHost = host;
    cardSide = null;
  }
  const v = selected.closest(".text")?.getBoundingClientRect() ?? r;
  if (!cardSide || again) {
    const minTop = document.getElementById("topbar").getBoundingClientRect().bottom + CARD_GAP;
    const maxBottom = barTop() - CARD_GAP;
    // Above the whole verse, so a wrapped verse isn't half covered; failing that below it;
    // failing both (a verse at the top of the page, a long prose paragraph) by the word's line.
    const need = 160;
    const room = (top, bottom) => ({ above: top - CARD_SPACE - minTop, below: maxBottom - bottom - CARD_SPACE });
    let { above, below } = room(v.top, v.bottom), from = "verse";
    if (above < need && below < need) {
      ({ above, below } = room(r.top, r.bottom));
      from = "line";
    }
    const up = above >= need || above >= below;
    cardSide = { above: up, from, maxHeight: Math.max(up ? above : below, 120) };
  }
  const h = list.parentElement.getBoundingClientRect();
  const from = cardSide.from === "verse" ? v : r;
  card.style.maxHeight = `${cardSide.maxHeight}px`;
  // (above: its lower edge by the verse, so placed again as its parsing comes, it grows upward)
  card.style.top = cardSide.above ? `${from.top - h.top - CARD_SPACE - card.offsetHeight}px`
    : `${from.bottom - h.top + CARD_SPACE}px`;
  const w = card.offsetWidth;
  card.style.left = `${Math.min(Math.max(CARD_GAP, r.left + r.width / 2 - w / 2), innerWidth - w - CARD_GAP) - h.left}px`;
}
// A word outside the list (the σχόλια's): the card fixed just above it (below, where there's
// more room), as a popover, so above all else (the σχόλια's popup); as it scrolls, with it.
function placeLoose(again) {
  if (cardHost) unhostCard();
  if (!floatOver(card, selected, again)) closeCard(true);  // (its note gone)
}
// A card (the page's, the Suda's) as a popover over word w: false if w isn't to be seen. In the
// page, between the bars; in a dialog (the Suda's), anywhere in the window.
function floatOver(c, w, again) {
  const r = w.getBoundingClientRect();
  if (!r.width && !r.height) return false;
  if (!c.classList.contains("loose") || again) {
    c.classList.add("loose");
    c.popover = "manual";
    try { c.hidePopover(); } catch {}
    try { c.showPopover(); } catch {}
  }
  Object.assign(c.style, { left: "", top: "", bottom: "", maxHeight: "" });
  const inPage = !w.closest("dialog");
  const minTop = (inPage ? document.getElementById("topbar").getBoundingClientRect().bottom : 0) + CARD_GAP;
  const maxBottom = (inPage ? barTop() : innerHeight) - CARD_GAP;
  const above = r.top - CARD_SPACE - minTop, below = maxBottom - r.bottom - CARD_SPACE;
  const up = above >= 160 || above >= below;
  c.style.maxHeight = `${Math.max(up ? above : below, 120)}px`;
  if (up) c.style.bottom = `${innerHeight - r.top + CARD_SPACE}px`;
  else c.style.top = `${r.bottom + CARD_SPACE}px`;
  const width = c.offsetWidth;
  c.style.left = `${Math.min(Math.max(CARD_GAP, r.left + r.width / 2 - width / 2), innerWidth - width - CARD_GAP)}px`;
  return true;
}
document.addEventListener("scroll", () => {
  if (card.classList.contains("loose")) placeCard();
  if (sudaSelected && !floatOver(sudaCard, sudaSelected)) closeSudaCard();
}, true);

// The Suda's dialog has a card of its own for its words: a modal dialog leaves all outside it
// inert (the page's card too, which stays as it was, behind it), so it's inside the dialog, a
// popover over the word. Its ×, a click anywhere else in the dialog, or Escape closes it (and
// only it: the dialog, a click outside it or Escape again).
let sudaCard = null;      // the card (made as first wanted)
let sudaSelected = null;  // the word it's for
async function openSudaCard(w) {
  closeSudaCard();
  if (!sudaCard) {
    sudaCard = el("aside");
    sudaCard.id = "suda-card";
    sudaCard.setAttribute("aria-live", "polite");
    const close = el("button", "card-close", "×");
    close.setAttribute("aria-label", tr("Close"));
    close.addEventListener("click", closeSudaCard);
    sudaCard.append(close, el("div", "card-body"));
  }
  const body = sudaCard.lastChild;
  sudaDialog.append(sudaCard);
  sudaSelected = w;
  w.classList.add("selected");
  sudaCard.hidden = false;
  const id = wordId(w);
  if (wordLoaded.has(id)) renderCard(wordLoaded.get(id), body);
  else {
    const skel = el("div", "card-skel");
    for (let i = 0; i < 5; i++) skel.append(el("span"));
    body.replaceChildren(el("h2", null, w.dataset.lookup), skel);
  }
  body.scrollTop = 0;
  floatOver(sudaCard, w, true);
  if (wordLoaded.has(id)) return;
  try {
    const data = await fetchWord(w);
    if (sudaSelected === w) { renderCard(data, body); floatOver(sudaCard, w); }
  } catch (err) {
    if (sudaSelected === w) body.replaceChildren(el("p", "note", tr("Could not load: {error}", { error: err.message })));
  }
}
function closeSudaCard() {
  if (!sudaSelected) return false;
  sudaSelected.classList.remove("selected");
  unwrapLookup(sudaSelected);
  sudaSelected = null;
  try { sudaCard.hidePopover(); } catch {}
  sudaCard.hidden = true;
  return true;
}

// (Placed again as the list changes size about it: rows drawn for the first time, a font come.)
new ResizeObserver(() => { if (cardHost && !glides.length) placeCard(); }).observe(list);
// (Inside the verse, its clicks are its own: not a tap on the verse, which would seek.)
card.addEventListener("click", (e) => e.stopPropagation());
window.addEventListener("resize", () => placeCard({ again: true }));
// An open card moves between the margin and its word as what decides it changes: the width, or
// the σχόλια, a paraphrase or focused mode turned on or off (classes on the body).
let cardWasInPage = cardInPage();
function cardMoves() {
  if (cardWasInPage === (cardWasInPage = cardInPage())) return;
  placeCard({ again: true });
}
for (const mq of [cardFloats, cardBesideScholia, cardBesidePara]) mq?.addEventListener?.("change", cardMoves);
new MutationObserver(cardMoves).observe(document.body, { attributes: true, attributeFilter: ["class"] });

function closeCard(keepSuda = false) {
  selected?.classList.remove("selected");
  unwrapLookup(selected);
  selected = null;
  if (!keepSuda) sudaDialog?.close();
  card.hidden = true;
  unhostCard();
}

// Words anywhere else: a part's heading (a prayer's name), a paraphrase (Gaza's
// under a line, a paraphrase's paragraphs), the σχόλια, the Suda's entries. Tapped, the word under the finger is found in its text, put in
// a span of its own (as the text's words are, "w"), and looked up (/api/lookup, fetchWord);
// the span goes again as the card closes or another word's opens. A paraphrase's word is
// parsed in its place, as the text's are (/api/paraword): its place goes with it.
const LOOKUP_IN = ".part-head .part-name, .verse .para, .verse .ps, .para-passage .para-body, .para-paragraph .para-body, .para-argument .para-body, #scholia-body .sch, .suda-dialog .greek, .suda-dialog h3";
const GREEK_WORD = /[\p{Script=Greek}\p{M}’'᾽ʼ\u00ad]/u;  // (\u00ad: where it may go on in the next line, shared.js)
// The word at a point of the page: its text node, and where in it it begins and ends; or null.
function wordAt(x, y, zone) {
  let node, offset;
  if (document.caretPositionFromPoint) ({ offsetNode: node, offset } = document.caretPositionFromPoint(x, y) ?? {});
  else ({ startContainer: node, startOffset: offset } = document.caretRangeFromPoint?.(x, y) ?? {});
  if (node?.nodeType !== Node.TEXT_NODE || !zone.contains(node)) return null;
  const s = node.data;
  let a = offset, b = offset;
  while (a > 0 && GREEK_WORD.test(s[a - 1])) a--;
  while (b < s.length && GREEK_WORD.test(s[b])) b++;
  while (a < b && /[’'᾽ʼ\p{M}]/u.test(s[a])) a++;  // (a word begins with its letter)
  const word = whole(s.slice(a, b));
  if (!/\p{L}/u.test(word)) return null;
  const range = document.createRange();
  range.setStart(node, a);
  range.setEnd(node, b);
  // (the finger on the word, not past the end of its line)
  if (![...range.getClientRects()].some((r) => x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3)) return null;
  return { node, a, b, word, range };
}
function lookupAt(x, y, zone) {
  const at = wordAt(x, y, zone);
  if (!at) return null;
  const { node, a, b, word, range } = at;
  const span = el("span", "w lw");
  span.dataset.lookup = word;
  const place = paraPlace(node, a, b);
  if (place) span.dataset.paraword = place;
  const was = printed.get(node);  // (a part's name, shown in capitals: looked up as printed)
  const [from, to] = was == null ? [] : [printedAt(node, a), printedAt(node, b)];
  unfilled(() => range.surroundContents(span));
  if (was != null) {
    span.dataset.lookup = was.slice(from, to);
    printed.set(node, was.slice(0, from));
    printed.set(span.firstChild, was.slice(from, to));
    if (span.nextSibling) printed.set(span.nextSibling, was.slice(to));
  }
  return span;
}
// The place of a paraphrase's word (its text node's a to b), "book/paraphrase/line/word" (word:
// the whitespace chunk of its line or passage, paraWords), or null: not a paraphrase's, or
// not alone in its chunk (words a dash joins: only the first is parsed).
function paraPlace(node, a, b) {
  const holder = node.parentElement?.closest("[data-words]");
  if (!holder) return null;
  const before = document.createRange(), label = holder.querySelector(":scope > .lines");
  label ? before.setStartAfter(label) : before.setStart(holder, 0);
  before.setEnd(node, a);
  const head = whole(before.toString()), lead = /\S*$/.exec(head)[0], tail = /^\S*/.exec(whole(node.data.slice(b)))[0];
  if (/\p{L}/u.test(lead + tail)) return null;
  const n = head.slice(0, head.length - lead.length).split(/\s+/).filter(Boolean).length;
  return `${holder.dataset.words}/${Number(holder.dataset.at ?? 0) + n}`;
}
// The pointer over one of them: a hand, as over the text's own words (which have it by CSS).
let pointed = null;  // the zone with a word under the pointer
let pointing = null;  // the last move, looked at once a frame
function pointAt(zone) {
  if (pointed === zone) return;
  pointed?.classList.remove("on-word");
  pointed = zone;
  zone?.classList.add("on-word");
}
document.addEventListener("pointermove", (e) => {
  if (e.pointerType === "touch") return;
  if (!pointing) {
    requestAnimationFrame(() => {
      const { target, clientX, clientY } = pointing;
      pointing = null;
      const zone = target.closest?.(LOOKUP_IN);
      pointAt(zone && wordAt(clientX, clientY, zone) ? zone : null);
    });
  }
  pointing = e;
}, { passive: true });
function unwrapLookup(w) {
  if (!w?.classList.contains("lw") || !w.parentNode) return;
  const parent = w.parentNode;
  const was = printed.has(w.firstChild) ? shownText(parent) : null;  // (a part's name, one text again)
  unfilled(() => {
    w.replaceWith(...w.childNodes);
    parent.normalize();
  });
  if (was != null) printed.set(parent.firstChild, was);
}
document.addEventListener("click", (e) => {
  const lw = e.target.closest?.(".lw");
  if (lw) {  // (the word looked up: tapped again, the card closes)
    e.stopImmediatePropagation();  // (nor the click-off that closes the card)
    e.preventDefault();
    if (lw.closest(".part-head")) pickPart(null);
    if (lw === selected) closeCard(true);
    else if (lw === sudaSelected) closeSudaCard();
    return;
  }
  const zone = e.target.closest?.(LOOKUP_IN);
  if (!zone || String(window.getSelection?.() ?? "")) return;  // (text being selected, not a tap)
  const w = lookupAt(e.clientX, e.clientY, zone);
  if (!w) return;
  e.stopImmediatePropagation();  // (not a tap on its verse, which would seek, nor a click off the card)
  e.preventDefault();
  const head = zone.closest(".part-head");
  if (head) pickPart(head);  // (as a tap on the heading does, for the bookmark button)
  zone.closest(".suda-dialog") ? openSudaCard(w) : openCard(w);
}, true);

// Capture phase, so a word click doesn't also reach the verse's seek handler.
list.addEventListener("click", (e) => {
  const w = e.target.closest(".w");
  if (!w) return;
  e.stopPropagation();
  w === selected ? closeCard() : openCard(w);
}, true);
document.getElementById("card-close").addEventListener("click", closeCard);

// Clicking off the card closes it (a click on another word opens that word's card instead;
// clicks in the player bar leave it open). On the text, that click only closes the card:
// it doesn't also jump the audio.
document.addEventListener("click", (e) => {
  if (!selected || card.contains(e.target) || e.target.closest?.(".w, #player, #focus-controls, .sch-btn, .suda-dialog")) return;
  // (the σχόλια read beside a word's card leave it open; one of their own words' closes as any other)
  if (e.target.closest?.("#scholia") && !scholiaPanel.contains(selected)) return;
  closeCard();
  if (list.contains(e.target)) {
    e.stopPropagation();
    e.preventDefault();
  }
}, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && selected && !sudaDialog?.open) closeCard(); });

// Track which verse's text the pointer is on; leaving a held verse resumes playback.
// On a touch screen a tap counts: the tapped verse holds until a tap elsewhere.
list.addEventListener("mouseover", (e) => {
  const text = e.target.closest(".text");
  if (text) hovered = entryOf.get(e.target.closest(".sent")) ?? entryOf.get(text.closest(".verse")) ?? null;
});
list.addEventListener("mouseout", (e) => {
  const text = e.target.closest(".text");
  if (!text || text.contains(e.relatedTarget)) return;
  hovered = null;
  if (heldBy) {
    clearHold();
    playAudio();
  }
});

try { holdOnHover.checked = localStorage.getItem("holdOnHover") !== "0"; } catch {}  // on by default
holdOnHover.addEventListener("change", () => {
  try { localStorage.setItem("holdOnHover", holdOnHover.checked ? "1" : "0"); } catch {}
  if (!holdOnHover.checked) { clearHold(); update(); }
});

// Playback speed, remembered per browser (the pitch kept: the browser's default). The
// default rate too, so a recording loaded later (the next book) plays at it.
const speed = document.getElementById("speed");
function setSpeed(v) {
  if (!Number.isFinite(v) || v <= 0) return;
  const clamped = Math.min(2.5, Math.max(0.5, v));
  audio.defaultPlaybackRate = audio.playbackRate = clamped;
  speed.value = String(clamped);
  document.getElementById("speed-label").textContent = `${clamped}×`;
}
try { const v = parseFloat(localStorage.getItem("speed")); if (Number.isFinite(v) && v > 0) setSpeed(v); } catch {}
speed.addEventListener("change", () => {
  setSpeed(parseFloat(speed.value));
  try { localStorage.setItem("speed", speed.value); } catch {}
});

// The bars' heights, for focused mode to fit the verses between them (style.css). Their
// size on screen, which includes the Interface size (CSS zoom).
function measureBars() {
  for (const [id, name] of [["topbar", "--topbar-h"], ["player", "--player-h"]]) {
    const h = document.getElementById(id).getBoundingClientRect().height;
    document.documentElement.style.setProperty(name, `${h}px`);
  }
}
if (typeof ResizeObserver === "function") {
  const bars = new ResizeObserver(measureBars);
  for (const id of ["topbar", "player"]) bars.observe(document.getElementById(id));
}
measureBars();

// After a size change in the Aa menu (theme.js): refit focused mode, the card and the view.
document.addEventListener("sizechange", () => {
  measureBars();
  placeCard({ again: true });
  if (!focusedMode() && current >= 0 && follow.checked) centerRow(verses[current].el);
});

// Focused mode toggle (F), remembered per browser.
function applyFocused() {
  document.body.classList.toggle("focused", focused.checked && DATA?.form !== "prose");
  try { localStorage.setItem("focused", focused.checked ? "1" : "0"); } catch {}
  if (focusedMode()) window.scrollTo(0, 0);
  else if (current >= 0) centerRow(verses[current].el);
}
try { focused.checked = localStorage.getItem("focused") === "1"; } catch {}
focused.addEventListener("change", applyFocused);
applyFocused();

// Don't fight the reader: pause auto-follow for a few seconds after a manual scroll.
for (const ev of ["wheel", "touchmove"]) {
  window.addEventListener(ev, () => { lastUserScroll = Date.now(); }, { passive: true });
}

// Focused mode: scrolling (wheel or swipe) steps through the verses (the page itself
// doesn't scroll there).
const WHEEL_STEP = 60;      // px of wheel travel per verse
const WHEEL_LOCK_MS = 450;  // after a step, one gesture (or trackpad momentum) won't step again...
const WHEEL_QUIET_MS = 150; // ...until the wheel has been still this long
let wheelSum = 0, wheelStepAt = 0, wheelLastAt = 0;

function stepsVerses(e) {
  if (!focusedMode() || !verses.length) return false;
  return !e.target.closest?.("#scholia, #card, #player, #topbar");
}
function stepBy(dir) { seekTo(Math.min(Math.max(focusIdx + dir, 0), verses.length - 1)); }

window.addEventListener("wheel", (e) => {
  if (!e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !stepsVerses(e)) return;
  e.preventDefault();
  const now = Date.now();
  const quiet = now - wheelLastAt > WHEEL_QUIET_MS;
  wheelLastAt = now;
  if (quiet) wheelSum = 0;
  else if (now - wheelStepAt < WHEEL_LOCK_MS) return;
  else if (Math.abs(e.deltaY) < 4) return;  // the dying tail of trackpad momentum
  wheelSum += e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1);
  if (Math.abs(wheelSum) >= WHEEL_STEP) {
    stepBy(Math.sign(wheelSum));
    wheelSum = 0;
    wheelStepAt = now;
  }
}, { passive: false });

let touchFrom = null;  // {x, y} where a one-finger swipe began
window.addEventListener("touchstart", (e) => {
  touchFrom = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
window.addEventListener("touchmove", (e) => {
  if (!touchFrom || e.touches.length !== 1) return;
  const dy = touchFrom.y - e.touches[0].clientY;
  if (dy && stepsVerses(e)) e.preventDefault();  // no native scroll or bounce
}, { passive: false });
window.addEventListener("touchend", (e) => {
  if (!touchFrom) return;
  const t = e.changedTouches[0];
  const dx = touchFrom.x - t.clientX, dy = touchFrom.y - t.clientY;
  touchFrom = null;
  if (Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx) && stepsVerses(e)) stepBy(Math.sign(dy));
});

// Stepping keeps the play state: a paused reader stays paused on the new verse.
function stepBack() {
  // Within the first 1.5 s of a verse, go to the previous one; otherwise restart this one.
  const i = verseAt(audio.currentTime);
  seekTo(i > 0 && audio.currentTime - verses[i].start < 1.5 ? i - 1 : Math.max(i, 0));
}
function stepForward() {
  seekTo(Math.min(verseAt(audio.currentTime) + 1, verses.length - 1));
}

document.getElementById("prev").addEventListener("click", stepBack);
document.getElementById("next").addEventListener("click", stepForward);

// Focused-mode controls: previous, play/pause, next.
for (const [id, action] of [["fc-prev", stepBack], ["fc-play", togglePlay], ["fc-next", stepForward]]) {
  document.getElementById(id).addEventListener("click", (e) => { e.stopPropagation(); action(); });
}

// Media bar: play/pause (hover-hold aware), timeline and volume.
const seek = document.getElementById("seek");
const timeNow = document.getElementById("time-now");
const timeTotal = document.getElementById("time-total");
const volume = document.getElementById("volume");
let seeking = false;  // the timeline thumb is being dragged

function fmtTime(s) {
  if (!Number.isFinite(s)) return "0:00";
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
function fillRange(input) {
  const max = Number(input.max) || 1;
  input.style.setProperty("--pct", `${(Number(input.value) / max) * 100}%`);
}
// The timeline spans the whole file, or, where the recording reads more than is shown (a
// chapter of a book of the Bible read through, a range of verses), only the verses shown:
// a stretch of the file per run of consecutive verses, the stretches laid end to end.
let spans = null;  // [[from, to], ...] in the file's seconds
function setSpans() {
  spans = null;
  if (!(DATA?.clip || RANGE) || !verses.length) return;
  spans = [];
  for (const v of verses) {  // (in the order heard)
    const run = spans.at(-1);
    if (run && v.start - run[1] < 1) run[1] = Math.max(run[1], v.end);
    else spans.push([v.start, v.end]);
  }
}
const timelineLength = () => (spans ? spans.reduce((n, [a, b]) => n + b - a, 0) : audio.duration || verses.at(-1)?.end || 0);  // (not loaded yet: its last verse's end)
function toTimeline(t) {  // a time in the file -> a place on the timeline
  if (!spans) return t;
  let at = 0;
  for (const [a, b] of spans) {
    if (t < a) return at;
    if (t <= b) return at + t - a;
    at += b - a;
  }
  return at;
}
function fromTimeline(x) {  // and back
  if (!spans) return x;
  for (const [a, b] of spans) {
    if (x <= b - a) return a + x;
    x -= b - a;
  }
  return spans.at(-1)[1];
}
function setTimelineRange() {
  setSpans();
  seek.max = timelineLength();
  timeTotal.textContent = fmtTime(timelineLength());
  showTimeline(audio.currentTime);
  showPositionState();
}

function showTimeline(t) {
  if (!seeking) seek.value = toTimeline(t);
  timeNow.textContent = fmtTime(seeking ? Number(seek.value) : toTimeline(t));
  fillRange(seek);
}

// The lock screen's position bar, likewise.
function showPositionState() {
  if (!spans || !("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
  try {
    navigator.mediaSession.setPositionState({ duration: timelineLength(), playbackRate: audio.playbackRate,
                                              position: Math.min(toTimeline(audio.currentTime), timelineLength()) });
  } catch {}
}
for (const ev of ["play", "pause", "seeked", "ratechange"]) audio.addEventListener(ev, showPositionState);

document.getElementById("play").addEventListener("click", togglePlay);
audio.addEventListener("durationchange", setTimelineRange);
seek.addEventListener("input", () => { seeking = true; showTimeline(audio.currentTime); });
seek.addEventListener("change", () => {
  seeking = false;
  clearHold();
  released = null;
  audio.currentTime = fromTimeline(Number(seek.value));
  lastUserScroll = 0;
  update();
});

function showVolume() {
  volume.value = audio.muted ? 0 : audio.volume;
  fillRange(volume);
  document.body.classList.toggle("muted", audio.muted || audio.volume === 0);
}
volume.addEventListener("input", () => {
  audio.volume = Number(volume.value);
  audio.muted = audio.volume === 0;
});
document.getElementById("mute").addEventListener("click", () => {
  if (audio.volume === 0) audio.volume = 0.5;  // unmuting from zero: make it audible
  audio.muted = !audio.muted;
});
audio.addEventListener("volumechange", () => {
  showVolume();
  try { localStorage.setItem("volume", JSON.stringify({ v: audio.volume, m: audio.muted })); } catch {}
});
try {
  const saved = JSON.parse(localStorage.getItem("volume"));
  if (saved && typeof saved === "object") {
    if (Number.isFinite(saved.v)) audio.volume = Math.min(1, Math.max(0, saved.v));
    if (typeof saved.m === "boolean") audio.muted = saved.m;
  }
} catch {}
showVolume();

// Buttons don't keep keyboard focus after a click, so Space stays play/pause (rather
// than pressing the last-clicked button again on top of it).
for (const b of document.querySelectorAll(".tbtn, #focus-controls button, #size-button, #grammar-button, .size-step, .toggle, #scholia-close, #scholia-line")) {
  b.addEventListener("mousedown", (e) => e.preventDefault());
}

// The grammars' contents.
document.getElementById("grammar-button").addEventListener("click", () => openGrammar(CONTENTS));

// The top bar's title and book, each in the longest form that fits: "Ὁμήρου Ἰλιάς", then
// "Ἰλιάς", then "Ἰλ."; "Ῥαψῳδία Α (1)", then "Α (1)", then "Α". The pairs are tried each
// shortened a step before either goes two (so "Ἰλιάς Α (1)" before "Ἰλ. Ῥαψῳδία Α (1)"), by
// how far they're shortened in all, and where it's the same, the book given way rather than
// the title ("Ἰλιάς Α" before "Ἰλ. Α (1)"); the first that fits is kept, and looked for
// again as the room changes (the window, the Interface size, the font). Beside a chapter's
// theme ("10. Διάκρισις") the title's longest form, with the author, is the first to go.
const topbarForms = { eyebrow: [""], "book-label": [""] };
let bookThemed = false;
function setForms(id, forms) {
  topbarForms[id] = [...new Set(forms.filter(Boolean))];
  if (!topbarForms[id].length) topbarForms[id] = [""];
  fitTopbar();
}
function fitTopbar() {
  const title = document.getElementById("eyebrow"), book = document.getElementById("book-label");
  const tf = topbarForms.eyebrow, bf = topbarForms["book-label"];
  const show = (t, b) => {
    title.querySelector(".long").textContent = titled(tf[t]);
    book.querySelector(".long").textContent = titled(bf[b]);
  };
  const over = (el) => el.offsetParent !== null && el.scrollWidth > el.clientWidth + 0.5;
  const pairs = [];
  for (let t = 0; t < tf.length; t++) for (let b = 0; b < bf.length; b++) {
    if (!(bookThemed && t === 0 && b > 0 && tf.length > 1)) pairs.push([t, b]);
  }
  pairs.sort((p, q) => Math.max(...p) - Math.max(...q) || p[0] + p[1] - (q[0] + q[1]) || p[0] - q[0]);
  for (const [t, b] of pairs) {
    show(t, b);
    if (!over(title) && !over(book)) return;
  }
  // (none fits: the shortest, cut with an ellipsis)
}
addEventListener("resize", fitTopbar);
document.addEventListener("sizechange", fitTopbar);
// And when the bar's other things come or go (the book picker, shown only after its label
// is fitted; the download button; the title's menu arrow), which the window doesn't notice.
// (A frame later: refitting changes the sizes watched.)
if (typeof ResizeObserver === "function") {
  let queued = false;
  const labels = new ResizeObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fitTopbar(); });
  });
  for (const id of ["eyebrow", "book-label"]) labels.observe(document.getElementById(id));
}
document.fonts?.ready.then(fitTopbar);
document.fonts?.addEventListener?.("loadingdone", fitTopbar);  // (the Greek, which comes as it's first needed)
function showTitle(long, title, short) {
  setForms("eyebrow", [long, title, short]);
}
// A book's shortest name: its numeral letter, or its number ("Α", "5").
function tinyLabel(label, n) {
  return label?.match(/\s(\p{Script=Greek}{1,2})$/u)?.[1] ?? label?.match(/\s(\d+)$/)?.[1] ?? String(n);
}

// What each book of the text has (/api/features), kept for its first opening's first paint (boot.js):
// asked for once the page is up, once a day.
async function keepFeatures() {
  const key = `meta:${TEXT}`;
  try {
    if (!(DATA?.books.length > 1) || JSON.parse(localStorage.getItem(key))?.featuresAsked === isoDate()) return;
    const r = await fetch(`/api/features/${encodeURIComponent(TEXT)}`);
    if (!r.ok) return;
    const { usual, but } = await r.json(), meta = JSON.parse(localStorage.getItem(key));
    if (meta) localStorage.setItem(key, JSON.stringify({ ...meta, usualFeatures: usual, bookFeatures: but, featuresAsked: isoDate() }));
  } catch {}
}

// The bar as it's fitted, kept for the next opening's first paint (boot.js): the title, and every
// book's label in the form this one's has.
function keepBar(books) {
  if (!books?.length) return;
  try {
    const shown = (id) => document.querySelector(`#${id} .long`).textContent;
    const key = `meta:${TEXT}`, meta = JSON.parse(localStorage.getItem(key));
    if (!meta) return;
    const form = topbarForms["book-label"].findIndex((s) => titled(s) === shown("book-label"));
    meta.bar = {
      width: innerWidth, title: shown("eyebrow"),
      books: books.length < 2 ? {} : Object.fromEntries(books.map((b) => [b.n, titled(bookForms(b)[form] ?? bookForms(b).at(-1))])),
    };
    localStorage.setItem(key, JSON.stringify(meta));
  } catch {}
}
addEventListener("pagehide", () => keepBar(DATA?.books));
document.addEventListener("visibilitychange", () => { if (document.hidden) keepBar(DATA?.books); });

// A book's label in its forms, the longest first.
const bookForms = (b) => [...new Set((b.theme ? [`${b.n}. ${b.theme}`, String(b.n)]
  : [longLabel(b.label, b.n), shortLabel(b.label, b.n), tinyLabel(b.label, b.n)]).filter(Boolean))];

// Book picker (hidden for a work in one piece): a menu of links to the other books, by
// their full names, or by number and theme where they have one ("10. Διάκρισις", the
// Gerontikon's chapters).
function fillBooks(books) {
  bookMenu.replaceChildren(...books.map((b) => {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(b.n === BOOK));
    const a = document.createElement("a");
    a.href = readerHref(TEXT, b.n);
    a.textContent = b.theme ? `${b.n}. ${b.theme}` : longLabel(b.label, b.n);
    li.append(a);
    return li;
  }));
  const here = books.find((b) => b.n === BOOK);
  bookThemed = !!here?.theme;
  setForms("book-label", here ? bookForms(here) : []);
  bookPicker.hidden = books.length < 2;
}
// A dropdown: the button opens its menu (kept on screen, at the current item); a tap
// elsewhere, Escape or tabbing away closes it; the arrow keys move through it.
function dropdown(picker, button, menu) {
  const open = () => {
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    menu.style.left = "";  // shift it left if it would run off the right edge
    const over = menu.getBoundingClientRect().right - (innerWidth - 16);
    if (over > 0) menu.style.left = `${-over}px`;
    const here = menu.querySelector('[aria-selected="true"]');
    if (here) menu.scrollTop = here.offsetTop - (menu.clientHeight - here.offsetHeight) / 2;
    (here ?? menu.firstElementChild)?.querySelector("a").focus({ preventScroll: true });
  };
  const close = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };
  button.addEventListener("click", () => (menu.hidden ? open() : close()));
  menu.addEventListener("click", (e) => { if (e.target.closest("a")) savePlace(); });
  document.addEventListener("pointerdown", (e) => { if (!picker.contains(e.target)) close(); });
  picker.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) { e.preventDefault(); close(); button.focus(); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !menu.hidden) {
      e.preventDefault();
      const links = [...menu.querySelectorAll("a")];
      const i = links.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
      links[Math.min(Math.max(i, 0), links.length - 1)]?.focus();
    }
  });
  // (A click elsewhere is left to pointerdown: Safari doesn't focus a clicked button, so a
  // click on the picker's own button would look like leaving.)
  picker.addEventListener("focusout", (e) => {
    if (e.relatedTarget && !picker.contains(e.relatedTarget)) close();
  });
}
dropdown(bookPicker, bookSelect, bookMenu);

// The title, in a book of a collection (a Testament): a menu of the collection's books,
// each opening at the chapter last read in it.
const titleSelect = document.getElementById("title-select");
const titleMenu = document.getElementById("title-menu");
function fillTitles(texts) {
  titleSelect.disabled = !texts?.length;
  titleMenu.replaceChildren(...(texts ?? []).map((t) => {
    const li = el("li");
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(t.slug === TEXT));
    const a = el("a", null, t.title);
    a.href = readerHref(t.slug, lastBook(t.slug) ?? 1);
    li.append(a);
    return li;
  }));
}
dropdown(document.getElementById("title-picker"), titleSelect, titleMenu);

// Space is play/pause, whatever has the focus: taken before anything else sees it, on its
// way down and up (a focused button or checkbox would act on it as it comes up, a menu as it
// goes down), and once per press (held, it doesn't repeat).
window.addEventListener("keydown", (e) => {
  if (e.key !== " " || e.isComposing || grammarDialog?.open || streamDialog?.open) return;  // (there it scrolls, or presses a button)
  e.preventDefault();
  e.stopImmediatePropagation();
  if (!e.repeat) togglePlay();
}, true);
window.addEventListener("keyup", (e) => {
  if (e.key !== " " || grammarDialog?.open || streamDialog?.open) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

document.addEventListener("keydown", (e) => {
  // Typing in the line box is left alone; on a slider the arrow keys move the slider.
  if (e.target.closest?.('input[type="text"], textarea, select, #book-picker, #size-picker')) return;
  if (e.target.type === "range" && e.key.startsWith("Arrow")) return;
  if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); stepBack(); }
  else if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); stepForward(); }
  else if (e.ctrlKey || e.metaKey || e.altKey) return;
  else if ((e.key === "f" || e.key === "F") && !document.body.classList.contains("no-audio") && DATA?.form !== "prose") {
    focused.checked = !focused.checked;
    applyFocused();
  } else if ((e.key === "s" || e.key === "S") && hasScholia) {
    if (document.body.classList.contains("scholia-popup")) closeScholia();
    else if (popupMode()) { if (focusIdx >= 0 && verses[focusIdx].scholia) openScholiaPopup(noteKey(rowOf(verses[focusIdx]))); }
    else switchScholia(!showScholia.checked);
  }
});

// Remember where you were: the audio position per book, saved while listening and on
// leaving, restored (paused) on the next visit; without a recording, what's at the middle of
// the screen (a number of pixels would be another place with another width, size or translation).
// Storage may be unavailable.
const placeKey = () => `place:${TEXT}:${BOOK}`;
let restored = false;  // don't overwrite the saved place before it has been restored
let lastSaved = 0;

// The row at the middle of the screen, and how far down it: "row:<which>:<v or t>:<its line>:<0 to 1>"
// (v a verse or paragraph, t a translation's or paraphrase's passage). At the top: "scroll:0".
function middlePlace() {
  if (scrollY < 40) return "scroll:0";
  const mid = innerHeight / 2;
  for (const [i, li] of [...list.children].entries()) {
    const r = li.getBoundingClientRect();
    if (!r.height || r.bottom < mid) continue;
    const from = li.dataset.from ?? passages.find((p) => p.el === li)?.from;
    if (from == null) continue;
    return `row:${i}:${li.dataset.from != null ? "v" : "t"}:${from}:${Math.min(Math.max((mid - r.top) / r.height, 0), 1).toFixed(3)}`;
  }
  return null;  // (past the text: at its foot)
}
// Goes there: false if there's nothing to go to. (By its line where the rows aren't as they were; and
// as it used to be kept, "scroll:<y>".)
function goToMiddlePlace(saved) {
  const old = /^scroll:(\d+)$/.exec(saved ?? "");
  if (old) {
    if (!(old[1] > 0)) return false;
    window.scrollTo(0, Number(old[1]));
    return goToMiddlePlace(middlePlace());
  }
  const [, i, kind, from, part] = /^row:(\d+):([vt]):(-?\d+):([\d.]+)$/.exec(saved ?? "") ?? [];
  if (!kind) return false;
  const lineOf = (li) => (kind === "v" ? li.dataset.from : li.dataset.from == null ? passages.find((p) => p.el === li)?.from : null);
  const is = (li) => !!li && String(lineOf(li)) === from && li.getClientRects().length > 0;
  const el = is(list.children[i]) ? list.children[i] : [...list.children].find(is) ?? shownFor(Number(from));
  if (!el) return false;
  landing(el, () => {
    const r = el.getBoundingClientRect();
    window.scrollBy({ top: r.top + r.height * Number(part) - innerHeight / 2, behavior: "instant" });
  });
  return true;
}

function savePlace() {
  savePlanPlace();
  if (!restored) return;
  try {
    if (!DATA?.audio) {
      // (read to the bottom: from the top again next time)
      const end = scrollY >= document.documentElement.scrollHeight - innerHeight - 40;
      localStorage.setItem(placeKey(), (!end && middlePlace()) || "scroll:0");
    } else if (Number.isFinite(audio.currentTime)) localStorage.setItem(placeKey(), audio.currentTime.toFixed(2));
  } catch {}
  lastSaved = Date.now();
}

// At the end of a chapter (or of a range of verses): go on to what follows, play it again,
// or stop, as the button by the line box says (remembered per browser; stop by default). Going on is to the next
// chapter where the recording reads on into it (a book of the Bible), else the text's next
// book (the Odyssey's next, its own recording), else the next text of its collection (the
// Testament's next book); at the end of all, or of a range, it stops.
// Stop (the default), continue (only where there's a next to go on to) or repeat: the choice
// is kept, and where it can't be had (continue, at the end of all), this text stops.
const END_MODES = {
  stop: "At the end: stop",
  continue: "At the end: go on to the next chapter or book",
  repeat: "At the end: play this chapter again",
};
const END_NEXT = { stop: "stop", continue: "go on to the next chapter or book", repeat: "play this chapter again" };
let endChoice = "stop";
try { const m = localStorage.getItem("endMode"); if (m && Object.hasOwn(END_MODES, m)) endChoice = m; } catch {}
const endModes = () => Object.keys(END_MODES).filter((m) => m !== "continue" || nextPlace());
function showEndMode() {
  const modes = endModes();
  const mode = modes.includes(endChoice) ? endChoice : "stop";
  const then = modes[(modes.indexOf(mode) + 1) % modes.length];
  endMode.dataset.mode = mode;
  endMode.title = tr("{mode} (click for: {then})", { mode: tr(END_MODES[mode]), then: tr(END_NEXT[then]) });
  endMode.setAttribute("aria-label", tr(END_MODES[mode]));
}
showEndMode();
endMode.addEventListener("click", () => {
  const modes = endModes();
  endChoice = modes[(modes.indexOf(endMode.dataset.mode) + 1) % modes.length];
  try { localStorage.setItem("endMode", endChoice); } catch {}
  showEndMode();
  toast(tr(END_MODES[endMode.dataset.mode]));  // (in words: the icons alone are easily mistaken)
});
audio.addEventListener("ended", () => atEnd());

function nextPlace() {
  if (RANGE || !DATA) return null;
  if (DATA.next) return { text: TEXT, book: DATA.next, same: true };  // (the same recording)
  const i = DATA.books.findIndex((b) => b.n === BOOK);
  if (i >= 0 && i + 1 < DATA.books.length) return { text: TEXT, book: DATA.books[i + 1].n };
  const members = DATA.collectionTexts ?? [];
  const k = members.findIndex((m) => m.slug === TEXT);
  if (k >= 0 && k + 1 < members.length) return { text: members[k + 1].slug, book: 1 };
  return null;
}

let ending = false;
function atEnd() {
  if (ending || carrying || !verses.length) return;
  ending = true;
  if (PLAN && RANGE && planPartHeard()) { ending = false; return; }
  const next = endMode.dataset.mode === "continue" ? nextPlace() : null;
  if (endMode.dataset.mode === "repeat") seekTo(0, { play: true });
  else if (next) carryOn(next);
  else audio.pause();
  ending = false;
}

// What follows, shown in place, playing on (no new page: a page loaded in the background
// may not play, and a phone drops its player notification with the old page): where it's
// the same recording read on, untouched; else its own recording, from its start. It's
// fetched as the chapter's last verse begins, so it's there when it's wanted. This
// chapter's place is set back to its start: it has been read through.
let carrying = false;
let nextChapter = null;  // {key, data}: what follows, on its way
function prefetchNext() {
  const next = nextPlace();
  if (!next) return;
  const key = `${next.text}/${next.book}`;
  if (nextChapter?.key === key) return;
  nextChapter = { key, data: fetch(apiFor(next.book, next.text)).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    .then((data) => (data && data.book === next.book ? data : null)) };
}
async function carryOn(next) {
  if (carrying) return;
  carrying = true;
  const playing = isPlaying() || audio.ended;
  try { localStorage.setItem(placeKey(), verses[0].start.toFixed(2)); } catch {}
  prefetchNext();
  const data = await nextChapter?.data;
  nextChapter = null;
  if (!data) {  // (not to be had: its page, as before)
    location.href = readerHref(next.text, next.book, null, next.same ? { at: audio.currentTime.toFixed(2) } : {});
    return;
  }
  TEXT = next.text;
  BOOK = data.book;
  history.replaceState(null, "", readerHref(TEXT, BOOK));
  render(data);  // (its own recording: loaded here)
  setTimelineRange();
  update();
  setupMediaSession();
  loadMarks();
  if (!next.same) {  // from the start of its own recording (past any introduction)
    const start = verses.length && verses[0].start > 1 ? Math.max(0, verses[0].start - LEAD_IN) : 0;
    whenAudioReady(() => {
      audio.currentTime = start;
      if (playing) playAudio().catch(() => {});
      update();
    });
  } else if (playing && audio.paused) {
    playAudio().catch(() => {});
  }
  carrying = false;
}

// Got to the end last time (the last verse reached, or heard): opened again from the beginning.
function reachedEnd(t) {
  const last = verses.at(-1);
  return verses.length > 1 && last && t >= last.start - 0.05;
}
// (Come back to with the back button, the page as it was left: likewise.)
window.addEventListener("pageshow", (e) => {
  if (!e.persisted || !DATA?.audio || RANGE || !audio.paused || !reachedEnd(audio.currentTime)) return;
  seekTo(0, { play: false });
  if (!focusedMode()) centerRow(verses[0].el);
});

function restorePlace() {
  if (V_FROM) return goToLinked();
  let saved = null;
  try { saved = localStorage.getItem(placeKey()); } catch {}
  if (!DATA.audio) {
    goToMiddlePlace(saved);
    restored = true;
    return;
  }
  const opened = Date.now();
  let t = CARRY_AT ?? parseFloat(saved);
  if (!CARRY_AT && reachedEnd(t)) t = 0;
  // Not opened before: at the first verse (past any introduction, or the chapters before
  // it in a recording of the whole book).
  if (!(t > 0) && verses.length && verses[0].start > 1) t = Math.max(0, verses[0].start - LEAD_IN);
  // Show the place at once; the recording is moved there once it can be.
  const at = t > 0 ? verseAt(t) : -1;
  if (at >= 0 && !focusedMode()) centerRow(verses[at].el);
  const apply = () => {
    if (t > 0 && (!audio.duration || t < audio.duration)) audio.currentTime = t;
    restored = true;
    update();
    if (CARRY_AT) playAudio().catch(() => {});  // the browser may want a tap first: then it waits, there
    // (the recording can be a while coming: the reader may have scrolled on since)
    if (current >= 0 && !focusedMode() && lastUserScroll <= opened) centerRow(verses[current].el);
  };
  whenAudioReady(apply);
}

// Setting currentTime before the audio's metadata is known may be ignored. (Not where nothing
// is fetched until it's played, mustAskToStream: the browsers that has start from there.)
function whenAudioReady(fn) {
  if (audio.readyState >= 1 || audio.preload === "none") fn();
  else audio.addEventListener("loadedmetadata", fn, { once: true });
}

// Opened at a verse (?v=40): go there, paused, and mark it. Then the address loses the
// verse, so a reload comes back to wherever reading got to. A range (?v=40-60) starts
// at its beginning and keeps its address; its place isn't saved over the book's.
function goToLinked() {
  // (a bookmark's place in a prose section: its sentence, or its segment and that's first sentence)
  const placeTarget = () => {
    const el = PLACE && placeOfAt(PLACE);
    return el && { el, entry: entryOf.get(el.matches(".sent") ? el : el.querySelector(".sent")) ?? null };
  };
  if (PLAN && RANGE && MARK) {  // (a bookmark made in the plan's day: at its verse)
    const target = placeTarget() ?? (DATA.cite === "section" && MARK === "0" ? prologue
      : DATA.cite === "section" || DATA.cite === "label" ? refs.find((r) => r.ref === MARK)
      : refs.find((r) => r.ref === MARK && r.div === BOOK));
    planRestored = true;
    if (target) {
      if (!focusedMode() || !target.entry) centerRow(target.el);
      locate(target.el);
      if (target.entry) whenAudioReady(() => { audio.currentTime = target.entry.start; update(); });
      history.replaceState(null, "", location.href.replace(/&(mark|s)=[^&]*/g, ""));  // (a reload: the place reached)
      return;
    }
  }
  if (PLAN && RANGE && restorePlanPlace()) return;
  const target = RANGE ? refs[0] : V_TO ? null : placeTarget() ?? (DATA.cite === "section" ? findSection(V_FROM)
    : DATA.cite === "label" ? refs.find((r) => r.ref === V_FROM) ?? findLabel(V_FROM) : findLine(V_FROM));
  if (!target) {
    if (!RANGE) history.replaceState(null, "", readerHref(TEXT, BOOK));
    restored = !RANGE;
    return;
  }
  if (!focusedMode() || !target.entry) centerRow(target.el);
  noteTap(target.el.closest("li.verse") ?? target.el, target.el.getBoundingClientRect().top);
  if (!RANGE) {
    locate(target.el);
    history.replaceState(null, "", readerHref(TEXT, BOOK));
  }
  if (target.entry) {
    whenAudioReady(() => {
      audio.currentTime = target.entry.start;
      restored = !RANGE;
      update();
    });
  } else {
    restored = !RANGE;
  }
}

audio.addEventListener("timeupdate", () => { if (Date.now() - lastSaved > 3000) savePlace(); });
for (const ev of ["pause", "seeked"]) audio.addEventListener(ev, savePlace);
window.addEventListener("pagehide", savePlace);
window.addEventListener("scroll", () => { if (!DATA?.audio && Date.now() - lastSaved > 1000) savePlace(); },
                        { passive: true });
document.addEventListener("visibilitychange", () => { if (document.hidden) savePlace(); });

// Lock screen, notification and headset controls: play/pause, and the track buttons step
// a verse.
function setupMediaSession() {
  if (!("mediaSession" in navigator) || !DATA.audio) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: DATA.books.find((b) => b.n === BOOK)?.label ?? DATA.title, artist: DATA.author ?? "",
    album: DATA.title,
    artwork: [{ src: "icons/icon-512.png", sizes: "512x512", type: "image/png" }],
  });
  const actions = {
    play: () => { if (!isPlaying()) togglePlay(); },
    pause: () => { if (isPlaying()) togglePlay(); },
    previoustrack: stepBack,
    nexttrack: stepForward,
    seekto: (d) => { clearHold(); audio.currentTime = fromTimeline(d.seekTime); update(); },
  };
  for (const [action, handler] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch {}  // not all are supported
  }
}

// Bookmarks: the button in the top bar marks the verse being read, or unmarks it if it is
// marked already: the verse playing if it is on screen, else the one last tapped, else
// the one at the reading position. In prose, the very place: the sentence playing, else
// the sentence (or segment, without a recording) where it was tapped or where the reading
// position is; its section is the one it is in ("0" before the first: the prologue), and
// "at" names the place in it, "line" or "line.sentence". A verse opened by a link counts
// as tapped. Marked verses carry a ribbon; the library lists them.
const bookmarkButton = document.getElementById("bookmark");
let marks = new Map();  // ref -> bookmark, in this book
let tappedRow = null, tappedAt = 0, tappedY = 0;  // tappedY: in the page (not the viewport)

function noteTap(li, y) {
  tappedRow = li;
  tappedAt = Date.now();
  tappedY = y + scrollY;
}
list.addEventListener("pointerdown", (e) => {
  const li = e.target.closest("li.verse");
  if (li) noteTap(li, e.clientY);
});

function onScreen(row) {
  const r = row.getBoundingClientRect();
  const top = document.getElementById("topbar").getBoundingClientRect().bottom;
  return r.height > 0 && r.bottom > top && r.top < barTop();
}
// The top of the media bar, or with none (the prayers) the foot of the window.
function barTop() {
  const bar = document.getElementById("player").getBoundingClientRect();
  return bar.height ? bar.top : innerHeight;
}

// The verse (row) to mark, and its reference: a line, or for prose the place in the
// paragraph (seg: the sentence or segment, for its words and to light it).
function markTarget() {
  if (pickedHead?.isConnected && onScreen(pickedHead)) {  // (a part picked by its heading)
    const li = rowOfRef(pickedHead.dataset.ref);
    if (li) return { li, ref: pickedHead.dataset.ref };
  }
  const cur = current >= 0 ? verses[current] : null;
  const tapped = tappedRow && Date.now() - tappedAt < 60000 && onScreen(tappedRow);
  const playing = cur && cur.line > 0 && onScreen(cur.el);
  let li = playing ? rowOf(cur) : tapped ? tappedRow : readingRow();
  // Prose being recited: the sentence playing.
  if (playing && cur.row) return proseMark(li, cur.el);
  const probe = li === tappedRow ? tappedY - scrollY : innerHeight * 0.4;
  if (li && !li.dataset.ref && !li.classList.contains("prose-para")) li = li.nextElementSibling?.closest("li.verse");
  if (!li) return null;
  if (!li.classList.contains("prose-para")) return li.dataset.ref ? { li, ref: li.dataset.ref } : null;
  // The last sentence (segment) begun above the probe, else the paragraph's first.
  const places = [...li.querySelectorAll(".sent")];
  if (!places.length) places.push(...li.querySelectorAll(".seg[data-line]"));
  let pick = places[0];
  for (const p of places) if ((p.getClientRects()[0]?.top ?? Infinity) <= probe + 1) pick = p;
  return pick ? proseMark(li, pick) : null;
}
function proseMark(li, place) {
  const seg = place.closest(".seg");
  if (!seg?.dataset.line || Number(seg.dataset.line) <= 0) return null;  // (the title)
  // (parts named, the prayers: the part, as its heading marks it)
  if (DATA.cite === "label") return { li, ref: seg.dataset.ref, seg: place };
  // (the Bible's paragraphs: the verse, marked as it is line by line)
  if (DATA.paragraphs) return seg.dataset.ref ? { li, ref: seg.dataset.ref, seg } : null;
  const at = seg.dataset.line + (place.dataset.part != null ? `.${place.dataset.part}` : "");
  return { li, ref: seg.dataset.ref, at, seg: place };
}
// A mark's key in this book's marks: its section, and its place in it if it names one.
const markKey = (m) => (m.at ? `${m.ref}@${m.at}` : m.ref);
// A place named by a bookmark's "at": its sentence, else its segment.
function placeOfAt(at) {
  const [line, part] = String(at).split(".");
  if (!/^-?\d+$/.test(line)) return null;
  const sel = `.seg[data-line="${line}"]`;
  return (part != null && list.querySelector(`${sel} .sent[data-part="${Number(part)}"]`))
    || list.querySelector(sel);
}
// The mark on the target: on its very place, or one made on its section before marks
// named places.
function markOn(t) {
  const have = marks.get(markKey(t));
  if (have || !t.at) return have;
  const old = marks.get(t.ref);
  return old && !old.at ? old : undefined;
}

// "Α 40" in a work in books lettered Α–Ω, "5.12" in other books, "17a" in a single work;
// before the first section, "prologue" ("5 prologue").
function placeLabel(ref) {
  const prologue = ref === "0" && DATA.cite !== "label";
  if (prologue) ref = tr("prologue");
  const b = DATA.books.find((x) => x.n === BOOK);
  if (DATA.books.length < 2 || !b) return ref;
  const m = b.label?.match(/\s(\p{Script=Greek}{1,2})$/u);
  return m ? `${m[1]} ${ref}` : prologue ? `${BOOK} ${ref}` : `${BOOK}.${ref}`;
}

function rowOfRef(ref) {
  return refs.find((r) => r.ref === ref)?.el.closest("li.verse") ?? null;
}

function showMarks() {
  for (const e of list.querySelectorAll(".bookmarked")) e.classList.remove("bookmarked");
  // (a part named by a heading: the ribbon on its heading)
  for (const h of list.querySelectorAll(".part-head")) h.classList.toggle("bookmarked", marks.has(h.dataset.ref));
  if (DATA?.cite !== "label") {
    for (const m of marks.values()) {
      // (a place in prose: the ribbon on its sentence, level with the line it starts on)
      const at = m.at && placeOfAt(m.at);
      (at ?? (m.ref === "0" ? prologue?.el : DATA?.paragraphs ? refs.find((r) => r.ref === m.ref && r.div === BOOK)?.el : rowOfRef(m.ref)))?.classList.add("bookmarked");
    }
  }
  showMarkButton();
}
function showMarkButton() {
  const t = DATA && markTarget();
  const on = !!(t && markOn(t));
  bookmarkButton.setAttribute("aria-pressed", String(on));
  bookmarkButton.title = on ? tr("Remove the bookmark on this verse") : tr("Bookmark this verse");
}

async function toggleBookmark() {
  if (!DATA) return;
  const t = markTarget();
  if (!t) return toast(tr("Scroll to a verse to bookmark it"));
  if (t.li.dataset.div) return toast(tr("Open its chapter to bookmark this verse"));
  const label = `${DATA.title} ${placeLabel(t.ref)}`;
  const have = markOn(t);
  try {
    if (have) {
      await bookmarksApi.remove(have.id);
      marks.delete(markKey(have));
      toast(`${tr("Bookmark removed")} · ${label}`);
    } else {
      const words = shownText(t.seg ?? t.li.querySelector(".text"), ".ref-mark")  // (not the section numbers)
        .replace(/\s+/g, " ").trim();
      const mark = await bookmarksApi.add({
        text: TEXT, book: BOOK, ref: t.ref, ...(t.at ? { at: t.at } : {}), title: DATA.title, label,
        snippet: words.length > 90 ? `${words.slice(0, 88).trimEnd()}…` : words,
        ...(PLAN && RANGE ? { plan: { id: PLAN.id, day: PLAN.day, part: PLAN.part } } : {}),
      });
      marks.set(markKey(mark), mark);
      toast(`${tr("Bookmarked")} · ${label}`);
    }
  } catch {
    return toast(tr("Couldn't save the bookmark"));  // (the browser won't store: a private window, full)
  }
  showMarks();
  locate(t.at || DATA.paragraphs ? t.seg : t.li);
}
// A flash on where the position box or a bookmark went, or what was just marked.
function locate(target) {
  target.classList.remove("located");
  void target.offsetWidth;
  target.classList.add("located");
  setTimeout(() => target.classList.remove("located"), 1800);
}

// A tap on a ribbon is a tap on what it marks: its sentence (or its row) lights and the
// recording goes there, as if the text itself were pressed (without a recording, it
// flashes). The ribbons are drawn (::before), not elements: a tap is on one if it falls
// on where one is drawn, give or take a finger's width.
list.addEventListener("click", (e) => {
  const li = e.target.closest("li.verse");
  if (!li) return;
  const hit = [li, ...li.querySelectorAll(".bookmarked")].find((m) => m.classList.contains("bookmarked") && onRibbon(li, m, e));
  if (!hit) return;
  e.stopPropagation();
  const entry = entryOf.get(hit) ?? entryOf.get(hit.querySelector(".sent"));
  const i = entry ? verses.indexOf(entry) : -1;
  if (i >= 0) seekTo(i);
  else locate(hit);
}, true);
function onRibbon(li, marked, e) {
  const cs = getComputedStyle(marked, "::before");
  if (cs.content === "none" || cs.display === "none" || Number(cs.opacity) === 0) return false;
  const r = li.getBoundingClientRect();
  const x = r.left + li.clientLeft + parseFloat(cs.left);
  const y = r.top + li.clientTop + parseFloat(cs.top) + (parseFloat(cs.marginTop) || 0);
  const slop = 10;
  return e.clientX >= x - slop && e.clientX <= x + parseFloat(cs.width) + slop
    && e.clientY >= y - slop && e.clientY <= y + parseFloat(cs.height) + slop;
}

function loadMarks() {
  bookmarksApi.list()
    .then((all) => {
      marks = new Map(all.filter((b) => b.text === TEXT && b.book === BOOK).map((b) => [markKey(b), b]));
      showMarks();
    })
    .catch(() => {});
}
bookmarkButton.addEventListener("click", toggleBookmark);
bookmarkButton.addEventListener("mousedown", (e) => e.preventDefault());
let markFrame = 0;
const queueMarkButton = () => {
  if (!markFrame) markFrame = requestAnimationFrame(() => { markFrame = 0; showMarkButton(); });
};
window.addEventListener("scroll", queueMarkButton, { passive: true });
list.addEventListener("click", queueMarkButton);
document.addEventListener("keydown", (e) => {
  if ((e.key === "b" || e.key === "B") && !e.ctrlKey && !e.metaKey && !e.altKey
      && !e.target.closest?.('input[type="text"], textarea')) toggleBookmark();
});

// Installable app: the service worker caches the reader for offline use (sw.js).
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});

// While the book loads: its title and books from the last visit (so the top bar doesn't
// change when moving between books), and grey lines where the text will be (shown only
// if loading takes a moment).
try {
  const meta = JSON.parse(localStorage.getItem(`meta:${TEXT}`));
  if (meta?.title) {
    showTitle(meta.eyebrow ?? meta.title, meta.title, meta.short);
    fillBooks(meta.books ?? []);
    fillTitles(meta.collectionTexts);
  }
  // And its download button, at once (in the place read.html kept for it).
  if (meta?.downloads?.[BOOK]) {
    showDownloadButton({ download: meta.downloads[BOOK], text: meta.text ?? TEXT, title: meta.title, book: BOOK },
                       meta.books?.find((b) => b.n === BOOK)?.label);
  }
} catch {}
list.classList.add("loading");
for (let i = 0; i < 14; i++) {
  const li = el("li", "skel");
  li.append(el("span", "sk-num"), el("span", "sk-line"), el("span", "sk-line sk-sub"));
  li.style.setProperty("--w", `${62 + ((i * 37) % 30)}%`);
  list.append(li);
}

// A reading plan's day (&plan=…&day=…&part=…, from the library; its reading shown as a
// range or selection): said above the verses, and at their end, its next part, or marking
// the day read (as the recording reaches the end of its last part, too) and the next day.
const MARK = PARAMS.get("mark");  // (opened from a bookmark made in the plan: its verse)
const PLACE = PARAMS.get("s");  // (opened from a bookmark on a place in prose: its "at")
const PLAN = PARAMS.get("plan") && { id: PARAMS.get("plan"), day: Number(PARAMS.get("day")) || 1, part: Number(PARAMS.get("part")) || 0 };
let plan = null;  // that plan, once fetched
function showPlan() {  // (at once, with the text: the plans are kept on the device)
  if (!PLAN || !RANGE) return;
  plan = deviceStore.get("plans").find((p) => p.id === PLAN.id) ?? null;
  planNotes();
}
function planNotes() {
  const parts = plan?.portions[PLAN.day - 1]?.parts;
  if (!parts) return;
  const top = el("p", "plan-note-top");
  const home = el("a", null);
  home.append(el("span", "plan-readings", plan.title), ` ${tr("in {n} days", { n: plan.days })}`);
  home.href = "./";
  // (the day's readings, then which of them this is)
  // (the Greek in its own font, a little apart: a breathing at its start crowds the colon)
  top.append(`${tr("Reading plan")}: `, home, ` · ${tr("day {n}", { n: PLAN.day })}:`, el("span", "plan-readings", plan.portions[PLAN.day - 1].label));
  (document.querySelector(".range-note") ?? list).before(top);
  // (its link, to the whole chapter or book, leaves the plan: a part may be the whole chapter)
  const leave = document.querySelector(".range-note a");
  if (leave) leave.textContent = tr("exit reading plan");
  // (and which of the day's readings this page is, after its name)
  if (parts.length > 1) document.querySelector(".range-note .greek-name")?.after(` (${tr("part {n} of {total}", { n: PLAN.part + 1, total: parts.length })})`);
  showPlanEnd();
}
function showPlanEnd() {
  document.querySelector(".plan-end")?.remove();
  const parts = plan.portions[PLAN.day - 1].parts;
  const box = el("div", "plan-end");
  const link = (text, href, cls) => {
    const a = el("a", cls, text);
    a.href = href;
    return a;
  };
  // Back: the day's part before, else the last part of the day before.
  const back = PLAN.part > 0 ? [PLAN.day, PLAN.part - 1] : PLAN.day > 1 ? [PLAN.day - 1, plan.portions[PLAN.day - 2].parts.length - 1] : null;
  if (back) {
    const p = plan.portions[back[0] - 1].parts[back[1]];
    box.append(link(`‹ ${tr("Back to")}: ${back[0] !== PLAN.day ? `${tr("Day {n}", { n: back[0] })}, ` : ""}${p.label}`, planHref(plan, ...back)));
  }
  if (PLAN.part + 1 < parts.length) {
    box.append(link(`${tr("Continue reading plan")}: ${parts[PLAN.part + 1].label} ›`, planHref(plan, PLAN.day, PLAN.part + 1), "primary"));
  } else if (plan.done.includes(PLAN.day)) {
    const read = el("button", "done-mark", `✓ ${tr("Day {n} read", { n: PLAN.day })}`);
    read.title = tr("Tap to unmark");
    read.addEventListener("click", () => markPlanDay(false));
    const next = planNext(plan);
    box.append(read, next ? link(`${tr("Day {n}", { n: next })}: ${planLabel(plan, next)} ›`, planHref(plan, next), "primary")
      : el("span", "plan-msg", tr("Plan finished")), link(tr("Acroaterium"), "./"));
  } else {
    const mark = el("button", "primary", tr("Mark day {n} read", { n: PLAN.day }));
    mark.addEventListener("click", () => markPlanDay(true));
    box.append(mark);
  }
  list.after(box);
}
// A reading of the day (&lect=YYYY-MM-DD, from the library's day's readings): its day said
// above the verses, "Ἀνάγνωσμα τῆς Ἡμέρας: Wednesday of the 10th Week of Luke · 25th of
// November", and what it is read as (Ἀπόστολος).
const LECT = /^\d{4}-\d\d-\d\d$/.test(PARAMS.get("lect") ?? "") ? PARAMS.get("lect") : null;
// Its day's data: as the library kept it, else as asked for with the book (boot.js), waited for a
// moment; without it, the date alone.
async function readingsOfDay() {
  if (!LECT || PLAN) return null;
  const kept = keptReadings.get();
  if (kept?.date === LECT) return kept;
  return inTime((window.lectionaryRequest ?? fetch(`/api/lectionary/${LECT}`)).then((r) => (r.ok ? r.json() : null)), 800);
}
function showLectionaryDay(data) {
  if (!LECT || PLAN) return;
  const top = el("p", "plan-note-top lect-note-top");
  const home = el("a", "plan-readings", data?.title ?? tr("Readings of the day"));
  home.href = "./";
  top.append(home, ": ", ...(data && lectionaryDay(data) ? [`${lectionaryDay(data)} · `] : []), longDate(LECT));
  // (which of the day's readings this is: the one linking to this text and selection)
  const here = data?.readings.find((r) => {
    const to = r.href && oldReaderLink(r.href);
    return to && to.text === TEXT && to.v === PARAMS.get("v");
  });
  if (here?.kind) top.append(" · ", el("span", "plan-readings", here.kind));
  (document.querySelector(".range-note") ?? list).before(top);
}
// Where reading got to in the plan's day (planPlace): saved as the book's place is, and
// a part opened again (from the library) goes back there.
let planRestored = false;
function savePlanPlace() {
  if (!PLAN || !RANGE || !planRestored) return;
  const at = DATA?.audio && Number.isFinite(audio.currentTime) ? Number(audio.currentTime.toFixed(2)) : middlePlace() ?? "scroll:0";
  setPlanPlace(PLAN.id, { day: PLAN.day, part: PLAN.part, at });
}
function restorePlanPlace() {
  const saved = planPlace(PLAN.id);
  planRestored = true;
  if (saved?.day !== PLAN.day || saved.part !== PLAN.part || saved.at == null) return false;
  if (typeof saved.at === "string") {
    goToMiddlePlace(saved.at);
    return true;
  }
  const first = verses[0]?.start ?? 0, last = verses.at(-1)?.end ?? Infinity;
  if (!(saved.at > first && saved.at < last)) return false;  // (at the start, or past the end: from the start)
  const i = verseAt(saved.at);
  if (i >= 0 && !focusedMode()) centerRow(verses[i].el);
  whenAudioReady(() => {
    audio.currentTime = saved.at;
    update();
  });
  return true;
}

async function markPlanDay(done) {
  const saved = await plansApi.mark(PLAN.id, PLAN.day, done).catch(() => undefined);
  if (saved === undefined) return;  // (refused: left as it was)
  if (!plan) return;
  plan.done = saved?.done ?? (done ? [...new Set([...plan.done, PLAN.day])] : plan.done.filter((d) => d !== PLAN.day));
  showPlanEnd();
}
// The recording at the end of a part: the day read, if it's the last; else on to the next
// part (the next chapter, on its own page), shown in place and playing on, as carryOn
// does. True if it goes on.
function planPartHeard() {
  const parts = plan?.portions[PLAN.day - 1]?.parts;
  if (!parts) return false;
  if (PLAN.part + 1 < parts.length) {
    planNextPart();
    return true;
  }
  if (!plan.done.includes(PLAN.day)) markPlanDay(true);
  return false;
}
async function planNextPart() {
  if (carrying) return;
  carrying = true;
  const part = plan.portions[PLAN.day - 1].parts[PLAN.part + 1];
  const playing = isPlaying() || audio.ended, src = audio.src;
  try {
    const r = await fetch(apiFor(part.book, part.text));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    let data = await r.json();
    TEXT = part.text;
    BOOK = data.book;
    setSpec(part.v);
    RANGE = null;
    for (const e of document.querySelectorAll(".range-note, .plan-note-top, .plan-end")) e.remove();
    if (SELECTION && data.cite === "verse") data = await select(data);  // (else render takes the range)
    PLAN.part++;
    history.replaceState(null, "", planHref(plan, PLAN.day, PLAN.part));
    planRestored = true;
    savePlanPlace();
    render(data);
    setTimelineRange();
    update();
    setupMediaSession();
    loadMarks();
    planNotes();
    if (!verses.length) return;
    // (the same recording read on, already there: left playing, unmoved)
    const start = verses[0].start > 1 ? Math.max(0, verses[0].start - LEAD_IN) : 0;
    whenAudioReady(() => {
      if (audio.src !== src || Math.abs(audio.currentTime - verses[0].start) > 1.5) audio.currentTime = start;
      if (playing && audio.paused) playAudio().catch(() => {});
      update();
    });
  } catch {
    location.href = planHref(plan, PLAN.day, PLAN.part + 1);  // (its page, as a link would)
  } finally {
    carrying = false;
  }
}

const readings = readingsOfDay();
(window.bookRequest ?? fetch(API))
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
  .then((data) => (SELECTION && data.cite === "verse" ? select(data) : data))
  .then(async (data) => [data, await readings])
  // (what stands above the text is drawn with it, before its place is found: nothing pushes it down after)
  .then(([data, day]) => { render(data); showPlan(); showLectionaryDay(day); setTimelineRange(); update(); restorePlace(); setupMediaSession(); loadMarks(); (window.requestIdleCallback ?? setTimeout)(keepFeatures); })
  .catch((err) => {
    list.classList.remove("loading");
    list.textContent = navigator.onLine === false || err instanceof TypeError
      ? tr("This isn't available offline yet: open it once while online, and it will be.")
      : tr("Could not load this text: {error}", { error: err.message });
  });
