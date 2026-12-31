// Library: reading plans, bookmarks, then the texts by category (from /api/library), each linking to the
// reader. A work in several books, or a collection (a Testament), folds out its list
// when its title is tapped; the place last opened in each is marked.
const root = document.getElementById("library");
const marksBox = document.getElementById("bookmarks");
const plansBox = document.getElementById("plans");
let libraryData = null;

// Majuscule in scriptio continua (the Aa menu's Script: shared.js): the texts' names, their
// books', the bookmarks' words and the plans' readings, their Greek only (a book's number
// stays as it is); not the interface's own words.
const NAMES = ".library h1, .work-title, .work-author, .member-row, .book-list a, .book-list-name, .chapters a, "
  + ".mark-label, .mark-snippet, .plan-reading";
// In a Byzantine minuscule the titles are in capitals: the page's, the texts' and their books'.
const TITLES = ".library h1, .work-title, .member-row, .book-list a, .book-list-name, .chapters a, .mark-label";
keepCarved(document.querySelector("main"), (n) => n.parentElement.closest(NAMES), carveGreek, TITLES);

// The page's name, Ἀκροατήριον: its meaning in its tooltip, and in a passing message when
// it's tapped (a phone has nothing to hover with).
for (const named of document.querySelectorAll(".library h1, .library .sub")) {
  named.addEventListener("click", () => toast(document.querySelector(".library h1").title, { long: true }));
}

const CHEVRON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" ' +
  'stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M6 9l6 6 6-6"/></svg>';

const slugOf = (t) => t.slug;
// The book to open a text at: the one last opened, if it still has it, else its first.
function bookFor(t) {
  const n = lastBook(slugOf(t));
  return t.books.some((b) => b.n === n) ? n : t.books[0]?.n ?? 1;
}
function hrefFor(t) {
  return readerHref(slugOf(t), bookFor(t));
}
// A collection opens at the text last opened in it (at that text's last book).
function memberFor(c) {
  const slug = lastText(c.collection);
  return c.texts.find((t) => slugOf(t) === slug) ?? c.texts[0];
}

// A work in several books (or a collection, or a book of chapters within it): its whole
// title row is a button that folds its list out under it, with a chevron that turns.
// Open folds are remembered for the visit (sessionStorage), so coming back keeps them.
function foldKey(id) { return `fold:${id}`; }
function isOpen(id) {
  try { return sessionStorage.getItem(foldKey(id)) === "1"; } catch { return false; }
}
function foldRow(id, cls, content, panel) {
  const b = el("button", cls);
  b.append(...content);
  b.insertAdjacentHTML("beforeend", CHEVRON);
  b.lastElementChild.classList.add("fold-mark");
  const open = isOpen(id);
  b.setAttribute("aria-expanded", String(open));
  panel.hidden = !open;
  b.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    b.setAttribute("aria-expanded", String(!panel.hidden));
    try { sessionStorage.setItem(foldKey(id), panel.hidden ? "0" : "1"); } catch {}
  });
  return b;
}

// A text's books as links, by their full names (the one last opened marked); a
// collection's chapters as a grid of numbers.
// Where every book's name starts with the same word (Ῥαψῳδία Α, Ῥαψῳδία Β, …), the word is
// said once, above them, and each is just its letter and number: Α (1). A book with a theme
// (the Gerontikon's chapters) has it after them, in wider columns, and in
// the English interface in English under it.
function bookLinks(t, cls) {
  const ul = el("ul", cls);
  const here = bookFor(t);
  const word = cls === "book-list" && t.books.length > 1 && t.books[0].label?.split(" ")[0];
  const shared = word && t.books.every((b) => b.label?.startsWith(`${word} `)) ? word : null;
  if (shared) {
    ul.classList.add("short");
    ul.append(el("li", "book-list-name", shared));
  }
  if (cls === "book-list" && t.books.some((b) => b.theme)) ul.classList.add("themed");
  for (const b of t.books) {
    const name = shared ? `${b.label.slice(shared.length + 1)} (${b.n})` : longLabel(b.label, b.n);
    const a = el("a", null, cls === "chapters" ? String(b.n) : name);
    if (b.theme && cls === "book-list") {
      const theme = el("span", "book-theme", b.theme);
      if (b.themeEn && UI_LANG === "en") theme.append(" ", el("span", "book-theme-en", b.themeEn));
      a.replaceChildren(el("span", "book-n", name), " ", theme);
    }
    if (shared) a.title = longLabel(b.label, b.n);
    a.href = readerHref(slugOf(t), b.n);
    if (b.label && cls === "chapters") a.title = b.label;
    if (b.n === here && lastBook(slugOf(t))) a.setAttribute("aria-current", "true");
    const li = el("li");
    li.append(a);
    // A book with a recording of its own (the Iliad's, the Odyssey's): its own download.
    const own = cls === "book-list" && t.downloads?.find((d) => d.n === b.n);
    const button = own && downloadButton([[`${slugOf(t)}/${b.n}`, own.size]], longLabel(b.label, b.n), { compact: true });
    if (button) li.append(button);
    ul.append(li);
  }
  return ul;
}

// Downloads, to read and hear offline (offline.js), a recording at a time: a book of the
// Iliad or Odyssey, a Bible book, a dialogue. A button at the end of a row (downloadButton,
// offline.js); the rows of a work in several books, and of a Testament, have one for all
// their downloads, which queues them; a book of the Iliad or Odyssey has its own.
const downloadsOf = (t) => (t.downloads ?? []).map((d) => [`${slugOf(t)}/${d.n}`, d.size]);

// A row with a download button (if any) at the end.
function withDownload(row, items, name, cls) {
  const b = downloadButton(items, name);
  if (!b) return row;
  const line = el("div", cls);
  line.append(row, b);
  return line;
}

// The downloads button, by the search: its panel has what's kept on this device and what can
// be; a dot on it while anything is on its way, or has stopped.
const downloadsOpen = document.getElementById("downloads-button");
downloadsOpen.addEventListener("click", openPanel);
// (And in words under the heading, while no texts & notes are on this device nor on their way,
// whatever recordings are.)
const downloadsOffer = document.getElementById("downloads-offer");
downloadsOffer.firstElementChild.addEventListener("click", openPanel);
function showDownloads() {
  const all = [...downloadStatuses.values()];
  const busy = localStatus?.state === "running" || ["running", "queued"].includes(picturesState().state) || all.some((s) => s.state === "running" || s.state === "queued");
  const failed = localStatus?.state === "failed" || picturesState().state === "failed" || all.some((s) => s.state === "failed");
  if (busy || failed) downloadsOpen.dataset.state = busy ? "running" : "failed";
  else delete downloadsOpen.dataset.state;
  downloadsOffer.firstElementChild.textContent = tr("Download texts & notes to read offline");
  downloadsOffer.hidden = !localSupported || localAsked() || !!localKept();
  downloadsOpen.title = tr("Downloads");
  downloadsOpen.setAttribute("aria-label", downloadsOpen.title);
  if (panel?.open) fillPanel();
}

