// In the Android app (mobile/): the recording is played natively (ReaderAudioPlugin), so it
// goes on with the screen off and from one page to the next, with the media notification;
// and downloaded recordings are kept as the app's files. In a browser, nothing here is used.
//
// nativeApp.audio() stands in for the <audio> element: the properties, methods and events
// app.js uses. Its time is the player's last report carried on by the clock (the player is
// asked over a bridge, and reports four times a second while playing, which is also what
// keeps the reader following in the background, where it gets no animation frames).
// navigator.mediaSession is replaced likewise: its titles go to the notification, whose
// track buttons call its handlers. nativeApp.files is the download store offline.js uses.
window.nativeApp = (() => {
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.PluginHeaders?.some((p) => p.name === "ReaderAudio")) return null;
  const call = (method, options = {}) => cap.nativePromise("ReaderAudio", method, options);
  const listen = (event, fn) => cap.addListener("ReaderAudio", event, fn);

  function audio() {
    const target = new EventTarget();
    const fire = (type) => target.dispatchEvent(new Event(type));
    let src = "", duration = NaN, readyState = 0, paused = true, ended = false;
    let rate = 1, volume = 1, muted = false;
    let base = 0, baseAt = performance.now();  // the player's last reported position, and when
    let advancing = false;  // the player reported moving (playing, not waiting for data)
    let wantPlay = false;  // play() asked, not yet reported playing (a report meanwhile isn't a pause)
    let seeking = 0;  // seeks asked, not yet made
    let preload = "metadata", unloaded = false;  // preload "none": src is loaded only once it's played, from where it was moved to
    const now = () => (advancing ? base + ((performance.now() - baseAt) / 1000) * rate : base);
    const clamp = (t) => (Number.isFinite(duration) ? Math.min(t, duration) : t);

    function report(s) {
      if (!s || s.url !== src) return;  // (another recording's, or before this one's load)
      if (s.duration != null && s.duration !== duration) {
        duration = s.duration;
        fire("durationchange");
      }
      if (s.ready && readyState < 1) {
        readyState = 4;
        fire("loadedmetadata");
        fire("canplay");
      }
      // (A report of where it was, before a seek just asked for was made: not taken.)
      if (!seeking) { base = s.position; baseAt = performance.now(); advancing = s.advancing; }
      if (s.playing) wantPlay = false;
      const nowPaused = !s.playing && !wantPlay;
      if (nowPaused !== paused) {
        paused = nowPaused;
        if (!paused) ended = false;
        fire(paused ? "pause" : "play");
      }
      if (s.ended && !ended) {
        ended = true;
        fire("ended");
      }
      if (!paused) fire("timeupdate");
    }
    listen("state", report);

    function load() {
      const from = unloaded ? base : 0;
      unloaded = false;
      const meta = navigator.mediaSession?.metadata;
      call("load", { url: src, ...(meta ? titles(meta) : {}) }).then(report).catch(() => fire("error"));
      if (from) el.currentTime = from;
    }

    const el = {
      addEventListener: (...a) => target.addEventListener(...a),
      removeEventListener: (...a) => target.removeEventListener(...a),
      get src() { return src; },
      set src(value) {
        const resolved = sameOriginUrl(value);
        if (!resolved) { fire("error"); return; }
        src = resolved;
        duration = NaN; readyState = 0; ended = false;
        unloaded = preload === "none";
        if (unloaded) { base = 0; advancing = false; } else load();
      },
      get preload() { return preload; },
      set preload(v) {
        preload = v;
        if (v !== "none" && unloaded) load();
      },
      get currentTime() { return clamp(now()); },
      set currentTime(t) {
        const pos = Number(t);
        if (!Number.isFinite(pos)) return;
        base = Math.max(0, pos); baseAt = performance.now();
        ended = false;
        if (unloaded) {
          queueMicrotask(() => { fire("seeked"); fire("timeupdate"); });
          return;
        }
        seeking++;
        fire("seeking");
        call("seek", { position: base }).catch(() => {}).finally(() => {
          seeking--;
          fire("seeked");
          fire("timeupdate");
        });
      },
      get duration() { return duration; },
      get readyState() { return readyState; },
      get paused() { return paused; },
      get ended() { return ended; },
      play() {
        if (unloaded) load();
        if (paused) {
          base = now(); baseAt = performance.now();
          paused = false; ended = false; wantPlay = true;
          fire("play");
        }
        return call("play").then(report, (err) => { wantPlay = false; paused = true; fire("pause"); throw err; });
      },
      pause() {
        wantPlay = false;
        if (!paused) {
          base = now(); baseAt = performance.now();
          paused = true; advancing = false;
          fire("pause");
        }
        call("pause").then(report).catch(() => {});
      },
      get playbackRate() { return rate; },
      set playbackRate(v) {
        const next = Number(v);
        if (!Number.isFinite(next) || next <= 0) return;
        base = now(); baseAt = performance.now();
        rate = Math.max(0.25, Math.min(4, next));
        call("setRate", { rate }).catch(() => {});
        fire("ratechange");
      },
      defaultPlaybackRate: 1,
      get volume() { return volume; },
      set volume(v) {
        const next = Number(v);
        if (!Number.isFinite(next)) return;
        volume = Math.max(0, Math.min(1, next));
        call("setVolume", { volume: muted ? 0 : volume }).catch(() => {});
        fire("volumechange");
      },
      get muted() { return muted; },
      set muted(m) { muted = !!m; call("setVolume", { volume: muted ? 0 : volume }).catch(() => {}); fire("volumechange"); },
    };
    // Leaving the reader stops the recording, as in a browser. (A chapter carried on in
    // another page sets it playing again there.)
    addEventListener("pagehide", () => { if (!paused) call("pause").catch(() => {}); });
    return el;
  }

  // The notification's titles and controls, as navigator.mediaSession gives them.
  const sameOriginUrl = (u) => {
    try {
      const parsed = new URL(u, location.href);
      return parsed.origin === location.origin && (parsed.protocol === "http:" || parsed.protocol === "https:") ? parsed.href : null;
    } catch { return null; }
  };
  const titles = (m) => ({ title: m.title, artist: m.artist, album: m.album,
                           artwork: m.artwork?.[0]?.src ? sameOriginUrl(m.artwork[0].src) ?? undefined : undefined });
  const handlers = Object.create(null);
  let metadata = null;
  const session = {
    get metadata() { return metadata; },
    set metadata(m) { metadata = m; if (m) call("setMetadata", titles(m)).catch(() => {}); },
    setActionHandler(action, fn) { handlers[action] = fn; },
    setPositionState() {},  // (the notification shows the player's own)
    playbackState: "none",
  };
  try { Object.defineProperty(navigator, "mediaSession", { value: session, configurable: true }); } catch {}
  window.MediaMetadata ??= class { constructor(m = {}) { Object.assign(this, m); } };
  listen("action", ({ action }) => handlers[action]?.({ action }));

  // Downloaded recordings (offline.js): fetched a piece at a time into the app's files.
  const files = {
    list: () => call("listDownloads").then((r) => r.entries),
    fetchPiece: (url, size, piece, k) => call("fetchPiece", { url, size, piece, k }),
    finish: (url) => call("finishDownload", { url }),
    remove: (url) => call("removeDownload", { url }),
  };

  // The scrollbar (the app turns off the WebView's own, which runs the screen's height): a
  // thin one that runs only where the text scrolls, between the reader's bars, shown while
  // scrolling as Android's is. (The library has none.) While it shows,
  // its thumb can be held and dragged (it widens), to move far through the page at once;
  // when it's hidden, a tap there goes to the page (the scholia buttons at the edge).
  function scrollbar() {
    if (!document.getElementById("topbar")) return;
    const track = document.createElement("div");
    track.className = "app-scrollbar";
    track.setAttribute("aria-hidden", "true");
    const thumb = document.createElement("div");
    track.append(thumb);
    document.body.append(track);
    let hideTimer = 0, queued = false;
    let length = 0, size = 0, range = 0;  // the track's length, the thumb's, how far the page scrolls
    let drag = null;  // {id, y, from}: the pointer holding the thumb, where it began, scrollY then
    const place = () => {
      queued = false;
      const top = document.getElementById("topbar").getBoundingClientRect().bottom;
      const bar = document.getElementById("player")?.getBoundingClientRect();
      const bottom = bar?.height ? innerHeight - bar.top : 0;
      length = Math.max(0, innerHeight - top - bottom);
      range = document.documentElement.scrollHeight - innerHeight;
      if (range <= 0 || length < 48) { track.hidden = true; return; }
      track.hidden = false;
      size = Math.max(36, length * innerHeight / document.documentElement.scrollHeight);
      Object.assign(track.style, { top: `${top}px`, height: `${length}px` });
      Object.assign(thumb.style, { height: `${size}px`,
                                   transform: `translateY(${(length - size) * Math.min(1, Math.max(0, scrollY / range))}px)` });
    };
    const show = () => {
      track.classList.add("shown");
      clearTimeout(hideTimer);
      if (!drag) hideTimer = setTimeout(() => track.classList.remove("shown"), 1500);
    };
    addEventListener("scroll", () => {
      if (!queued) { queued = true; requestAnimationFrame(place); }
      show();
    }, { passive: true });
    addEventListener("resize", place);

    thumb.addEventListener("pointerdown", (e) => {
      if (!track.classList.contains("shown")) return;
      e.preventDefault();
      thumb.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, y: e.clientY, from: scrollY };
      track.classList.add("dragging");
      show();
    });
    thumb.addEventListener("pointermove", (e) => {
      if (drag?.id !== e.pointerId || length <= size) return;
      const to = drag.from + (e.clientY - drag.y) * range / (length - size);
      scrollTo({ top: Math.max(0, Math.min(range, to)), behavior: "instant" });
    });
    const release = (e) => {
      if (drag?.id !== e.pointerId) return;
      drag = null;
      track.classList.remove("dragging");
      show();
    };
    thumb.addEventListener("pointerup", release);
    thumb.addEventListener("pointercancel", release);
    place();
  }
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", scrollbar);
  else scrollbar();

  // No overscroll effect at the ends (style.css; the app also turns off the WebView's own).
  document.documentElement.classList.add("app-no-overscroll");

  // The status and navigation bars: the page's colour behind them, icons to suit.
  const systemBars = (dark, color = dark ? "#1d1a16" : "#fdf6e3") => call("setSystemBars", { dark, color }).catch(() => {});

  return { audio, files, systemBars };
})();
