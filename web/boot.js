// Synchronous first-paint bootstrap shared by index.html, read.html, and refs.html
// (no inline scripts, enabling a strict script-src 'self' Content-Security-Policy).
(() => {
  const page = document.currentScript?.dataset.page;
  const SLUG_RE = /^[\w-]+$/;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  if (page === "read-body") {
    const keepDownloadSlot = () => {
      const slot = document.getElementById("download-slot");
      if (!slot) return;
      const btn = document.createElement("button");
      btn.className = "download compact";
      btn.disabled = true;
      btn.setAttribute("aria-hidden", "true");
      btn.style.visibility = "hidden";  // (its place only: app.js puts the button in it)
      slot.replaceChildren(btn);
      slot.hidden = false;
    };
    // The text's features as last seen (app.js keeps them): the player shows only its own
    // toggles, and the top bar keeps the download button's place, from the first paint.
    try {
      const { text, book } = window.readerAt;
      const meta = JSON.parse(localStorage.getItem(`meta:${text}`));
      if (!meta || !Array.isArray(meta.features)) throw 0;
      // (this book's, or most books', or the last one's opened: app.js, keepFeatures)
      const features = meta.bookFeatures?.[book] ?? meta.usualFeatures ?? meta.features;
      for (const f of ["audio", "paraphrase", "psellos", "doukas", "modern", "latin", "translation", "scholia", "words"]) {
        document.body.classList.toggle(`no-${f}`, !features.includes(f));
      }
      document.body.classList.toggle("prose-text", meta.form === "prose");
      document.body.classList.toggle("has-para-view", features.includes("doukas") === meta.features.includes("doukas") ? !!meta.paraView : features.includes("doukas"));
      document.body.classList.toggle("has-paragraphs", !!meta.paragraphs);
      if (Array.isArray(meta.collectionTexts) && meta.collectionTexts.length) {
        const sel = document.getElementById("title-select");
        if (sel) sel.disabled = false;
      }
      // The title and the book as the bar last had them at this width (app.js, keepBar), refitted once it runs.
      const bar = meta.bar?.width === innerWidth ? meta.bar : null;
      const line = (id, s) => { document.querySelector(`#${id} .long`).textContent = s; };
      if (typeof bar?.title === "string") line("eyebrow", bar.title);
      if (typeof bar?.books?.[book] === "string") {
        line("book-label", bar.books[book]);
        document.getElementById("book-picker").hidden = false;
      }
      // (a book not opened before: where it has a recording)
      const downloads = meta.downloads ?? {};
      if (book in downloads ? downloads[book] : features.includes("audio")) keepDownloadSlot();
    } catch {
      document.body.classList.add("features-unknown");
      keepDownloadSlot();  // (most texts have one)
    }
    return;
  }

  // The menu of the paraphrase's views with the toggle it goes with (app.js, passagesBox), from the first paint.
  if (page === "read-player") {
    const { classList } = document.body;
    if (!classList.contains("no-doukas") && !classList.contains("features-unknown")) {
      document.getElementById("show-doukas").closest(".split-toggle").prepend(document.getElementById("para-view"));
    }
    return;
  }

  // Old links to the reader (/?book=N) still work.
  if (page === "index" && new URLSearchParams(location.search).has("book")) {
    location.replace("read.html" + location.search);
    return;
  }

  // The text and book asked for (read.html): /iliad/1, /iliad, or read.html?text=iliad&book=1.
  if (page === "read") {
    window.readerAt = (() => {
      const q = new URLSearchParams(location.search);
      const m = location.pathname.match(/^\/([\w-]+)(?:\/(\d+))?\/?$/);
      if (!m) {
        const rawText = q.get("text") || "iliad";
        const text = SLUG_RE.test(rawText) ? rawText : "iliad";
        const parsedBook = Number(q.get("book") || 1);
        const book = Number.isInteger(parsedBook) && parsedBook > 0 ? parsedBook : 1;
        return { text, book, full: false };
      }
      let last = null;
      try {
        const saved = !q.has("v") && Number(localStorage.getItem(`lastBook:${m[1]}`));
        if (Number.isInteger(saved) && saved > 0) last = saved;
      } catch {}
      const parsed = m[2] != null ? Number(m[2]) : (last || 1);
      const book = Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
      return { text: m[1], book, full: m[2] != null };
    })();
  }

  // Theme, accent, clamped sizes, script, and font applied before first paint.
  {
    let t = null;
    try { t = localStorage.getItem("theme"); } catch {}
    if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
    const dark = t === "dark" || (t !== "light" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  }
  try {
    const a = localStorage.getItem("accent");
    if (["red", "purple", "blue"].includes(a)) document.documentElement.dataset.accent = a;
    if (localStorage.getItem("darkPage") === "black") document.documentElement.dataset.darkPage = "black";
  } catch {}
  try {
    const scales = [["textScale", "--text-scale"], ["uiScale", "--ui-scale"], ["pictureScale", "--picture-scale"]];
    for (const [key, prop] of scales) {
      const v = parseFloat(localStorage.getItem(key));
      if (Number.isFinite(v) && v > 0) document.documentElement.style.setProperty(prop, String(clamp(v, 0.8, 1.7)));
    }
  } catch {}
  try {
    if (localStorage.getItem("letters") === "capitals") document.documentElement.dataset.letters = "capitals";
    if (localStorage.getItem("suda") === "show") document.documentElement.dataset.suda = "show";
  } catch {}
  // How large one pixel of the screen is, for letters that should sit on whole ones (style.css); again when the zoom or the screen changes.
  {
    const measure = () => document.documentElement.style.setProperty("--device-px", `${1 / (window.devicePixelRatio || 1)}px`);
    measure();
    addEventListener("resize", measure);
  }
  // Menologion's own choices (the Aa menu: theme.js), each kept where it isn't the usual.
  try {
    for (const [key, values] of [["handForms", ["none", "more"]], ["handContinua", ["off"]], ["letterWidth", ["narrow", "wide"]], ["handColour", ["brown"]], ["handLight", ["bright"]]]) {
      const v = localStorage.getItem(key);
      if (values.includes(v)) document.documentElement.dataset[key] = v;
    }
  } catch {}
  {
    let font = "gentium";
    const FONTS = {
      gentium: "gentium-book-plus-400",
      garamond: "eb-garamond-400",
      didot: "gfs-didot-400",
      neohellenic: "gfs-neohellenic-400",
      porson: "gfs-porson-400",
      alegreya: "alegreya-400",
      decker: "gfs-decker2-400",
      complutum: "gfs-complutum-400",
      menologion: "menologion-slim-0230-400",
    };
    try {
      let f = localStorage.getItem("font");
      if (/^menologion\d$/.test(f)) f = "menologion";  // (its earlier drawings, a choice each)
      if (f === "system" || Object.hasOwn(FONTS, f)) document.documentElement.dataset.font = font = f;
    } catch {}
    let file = Object.hasOwn(FONTS, font) ? FONTS[font] : null;
    // (Menologion is one file, or another with narrower or wider letters, or a thinner pen on a dark page: fonts.css.)
    if (font === "menologion") {
      const { classList, dataset } = document.documentElement;
      file = `menologion${{ narrow: "-narrow", wide: "" }[dataset.letterWidth] ?? "-slim"}-${classList.contains("dark") ? "dark-0230" : "0230"}-400`;
    }
    // (The Latin too, for the spaces, stops and figures, Gentium's with Menologion; and in the reader the italics, for the titles above the
    // text. The rest a page may come to need: theme.js, once it's up.)
    const italic = page === "read" && ["gentium", "garamond", "didot", "neohellenic", "alegreya"].includes(font);
    const parts = ["-greek", "-greek-ext", "-latin"];
    for (const part of !file ? [] : font === "menologion" ? ["", "/gentium-book-plus-400-latin"] : [...parts, ...(italic ? parts.map((p) => `i${p}`) : [])]) {
      const link = Object.assign(document.createElement("link"), {
        rel: "preload",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
        href: `fonts/${part.startsWith("/") ? part.slice(1) : file + part}.woff2`,
      });
      document.head.append(link);
    }
  }

  if (page === "index") {
    window.libraryRequest = fetch("/api/library");
  } else if (page === "read") {
    const isReader = (url) => {
      try { return !!url && /^\/(read\.html|[\w-]+(\/\d+)?\/?)$/.test(new URL(url).pathname); }
      catch { return false; }
    };
    const unname = () => {
      for (const id of ["topbar", "player"]) document.getElementById(id)?.style.setProperty("view-transition-name", "none");
    };
    addEventListener("pageswap", (e) => { if (e.viewTransition && !isReader(e.activation?.entry?.url)) unname(); });
    addEventListener("pagereveal", (e) => { if (e.viewTransition && !isReader(window.navigation?.activation?.from?.url)) unname(); });
    const { text, book } = window.readerAt;
    window.bookRequest = fetch(`/api/text/${encodeURIComponent(text)}/${book}`);
    // (a reading of the day: that day, said above the text and so drawn with it)
    const lect = new URLSearchParams(location.search).get("lect") ?? "";
    if (/^\d{4}-\d\d-\d\d$/.test(lect)) window.lectionaryRequest = fetch(`/api/lectionary/${lect}`);
    window.lectionaryRequest?.catch(() => {});  // (out of reach before app.js is there to see it: it does then)
  } else if (page === "refs") {
    const q = new URLSearchParams(location.search);
    const lemma = q.get("lemma") || "";
    const within = q.get("in") || q.get("text");
    window.refsRequest = fetch(`/api/references/${encodeURIComponent(lemma)}?${new URLSearchParams(within ? { in: within } : {})}`);
    window.libraryRequest = fetch("/api/library");
    window.libraryRequest.catch(() => {});  // (likewise: refs.js does without)
  }
})();