// The downloads panel, in two sections, each with its own buttons for all of it on its
// heading's line: the library's texts and notes, a part at a time (not to be chosen in the app,
// which comes with them all); then the recordings, every one saved or on its way, by name,
// each with its state, a pause or resume button and a bin.
const downloadNames = new Map();  // "<slug>/<n>" -> [name, size]
let panel = null;
const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
const RESUME_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v11M7 10.5l5 5 5-5M5.5 19.5h13"/></svg>';
const BIN_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l1 13h9l1-13M10 10v6M14 10v6"/></svg>';
// A bin at a row's end: tapped again within a few seconds to confirm. (Which one is waiting
// for that is kept apart from the button: the rows are drawn afresh as a download goes on.)
let armedBin = null;  // {id, timer}
const disarmBin = () => { clearTimeout(armedBin?.timer); armedBin = null; };
function binButton(id, title, bytes, onConfirm, label = null) {  // (label: a button in words, not a bin)
  const armed = armedBin?.id === id;
  const bin = el("button", (label ? "download remove-all" : "icon-btn remove") + (armed ? " armed" : ""));
  bin.dataset.part = id;
  if (armed) bin.textContent = bytes ? tr("Tap again to remove {size}", { size: formatSize(bytes) }) : tr("Tap again to remove");
  else if (label) bin.textContent = label;
  else bin.innerHTML = BIN_ICON;
  bin.title = title;
  bin.setAttribute("aria-label", armed ? `${title}: ${bin.textContent}` : title);
  bin.addEventListener("click", () => {
    const confirmed = armedBin?.id === id;
    disarmBin();
    if (confirmed) onConfirm();
    else armedBin = { id, timer: setTimeout(() => { armedBin = null; if (panel?.open) fillPanel(); }, 4000) };
    fillPanel();
  });
  return bin;
}
// The texts' bin, while other parts are kept or on their way: greyed, and a tap says why for
// a while, under the texts' name.
let textsNote = null;  // its timer, while it shows
const hideTextsNote = () => { clearTimeout(textsNote); textsNote = null; };
function lockedBin(id, title) {
  const bin = el("button", "icon-btn remove locked");
  bin.dataset.part = id;
  bin.innerHTML = BIN_ICON;
  bin.title = title;
  bin.setAttribute("aria-label", title);
  bin.setAttribute("aria-disabled", "true");  // (not disabled: it's to be tapped, for the reason)
  bin.addEventListener("click", () => {
    disarmBin();
    hideTextsNote();
    textsNote = setTimeout(() => { textsNote = null; if (panel?.open) fillPanel(); }, 8000);
    fillPanel();
  });
  return bin;
}
function openPanel() {
  if (!panel) {
    panel = createDialog("dl-panel");
    document.body.append(panel);
  }
  disarmBin();
  hideTextsNote();
  fillPanel();
  panel.showModal();
  if (localSupported) {
    loadLocalManager().then(async (m) => { partSizes = await m.sizes() ?? partSizes; if (panel.open) fillPanel(); }).catch(() => {});
    loadPictureStore().then((p) => p.info()).catch(() => {});
  }
}
// The recordings' heading, with what can be done with all of them: said in the buttons to be the
// recordings', as the library's own are said to be its texts' and notes'.
function recordingsHead(keys, total) {
  const line = el("li", "dl-row dl-all"), tools = el("span", "dl-tools");
  const having = (...states) => keys.filter((k) => states.includes(downloadStatuses.get(k).state));
  const waiting = having("running", "queued"), paused = having("partial", "failed");
  const add = (cls, text, onClick) => {
    const b = el("button", cls, text);
    b.addEventListener("click", onClick);
    tools.append(b);
    return b;
  };
  if (paused.length) add("download", tr("Resume all"), () => startDownload(paused));
  if (waiting.length) add("download", tr("Pause all"), () => offline.pause(waiting));
  const unfinished = keys.filter((k) => downloadStatuses.get(k).state !== "done");
  if (unfinished.length && unfinished.length < keys.length) {  // (with some finished: else it's all of them)
    add("download remove-all", tr("Remove queued"), () => offline.remove(unfinished))
      .title = tr("Cancel every download not finished (running, waiting or paused), and what it had saved");
  }
  const label = total ? tr("Remove all recordings ({size})", { size: formatSize(total) }) : tr("Remove all recordings");
  tools.append(binButton("recordings", label, total, () => offline.remove(keys), label));
  line.append(el("span", "dl-section", tr("Recordings")), tools);
  return line;
}
function fillPanel() {
  const ORDER = { running: 0, queued: 1, failed: 2, partial: 3, done: 4 };
  const keys = [...downloadStatuses.keys()].sort((a, b) =>
    (ORDER[downloadStatuses.get(a).state] ?? 5) - (ORDER[downloadStatuses.get(b).state] ?? 5)
    || (downloadNames.get(a)?.[0] ?? a).localeCompare(downloadNames.get(b)?.[0] ?? b));
  const total = [...downloadStatuses.values()].reduce((n, s) => n + (s.have ?? 0), 0);
  const pictures = picturesState();
  const texts = localKept() + (pictures.state === "none" ? 0 : pictures.have);
  const head = el("div", "dl-head");
  const close = el("button", "dl-close", "×");
  close.setAttribute("aria-label", tr("Close"));
  close.addEventListener("click", () => panel.close());
  head.append(el("h2", null, tr("Downloads")), el("span", "dl-total", keys.length || texts ? formatSize(total + texts) : ""), close);
  const list = el("ul", "dl-list");
  const parts = [...partRows(), ...pictureRow()];
  list.append(...parts);
  if (keys.length) list.append(recordingsHead(keys, total));
  for (const key of keys) {
    const s = downloadStatuses.get(key);
    const [name, size] = downloadNames.get(key) ?? [key, s.size];
    const pct = size ? `${Math.floor((100 * (s.state === "done" ? size : s.have)) / size)}%` : "";
    const text = { running: tr("{pct} of {size}", { pct, size: formatSize(size) }), queued: tr("queued"), failed: tr("stopped"),
                   partial: s.have ? tr("paused at {pct}", { pct }) : tr("paused"), done: formatSize(size) }[s.state] ?? "";
    const row = el("li", "dl-row");
    row.append(el("span", "dl-name", name), el("span", "dl-state", text));
    if (s.state !== "done") {
      const go = el("button", "icon-btn");
      const waiting = s.state === "running" || s.state === "queued";
      go.innerHTML = waiting ? PAUSE_ICON : RESUME_ICON;
      go.title = waiting ? tr("Pause {name}", { name }) : tr("Resume {name}", { name });
      go.setAttribute("aria-label", go.title);
      go.addEventListener("click", () => (waiting ? offline.pause([key]) : startDownload([key])));
      row.append(go);
    }
    row.append(binButton(key, tr("Remove {name}", { name }), s.state === "done" ? size : s.have, () => offline.remove([key])));
    list.append(row);
  }
  if (!keys.length && !parts.length) list.append(el("li", "dl-empty", tr("Nothing downloaded.")));
  // (On an iPhone not run from the Home Screen: Safari clears it all after a week unused.)
  const note = offline.needsHomeScreen && (keys.length || texts)
    ? [el("div", "dl-note", tr("To keep downloads, add the reader to your Home Screen (Share → Add to Home Screen) and open it from there."))] : [];
  const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.part : null;
  const scrolled = panel.querySelector(".dl-list")?.scrollTop ?? 0;
  for (const n of [...panel.children]) if (!n.classList.contains("dl-menu")) n.remove();  // (a button's menu stays open)
  panel.prepend(head, ...note, list);
  list.scrollTop = scrolled;
  if (focused) panel.querySelector(`[data-part="${focused}"]`)?.focus();
}

// The library's parts (local/manager.js's), each with a download button as the recordings
// have (offline.js), and over them one for them all. The texts come with any of the others,
// and none is kept without them; so the definitions with the Suda, read on their cards.
const PART_NAMES = {
  texts: "Texts", translations: "Paraphrases & translations", words: "Definitions & parsing",
  suda: "Suda", scholia: "Scholia & commentaries", grammar: "Grammar",
};
const PARTS = Object.keys(PART_NAMES);
let partSizes = null;
function partRows() {
  if (window.nativeApp) {
    if (!localKept()) return [];
    const row = el("li", "dl-row"), what = el("span", "dl-name-box");
    what.append(el("span", "dl-name", tr("Every text in the library")),
                el("span", "dl-sub", tr("With their notes and parsing; they come with the app")));
    row.append(what, el("span", "dl-state", formatSize(localKept())));
    return [el("li", "dl-section", tr("Texts & notes")), row];
  }
  if (!localSupported) return [];
  const held = localStatus?.held?.parts ?? [];
  const wanted = !localAsked() ? [] : window.localLibrary ? window.localLibrary.chosen() : held;
  const failed = localStatus?.state === "failed";
  const size = (parts) => (partSizes && window.localLibrary ? window.localLibrary.sizeOf(parts, partSizes) : 0);
  const mb = (n) => (n ? formatSize(n) : "");
  // (each part's: what it adds to those before it, so that they add up to the whole)
  const sizes = PARTS.map((p, i) => size(PARTS.slice(0, i + 1)) - size(PARTS.slice(0, i)));
  const doing = localStatus?.state === "running" ? localStatus : null;
  const stateOf = (p) => (held.includes(p) ? "done" : doing?.part === p ? "running"
    : !wanted.includes(p) ? "none" : failed ? "failed" : "queued");
  const fracOf = (p) => (held.includes(p) ? 1 : doing?.part === p && doing.size ? doing.have / doing.size : 0);
  const keep = (parts) => loadLocalManager().then((m) => (parts.length ? m.start(parts) : m.remove())).catch(() => {});
  const get = (parts) => {
    if (!homeScreenFirst()) return;
    // (The Suda, hidden unless chosen, is shown once it's downloaded; among them all, not where it was hidden by choice.)
    let chosen = null;
    try { chosen = localStorage.getItem("suda"); } catch {}
    if (parts.includes("suda") && (parts.length === 1 || !chosen)) window.setSuda(true);
    keep(PARTS.filter((p) => p === "texts" || wanted.includes(p) || parts.includes(p)));
  };

  // What's at a row's end: its size (or how far it is) and a round button, an arrow, then a
  // ring, then a bin, as the recordings below. For them all, a button in words.
  const textsNeeded = PARTS.some((p) => p !== "texts" && (held.includes(p) || wanted.includes(p)));
  if (!textsNeeded) hideTextsNote();
  const button = (id, state, frac, label, name, bytes, onGet, onDrop, dropAll) => {
    const all = mb(bytes), words = id === "all";
    const atEnd = (text, b) => { const end = el("span", "dl-had"); end.append(el("span", "dl-state", text), b); return end; };
    if (state === "done") {
      const remove = dropAll ? tr("Remove all ({size})", { size: formatSize(localKept()) }) : tr("Remove {name}", { name });
      if (words) {
        const label = tr("Remove all texts & notes ({size})", { size: formatSize(localKept()) });
        return binButton(id, label, localKept(), onDrop, label);
      }
      return atEnd(all, id === "texts" && textsNeeded ? lockedBin(id, tr("Remove {name}", { name }))
        : binButton(id, remove, dropAll ? localKept() : bytes, onDrop));
    }
    const b = el("button", words ? "download" : "icon-btn");
    b.dataset.part = id;
    const pct = `${Math.floor(100 * frac)}%`;
    const [text, title] = {
      none: [label, tr("Download {name} to read offline ({size})", { name, size: all })],
      queued: [tr("queued"), tr("{name}: waiting to download", { name })],
      running: [pct, tr("{name}: downloading, {pct} of {size}", { name, pct, size: all })],
      failed: [tr("stopped"), tr("{name}: the download stopped", { name })],
    }[state];
    paintDownload(b, state, frac, words ? text : "", title);
    b.addEventListener("click", () => {
      if (state === "none") return onGet();
      openDownloadMenu(b, [
        ...(state === "failed" ? [[tr("Resume download"), onGet]] : []),
        [tr("Cancel and remove"), onDrop, true],
      ], name);
    });
    return words ? b : atEnd(text, b);
  };

  const states = PARTS.map(stateOf);
  const whole = sizes.reduce((n, x) => n + x, 0);
  const allState = states.every((x) => x === "done") ? "done" : states.includes("none") ? "none"
    : failed ? "failed" : states.includes("running") ? "running" : "queued";
  const got = whole ? PARTS.reduce((n, p, i) => n + sizes[i] * fracOf(p), 0) / whole : 0;
  const left = whole - PARTS.reduce((n, p, i) => n + (states[i] === "none" ? 0 : sizes[i]), 0);
  const top = el("li", "dl-row dl-all");
  top.append(el("span", "dl-section", tr("Texts & notes")), button("all", allState, got, left < whole ? tr("Download the rest ({size})", { size: mb(left) })
    : whole ? tr("Download all ({size})", { size: mb(whole) }) : tr("Download all"),
    tr("Texts & notes"), whole, () => get(PARTS), () => keep([]), true));
  const rows = [top];
  PARTS.forEach((part, i) => {
    const row = el("li", "dl-row dl-part"), what = el("span", "dl-name-box"), name = tr(PART_NAMES[part]);
    what.append(el("span", "dl-name", name));
    if (part === "suda") what.append(el("span", "dl-sub", tr("On the word cards, with the definitions")));
    if (part === "texts" && textsNote) {
      const why = el("span", "dl-sub", tr("The rest of the library can't be read without the texts. To remove them, remove the rest first."));
      why.setAttribute("role", "status");
      what.append(why);
    }
    row.append(what, button(part, states[i], fracOf(part), mb(sizes[i]), name, sizes[i], () => get([part]),
      () => keep(part === "texts" ? [] : wanted.filter((p) => p !== part && !(part === "words" && p === "suda"))), part === "texts"));
    rows.push(row);
  });
  if (failed) rows.push(el("li", "dl-note", tr("The download stopped: {error}", { error: tr(localStatus.error) })));
  return rows;
}

