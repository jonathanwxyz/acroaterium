// Synchronous first-paint bootstrap shared by index.html, read.html, and refs.html
// (no inline scripts, enabling a strict script-src 'self' Content-Security-Policy).
(() => {
  const page = document.currentScript?.dataset.page;
  const SLUG_RE = /^[\w-]+$/;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  if (page === "read-body") {
    // The text's features as last seen (app.js keeps them): the player shows only its own
    // toggles, and the top bar keeps the download button's place, from the first paint.
    try {
      const { text, book } = window.readerAt;
      const meta = JSON.parse(localStorage.getItem(`meta:${text}`));
      if (!meta || !Array.isArray(meta.features)) throw 0;
      for (const f of ["audio", "paraphrase", "psellos", "doukas", "modern", "latin", "translation", "scholia", "words"]) {
        document.body.classList.toggle(`no-${f}`, !meta.features.includes(f));
      }
      document.body.classList.toggle("prose-text", meta.form === "prose");
      document.body.classList.toggle("has-para-view", !!meta.paraView);
      if (Array.isArray(meta.collectionTexts) && meta.collectionTexts.length) {
        const sel = document.getElementById("title-select");
        if (sel) sel.disabled = false;
      }
      if (meta.downloads?.[book]) {
        const slot = document.getElementById("download-slot");
        if (slot) {
          const btn = document.createElement("button");
          btn.className = "download compact";
          btn.disabled = true;
          btn.setAttribute("aria-hidden", "true");
          slot.replaceChildren(btn);
          slot.hidden = false;
        }
      }
    } catch {
      document.body.classList.add("features-unknown");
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
    for (const [key, values] of [["handLigatures", ["extra"]], ["handForms", ["none", "more"]], ["handContinua", ["off"]], ["handLetters", ["narrow"]], ["handColour", ["brown"]], ["handLight", ["bright"]], ["handFit", ["auto"]]]) {
      const v = localStorage.getItem(key);
      if (values.includes(v)) document.documentElement.dataset[key] = v;
    }
    // How wide it runs, in hundredths (for a day a choice of three, by name).
    const w = localStorage.getItem("handWidth"), width = { medium: 100, wide: 107 }[w] ?? Number(w);
    if (width >= 94 && width <= 107) document.documentElement.style.setProperty("--hand-width", `${width}%`);
    // Automatic: as it was last worked out, until theme.js has a row to go by.
    const last = document.documentElement.dataset.handFit && /^(usual|narrow) (\d+)$/.exec(localStorage.getItem("handFitLast"));
    if (last) {
      if (last[1] === "narrow") document.documentElement.dataset.handLetters = "narrow";
      else delete document.documentElement.dataset.handLetters;
      document.documentElement.style.setProperty("--hand-width", `${last[2]}%`);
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
      menologion: "menologion-0192-400",
    };
    try {
      let f = localStorage.getItem("font");
      if (/^menologion\d$/.test(f)) f = "menologion";  // (its earlier drawings, a choice each)
      if (f === "system" || Object.hasOwn(FONTS, f)) document.documentElement.dataset.font = font = f;
    } catch {}
    let file = Object.hasOwn(FONTS, font) ? FONTS[font] : null;
    if (font === "menologion" && document.documentElement.dataset.handLetters === "narrow") file = "menologion-slim-0192-400";
    // (Menologion is one file, or another with narrower letters: fonts.css.)
    for (const part of !file ? [] : font === "menologion" ? [""] : ["-greek", "-greek-ext"]) {
      const link = Object.assign(document.createElement("link"), {
        rel: "preload",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
        href: `fonts/${file}${part}.woff2`,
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
  } else if (page === "refs") {
    const q = new URLSearchParams(location.search);
    const lemma = q.get("lemma") || "";
    const within = q.get("in") || q.get("text");
    window.refsRequest = fetch(`/api/references/${encodeURIComponent(lemma)}?${new URLSearchParams(within ? { in: within } : {})}`);
    window.libraryRequest = fetch("/api/library");
  }
})();
