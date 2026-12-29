// The settings (Aa), the same in the library (index.html), the reader (read.html) and the
// references (refs.html): the interface's size, theme and language, the reader's text, the
// words' pictures.

// Recordings streamed on Wi-Fi only, remembered per browser; app.js asks before playing one
// elsewhere. So by default, that nobody's data is spent unasked. Only where the browser says
// what the connection is (Chrome and the like on Android, and the app): null in the others
// (iPhones, Firefox, computers), where the menu doesn't offer it.
window.wifiOnly = (() => {
  const link = navigator.connection;
  if (!link || !("type" in link)) return null;
  let on = true;
  try { on = localStorage.getItem("wifiOnly") !== "0"; } catch {}
  return {
    get on() { return on; },
    set on(v) {
      on = v;
      try { localStorage.setItem("wifiOnly", on ? "1" : "0"); } catch {}
      document.dispatchEvent(new Event("wifionlychange"));
    },
    // ("none": offline, nothing to stream; a cable is as good as Wi-Fi)
    get away() { return !["wifi", "ethernet", "none"].includes(link.type); },
    onConnection(fn) { link.addEventListener("change", fn); },
  };
})();

// The headers a word's card is asked for with: where the Suda is hidden (the settings: so unless chosen), its
// entries aren't sent.
window.cardHeaders = () => (document.documentElement.dataset.suda !== "show" ? { "X-Suda": "off" } : {});

// Where the words' pictures are shown (the settings' Pictures; app.js shows them): with a
// pointer that hovers, two toggles, Hover and Card (in the word's card), neither on by default, kept as
// "hover", "card", "both" or "off"; on a touch screen Show (in the card); on either Hide; kept as
// "show" or "off". (Each the other's, on the other kind of screen: show as hover; hover, card
// or both as show.) A change fires "pictureschange".
window.wordPictures = (() => {
  const noHover = window.matchMedia?.("(hover: none)");
  let mode = "off";
  try {
    const m = localStorage.getItem("pictures");
    if (["show", "hover", "card", "both", "off"].includes(m)) mode = m;
  } catch {}
  return {
    get touch() { return !!noHover?.matches; },
    get hoverChosen() { return ["show", "hover", "both"].includes(mode); },
    get cardChosen() { return mode === "card" || mode === "both"; },
    get onHover() { return !this.touch && this.hoverChosen; },
    get inCard() { return this.touch ? mode !== "off" : this.cardChosen; },
    choose(m) {  // "show" or "off"; "hover" or "card", a toggle, the other as it is
      if (m === "hover" || m === "card") {
        const hover = this.hoverChosen !== (m === "hover"), card = this.cardChosen !== (m === "card");
        m = hover && card ? "both" : hover ? "hover" : card ? "card" : "off";
      }
      mode = m;
      try { localStorage.setItem("pictures", mode); localStorage.removeItem("showPictures"); } catch {}
      document.dispatchEvent(new Event("pictureschange"));
    },
    show() { if (mode === "off") this.choose(this.touch ? "show" : "card"); },  // (somewhere, if they aren't)
    onScreen(fn) { noHover?.addEventListener?.("change", fn); },
  };
})();