// The words' pictures (local/pictures.js): a row as the library's parts', but a download by
// itself, and in the app too, which comes without them. Downloaded, they're shown.
function picturesState() { return window.pictureStore?.status() ?? { state: "none", have: 0, size: 0 }; }
function pictureRow() {
  const { state, have, size } = picturesState();
  if (!localSupported || (!size && state === "none")) return [];  // (not known yet, or none)
  const row = el("li", "dl-row dl-part"), what = el("span", "dl-name-box"), name = tr("Pictures");
  what.append(el("span", "dl-name", name),
    el("span", "dl-sub", state === "failed" ? tr("The download stopped: {error}", { error: tr(picturesState().error) }) : tr("For the word cards; not part of “Download all”")));
  const end = el("span", "dl-had"), all = size ? formatSize(size) : "";
  const get = () => {
    if (!homeScreenFirst()) return;
    window.wordPictures.show();
    window.pictureStore.start();
  };
  const drop = () => window.pictureStore.remove();
  if (state === "done") {
    end.append(el("span", "dl-state", all), binButton("pictures", tr("Remove {name}", { name }), size, drop));
  } else {
    const frac = size ? have / size : 0, pct = `${Math.floor(100 * frac)}%`;
    const b = el("button", "icon-btn");
    b.dataset.part = "pictures";
    const [text, title] = {
      none: [all, tr("Download {name} to read offline ({size})", { name, size: all })],
      queued: [tr("queued"), tr("{name}: waiting to download", { name })],
      running: [pct, tr("{name}: downloading, {pct} of {size}", { name, pct, size: all })],
      failed: [tr("stopped"), tr("{name}: the download stopped", { name })],
    }[state];
    paintDownload(b, state, frac, "", title);
    b.addEventListener("click", () => {
      if (state === "none") return get();
      openDownloadMenu(b, [...(state === "failed" ? [[tr("Resume download"), get]] : []), [tr("Cancel and remove"), drop, true]], name);
    });
    end.append(el("span", "dl-state", text), b);
  }
  row.append(what, end);
  return [row];
}

document.addEventListener("downloadschange", showDownloads);

// The library kept on this device, or the parts of it chosen, to read offline (not the
// recordings: local/manager.js; the service worker reads it): chosen in the downloads panel.
// The manager is loaded only where it's in use: the panel opened, a library kept, or in the
// app, which always keeps it (from its own copy).
const localSupported = "caches" in window && "serviceWorker" in navigator;
let picturesLoading = null;
function loadPictureStore() {
  picturesLoading ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "local/pictures.js";
    s.onload = () => {
      window.pictureStore.onChange(showDownloads);
      ok(window.pictureStore);
    };
    s.onerror = () => { picturesLoading = null; fail(new Error("not loaded")); };
    document.head.append(s);
  });
  return picturesLoading;
}
let localManager = null;
function loadLocalManager() {
  localManager ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "local/manager.js";
    s.onload = () => {
      window.localLibrary.onChange(showLocal);
      ok(window.localLibrary);
    };
    s.onerror = () => { localManager = null; fail(new Error("not loaded")); };
    document.head.append(s);
  });
  return localManager;
}
function localAsked() {
  if (window.nativeApp) return true;
  try { return localStorage.getItem("localLibrary") === "1"; } catch { return false; }
}
let localStatus = null;
// The size of the texts kept on this device (0: none, or not yet whole).
const localKept = () => localStatus?.held?.size ?? 0;
function showLocal(st) {
  localStatus = st;
  showDownloads();
}
showDownloads();
try {
  if (localSupported && localStorage.getItem("picturesKept") === "1") loadPictureStore().then((p) => p.check()).catch(() => {});
} catch {}
if (localAsked()) {
  loadLocalManager().then((m) => m.check()).catch(() => {});
}

// (The author is left out where the category is all one author's: its heading names him.)
function workEntry(t, showAuthor = true) {
  const work = el("div", "work");
  markHidden(work, t);
  const named = [el("span", "work-title", t.title), ...(t.author && showAuthor ? [el("span", "work-author", t.author)] : [])];
  if (t.books.length > 1) {
    const list = bookLinks(t, "book-list");
    // (with one download, a book's own button is the only one: "all of" it would be wrong)
    const all = downloadsOf(t).length > 1 ? downloadsOf(t) : [];
    work.append(withDownload(foldRow(slugOf(t), "work-head fold-row", named, list), all,
                             tr("all of {title}", { title: t.title }), "work-line"), list);
  } else {  // one book: the title opens it
    const head = el("a", "work-head");
    head.href = hrefFor(t);
    head.append(...named);
    work.append(withDownload(head, downloadsOf(t), t.title, "work-line"));
  }
  return work;
}

// A hidden text, listed only by a local server (serve.py --show-hidden): greyed.
function markHidden(e, t) {
  if (!t.hidden) return;
  e.classList.add("hidden-text");
  e.title = tr("Hidden: listed only here, not on the live site");
}

// A collection (a Testament): its title row folds out its books; a book of several
// chapters folds out those in turn, the one last read marked; a book in one goes to it.
function collectionEntry(c) {
  const work = el("div", "work collection");
  const member = memberFor(c);
  const books = el("ul", "member-list");
  for (const t of c.texts) {
    const li = el("li", "member");
    markHidden(li, t);
    const current = t === member && lastText(c.collection);
    if (t.books.length > 1) {
      const chapters = bookLinks(t, "chapters");
      const row = foldRow(`chapters:${slugOf(t)}`, "member-row fold-row", [el("span", null, t.title)], chapters);
      if (current) row.setAttribute("aria-current", "true");
      li.append(withDownload(row, downloadsOf(t), t.title, "member-line"), chapters);
    } else {
      const a = el("a", "member-row", t.title);
      a.href = hrefFor(t);
      if (current) a.setAttribute("aria-current", "true");
      li.append(withDownload(a, downloadsOf(t), t.title, "member-line"));
    }
    books.append(li);
  }
  work.append(withDownload(foldRow(`collection:${c.collection ?? c.title}`, "work-head fold-row",
                                   [el("span", "work-title", c.title)], books),
                           c.texts.flatMap(downloadsOf), tr("all of {title}", { title: c.title }), "work-line"), books);
  return work;
}

