#!/usr/bin/env node
// Does anything move by itself as a page loads? Opens the pages as a reader would, on a phone's
// screen and a computer's, over a slowed connection and processor, and watches every frame: what's
// on the screen has to stay where it was first drawn. Run before a deploy, with serve.py running:
//
//   node scripts/check_jitter.mjs [--url http://localhost:8000] [--only resume] [--font menologion] [--verbose]
//
// Needs Node 22 and a Chromium: $CHROME, or Playwright's (npx playwright install chromium). Nothing
// is written on the server: all goes through a proxy here that passes on only what's read.
//
// Positions are watched, not only the browser's own layout-shift score, which stays near 0 while
// the page scrolls itself. What a page is "known" to move (a pattern of names) doesn't fail the run;
// it's said when it no longer does (take it off the list then).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const arg = (name, otherwise) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? otherwise : process.argv[i + 1]; };
const SERVER = new URL(arg("url", "http://localhost:8000"));
const ONLY = arg("only", "");
const FONT = arg("font", "");  // (as the Aa menu names it; the usual one otherwise)
const VERBOSE = process.argv.includes("--verbose");
const ALLOWED = 2;  // px
const AT_ONCE = 6;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SCREENS = {
  phone: { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
};
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
// path: the page; before: one opened first (for what it keeps); first: with nothing kept nor cached;
// local, session: what the browser has kept; leave: read on that far, and come back to the same place.
const PAGES = [
  { name: "library", path: "/", before: "/" },
  { name: "library, Readings open", path: "/", before: "/", session: { "fold:lectionary": "1" } },
  { name: "library, opening Readings", path: "/", before: "/", open: true },
  { name: "Iliad 1, first visit", path: "/iliad/1", first: true },
  { name: "Iliad 1 again", path: "/iliad/1", before: "/iliad/1" },
  { name: "Iliad 1, resume", path: "/iliad/1", before: "/iliad/1", local: { "place:iliad:1": "1500" } },
  { name: "Iliad 1, resume with English", path: "/iliad/1", before: "/iliad/1", local: { "place:iliad:1": "1500", showTranslation: "1" } },
  { name: "Iliad 2 after 1", path: "/iliad/2", before: "/iliad/1" },
  { name: "Matthew 6, first visit", path: "/matthew/6", first: true },
  { name: "Matthew 6 after 5", path: "/matthew/6", before: "/matthew/5" },
  { name: "Republic 1, resume", path: "/republic/1", before: "/republic/1", leave: 12000 },
  { name: "Gerontikon 2 after 1", path: "/gerontikon/2", before: "/gerontikon/1" },
  { name: "Iliad 9 after 1", path: "/iliad/9", before: "/iliad/1" },
  { name: "a reading of the day", path: `/james/1?v=19-27&lect=${today}`, before: "/james/1" },
  { name: "a reading plan's day", path: "/matthew/5?v=1-20&plan=check&day=1&part=0", before: "/matthew/5", local: { plans: JSON.stringify([{ id: "check", target: "matthew", title: "Κατὰ Ματθαῖον", text: "matthew",
    start: today, days: 2, created: 0, done: [], portions: [1, 21].map((v) => ({ label: `Ματθ. 5:${v}`, parts: [{ text: "matthew", book: 5, v: `${v}-${v + 19}`, label: `Ματθ. 5:${v}` }] })) }]) } },
  { name: "references", path: `/refs.html?lemma=${encodeURIComponent("λόγος")}`, before: "/" },
];

// In the page: each frame, where everything on the screen is; a move without a touch is kept.
function watch() {
  const moves = window.__moves = [];
  const ROWS = "#verses > li:not(.skel), #library > .category, #library .work, #refs-list > *, #topbar, #topbar button, #player, .controls .toggle, .library-tools, .library h1, .reading-cycle";
  const nameOf = (e) => e.id ? `#${e.id}` : `${e.tagName.toLowerCase()}.${[...e.classList].slice(0, 2).join(".")}${e.dataset.from ? `[${e.dataset.from}]` : ""}`;
  let was = new Map();
  const frame = () => {
    const now = new Map();
    for (const e of document.querySelectorAll(ROWS)) {
      const r = e.getBoundingClientRect();
      if (e.matches("h1:empty")) continue;
      if (r.width && r.bottom > 0 && r.top < innerHeight && getComputedStyle(e).visibility !== "hidden") now.set(e, r);
    }
    let worst = null;
    for (const [e, r] of now) {
      const w = was.get(e);
      if (!w) continue;
      // (a bar's height counts, a row's own end doesn't: what's under it moves then)
      const by = Math.max(Math.abs(r.top - w.top), Math.abs(r.left - w.left), e.matches("#topbar, #player") ? Math.abs(r.height - w.height) : 0, e.matches(".reading-cycle") ? Math.abs(r.width - w.width) : 0);
      if (by > (worst?.by ?? 0.5)) worst = { by: Math.round(by * 10) / 10, what: nameOf(e), at: Math.round(performance.now()) };
    }
    if (worst) moves.push(worst);
    was = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
const middle = () => {
  const li = [...document.querySelectorAll("#verses > li")].find((e) => { const r = e.getBoundingClientRect(); return r.height && r.bottom >= innerHeight / 2; });
  return li && { row: [...li.parentElement.children].indexOf(li), top: Math.round(li.getBoundingClientRect().top) };
};

// The server, slower, and only read from.
const proxy = http.createServer((q, r) => {
  if (q.method !== "GET") return r.writeHead(204).end();
  const headers = { ...q.headers, host: SERVER.host };
  const { get } = SERVER.protocol === "https:" ? https : http;
  get({ host: SERVER.hostname, port: SERVER.port || undefined, path: q.url, headers }, (from) => {
    setTimeout(() => { r.writeHead(from.statusCode, from.headers); from.pipe(r); }, q.url.startsWith("/api/") ? 200 : 60);
  }).on("error", () => r.writeHead(502).end());
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const BASE = `http://localhost:${proxy.address().port}`;

function chromium() {
  if (process.env.CHROME) return process.env.CHROME;
  const at = join(homedir(), ".cache/ms-playwright");
  for (const d of existsSync(at) ? readdirSync(at).sort().reverse() : []) {
    for (const f of ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux64/chrome"]) if (existsSync(join(at, d, f))) return join(at, d, f);
  }
  throw new Error("No Chromium: set CHROME, or run npx playwright install chromium");
}
const profile = mkdtempSync(join(tmpdir(), "jitter-"));
const chrome = spawn(chromium(), ["--headless", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const address = await new Promise((done, fail) => {
  let said = "";
  chrome.stderr.on("data", (d) => { said += d; const m = said.match(/ws:\/\/\S+/); if (m) done(m[0]); });
  chrome.on("exit", () => fail(new Error(`Chromium didn't start: ${said}`)));
});
const socket = new WebSocket(address);
await new Promise((r) => socket.addEventListener("open", r, { once: true }));
let asked = 0;
const waiting = new Map();
socket.addEventListener("message", ({ data }) => {
  const m = JSON.parse(data), w = waiting.get(m.id);
  if (!w) return;
  waiting.delete(m.id);
  m.error ? w.fail(new Error(m.error.message)) : w.done(m.result);
});
const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
  waiting.set(++asked, { done, fail });
  socket.send(JSON.stringify({ id: asked, method, params, sessionId }));
});

async function check(page, screen) {
  const { browserContextId } = await send("Target.createBrowserContext");
  const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const tab = (method, params) => send(method, params, sessionId);
  const run = async (fn, ...args) => {
    const r = await tab("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const open = async (path, ms) => { await tab("Page.navigate", { url: BASE + path }); await wait(ms); };
  try {
    await tab("Page.enable");
    await tab("Emulation.setDeviceMetricsOverride", SCREENS[screen]);
    await tab("Page.addScriptToEvaluateOnNewDocument", { source: `(${watch})()` });
    if (FONT) {
      await open("/icons/icon-32.png", 300);
      await run((f) => localStorage.setItem("font", f), FONT);
    }
    if (page.before) { await open(page.before, 2500); await open(page.before, 1500); }  // (twice: by the service worker the second time)
    let left = null;
    if (page.leave) {
      for (let y = 0; y < page.leave; y += 600) { await run((by) => scrollBy(0, by), 600); await wait(40); }
      await wait(1500);
      left = await run(middle);
    }
    await open("/icons/icon-32.png", 300);  // (left, so what it keeps on leaving is kept, before ours)
    await run((l, s) => {
      for (const k in l) localStorage.setItem(k, l[k]);
      for (const k in s) sessionStorage.setItem(k, s[k]);
    }, page.local ?? {}, page.session ?? {});
    await tab("Emulation.setCPUThrottlingRate", { rate: 4 });
    await open(page.path, 4500);
    const problems = [];
    if (!await run(() => !!document.querySelector("#verses > li:not(.skel), #library .work, #refs-list > *"))) problems.push("nothing was shown");
    if (page.open) {
      await run(() => { window.__moves.length = 0; document.querySelector(".lectionary .fold-row").click(); });
      await wait(1000);
    }
    // (opening a fold moves what's under it: there only the title it shows counts)
    const moves = (await run(() => window.__moves)).filter((m) => !page.open || m.what.includes("reading-cycle"));
    problems.push(...moves.filter((m) => m.by > ALLOWED).map((m) => `${m.what} moved ${m.by}px at ${m.at} ms`));
    if (left) {
      const back = await run(middle);
      if (!back || back.row !== left.row || Math.abs(back.top - left.top) > ALLOWED) problems.push(`left at ${JSON.stringify(left)}, came back to ${JSON.stringify(back)}`);
    }
    return problems;
  } finally {
    await send("Target.disposeBrowserContext", { browserContextId });
  }
}

let failed = 0;
try {
  // (several at once: each is mostly waiting; said in their order)
  const checks = PAGES.filter((p) => p.name.toLowerCase().includes(ONLY.toLowerCase()))
    .flatMap((page) => Object.keys(SCREENS).map((screen) => ({ page, screen })));
  const queue = [...checks];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let c; (c = queue.shift());) c.problems = await check(c.page, c.screen);
  }));
  for (const { page, screen, problems } of checks) {
    const known = page.known && new RegExp(`^\\S*(${page.known})`);
    const mark = !problems.length ? "ok" : known && problems.every((p) => known.test(p)) ? "known" : "MOVED";
    if (mark === "MOVED") failed++;
    console.log(`${mark.padEnd(6)} ${page.name}, ${screen}${known && !problems.length ? " (known to move: no longer)" : ""}`);
    for (const p of VERBOSE ? problems : problems.slice(0, 4)) console.log(`         ${p}`);
  }
} finally {
  socket.close();
  chrome.removeAllListeners("exit");
  const gone = new Promise((r) => chrome.on("exit", r));
  chrome.kill();
  await gone;
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  proxy.close();
  proxy.closeAllConnections();
}
console.log(failed ? `\n${failed} moved.` : "\nNothing moved that isn't known to.");
process.exitCode = failed ? 1 : 0;