{
  const sizeMenu = document.getElementById("size-menu");
  if (sizeMenu && !sizeMenu.childElementCount) {
    // In sections, the same on every page: the interface's, the Greek's, and what's told of
    // its words (on their cards, or over them).
    sizeMenu.innerHTML = `
      <h2 class="size-section">General</h2>
      <div class="size-row" data-key="uiScale" data-prop="--ui-scale">
        <span class="size-name">Interface</span>
        <span class="size-steps">
          <button class="size-step" data-step="-1" aria-label="Smaller interface">−</button>
          <output class="size-value">100%</output>
          <button class="size-step" data-step="1" aria-label="Larger interface">+</button>
        </span>
      </div>
      <div class="font-row theme-row" role="group" aria-label="Theme">
        <span class="size-name">Theme</span>
        <span class="font-choices">
          <button class="theme-choice" data-theme="auto" aria-pressed="false" title="Automatic (as the system)" aria-label="Automatic"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path fill="currentColor" d="M12 4a8 8 0 0 1 0 16z"/></svg></button>
          <button class="theme-choice" data-theme="light" aria-pressed="false" title="Light" aria-label="Light"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></svg></button>
          <button class="theme-choice" data-theme="dark" aria-pressed="false" title="Dark" aria-label="Dark"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg></button>
          <button class="theme-choice" data-theme="black" aria-pressed="false" title="Black (for OLED screens)" aria-label="Black"><svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><mask id="bulb-cut"><path fill="#fff" d="M0 0h24v24H0z"/><path stroke="#000" stroke-width="4.6" d="M23 2.4 1 21.6"/></mask><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path mask="url(#bulb-cut)" d="M9 17.6v-.9c0-1.4-.9-2.4-1.8-3.4a6.7 6.7 0 1 1 9.6 0c-.9 1-1.8 2-1.8 3.4v.9zM10 21.2h4"/><path d="M20.4 4.7 3.6 19.3"/></g></svg></button>
        </span>
      </div>
      <div class="font-row accent-row" role="group" aria-label="Accent">
        <span class="size-name">Accent</span>
        <span class="font-choices">
          <button class="accent-choice" data-accent="red" aria-pressed="false" title="Red" aria-label="Red"><span class="swatch"></span></button>
          <button class="accent-choice" data-accent="amber" aria-pressed="false" title="Amber" aria-label="Amber"><span class="swatch"></span></button>
          <button class="accent-choice" data-accent="purple" aria-pressed="false" title="Purple" aria-label="Purple"><span class="swatch"></span></button>
          <button class="accent-choice" data-accent="blue" aria-pressed="false" title="Blue" aria-label="Blue"><span class="swatch"></span></button>
        </span>
      </div>
      <div class="font-row lang-row" role="group" aria-label="Language">
        <span class="size-name">Language</span>
        <span class="font-choices">
          <button class="lang-choice" data-lang="en" aria-pressed="false" lang="en">English</button>
          <button class="lang-choice" data-lang="el" aria-pressed="false" lang="el">Ελληνικά</button>
          <button class="lang-choice" data-lang="grc" aria-pressed="false" lang="grc" title="Ἀρχαία ἑλληνική">Ἀρχαῖα</button>
        </span>
      </div>
      ${window.wifiOnly ? `
      <div class="font-row stream-row" role="group" aria-label="Stream audio">
        <span class="size-name">Stream audio</span>
        <span class="font-choices">
          <button class="stream-choice" data-stream="always" aria-pressed="true">Always</button>
          <button class="stream-choice" data-stream="wifi" aria-pressed="false" title="Ask before streaming a recording when not on Wi-Fi">Wi-Fi only</button>
        </span>
      </div>` : ""}
      <h2 class="size-section">Text</h2>
      <div class="size-row" data-key="textScale" data-prop="--text-scale">
        <span class="size-name">Size</span>
        <span class="size-steps">
          <button class="size-step" data-step="-1" aria-label="Smaller text">−</button>
          <output class="size-value">100%</output>
          <button class="size-step" data-step="1" aria-label="Larger text">+</button>
        </span>
      </div>
      <div class="font-row" role="group" aria-label="Font">
        <span class="size-name">Font</span>
        <select class="font-select" aria-label="Font">
          <option value="alegreya">Alegreya</option>
          <option value="complutum">Complutum</option>
          <option value="decker">Decker</option>
          <option value="didot">Didot</option>
          <option value="garamond">Garamond</option>
          <option value="gentium" selected>Gentium</option>
          <option value="menologion">Menologion</option>
          <option value="neohellenic">Neohellenic</option>
          <option value="porson">Porson</option>
          <option value="system">System</option>
        </select>
      </div>
      <div class="font-row letters-row" role="group" aria-label="Script">
        <span class="size-name">Script</span>
        <span class="font-choices">
          <button class="letters-choice" data-letters="book" aria-pressed="false" title="Minuscule: small letters, accents and spaces, as printed" aria-label="Minuscule" lang="grc">Μικρά</button>
          <button class="letters-choice" data-letters="capitals" aria-pressed="false" title="Majuscule, in scriptio continua: capitals only, without accents, spaces or punctuation" aria-label="Majuscule" lang="grc">ΚΕΦΑΛΑΙΑ</button>
        </span>
      </div>
      <div class="font-row hand-row" role="group" aria-label="Ligatures" title="Extra: αγ, εγ, ει, εν, επ, εσ, ετ, ου, σε too, and ην and υν at the end of a word, written as one sign">
        <span class="size-name">Ligatures</span>
        <span class="font-choices">
          <button class="hand-choice" data-key="handLigatures" data-value="" aria-pressed="false">Usual</button>
          <button class="hand-choice" data-key="handLigatures" data-value="extra" aria-pressed="false">Extra</button>
        </span>
      </div>
      <div class="font-row hand-row" role="group" aria-label="Majuscule forms" title="Majuscule shapes among the small letters (β, ε, η, θ, κ, ν, π, ω)">
        <span class="size-name">Majuscule forms</span>
        <span class="font-choices">
          <button class="hand-choice" data-key="handForms" data-value="none" aria-pressed="false">None</button>
          <button class="hand-choice" data-key="handForms" data-value="" aria-pressed="false">Usual</button>
          <button class="hand-choice" data-key="handForms" data-value="more" aria-pressed="false">More</button>
        </span>
      </div>
      <div class="font-row hand-row" role="group" aria-label="Scriptio continua" title="No spaces between the words, and prose fills its lines">
        <span class="size-name">Scriptio continua</span>
        <span class="font-choices">
          <button class="hand-choice" data-key="handContinua" data-value="off" aria-pressed="false">Off</button>
          <button class="hand-choice" data-key="handContinua" data-value="" aria-pressed="false">On</button>
        </span>
      </div>
      <div class="font-row hand-row" role="group" aria-label="Letters" title="Narrow: letters an eighth narrower than the manuscript's, with strokes as thick">
        <span class="size-name">Letters</span>
        <span class="font-choices">
          <button class="hand-choice" data-key="handLetters" data-value="" aria-pressed="false">Usual</button>
          <button class="hand-choice" data-key="handLetters" data-value="narrow" aria-pressed="false">Narrow</button>
        </span>
      </div>
      <div class="font-row hand-row width-row" title="How far apart the letters stand: at the right end as in the manuscript">
        <span class="size-name">Width</span>
        <span class="font-choices">
          <button class="hand-choice" data-key="handFit" data-value="auto" aria-pressed="false" title="Automatic: the letters and the gaps by the length of the row, between two manuscripts' (a narrow column's and a wide one's)">Auto</button>
          <input class="hand-slider" type="range" min="94" max="107" step="1" value="94" aria-label="Width">
          <output class="size-value">94%</output>
        </span>
      </div>
      <div class="font-row hand-row colour-row" role="group" aria-label="Ink colour" title="Brown, as in the manuscript (in the light theme)">
        <span class="size-name">Ink colour</span>
        <span class="font-choices">
          <button class="hand-choice" data-key="handColour" data-value="" aria-pressed="false">Black</button>
          <button class="hand-choice" data-key="handColour" data-value="brown" aria-pressed="false">Brown</button>
        </span>
      </div>
      <div class="font-row hand-row light-row" role="group" aria-label="Text brightness" title="How bright the text is on a dark page: soft stands out about as much as brown ink on a light one">
        <span class="size-name">Text brightness</span>
        <span class="font-choices">
          <button class="hand-choice" data-key="handLight" data-value="" aria-pressed="false">Soft</button>
          <button class="hand-choice" data-key="handLight" data-value="bright" aria-pressed="false">Bright</button>
        </span>
      </div>
      <h2 class="size-section">Lexical information</h2>
      <div class="font-row suda-row" role="group" aria-label="Suda" title="The Suda's entries on a word, in its card">
        <span class="size-name">Suda</span>
        <span class="font-choices">
          <button class="suda-choice" data-suda="show" aria-pressed="true">Show</button>
          <button class="suda-choice" data-suda="off" aria-pressed="false">Hide</button>
        </span>
      </div>
      <div class="font-row pictures-row" role="group" aria-label="Pictures" title="A picture of the word under the pointer, where a vocabulary deck has one (on a touch screen: in the word's card)">
        <span class="size-name">Pictures</span>
        <span class="font-choices">
          <button class="pictures-choice" data-pictures="show" aria-pressed="false" title="In the word's card" hidden>Show</button>
          <button class="pictures-choice" data-pictures="hover" aria-pressed="false" title="On hover: on or off">Hover</button>
          <button class="pictures-choice" data-pictures="card" aria-pressed="false" title="In the word's card: on or off">Card</button>
          <button class="pictures-choice" data-pictures="off" aria-pressed="true" title="No pictures">Hide</button>
        </span>
      </div>
      <div class="size-row" data-key="pictureScale" data-prop="--picture-scale">
        <span class="size-name">Picture size</span>
        <span class="size-steps">
          <button class="size-step" data-step="-1" aria-label="Smaller pictures">−</button>
          <output class="size-value">100%</output>
          <button class="size-step" data-step="1" aria-label="Larger pictures">+</button>
        </span>
      </div>`;
    if (typeof translatePage === "function") translatePage(sizeMenu);
  }

  // Theme: automatic (the system's choice), light, dark, or dark with an all black page (for
  // OLED screens, where black is unlit), remembered per browser. Automatic keeps to whichever
  // dark was chosen last. Each page applies the stored theme before it draws (a script in its <head>).
  const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)");
  function showTheme() {
    const mode = document.documentElement.dataset.theme ?? "auto";
    for (const b of sizeMenu.querySelectorAll(".theme-choice")) b.setAttribute("aria-pressed", String(b.dataset.theme === (mode === "dark" ? document.documentElement.dataset.darkPage ?? mode : mode)));
    // The phone's status bar (installed app) takes the page's background colour: the theme's,
    // which in the dark theme depends on the accent too.
    const dark = mode === "dark" || (mode === "auto" && !!systemDark?.matches);
    document.documentElement.classList.toggle("dark", dark);
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || (dark ? "#1d1a16" : "#fdf6e3");
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
    window.nativeApp?.systemBars(dark, bg);  // (the Android app: its status bar's icons and colour)
  }
  systemDark?.addEventListener?.("change", showTheme);

  // Accent: amber (the default), red, purple or blue, remembered per browser, applied before the page
  // draws likewise.
  function showAccent() {
    const accent = document.documentElement.dataset.accent ?? "amber";
    for (const b of sizeMenu.querySelectorAll(".accent-choice")) b.setAttribute("aria-pressed", String(b.dataset.accent === accent));
  }
  showAccent();
  showTheme();

  // Text size menu (Aa): the reader's text (verses, card, scholia) and the interface (the
  // bars; all of the library), each a step smaller or larger, remembered per browser.
  // Each page's <head> applies the stored sizes before it draws; a change fires "sizechange".
  const SIZES = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.7];
  const sizePicker = document.getElementById("size-picker");
  const sizeButton = document.getElementById("size-button");

  function sizeOf(row) {
    const v = parseFloat(document.documentElement.style.getPropertyValue(row.dataset.prop)) || 1;
    // The nearest step, in case the stored value isn't one.
    return SIZES.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
  }
  function showSizes() {
    for (const row of sizeMenu.querySelectorAll(".size-row")) {
      const v = sizeOf(row);
      row.querySelector(".size-value").textContent = `${Math.round(v * 100)}%`;
      row.querySelector('[data-step="-1"]').disabled = v === SIZES[0];
      row.querySelector('[data-step="1"]').disabled = v === SIZES.at(-1);
    }
  }
  // The font for the Greek: Gentium Book Plus (the default), EB Garamond, GFS Didot,
  // GFS Neohellenic, GFS Porson, GFS Decker, GFS Complutum, Alegreya, Menologion or the
  // device's own (sans-serif), from a list.
  const fontSelect = sizeMenu.querySelector(".font-select");
  function showFont() {
    const font = document.documentElement.dataset.font ?? "gentium";
    fontSelect.value = fontSelect.dataset.font = font;
  }
  fontSelect.addEventListener("change", () => {
    const font = fontSelect.value;
    fontSelect.blur();  // (so Space is play/pause again, not the list)
    if (font === "gentium") delete document.documentElement.dataset.font;
    else document.documentElement.dataset.font = font;
    try { localStorage.setItem("font", font); } catch {}
    showFont();
    document.dispatchEvent(new Event("sizechange"));
    // A web font is drawn once it has loaded: refit again then.
    document.fonts?.ready.then(() => document.dispatchEvent(new Event("sizechange")));
  });
  // The script of the text: minuscule, as printed, or majuscule in scriptio continua (app.js turns
  // the text; "letterschange" tells it).
  function showLetters() {
    const letters = document.documentElement.dataset.letters ?? "book";
    for (const b of sizeMenu.querySelectorAll(".letters-choice")) b.setAttribute("aria-pressed", String(b.dataset.letters === letters));
  }
  // Menologion's own rows (a Byzantine minuscule): its ligatures, majuscule forms, word
  // spaces, width and ink's colour. The usual is "", and not kept (boot.js, style.css).
  function showHand() {
    for (const b of sizeMenu.querySelectorAll(".hand-choice")) {
      b.setAttribute("aria-pressed", String((document.documentElement.dataset[b.dataset.key] ?? "") === b.dataset.value));
    }
  }
  showHand();
  // How wide it runs: a slider, on trial. The text follows as it's drawn along, a frame at a time.
  const widthSlider = sizeMenu.querySelector(".hand-slider"), widthShown = sizeMenu.querySelector(".width-row .size-value");
  function showWidth() {
    const width = parseFloat(document.documentElement.style.getPropertyValue("--hand-width")) || 94;
    widthSlider.value = width;
    widthSlider.style.setProperty("--pct", `${(width - 94) / 13 * 100}%`);
    widthShown.textContent = `${width}%`;
  }
  showWidth();
  // Automatic (on trial): letters and gaps by the length of the row, counted in the height of an
  // omicron. Measured in two manuscripts: in Urb. gr. 20, 36 to the row, letters .87 as wide as the
  // Menologion's, 1.77 of room to a letter; in the Menologion, 84 and 2.06. Between them a straight
  // line, beyond them no further. Of the letters' two widths the nearer; the gaps make up the rest.
  const root = document.documentElement;
  const OMICRON = 0.379;  // (its height, of the font's size)
  function fitWidth() {
    if (root.dataset.handFit !== "auto" || root.dataset.font !== "menologion") return false;
    const text = [...document.querySelectorAll("#verses .verse:not(.title) .text")].find((e) => e.clientWidth > 0);
    if (!text) return false;  // (the library: as it was last)
    const style = getComputedStyle(text);
    const row = (text.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) / (parseFloat(style.fontSize) * OMICRON);
    const was = `${root.dataset.handLetters ?? "usual"} ${parseFloat(root.style.getPropertyValue("--hand-width")) || 94}`;
    const along = Math.min(Math.max((row - 36) / 48, 0), 1);
    const narrow = row < (root.dataset.handLetters ? 62 : 58);  // (not to and fro at the middle, 60)
    const width = Math.round(narrow ? 98.3 + 13.5 * along : 91 + 11.5 * along);
    const now = `${narrow ? "narrow" : "usual"} ${width}`;
    if (now === was) return false;
    if (narrow) root.dataset.handLetters = "narrow";
    else delete root.dataset.handLetters;
    root.style.setProperty("--hand-width", `${width}%`);
    try { localStorage.setItem("handFitLast", now); } catch {}
    showHand();
    showWidth();
    return true;
  }
  // Before the lines are filled again (shared.js), so first of all; and when the row itself changes.
  document.addEventListener("sizechange", fitWidth, true);
  const verses = document.getElementById("verses");
  if (verses) {
    const refit = () => { if (fitWidth()) document.dispatchEvent(new Event("sizechange")); };
    let resting = null;  // (as the window is dragged, once it rests: each step would set the whole text again)
    new ResizeObserver(() => {
      if (resting === null) refit();
      clearTimeout(resting);
      resting = setTimeout(refit, 150);
    }).observe(verses);
  }
  // Automatic no more: what it came to is kept as one's own choice.
  function ownWidth() {
    if (!root.dataset.handFit) return;
    delete root.dataset.handFit;
    try {
      localStorage.removeItem("handFit");
      root.dataset.handLetters ? localStorage.setItem("handLetters", "narrow") : localStorage.removeItem("handLetters");
      localStorage.setItem("handWidth", String(parseFloat(root.style.getPropertyValue("--hand-width")) || 94));
    } catch {}
    showHand();
  }
  let widening = 0;
  widthSlider.addEventListener("pointerdown", () => sizeMenu.classList.add("sliding"));
  for (const end of ["pointerup", "pointercancel"]) addEventListener(end, () => sizeMenu.classList.remove("sliding"));
  widthSlider.addEventListener("input", () => {
    ownWidth();
    const width = Number(widthSlider.value);
    if (width === 94) document.documentElement.style.removeProperty("--hand-width");
    else document.documentElement.style.setProperty("--hand-width", `${width}%`);
    try { width === 94 ? localStorage.removeItem("handWidth") : localStorage.setItem("handWidth", String(width)); } catch {}
    showWidth();
    cancelAnimationFrame(widening);
    widening = requestAnimationFrame(() => document.dispatchEvent(new Event("sizechange")));
  });
  function showStream() {
    for (const b of sizeMenu.querySelectorAll(".stream-choice")) b.setAttribute("aria-pressed", String((b.dataset.stream === "wifi") === window.wifiOnly.on));
  }
  // The Suda's line on the word cards: shown, or hidden (style.css).
  function showSuda() {
    const suda = document.documentElement.dataset.suda ?? "off";
    for (const b of sizeMenu.querySelectorAll(".suda-choice")) b.setAttribute("aria-pressed", String(b.dataset.suda === suda));
  }
  showSuda();
  window.setSuda = (on) => {
    if (on) document.documentElement.dataset.suda = "show";
    else delete document.documentElement.dataset.suda;
    try { localStorage.setItem("suda", on ? "show" : "off"); } catch {}
    showSuda();
    document.dispatchEvent(new Event("sudachange"));
  };
  function showPictures() {
    const pictures = window.wordPictures, { touch } = pictures;
    for (const b of sizeMenu.querySelectorAll(".pictures-choice")) {
      const m = b.dataset.pictures;
      b.hidden = m !== "off" && touch !== (m === "show");
      const on = { show: pictures.inCard, off: !pictures.inCard && !pictures.onHover, hover: pictures.hoverChosen, card: pictures.cardChosen }[m];
      b.setAttribute("aria-pressed", String(on));
    }
  }
  showPictures();
  window.wordPictures.onScreen(showPictures);
  document.addEventListener("pictureschange", showPictures);
  // The interface's language (i18n.js): English, Modern Greek or Ancient Greek, remembered
  // per browser; the page is loaded again in it.
  for (const b of sizeMenu.querySelectorAll(".lang-choice")) {
    b.setAttribute("aria-pressed", String(b.dataset.lang === UI_LANG));
    if (b.dataset.lang === "grc" && !GRC_READY) b.remove();  // (not yet: i18n.js)
  }
  // Single delegated click handler for all Aa menu controls.
  sizeMenu.addEventListener("click", (e) => {
    const accentBtn = e.target.closest(".accent-choice");
    if (accentBtn) {
      const accent = accentBtn.dataset.accent;
      if (accent === "amber") delete document.documentElement.dataset.accent;
      else document.documentElement.dataset.accent = accent;
      try { localStorage.setItem("accent", accent); } catch {}
      showAccent();
      showTheme();  // (the status bar: purple and blue have their own dark background)
      return;
    }
    const themeBtn = e.target.closest(".theme-choice");
    if (themeBtn) {
      const chosen = themeBtn.dataset.theme, mode = chosen === "black" ? "dark" : chosen;
      if (chosen === "black") document.documentElement.dataset.darkPage = "black";
      else if (chosen === "dark") delete document.documentElement.dataset.darkPage;
      if (mode === "auto") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = mode;
      try {
        localStorage.setItem("theme", mode);
        if (mode === "dark") chosen === "black" ? localStorage.setItem("darkPage", "black") : localStorage.removeItem("darkPage");
      } catch {}
      showTheme();
      return;
    }
    const step = e.target.closest(".size-step");
    if (step) {
      const row = step.closest(".size-row");
      const i = SIZES.indexOf(sizeOf(row)) + Number(step.dataset.step);
      const v = SIZES[Math.min(Math.max(i, 0), SIZES.length - 1)];
      document.documentElement.style.setProperty(row.dataset.prop, v);
      try { localStorage.setItem(row.dataset.key, String(v)); } catch {}
      showSizes();
      document.dispatchEvent(new Event("sizechange"));
      return;
    }
    const lettersBtn = e.target.closest(".letters-choice");
    if (lettersBtn) {
      const letters = lettersBtn.dataset.letters;
      if (letters === "book") delete document.documentElement.dataset.letters;
      else document.documentElement.dataset.letters = letters;
      try { letters === "book" ? localStorage.removeItem("letters") : localStorage.setItem("letters", letters); } catch {}
      showLetters();
      document.dispatchEvent(new Event("letterschange"));
      document.dispatchEvent(new Event("sizechange"));
      return;
    }
    const handBtn = e.target.closest(".hand-choice");
    if (handBtn) {
      const { key, value } = handBtn.dataset;
      if (key === "handFit" && root.dataset.handFit) return ownWidth();
      if (key === "handLetters") ownWidth();
      if (value) document.documentElement.dataset[key] = value;
      else delete document.documentElement.dataset[key];
      try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key); } catch {}
      showHand();
      document.dispatchEvent(new Event("sizechange"));
      return;
    }
    const streamBtn = e.target.closest(".stream-choice");
    if (streamBtn) {
      window.wifiOnly.on = streamBtn.dataset.stream === "wifi";
      showStream();
      return;
    }
    const sudaBtn = e.target.closest(".suda-choice");
    if (sudaBtn) {
      window.setSuda(sudaBtn.dataset.suda === "show");
      return;
    }
    const picturesBtn = e.target.closest(".pictures-choice");
    if (picturesBtn) {
      window.wordPictures.choose(picturesBtn.dataset.pictures);
      return;
    }
    const langBtn = e.target.closest(".lang-choice");
    if (langBtn && langBtn.dataset.lang !== UI_LANG) {
      try { localStorage.setItem("uiLang", langBtn.dataset.lang); } catch {}
      location.reload();
    }
  });
  function closeSizes() {
    if (sizeMenu.hidden) return;
    sizeMenu.hidden = true;
    sizeButton.setAttribute("aria-expanded", "false");
  }
  sizeButton.addEventListener("click", () => {
    if (!sizeMenu.hidden) return closeSizes();
    showSizes();
    showFont();
    showLetters();
    showStream();
    sizeMenu.hidden = false;
    placeSizes();
    sizeButton.setAttribute("aria-expanded", "true");
  });
  // Opened at the choice of when to stream (from app.js's question).
  window.openStreamSetting = () => {
    if (sizeMenu.hidden) sizeButton.click();
    const chosen = sizeMenu.querySelector('.stream-choice[aria-pressed="true"]');
    chosen?.scrollIntoView({ block: "nearest" });
    chosen?.focus({ focusVisible: true });
  };
  // Keep it on screen: it hangs from the button's right edge, so on a narrow screen move it
  // right (into the space beside the button) rather than off the left edge. Again whenever
  // it changes size while open (the Interface size, a font) or the window does.
  function placeSizes() {
    if (sizeMenu.hidden) return;
    sizeMenu.style.right = "";
    // (Too wide for the screen, its rows run past its edge: then its labels go above.)
    sizeMenu.classList.remove("narrow");
    if (sizeMenu.scrollWidth > sizeMenu.clientWidth + 1) sizeMenu.classList.add("narrow");
    const r = sizeMenu.getBoundingClientRect();
    const shift = Math.min(Math.max(0, 8 - r.left), Math.max(0, innerWidth - 8 - r.right));
    const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
    if (shift) sizeMenu.style.right = `${-shift / zoom}px`;
  }
  document.addEventListener("sizechange", placeSizes);
  addEventListener("resize", placeSizes);
  document.addEventListener("pointerdown", (e) => { if (!sizePicker.contains(e.target)) closeSizes(); });
  sizePicker.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !sizeMenu.hidden) { e.preventDefault(); closeSizes(); sizeButton.focus(); }
  });
}