// The day's readings (the Orthodox lectionary), where the catalogue asks for them: a fold
// at the top of their category, each reading a link to its passage, with what it is read
// as (Ἀπόστολος, Εὐαγγέλιον, …), under the day's name in the year of readings and its date
// ("Wednesday of the 10th Week of Luke · 25th of November"). The day is the reader's own,
// and a pill beside its name goes to another: ‹ the day before, the date (a tap picks
// one), the day after ›.
const today = () => isoDate();
const shiftDate = (iso, days) => {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + days));
};
function lectionaryEntry(l) {
  const work = el("div", "work collection lectionary");
  const list = el("ul", "member-list");
  const day = el("li", "member reading-day");
  const cycle = el("span", "reading-cycle");
  let shown = today(), asked = 0;
  // The pill: its date as a button, the phone's own date picker over it unseen.
  const pill = el("span", "date-pill");
  const back = el("button", "date-step", "‹"), on = el("button", "date-step", "›");
  back.type = on.type = "button";
  back.setAttribute("aria-label", tr("The day before"));
  on.setAttribute("aria-label", tr("The day after"));
  const pick = el("label", "date-pick");
  const label = el("span");
  const input = el("input");
  input.type = "date";
  input.setAttribute("aria-label", tr("Choose a day"));
  pick.append(label, input);
  pill.append(back, pick, on);
  day.append(cycle, pill);
  back.addEventListener("click", () => load(shiftDate(shown, -1)));
  on.addEventListener("click", () => load(shiftDate(shown, 1)));
  input.addEventListener("click", (e) => {  // (a computer's browser opens it only on its icon)
    try { input.showPicker(); e.preventDefault(); } catch {}
  });
  input.addEventListener("change", () => { if (input.value) load(input.value); });
  const rest = (...rows) => list.replaceChildren(day, ...rows);
  const note = (text) => rest(el("li", "member reading-note", text));
  function load(date) {
    shown = date;
    input.value = date;
    const [y, m, d] = date.split("-").map(Number);
    label.textContent = new Date(y, m - 1, d).toLocaleDateString(UI_LOCALE ?? "en-GB", { weekday: "short", day: "numeric", month: "short" });
    pill.classList.toggle("not-today", date !== today());
    pill.title = longDate(date);
    // (the day before stays, dimmed, till the new one comes: emptied, the page below would
    // jump up and back down)
    if (list.firstChild) list.classList.toggle("loading", drawn !== date);
    else note("…");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const mine = ++asked;  // (only the last day asked for is shown, however fast the taps)
    fetch(`/api/lectionary/${encodeURIComponent(date)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (date === today()) keptReadings.set(data);
        if (mine === asked) draw(data);
      })
      .catch(() => {
        if (mine !== asked || drawn === date) return;  // (as kept, it stands)
        list.classList.remove("loading");
        cycle.textContent = "";
        note(navigator.onLine === false ? tr("The readings need the connection.") : tr("The readings couldn't be loaded."));
      });
  }
  let drawn = null;  // the day whose readings are shown
  function draw(data) {
    drawn = data.date;
    list.classList.remove("loading");
    // (the day first: its name in the year of readings)
    cycle.textContent = lectionaryDay(data) ?? "";
    if (!data.readings.length) return note(data.error ?? (data.date === today() ? tr("No readings today.") : tr("No readings this day.")));
    // (the readings not fetched: the day's hymns, the library's own, are there all the same)
    const rows = data.error ? [el("li", "member reading-note", data.error)] : [];
    for (const r of data.readings) {
      const to = r.href ? oldReaderLink(r.href) : null;
      const row = el(to ? "a" : "span", "member-row reading");
      if (to) row.href = readerHref(to.text, to.book, to.v, { lect: data.date });
      row.append(el("span", null, r.label), ...(r.kind ? [el("span", "reading-kind", r.kind)] : []));
      const li = el("li", "member");
      li.append(row);
      rows.push(li);
    }
    rest(...rows);
  }
  // As last kept, at once: today's, or till today's come the last day's, dimmed (load), in their place.
  const kept = keptReadings.get();
  if (kept?.readings) draw(kept);
  work.append(foldRow("lectionary", "work-head fold-row", [el("span", "work-title", l.title)], list), list);
  load(shown);
  return work;
}

// A category's name: in Greek and English ("Ὅμηρος · Homer"), just the Greek in a Greek interface.

function render(data) {
  libraryData = data;
  downloadNames.clear();
  for (const t of data.categories.flatMap((c) => c.texts.flatMap((x) => (x.texts ? x.texts : [x])))) {
    for (const d of t.downloads ?? []) {
      const label = t.downloads.length > 1 ? t.books.find((b) => b.n === d.n)?.label : null;
      downloadNames.set(`${slugOf(t)}/${d.n}`, [label ? `${t.title} ${longLabel(label, d.n)}` : t.title, d.size]);
    }
  }
  root.replaceChildren();
  downloadButtons.length = 0;
  if (data.missing) {
    const p = el("p", "notice");
    p.append("No library yet. Copy ", el("code", null, "library/catalogue.example.json"), " to ",
             el("code", null, "library/catalogue.json"), ", edit it, and run ",
             el("code", null, "python3 scripts/library.py"), ".");
    root.append(p);
    return;
  }
  for (const cat of data.categories) {
    const section = el("section", "category");
    section.append(el("h2", null, capitals(categoryName(cat.name))));
    if (data.lectionary?.category === cat.name) section.append(lectionaryEntry(data.lectionary));
    if (!cat.texts.length) section.append(el("p", "empty", tr("Nothing here yet.")));
    const oneAuthor = cat.texts.length > 1 && new Set(cat.texts.map((t) => t.author ?? null)).size === 1;
    for (const t of cat.texts) section.append(t.collection ? collectionEntry(t) : workEntry(t, !oneAuthor));
    root.append(section);
  }
}

// Reading plans: each with how far it has got (a bar, and the days read against the
// days gone), the next day's reading to go on with, and every day folded out under it (to
// open, or tick off). "New plan" opens a dialog: a text (or a Testament), how long, from when.
const TICK = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
let plans = [];
function renderPlans(list) {
  plans = list;
  if (shownMarks) renderMarks(shownMarks);  // (a day read, or a plan gone: its bookmarks as others)
  // None yet: nothing to show here (the calendar+ button at the top left makes a new plan).
  if (!list.length) {
    plansBox.hidden = true;
    plansBox.replaceChildren();
    return;
  }
  plansBox.hidden = false;
  plansBox.replaceChildren(el("h2", null, capitals(tr("Reading plans"))));
  for (const plan of list) plansBox.append(planEntry(plan));
}

function planStatus(plan) {
  const today = planDayOf(plan), done = new Set(plan.done);
  if (done.size >= plan.days) return tr("Finished");
  if (today < 1) return tr("Starts {date}", { date: planDate(plan, 1) });
  let behind = 0;
  for (let d = 1; d < Math.min(today, plan.days + 1); d++) if (!done.has(d)) behind++;  // (today's not yet)
  const ahead = [...done].filter((d) => d > today).length;
  if (today > plan.days) return `${tr("Ended {date}", { date: planDate(plan, plan.days) })} · ${tr("{n} to go", { n: behind })}`;
  const day = tr("Day {n} of {days}", { n: today, days: plan.days });
  if (behind) return `${day} · ${tr("{n} behind", { n: behind })}`;
  return `${day} · ${ahead ? tr("{n} ahead", { n: ahead }) : tr("on schedule")}`;
}

function planEntry(plan) {
  const box = el("div", "work plan");
  const next = planNext(plan);
  const top = el("div", "plan-top");
  const title = el("span", "work-title", plan.title);
  top.append(title, el("span", "plan-length", tr(plan.days === 1 ? "{n} day" : "{n} days", { n: plan.days })), planDelete(plan));
  const bar = el("div", "plan-bar");
  bar.style.setProperty("--done", `${(100 * plan.done.length) / plan.days}%`);
  const expected = Math.min(Math.max(planDayOf(plan), 0), plan.days);
  bar.style.setProperty("--due", `${(100 * expected) / plan.days}%`);
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", String(plan.days));
  bar.setAttribute("aria-valuenow", String(plan.done.length));
  bar.title = tr("{n} of {days} days read", { n: plan.done.length, days: plan.days });
  const status = el("div", "plan-status");
  status.append(el("span", null, planStatus(plan)), el("span", "plan-count", `${plan.done.length}/${plan.days}`));
  box.append(top, bar, status);
  if (next) {
    const go = el("a", "plan-next");
    go.href = planHref(plan, next);
    go.append(el("span", "plan-day", tr("Day {n}", { n: next })), el("span", "plan-reading", planLabel(plan, next)),
              el("span", "plan-go", tr("Continue ›")));
    box.append(go);
  }
  const days = el("ol", "plan-days");
  const fold = foldRow(`plan:${plan.id}`, "plan-fold fold-row", [el("span", null, tr("All days"))], days);
  box.append(fold, days);
  // (Opened at the next day to read, the list scrolled within itself.)
  const toNext = () => {
    const row = days.children[(next ?? plan.days) - 1];
    if (!days.hidden && row) days.scrollTop = Math.max(0, row.offsetTop - days.clientHeight / 3);
  };
  fold.addEventListener("click", toNext);
  requestAnimationFrame(toNext);
  const fill = () => {
    days.replaceChildren();
    const done = new Set(plan.done), today = planDayOf(plan);
    plan.portions.forEach((_, k) => {
      const day = k + 1;
      const li = el("li", "plan-row");
      if (day === today) li.classList.add("today");
      const tick = el("button", "plan-tick");
      tick.innerHTML = TICK;
      tick.setAttribute("aria-pressed", String(done.has(day)));
      tick.title = done.has(day) ? tr("Day {n}: read (tap to unmark)", { n: day }) : tr("Mark day {n} read", { n: day });
      tick.setAttribute("aria-label", tick.title);
      tick.addEventListener("click", async () => {
        const read = !done.has(day);
        tick.disabled = true;
        try {
          const saved = await plansApi.mark(plan.id, day, read);
          Object.assign(plan, saved ?? { done: read ? [...plan.done, day] : plan.done.filter((d) => d !== day) });
          renderPlans(plans);
        } catch {
          tick.disabled = false;
        }
      });
      const a = el("a", "plan-row-link");
      a.href = planHref(plan, day);
      a.append(el("span", "plan-row-day", `${day} · ${planDate(plan, day)}`), el("span", "plan-row-label", planLabel(plan, day)));
      li.append(tick, a);
      days.append(li);
    });
  };
  fill();
  return box;
}

// Deleting a plan: a bin by its title, which asks again (a second tap within a few
// seconds) before it goes.
function planDelete(plan) {
  const b = el("button", "plan-delete");
  const idle = () => {
    b.innerHTML = BIN_ICON;
    b.title = tr("Delete the plan for {title}", { title: plan.title });
    b.setAttribute("aria-label", b.title);
  };
  idle();
  wireArmedAction(b, {
    onArm: () => { b.textContent = tr("Delete?"); b.title = tr("Tap again to delete this plan"); },
    onReset: idle,
    onConfirm: async () => {
      b.disabled = true;
      try {
        await plansApi.remove(plan.id);
        renderPlans(plans.filter((p) => p !== plan));
      } catch {
        b.disabled = false;
        b.textContent = tr("Offline?");
      }
    },
  });
  return b;
}

// A dialog's row: its name, and its inputs.
function planField(label, ...inputs) {
  const l = el("label", "plan-field");
  const row = el("span", "plan-inputs");
  row.append(...inputs);
  l.append(el("span", "plan-label", label), row);
  return l;
}

// Part of the library, as a reading plan or a deck of flashcards is of, chosen a step at a
// time: a category (or all of it), a collection in it (a Testament) or a text, a text in
// the collection, and of a text in several books (or chapters), from which to which.
// rows(label): the dialog's rows for it; target(): what's chosen, as /api/plans names it;
// inputs: its selects, to listen to.
function textPicker() {
  let memberRow, booksRow;
  const picked = createLibraryPicker(libraryData.categories, {
    selectClass: "plan-pick",
    onMemberToggle: (hidden) => { if (memberRow) memberRow.hidden = hidden; },
    onBooksChange: ({ hidden, chapters }) => {
      if (!booksRow) return;
      booksRow.hidden = hidden;
      if (!hidden) booksRow.querySelector(".plan-label").textContent = chapters ? tr("Chapters") : tr("Books");
    },
  });
  memberRow = planField("", picked.member);
  booksRow = planField(tr("Books"), picked.from, el("span", "plan-to", tr("to")), picked.to);
  picked.sync();
  const rows = (label) => [planField(label, picked.cat), planField("", picked.item), memberRow, booksRow];
  return { ...picked, rows };
}

// The new plan dialog: what to read (a text, or the whole of a Testament), in how long (days,
// weeks, months, a year), from when; what each day would be is shown as it's chosen.
let planDialog = null;
function openPlanDialog() {
  if (!libraryData?.categories) return;
  if (!planDialog) planDialog = buildPlanDialog();
  planDialog.showModal();
  planDialog.update();
}
function buildPlanDialog() {
  const d = createDialog("plan-dialog");
  const head = el("div", "dl-head");
  const close = el("button", "dl-close", "×");
  close.setAttribute("aria-label", tr("Close"));
  close.addEventListener("click", () => d.close());
  head.append(el("h2", null, tr("New reading plan")), close);
  const form = el("form", "plan-form");
  const picked = textPicker(), { target } = picked;
  const count = el("input");
  Object.assign(count, { type: "number", min: 1, max: 999, value: 30, name: "count", inputMode: "numeric" });
  const unit = el("select");
  unit.name = "unit";
  for (const v of ["days", "weeks", "months", "years"]) unit.append(new Option(tr(v), v));
  const start = el("input");
  Object.assign(start, { type: "date", name: "start", value: isoDate() });
  const field = planField;
  const preview = el("div", "plan-preview");
  const create = el("button", "plan-create", tr("Start plan"));
  create.type = "submit";
  form.append(...picked.rows(tr("Read")), field(tr("In"), count, unit), field(tr("Starting"), start), preview);
  const foot = el("div", "dl-foot");
  foot.append(create);
  form.append(foot);
  const days = () => {
    const n = Math.max(1, Math.min(999, Math.floor(Number(count.value)) || 1));
    if (unit.value === "days") return n;
    if (unit.value === "weeks") return n * 7;
    const [y, m, dd] = (start.value || isoDate()).split("-").map(Number);
    const from = Date.UTC(y, m - 1, dd);
    const to = unit.value === "months" ? Date.UTC(y, m - 1 + n, dd) : Date.UTC(y + n, m - 1, dd);
    return Math.round((to - from) / 864e5);
  };
  let asked = 0, shown = null;
  d.update = async () => {
    const ask = ++asked, n = days();
    create.disabled = true;
    // (The last days stay, dimmed, until the new ones come: the dialog keeps its size.)
    if (preview.children.length) preview.classList.add("stale");
    else preview.replaceChildren(el("p", "plan-note", "…"));
    try {
      const r = await fetch(`/api/plans/preview?${new URLSearchParams({ target: target(), days: n })}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const p = await r.json();
      if (ask !== asked) return;
      shown = p;
      const words = Math.round(p.portions.reduce((s, q) => s + q.words, 0) / p.days);
      preview.classList.remove("stale");
      preview.replaceChildren(el("p", "plan-note", tr("{days} days, about {words} words a day", { days: p.days, words: words.toLocaleString(UI_LOCALE) })
                                 + (p.days < n ? ` ${tr("(it can't be split finer than {n})", { n: p.days })}` : "")));
      const ol = el("ol", "plan-sample");
      const shownDays = p.days <= 4 ? p.portions.map((q, i) => [i, q]) : [[0, p.portions[0]], [1, p.portions[1]], null, [p.days - 1, p.portions.at(-1)]];
      for (const entry of shownDays) {
        if (!entry) { ol.append(el("li", "plan-gap", "…")); continue; }
        const li = el("li");
        li.append(el("span", "plan-row-day", tr("Day {n}", { n: entry[0] + 1 })),
                  el("span", "plan-row-label", planLabel({ ...p, target: target() }, entry[0] + 1)));
        ol.append(li);
      }
      preview.append(ol);
      create.disabled = false;
    } catch {
      if (ask === asked) preview.classList.remove("stale");
      if (ask === asked) preview.replaceChildren(el("p", "plan-note", navigator.onLine === false ? tr("Plans need the connection.") : tr("Couldn't work out the days.")));
    }
  };
  for (const input of [...picked.inputs, unit, start]) input.addEventListener("change", d.update);
  let typing = null;
  count.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(d.update, 300); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!shown) return;
    create.disabled = true;
    try {
      const plan = await plansApi.create(target(), days(), start.value || isoDate());
      d.close();
      renderPlans([...plans, plan]);
    } catch {
      create.disabled = false;
      preview.append(el("p", "plan-note", tr("Couldn't start it (offline?)")));
    }
  });
  d.append(head, form);
  document.body.append(d);
  return d;
}

// Flashcards: the words of part of the library, a text or some of its books, and of a text
// some of its verses, as a deck for Anki (/api/anki: an .apkg), a card per lemma, in the
// order they're first met, with its meaning, where asked its picture and on the back the
// sentence it's first met in. A lemma's note is the same in every deck made, so importing
// decks from one text after another adds only the lemmas not had already. The device counts
// the cards it has made (ANKI_MADE), so each deck's new cards come after the last's in Anki.
const ANKI_MADE = "ankiCardsMade", ANKI_SKIP = "ankiSkip";
let ankiDialog = null;
function openAnkiDialog() {
  if (!libraryData?.categories) return;
  if (!ankiDialog) ankiDialog = buildAnkiDialog();
  ankiDialog.showModal();
  ankiDialog.update();
}
function buildAnkiDialog() {
  const d = createDialog("anki-dialog");
  const head = el("div", "dl-head");
  const close = el("button", "dl-close", "×");
  close.setAttribute("aria-label", tr("Close"));
  close.addEventListener("click", () => d.close());
  // How to get Anki and bring the decks in: a guide that folds out above the choices (an i).
  const helpButton = el("button", "dl-help round-icon");
  helpButton.innerHTML = INFO_ICON;
  helpButton.type = "button";
  helpButton.title = tr("How to use these decks in Anki");
  helpButton.setAttribute("aria-label", tr("How to use these decks in Anki"));
  helpButton.setAttribute("aria-expanded", "false");
  head.append(el("h2", null, tr("Flashcards for Anki")), helpButton, close);
  // (The guide takes the panel's place while it's open: the i again, or Back, brings the choices back.)
  const help = ankiHelp(() => showHelp(false));
  const showHelp = (yes) => {
    help.hidden = !yes;
    form.hidden = yes;
    helpButton.setAttribute("aria-expanded", String(yes));
    (yes ? help : form).scrollTop = 0;
  };
  helpButton.addEventListener("click", () => showHelp(help.hidden));
  const form = el("form", "plan-form");
  const picked = textPicker();
  // Some of a text's verses, named as it numbers them (lines, verses, Stephanus sections,
  // chapters; the preview's "parts" says which, and its first and last): "1-50, 72",
  // "3:5-4:12" across books. Not for a text whose parts aren't numbered (a service's).
  const verses = el("input");
  Object.assign(verses, { type: "text", name: "verses", inputMode: "text", spellcheck: false, autocomplete: "off" });
  const versesRow = planField(tr("Verses"), verses);
  const versesHint = el("p", "plan-note anki-hint");
  const check = (name, label, on) => {
    const l = el("label", "anki-option");
    const box = el("input");
    Object.assign(box, { type: "checkbox", name, checked: on });
    l.append(box, el("span", null, label));
    return [l, box];
  };
  // (one of the two ways at least: with neither there's nothing to download)
  const [greekRow, greek] = check("greek", tr("Greek to English"), true);
  const [englishRow, english] = check("english", tr("English to Greek"), true);
  const [picturesRow, pictures] = check("pictures", tr("With pictures (where available)"), false);
  const [sentencesRow, sentences] = check("sentences", tr("With the sentence each is found in, on the back"), false);
  const options = el("div", "anki-options");
  options.append(greekRow, englishRow, picturesRow, sentencesRow);
  // The library's commonest so many words left out, for someone who knows them (remembered
  // on the device: what's known doesn't change from deck to deck).
  const skip = el("input");
  Object.assign(skip, { type: "number", name: "skip", min: 0, max: 20000, step: 100, placeholder: "0", inputMode: "numeric" });
  try { skip.value = localStorage.getItem(ANKI_SKIP) || ""; } catch {}
  // What it does, in a little box above the (i): while it's hovered or focused, or after a tap.
  const skipInfo = el("button", "anki-info round-icon");
  skipInfo.type = "button";
  skipInfo.innerHTML = INFO_ICON;
  skipInfo.setAttribute("aria-label", tr("What Leave out does"));
  skipInfo.setAttribute("aria-expanded", "false");
  const skipTip = el("div", "anki-pop");
  skipTip.id = "anki-skip-tip";
  skipTip.setAttribute("role", "tooltip");
  skipInfo.setAttribute("aria-describedby", skipTip.id);
  const [before, after] = tr("Exclude the {x} words which occur most frequently in the entire corpus, to avoid repetition of easy words.").split("{x}");
  skipTip.append(before, el("i", "math", "x"), after ?? "");
  skipTip.hidden = true;
  let pinned = false;
  const tip = (yes) => {
    skipTip.hidden = !yes;
    skipInfo.setAttribute("aria-expanded", String(yes));
    if (!yes) return;
    // Above the (i), its pointer at it; below, where there's no room above; inside the dialog.
    const box = d.getBoundingClientRect();
    skipTip.style.maxWidth = `${Math.min(272, box.width - 16)}px`;
    const r = skipInfo.getBoundingClientRect(), t = skipTip.getBoundingClientRect();
    const below = r.top - t.height - 10 < 8;
    const left = Math.max(box.left + 8, Math.min(r.left + r.width / 2 - t.width / 2, box.right - t.width - 8));
    skipTip.classList.toggle("below", below);
    skipTip.style.left = `${left}px`;
    skipTip.style.top = `${below ? r.bottom + 10 : r.top - t.height - 10}px`;
    skipTip.style.setProperty("--arrow", `${r.left + r.width / 2 - left}px`);
  };
  skipInfo.addEventListener("mouseenter", () => tip(true));
  skipInfo.addEventListener("mouseleave", () => tip(pinned));
  skipInfo.addEventListener("focus", () => tip(true));
  skipInfo.addEventListener("blur", () => { pinned = false; tip(false); });
  skipInfo.addEventListener("click", (e) => { e.preventDefault(); pinned = !pinned || skipTip.hidden; tip(pinned); });
  const skipNote = el("span", "anki-skip-note", tr("commonest words"));
  skipNote.append(" ", skipInfo);  // (in the text: level with its small letters)
  const skipRow = planField(tr("Leave out"), skip, skipNote);
  const preview = el("div", "plan-preview");
  const make = el("button", "plan-create", tr("Download deck"));
  make.type = "submit";
  form.append(...picked.rows(tr("Words of")), versesRow, versesHint, skipRow, options, preview);
  form.addEventListener("scroll", () => { pinned = false; tip(false); }, { passive: true });  // (it'd be left behind)
  const foot = el("div", "dl-foot");
  foot.append(make);
  form.append(foot);
  const skipped = () => Math.max(0, Math.min(20000, Math.floor(Number(skip.value)) || 0));
  const made = () => { try { return Math.max(0, parseInt(localStorage.getItem(ANKI_MADE), 10) || 0); } catch { return 0; } };
  const query = (extra) => new URLSearchParams({ target: picked.target(), v: versesRow.hidden ? "" : verses.value.trim(),
                                                 pictures: pictures.checked ? 1 : 0, skip: skipped(), ...extra });
  verses.placeholder = tr("All");
  const PART_NAMES = { lines: "Lines", verses: "Verses", stephanus: "Stephanus", chapters: "Chapters" };
  const showVerses = (parts) => {  // (undefined: a text, until its preview comes)
    versesRow.hidden = versesHint.hidden = parts === undefined ? !picked.chosenText() : !parts;
    if (!parts) return;
    versesRow.querySelector(".plan-label").textContent = tr(PART_NAMES[parts.kind]);
    const first = parts.first === "0" ? tr("0 (prologue)") : parts.first;
    versesHint.textContent = parts.multi
      ? tr(parts.kind === "verses" ? "From {first} to {last}, as chapter:verse (a verse alone: in the first chapter); a-b for a range, commas between; empty for all"
           : "From {first} to {last}, as book:line (a line alone: in the first book); a-b for a range, commas between; empty for all",
           { first, last: parts.last })
      : tr("From {first} to {last}; a-b for a range, commas between; empty for all", { first, last: parts.last });
  };
  let asked = 0, shown = null, asking = null;
  const ready = () => { make.disabled = !shown?.lemmas || !(greek.checked || english.checked); };
  greek.addEventListener("change", ready);
  english.addEventListener("change", ready);
  d.update = async () => {
    const ask = ++asked;
    make.disabled = true;
    shown = null;
    asking?.abort();  // (a whole category's takes a moment: one asked since makes it moot)
    asking = new AbortController();
    if (preview.children.length) preview.classList.add("stale");
    else preview.replaceChildren(el("p", "plan-note", "…"));
    try {
      const r = await fetch(`/api/anki/preview?${query()}`, { signal: asking.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const p = await r.json();
      if (ask !== asked) return;
      showVerses(p.parts);
      preview.classList.remove("stale");
      if (p.none) {
        preview.replaceChildren(el("p", "plan-note", tr("Not in the text: see the range above.")));
        return;
      }
      shown = p;
      const n = (x) => x.toLocaleString(UI_LOCALE);
      let note = tr("{lemmas} cards, one for each lemma of {words} words", { lemmas: n(p.lemmas), words: n(p.words) });
      if (p.pictures != null) note += `, ${tr("{n} with a picture", { n: n(p.pictures) })}`;
      preview.replaceChildren(el("p", "plan-note", `${p.title}: ${note}.`));
      if (p.skipped) preview.append(el("p", "plan-note", tr("{n} of its lemmas are among the {k} commonest, and left out.", { n: n(p.skipped), k: n(skipped()) })));
      const ol = el("ol", "plan-sample anki-sample");
      for (const x of p.sample) {
        const li = el("li");
        li.append(el("span", "anki-lemma", x.lemma), el("span", "plan-row-label", x.definition ?? ""));
        ol.append(li);
      }
      if (p.lemmas > p.sample.length) ol.append(el("li", "plan-gap", "…"));
      // (Homer's nouns and adjectives: their genitives and endings are Attic's, Morpheus's, for now)
      if (p.poetry) preview.append(el("p", "plan-note anki-warning", tr("⚠ Genitives and endings are given in Attic, not as Homer has them: ἡ μῆνις, -εως, where Homer has μήνιος.")));
      preview.append(ol, el("p", "plan-note", tr("Lemmas already in your Acroaterium deck are left as they are: Anki adds only the new ones.")));
      ready();
    } catch (e) {
      if (ask !== asked) return;
      preview.classList.remove("stale");
      preview.replaceChildren(el("p", "plan-note", navigator.onLine === false ? tr("Flashcards need the connection.")
        : tr("Couldn't work out the cards.")));
    }
  };
  showVerses();
  // (another text, or other books: verses typed for the last are cleared)
  for (const input of picked.inputs) input.addEventListener("change", () => { verses.value = ""; showVerses(); d.update(); });
  pictures.addEventListener("change", d.update);
  let typing = null;
  verses.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(d.update, 400); });
  skip.addEventListener("input", () => {
    try { localStorage.setItem(ANKI_SKIP, skipped() ? String(skipped()) : ""); } catch {}
    clearTimeout(typing);
    typing = setTimeout(d.update, 400);
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!shown) return;
    const label = make.textContent;
    make.disabled = true;
    make.textContent = tr("Making the deck…");
    try {
      const r = await fetch(`/api/anki?${query({ sentences: sentences.checked ? 1 : 0, greek: greek.checked ? 1 : 0, english: english.checked ? 1 : 0, start: made() })}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      const a = el("a");
      a.href = URL.createObjectURL(blob);
      a.download = `Acroaterium - ${shown.title}.apkg`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      try { localStorage.setItem(ANKI_MADE, String(made() + shown.lemmas)); } catch {}
      toast(tr("Deck saved: open it with Anki to import it."));
    } catch {
      preview.append(el("p", "plan-note", tr("Couldn't make the deck (offline?)")));
    } finally {
      make.textContent = label;
      ready();
    }
  });
  d.append(head, help, form, skipTip);
  showHelp(false);
  d.addEventListener("close", () => { showHelp(false); pinned = false; tip(false); });  // (opened again: at the choices)
  document.body.append(d);
  return d;
}
document.getElementById("plan-button")?.addEventListener("click", openPlanDialog);
document.getElementById("anki-button")?.addEventListener("click", openAnkiDialog);

// About / welcome panel (the (i) on the library screen): content is loaded from web/welcome.json
// (kept local and synced to the server); if absent, the button hides itself.
const INFO_ICONS = {
  anki: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="7" y="3.5" width="12.5" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4.5 7v11.5a2 2 0 0 0 2 2H15"/></svg>',
  plan: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M8 2.5v3M16 2.5v3M3.5 9.5h17M20.5 12V7.5a2 2 0 0 0-2-2h-13a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H12M15.5 18h5M18 15.5v5"/></svg>',
  search: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M15 15l5 5"/></svg>',
  comment: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M4 5h16v11H10l-4 3.5V16H4z"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M8 9h8M8 12.3h5"/></svg>',
  ext: '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 6.8v2.7a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h2.7M7 1.5h3.5V5M5 7 10.5 1.5"/></svg>',
};
const INFO_CHIPS = {
  aa: ["info-chip-aa", "Aa", "Settings (Aa)"],
  anki: ["info-chip-icon", INFO_ICONS.anki, "Flashcards for Anki"],
  plan: ["info-chip-icon", INFO_ICONS.plan, "Create reading plan"],
  search: ["info-chip-icon", INFO_ICONS.search, "Search a lemma"],
  grammar: ["info-chip-round", "§", "Grammar (§)"],
  scholia: ["info-chip-scholia", "σχόλια", "σχόλια", "grc"],
};

const infoButton = document.getElementById("info-button");
let infoDialog = null;
const welcomeReady = infoButton
  ? fetch("welcome.json")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((data) => {
        if (!data) infoButton.hidden = true;
        return data;
      })
  : Promise.resolve(null);

async function openInfoDialog() {
  const data = await welcomeReady;
  if (!data) return;
  if (!infoDialog) infoDialog = buildInfoDialog(data);
  infoDialog.showModal();
  const body = infoDialog.querySelector(".info-body");
  if (body) body.scrollTop = 0;
}

function buildInfoDialog(data) {
  const d = createDialog("info-dialog");
  d.lang = "en";
  const head = el("div", "dl-head");
  const close = el("button", "dl-close", "×");
  close.setAttribute("aria-label", tr("Close"));
  close.addEventListener("click", () => d.close());
  head.append(el("h2", null, tr(data.title || "About Acroaterium")), close);

  const grc = (text) => { const s = el("span", "info-grc", text); s.lang = "grc"; return s; };
  const runs = (parts) => (parts ?? []).map((part) => {
    if (typeof part === "string") return part;
    if (part.em != null) return el("em", null, part.em);
    if (part.grc != null) return grc(part.grc);
    if (part.math != null) return el("i", "math", part.math);
    if (part.chip && INFO_CHIPS[part.chip]) {
      const [cls, content, label, lang] = INFO_CHIPS[part.chip];
      const s = el("span", `info-chip ${cls}`);
      if (label) s.setAttribute("aria-label", label);
      if (lang) s.lang = lang;
      if (content.startsWith("<svg")) s.innerHTML = content;
      else s.textContent = content;
      return s;
    }
    if (part.icon && INFO_ICONS[part.icon]) {
      const s = el("span", "info-inline-icon");
      s.innerHTML = INFO_ICONS[part.icon];
      s.setAttribute("aria-label", part.label || "Symbol");
      return s;
    }
    return "";
  });

  const lemmaRow = (word) => {
    const lemma = el("div", "info-card-lemma");
    const ext = el("span", "info-card-ext");
    ext.innerHTML = INFO_ICONS.ext;
    const logeion = el("span", "info-card-link", "Logeion");
    logeion.append(ext);
    lemma.append(grc(word), logeion, el("span", "info-card-link", "References"));
    return lemma;
  };

  const renderCard = (c) => {
    const card = el("figure", "info-card");
    if (c.ariaLabel) card.setAttribute("aria-label", c.ariaLabel);
    const x = el("span", "info-card-x", "×");
    x.setAttribute("aria-hidden", "true");
    card.append(x);
    if (c.head) {
      const h = el("div", "info-card-head", c.head);
      h.lang = "grc";
      card.append(h);
    }
    if (c.gloss) {
      const g = el("div", "info-card-gloss");
      g.append(el("span", "info-card-label", c.gloss[0]), grc(c.gloss[1]));
      card.append(g);
    }
    if (c.lemma) card.append(lemmaRow(c.lemma));
    if (c.def) {
      const def = el("div", "info-card-def");
      def.append(el("span", "info-card-label", c.def[0]), c.def[1]);
      card.append(def);
    }
    if (c.periods?.length) {
      const periods = el("div", "info-card-periods");
      for (const [label, text] of c.periods) {
        const r = el("div");
        r.append(el("span", "info-card-label", label), text);
        periods.append(r);
      }
      card.append(periods);
    }
    if (c.morph?.length) {
      const morph = el("div", "info-card-morph");
      for (const tag of c.morph) morph.append(el("span", null, tag));
      card.append(morph);
    }
    if (c.role) {
      const role = el("div", "info-card-role");
      role.append(el("span", "info-card-label", c.role[0]), c.role[1], grc(c.role[2]), el("code", null, c.role[3]));
      card.append(role);
    }
    if (c.grammar?.length) {
      const gram = el("div", "info-card-gram");
      gram.append(el("span", "info-card-label", "GRAMMAR"));
      for (const [sec, desc] of c.grammar) {
        const row = el("div", "info-card-gram-row");
        row.append(el("span", "info-card-sec", sec), " ", el("span", "info-card-desc", desc));
        gram.append(row);
      }
      card.append(gram);
    }
    return card;
  };

  const renderLemmaStrip = (s) => {
    const card = el("figure", "info-card info-card-mini");
    if (s.ariaLabel) card.setAttribute("aria-label", s.ariaLabel);
    card.append(lemmaRow(s.lemma));
    return card;
  };

  const body = el("div", "info-body");
  if (data.greeting) {
    const p = el("p", "info-greeting");
    p.append(...runs(data.greeting));
    body.append(p);
  }
  if (data.intro) {
    const p = el("p");
    p.append(...runs(data.intro));
    body.append(p);
  }
  for (const s of data.sections ?? []) {
    const sec = el("section", "info-section");
    if (s.title) sec.append(el("h3", null, s.title));
    for (const b of s.blocks ?? []) {
      if (b.p) {
        const p = el("p");
        p.append(...runs(b.p));
        sec.append(p);
      } else if (b.card) {
        sec.append(renderCard(b.card));
      } else if (b.lemmaStrip) {
        sec.append(renderLemmaStrip(b.lemmaStrip));
      }
    }
    body.append(sec);
  }

  d.append(head, body);
  document.body.append(d);
  return d;
}
infoButton?.addEventListener("click", openInfoDialog);

// The flashcards' guide: getting Anki, bringing a deck in, setting it up (FSRS), and adding more.
function ankiHelp(back) {
  const box = el("section", "anki-help");
  box.setAttribute("aria-label", tr("How to use these decks in Anki"));
  const link = (text, href) => {
    const a = el("a", null, text);
    Object.assign(a, { href, target: "_blank", rel: "noopener noreferrer" });
    return a;
  };
  const part = (title, ...lines) => {
    const p = el("div", "anki-help-part");
    p.append(el("h3", null, tr(title)));
    for (const line of lines) {
      const para = el("p");
      for (const bit of [].concat(line)) para.append(typeof bit === "string" ? tr(bit) : bit, " ");
      p.append(para);
    }
    box.append(p);
  };
  part("1. Get Anki",
       ["Anki is a free spaced-repetition based flashcard program. On a computer (Windows, Mac, Linux):",
        link("apps.ankiweb.net", "https://apps.ankiweb.net/")],
       ["On Android:", link("AnkiDroid", "https://play.google.com/store/apps/details?id=com.ichi2.anki"),
        "(free). On iPhone and iPad:", link("AnkiMobile", "https://apps.apple.com/app/ankimobile-flashcards/id373493387"), "(paid)."],
       ["To study on more than one device, make a free AnkiWeb account and press Sync in each.",
        link("ankiweb.net", "https://ankiweb.net/")]);
  part("2. Bring a deck in",
       "Choose the words here and press Download deck: you get an .apkg file.",
       "On a computer, double-click the file, or in Anki choose File › Import. The import window's defaults are right: press Import.",
       "On a phone, open the downloaded file with AnkiDroid or AnkiMobile; or import it on the computer and sync.");
  part("3. Setup",
       ["We recommend using FSRS, which is an improved scheduler over the default. Read this article to set it up:",
        link("How to use FSRS in Anki", "https://slidetoanki.com/blog/how-to-use-fsrs-anki-guide")]);
  part("4. Adding more texts",
       "Make a deck from another text and import it the same way: the lemmas you already have are skipped, so only new words are added, and your progress and your own edits are kept.",
       "To skip the commonest words you already know, use the Leave out box.");
  const done = el("button", "anki-help-back", tr("‹ Back"));
  done.type = "button";
  done.addEventListener("click", back);
  box.append(done);
  return box;
}

// Bookmarks: each opens the reader at its verse; × deletes it.
// One made in a reading plan's day, while that day isn't read: opens the plan's day at
// its verse, and says so.
let shownMarks = null;
function renderMarks(marks) {
  shownMarks = marks;
  marksBox.replaceChildren();
  marksBox.hidden = !marks.length;
  if (!marks.length) return;
  marksBox.append(el("h2", null, capitals(tr("Bookmarks"))));
  const ul = el("ul", "marks");
  for (const m of marks) {
    const li = el("li");
    const a = el("a", "mark");
    const place = m.at ? { s: m.at } : {};  // (its place in a prose section)
    a.href = readerHref(m.text, m.book, m.ref, place);
    const plan = m.plan && plans.find((p) => p.id === m.plan.id);
    const inPlan = plan && m.plan.day <= plan.days && !plan.done.includes(m.plan.day)
      && plan.portions[m.plan.day - 1].parts[m.plan.part];
    const label = el("span", "mark-label", m.label ?? `${m.title ?? m.text} ${m.ref}`);
    if (inPlan) {
      a.href = planHref(plan, m.plan.day, m.plan.part, { mark: m.ref, ...place });
      label.append(el("span", "mark-plan", tr("Reading plan · {title}, day {n}", { title: plan.title, n: m.plan.day })));
    }
    a.append(label);
    if (m.snippet) a.append(el("span", "mark-snippet", m.snippet));
    const del = el("button", "mark-delete", "×");
    del.title = tr("Delete this bookmark");
    del.setAttribute("aria-label", tr("Delete the bookmark {name}", { name: m.label ?? m.ref }));
    del.addEventListener("click", async () => {
      del.disabled = true;
      try {
        await bookmarksApi.remove(m.id);
        shownMarks = shownMarks.filter((x) => x !== m);
        li.remove();
        if (!ul.children.length) marksBox.hidden = true;
      } catch {
        del.disabled = false;
        del.title = tr("Couldn't delete it (offline?)");
      }
    });
    li.append(a, del);
    ul.append(li);
  }
  marksBox.append(ul);
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});

// The bookmarks, the plans and the library are shown together, so none pushes the others
// about when it arrives after them. What was shown last is kept on the device and shown at
// once next time (no blank page while the server is asked, coming back from a text), then
// shown again only if the server's has changed.
const SHOWN = "libraryShown";
const marksReady = bookmarksApi.list().catch(() => []);
const plansReady = plansApi.list().catch(() => null);
// What's downloaded, asked for now: the buttons are drawn as they are, not changed after
// (but for those drawn at once from what was shown last).
const downloadsKnown = Promise.race([refreshDownloads(), new Promise((r) => setTimeout(r, 250))]);
// Grey rows until the list comes (they fade in only if it takes a moment).
const dropSkeleton = () => document.querySelector(".lib-skel")?.remove();
{
  const skel = el("div", "lib-skel");
  skel.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 9; i++) {
    const s = el("span", i % 4 === 0 ? "h" : null);
    s.style.setProperty("--w", `${45 + ((i * 29) % 40)}%`);
    skel.append(s);
  }
  plansBox.before(skel);  // above the plans, the bookmarks and the list; removed when they come
}

let shownNow = {};  // {data, marks, plans}: as JSON, what's on the page
function show(next) {
  const json = { data: JSON.stringify(next.data), marks: JSON.stringify(next.marks), plans: JSON.stringify(next.plans) };
  dropSkeleton();
  // (Plans before bookmarks: a bookmark made in a plan is shown with it.)
  if (next.plans && json.plans !== shownNow.plans) renderPlans(next.plans);
  if (json.marks !== shownNow.marks || json.plans !== shownNow.plans) renderMarks(next.marks);
  if (json.data !== shownNow.data) render(next.data);
  shownNow = json;
}
// (Kept as the page is left: with a bookmark deleted or a day ticked off here since.)
addEventListener("pagehide", () => {
  if (!libraryData?.categories) return;
  try {
    localStorage.setItem(SHOWN, JSON.stringify({ data: libraryData, marks: shownMarks ?? [], plans }));
  } catch {}
});
let saved = null;
try { saved = JSON.parse(localStorage.getItem(SHOWN)); } catch {}
if (saved?.data?.categories) {
  show(saved);
}

function fetchAll(request = fetch("/api/library")) {
  return request
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(async (data) => {
      const [marks, plans] = await Promise.all([marksReady, plansReady, downloadsKnown]);
      return { data, marks, plans };
    });
}
fetchAll(window.libraryRequest ?? undefined)
  .then(show)
  .catch(async (err) => {
    if (shownNow.data) return;  // (what was shown last stands)
    const [marks, planList] = await Promise.all([marksReady, plansReady]);
    dropSkeleton();
    renderMarks(marks);
    if (planList) renderPlans(planList);
    root.replaceChildren(el("p", "notice", navigator.onLine === false || err instanceof TypeError
      ? tr("The library isn't available offline yet: open it once while online.")
      : tr("Could not load the library: {error}", { error: err.message })));
  });

// Coming back with the back button (a page kept in memory): the places last opened, the
// bookmarks and the plans may have changed. Asked again, and shown where they have.
window.addEventListener("pageshow", (e) => {
  if (!e.persisted) return;
  Promise.all([fetch("/api/library").then((r) => r.json()), bookmarksApi.list(), plansApi.list().catch(() => null)])
    .then(([data, marks, plans]) => show({ data, marks, plans: plans ?? undefined }))
    .catch(() => {});
  refreshDownloads();
});

// Search (the magnifier by the text menu, opening a panel): a lemma as it's typed, accents,
// breathings and capitals aside (/api/lemmas: λογ, ΛΟΓ), or a word of it as printed
// (λογου: λόγος, with λόγου beside it), a few suggested at a time, commonest first, each
// with its words in the library and its meaning; a whole word, every lemma Morpheus finds
// it may be of first, with its analyses (masc gen sg), those the library hasn't greyed;
// the one chosen
// (tapped, or picked with the arrows and Enter: the first, without) opens its references
// (refs.html). The lemmas are the server's: offline, it says so.
{
  const picker = document.getElementById("search-picker");
  const button = document.getElementById("search-button");
  const panel = document.getElementById("search-panel");
  const form = document.getElementById("lemma-search");
  const input = document.getElementById("lemma-input");
  const results = document.getElementById("lemma-results");
  let found = [], active = -1, asked = 0, timer = null;

  const open = (yes) => {
    results.hidden = !yes;
    input.setAttribute("aria-expanded", String(yes));
    if (!yes) setActive(-1);
  };
  function setActive(i) {
    active = i;
    [...results.children].forEach((li, k) => li.setAttribute("aria-selected", String(k === i)));
    if (i >= 0) {
      input.setAttribute("aria-activedescendant", results.children[i].id);
      results.children[i].scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }
  const go = (lemma) => { location.href = refsHref(lemma); };

  function draw(items, note) {
    found = items;
    results.replaceChildren();
    items.forEach((x, k) => {
      const li = el("li", "lemma-result");
      li.id = `lemma-result-${k}`;
      li.setAttribute("role", "option");
      const top = el("span", "lemma-result-top");
      const name = el("span", "lemma-result-head");
      name.append(el("span", "lemma-result-name", x.lemma));
      if (x.form) name.append(el("span", "lemma-result-form", x.form));
      top.append(name, el("span", "lemma-result-n", x.n.toLocaleString(UI_LOCALE)));
      li.append(top);
      if (x.parses?.length) li.append(el("span", "lemma-result-parses", x.parses.join(" · ")));
      if (x.definition) {
        const def = el("span", "lemma-result-def");
        if (x.register) def.append(el("span", "lemma-result-label register", capitals(tr(x.register))));  // (a Homeric word)
        def.append(x.definition);
        li.append(def);
      }
      // How the Bible and Homer use it, where that adds to the definition (as on the flashcards).
      for (const [label, text] of x.periods ?? []) {
        const p = el("span", "lemma-result-period");
        p.append(el("span", "lemma-result-label", capitals(tr(label))), text);
        li.append(p);
      }
      li.lang = "grc";
      if (x.absent) {  // (Morpheus's, with no words in the library: nothing to open)
        li.classList.add("lemma-result-absent");
        li.setAttribute("aria-disabled", "true");
        top.lastChild.textContent = tr("not in the library");
      } else {
        li.addEventListener("click", () => go(x.lemma));
      }
      results.append(li);
    });
    if (note) results.append(el("li", "lemma-result-note", note));
    setActive(-1);
    open(items.length > 0 || !!note);
  }

  async function ask() {
    const q = input.value.trim(), n = ++asked;
    if (!q) return draw([]);
    try {
      const r = await fetch(`/api/lemmas?${new URLSearchParams({ q, limit: 10 })}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const items = await r.json();
      if (n === asked) draw(items, items.length ? null : tr("No lemma or word begins so."));
    } catch {
      if (n === asked) draw([], tr("Searching needs a connection to the server."));
    }
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(ask, 120);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!found.length) return;
      e.preventDefault();
      if (results.hidden) open(true);
      const step = e.key === "ArrowDown" ? 1 : -1;  // (round from the last to the first, and back)
      setActive(active < 0 ? (step > 0 ? 0 : found.length - 1) : (active + step + found.length) % found.length);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (!results.hidden) open(false);
      else showPanel(false);
    }
  });
  input.addEventListener("focus", () => { if (found.length) open(true); });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const pick = found[active] ?? found.find((x) => !x.absent);
    if (pick && !pick.absent) go(pick.lemma);
    else ask();
  });
  // The panel: the button opens it (at the box, ready to type) and closes it, as do a tap
  // elsewhere and Escape.
  function showPanel(yes) {
    panel.hidden = !yes;
    button.setAttribute("aria-expanded", String(yes));
    if (yes) {
      input.focus();
      input.select();
      if (found.length) open(true);
    } else {
      open(false);
    }
  }
  button.addEventListener("click", () => showPanel(panel.hidden));
  document.addEventListener("pointerdown", (e) => { if (!panel.hidden && !picker.contains(e.target)) showPanel(false); });
  keepCarved(panel, (n) => n.parentElement.closest(".lemma-result-name, .lemma-result-form"), carveGreek);
}
