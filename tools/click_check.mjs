// Click-through check of the home arena in headless Chrome, with real mouse and touch input (local only; needs
// Chrome, so it is not run in CI). Run it for any arena or navigation change and attach the recording to the PR:
//   node tools/click_check.mjs --record tmp/clicks
// Serves site/ under BASE on 127.0.0.1 as tools/render_check.py does (the site's 404 page for a miss,
// previews/<game>/ never read from site/), and drives Chrome (render_check's CHROME, WebGL on the GPU, --headless=new,
// a fresh profile under tmp/) over the DevTools protocol with Node's built-in WebSocket. Two runs:
//   1280: desktop, 1280 x 800, mouse (Input.dispatchMouseEvent)
//   390:  phone, 390 x 844, mobile metrics and touch emulation (Input.dispatchTouchEvent)
// Every action is a real input event at a point on the screen; the page is never clicked from script and ?spot= is
// never used to open anything. The home page with ?debug=1 exposes window.__huArena (read only: where each glow
// is drawn and which view is up), which is how the check knows where to aim and what state the arena is in.
// Scenarios, each with PASS/FAIL lines:
//   a  tap every glow that is in front of the camera and inside the canvas -> its card opens with the project's
//      title; the Whole arena button -> the overview (card and button hidden)
//   b1, b2  drag/swipe ~60% of the width one way, then the other: the Whole arena button shows; every glow in view
//      after the drag is tapped as in a (re-dragging before each); a last drag, then Whole arena -> the overview
//   c  open a spot by tapping its glow, then Back (the previous history entry): overview, no ?spot, same document
//   d  every chip along the bottom opens its card (390: the strip is swiped to reach chips off screen); Escape
//      (1280) or Whole arena (390) goes home
//   e  open a spot, its card's Enter link -> the project page, Back -> the arena ready with that card or the overview
//   f  throughout: no uncaught exceptions or console errors (IGNORED lists what is let through), and the
//      "running slowly" note never shows (if it does: FAIL with the frame rate then, and it is dismissed with a
//      real tap on "Keep the arena" so the later lines still mean something)
//   g  the "running slowly" note never covers the way back: with a card open the check shows the note itself (the one
//      change it makes to the page, as the page's frame-rate watch would on a slow device); Whole arena and the card's
//      x must not be under it, a real tap on Whole arena goes home, and "Keep the arena" hides the note
//   h  a quick tap on a busy page: finger (or button) down on a glow, the page's main thread busy for 900 ms (the
//      check's own task), the lift 60 ms after the press; the page handles the lift late and must still open the card
// A glow tap also checks what is under the glow's centre (document.elementFromPoint): anything other than the arena
// canvas there (a chip, a button) means the glow cannot be tapped, and the line fails naming what covers it.
// Waits are real time: a card has 3 s, the overview 3 s; one that comes late is reported with the time it took and
// the frame rate then, so a slow machine can be told from a dead tap. A failed tap also prints the pointer events the
// page received (passive listeners the check adds, which only record), including a tap the page took for a long
// press because its main thread was busy. Each step starts from the overview (recovered with Whole arena, Escape or
// a reload, which the output says). Focus emulation is on: a page in an unfocused headless window goes hidden on
// an Escape key press, which would stop the arena's frame loop.
// --record DIR: each run is screencast (jpeg frames, each acked) to tmp/, then DIR/click_check_<size>.mp4 (H.264,
// yuv420p, 15 fps, at most 1280 wide) and DIR/click_check_a_390.gif (scenario a on the phone, 200 wide, sped up to
// at most 30 s); the frames are removed afterwards.
// Exit 0 only if every line passes. Usage:
//   node tools/click_check.mjs [--record DIR] [--size 1280|390] [--only a,b,c,d,e,g,h] [--deadline SECONDS] [--swiftshader]
// --size and --only run part of it; --deadline (default 1500 s) stops the scenarios and still encodes the recording.
// WebGL is drawn on the GPU (--use-angle=metal), as a visitor's browser does. --swiftshader draws it on the CPU as
// render_check.py does; on a busy Mac the arena then runs at 0-6 fps, so the "running slowly" note and the time
// budgets fail. That is a diagnostic, not the check's result.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'site');
const BASE = '/hoopuniverse/';   // the URL path site/ is served under; must equal PAGES_BASE in tools/check_site.py
const TMP = join(ROOT, 'tmp');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';   // as tools/render_check.py
const GPU_FLAGS = ['--use-angle=metal'];   // WebGL on the GPU, as in a visitor's browser
const SWIFTSHADER_FLAGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];   // --swiftshader only: as tools/render_check.py, on the CPU
const USAGE = 'usage: node tools/click_check.mjs [--record DIR] [--size 1280|390] [--only a,b,c,d,e,g,h] [--deadline SECONDS] [--swiftshader]';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const IGNORED = [   // [pattern, why] for console lines that are not page errors
  [/GPU stall due to ReadPixels/, "Chrome's GPU-driver performance notice under SwiftShader (as in render_check.py), not page code"],
  [/\/favicon\.ico/, 'the browser asking for /favicon.ico on a page without an icon link (as render_check.py)'],
];
const SIZES = {
  // overviewMissing: how many glows may be outside the canvas from the overview (390: the WNBA banner, off to the right)
  1280: { name: '1280', width: 1280, height: 800, dsf: 1, mobile: false, touch: false, overviewMissing: 0 },
  390: { name: '390', width: 390, height: 844, dsf: 2, mobile: true, touch: true, overviewMissing: 1 },
};
const CANVAS = 'canvas.arena-canvas';
const OPEN_MS = 3000;     // a tap's card must be up within this
const HOME_MS = 3000;     // and the overview back within this
const LOAD_MS = 90000;    // page load to body data-arena="ready" (SwiftShader builds the scene on the CPU)
const ENTER_SPOT = 'jumbotron';   // scenario e opens this spot's project (Predictions) when its glow is in view

// The spots and titles the page should show, read from projects.json here (not from the page's own code).
const EXPECT = new Map();
for (const p of JSON.parse(readFileSync(join(SITE, 'projects.json'), 'utf8'))) {
  const spot = p && p.arena && p.arena.spot;
  if (spot && !EXPECT.has(spot)) EXPECT.set(spot, { title: String(p.title), href: String(p.href) });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const live = { chrome: null, profile: null, frames: new Set(), server: null };

// ------------------------------------------------------------------ the local server (render_check.py's Handler)
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.csv': 'text/csv', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.glb': 'model/gltf-binary' };

function startServer() {
  const server = createServer((req, res) => {
    const send = (code, body, type, extra = {}) => {
      res.writeHead(code, { 'Content-Type': type, 'Content-Length': body.length, ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const notFound = () => send(404, readFileSync(join(SITE, '404.html')), 'text/html; charset=utf-8');   // as GitHub Pages
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(501, Buffer.from('not implemented'), 'text/plain');
    const raw = req.url || '/', q = raw.indexOf('?');
    const urlPath = q >= 0 ? raw.slice(0, q) : raw, query = q >= 0 ? raw.slice(q) : '';
    let p;
    try { p = decodeURIComponent(urlPath); } catch (e) { return notFound(); }
    if (p.startsWith(BASE)) p = p.slice(BASE.length - 1);
    // fetched previews are never read from site/ (render_check.py serves them only from a fixture overlay)
    if (p.startsWith('/previews/') && p !== '/previews/' && p !== '/previews/index.html') return notFound();
    let file = resolve(SITE + p);
    if (file !== SITE && !file.startsWith(SITE + sep)) return notFound();
    let st;
    try { st = statSync(file); } catch (e) { return notFound(); }
    if (st.isDirectory()) {
      if (!urlPath.endsWith('/')) return send(301, Buffer.alloc(0), 'text/plain', { Location: urlPath + '/' + query });
      file = join(file, 'index.html');
      try { st = statSync(file); } catch (e) { return notFound(); }
    } else if (p.endsWith('/')) {
      return notFound();
    }
    if (!st.isFile()) return notFound();
    send(200, readFileSync(file), MIME[extname(file).toLowerCase()] || 'application/octet-stream');
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

// ------------------------------------------------------------------ Chrome and the DevTools protocol
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = new Map(); this.closed = false;
    ws.addEventListener('message', ev => this.onMessage(ev));
    ws.addEventListener('close', () => {
      this.closed = true;
      for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(new Error('DevTools connection closed')); }
      this.pending.clear();
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', () => rej(new Error('DevTools connection failed')), { once: true }); });
    return new CDP(ws);
  }
  onMessage(ev) {
    const m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
    if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id); clearTimeout(p.timer);
      if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`)); else p.resolve(m.result || {});
    } else if (m.method) {
      for (const fn of this.handlers.get(m.method) || []) {
        try { fn(m.params || {}); } catch (e) { console.log(`click_check: handler for ${m.method} failed: ${e.message}`); }
      }
    }
  }
  send(method, params = {}, timeoutMs = 30000) {
    if (this.closed) return Promise.reject(new Error('DevTools connection closed'));
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: no reply in ${timeoutMs} ms`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch (e) { /* already closed */ } }
}

async function launchChrome(size, swiftshader) {
  mkdirSync(TMP, { recursive: true });
  const profile = mkdtempSync(join(TMP, 'hu_click_chrome_'));
  live.profile = profile;
  const args = ['--headless=new', ...(swiftshader ? SWIFTSHADER_FLAGS : GPU_FLAGS), '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
    '--disable-extensions', '--disable-sync', '--remote-debugging-port=0', `--window-size=${size.width},${size.height}`,
    // keep frames coming at full rate in a window nobody looks at (these change nothing in the page)
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--mute-audio', 'about:blank'];
  const chrome = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  live.chrome = chrome;
  let log = '';
  const wsUrl = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('Chrome did not open its DevTools port in 30 s:\n' + log.slice(-800))), 30000);
    chrome.stderr.on('data', d => {
      log = (log + d.toString()).slice(-20000);
      const m = log.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); res(m[1]); }
    });
    chrome.on('exit', code => { clearTimeout(timer); rej(new Error(`Chrome exited (${code}) before DevTools was up:\n` + log.slice(-800))); });
  });
  const port = new URL(wsUrl).port;
  let page = null;
  for (let i = 0; i < 100 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch (e) { /* not up yet */ }
    if (!page) await sleep(100);
  }
  if (!page) throw new Error('no page target in Chrome');
  return { cdp: await CDP.connect(page.webSocketDebuggerUrl), chrome, profile };
}

async function stopChrome() {
  const chrome = live.chrome;
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    const gone = new Promise(r => chrome.once('exit', r));
    try { process.kill(-chrome.pid, 'SIGTERM'); } catch (e) { try { chrome.kill('SIGTERM'); } catch (e2) { /* gone */ } }
    await Promise.race([gone, sleep(5000)]);
    if (chrome.exitCode === null && chrome.signalCode === null) {
      try { process.kill(-chrome.pid, 'SIGKILL'); } catch (e) { try { chrome.kill('SIGKILL'); } catch (e2) { /* gone */ } }
      await Promise.race([gone, sleep(3000)]);
    }
  }
  live.chrome = null;
  if (live.profile) rmSync(live.profile, { recursive: true, force: true });
  live.profile = null;
}

function cleanupNow() {   // synchronous: for signals, the deadline and exit
  const chrome = live.chrome;
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch (e) { try { chrome.kill('SIGKILL'); } catch (e2) { /* gone */ } }
  }
  live.chrome = null;
  for (const dir of [live.profile, ...live.frames]) if (dir) rmSync(dir, { recursive: true, force: true });
  live.profile = null; live.frames.clear();
  if (live.server) { live.server.closeAllConnections?.(); live.server.close(); live.server = null; }
}

// ------------------------------------------------------------------ reading the page (never acting on it)
// One read of everything the checks need. __huArena exists only with ?debug=1 (arena-home.js); after a reload
// without it (Back from a project page), the DOM alone says what is showing.
const SNAP = `(() => {
  const $ = id => document.getElementById(id);
  const shown = el => !!el && !el.hidden && el.getClientRects().length > 0;
  const d = window.__huArena, cv = document.querySelector(${JSON.stringify(CANVAS)}), r = cv ? cv.getBoundingClientRect() : null;
  const t = $('arena-card-title');
  return { href: location.href, origin: performance.timeOrigin, ready: document.readyState,
    arena: document.body ? document.body.dataset.arena || null : null, debug: !!d,
    state: d ? d.state() : null, glows: d ? d.glows() : [],
    canvas: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null,
    card: shown($('arena-card')), title: t ? t.textContent : null, home: shown($('arena-home-btn')),
    slow: shown($('arena-slow')), scrollY: scrollY, vis: document.visibilityState, focus: document.activeElement ? document.activeElement.tagName.toLowerCase() + (document.activeElement.id ? '#' + document.activeElement.id : '') : null, h1: (document.querySelector('h1') || {}).textContent || null };
})()`;
// Passive capture listeners that only record (into the check's own window.__clickCheckInput) the pointer and click
// events the page gets: when each was sent (e.timeStamp) and when it was handled (performance.now()).
const INPUT_LOG = `(() => {
  const log = [];
  Object.defineProperty(window, '__clickCheckInput', { value: log });
  const who = t => !t || t.nodeType !== 1 ? String(t && t.nodeName) : t.tagName.toLowerCase() + (t.id ? '#' + t.id : t.classList.length ? '.' + t.classList[0] : '');
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) {
    addEventListener(type, e => { log.push({ type, who: who(e.target), at: Math.round(e.timeStamp), ran: Math.round(performance.now()) }); if (log.length > 40) log.shift(); },
      { capture: true, passive: true });
  }
})();`;
const FPS = `new Promise(res => { let n = 0; const t0 = performance.now();
  const f = now => { if (now - t0 >= 2000) return res(Math.round(n / ((now - t0) / 1000) * 10) / 10); n += 1; requestAnimationFrame(f); };
  requestAnimationFrame(f); })`;
// What is at (x, y), and whether it is (inside) the element `sel`.
const HIT = (x, y, sel) => `(() => {
  if (window.__clickCheckInput) window.__clickCheckInput.length = 0;   // the next press's events start here
  const e = document.elementFromPoint(${x}, ${y});
  if (!e) return { what: 'nothing', ok: false };
  const b = e.closest('button, a') || e;
  const what = b.tagName.toLowerCase() + (b.id ? '#' + b.id : b.classList.length ? '.' + [...b.classList].join('.') : '')
    + (b.dataset && b.dataset.spot ? '[data-spot=' + b.dataset.spot + ']' : '');
  return { what, ok: !!e.closest(${JSON.stringify(sel)}) };
})()`;
const RECT = sel => `(() => {
  const e = document.querySelector(${JSON.stringify(sel)});
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height,
    shown: !e.hidden && e.getClientRects().length > 0, text: e.textContent.trim() };
})()`;
const CHIPS = `[...document.querySelectorAll('#arena-spots .arena-spot-btn')].map(b => { const r = b.getBoundingClientRect();
  return { spot: b.dataset.spot, text: b.textContent.trim(), x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, r: r.right, t: r.top, b: r.bottom }; })`;
const STRIP = `(() => { const u = document.getElementById('arena-spots'), r = u.getBoundingClientRect();
  return { l: r.left, r: r.right, t: r.top, b: r.bottom, y: r.top + r.height / 2, scrollLeft: u.scrollLeft, scrollWidth: u.scrollWidth, clientWidth: u.clientWidth }; })()`;

async function evaluate(ctx, expression, awaitPromise = false) {
  const r = await ctx.cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, 20000);
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
  return r.result.value;
}

class Stop extends Error {}
async function snap(ctx) {
  if (ctx.stopAt && Date.now() > ctx.stopAt) throw new Stop('deadline reached');
  const s = await evaluate(ctx, SNAP);
  ctx.snaps += 1;
  if (s.slow) await slowNote(ctx, s);
  return s;
}

// f: the "running slowly" note. Reported once per page load with the frame rate measured then, then dismissed with
// a real tap on "Keep the arena" (the watchdog trips only once per load) so the rest of the run still says something.
// The time spent here is left out of any wait it interrupts (ctx.pausedMs).
async function slowNote(ctx, s) {
  if (ctx.slowSeen.has(s.origin)) return;
  ctx.slowSeen.add(s.origin);
  const t0 = Date.now();
  const fps = await measureFps(ctx);
  ctx.slowCount += 1;
  let cover = '';
  try {   // does the note sit where the Whole arena button goes (its last seen place)?
    const n = await evaluate(ctx, RECT('#arena-slow')), h = ctx.homeRect;
    if (n && h) {
      const over = n.l < h.r && h.l < n.r && n.t < h.b && h.t < n.b;
      cover = `; the note (${n.l.toFixed(0)},${n.t.toFixed(0)})-(${n.r.toFixed(0)},${n.b.toFixed(0)}) ${over ? 'COVERS' : 'does not cover'} the Whole arena button's place `
        + `(${h.l.toFixed(0)},${h.t.toFixed(0)})-(${h.r.toFixed(0)},${h.b.toFixed(0)})`;
    }
  } catch (e) { /* page went away */ }
  report(ctx, false, 'f', `"running slowly" note appeared during ${ctx.scen}: ${fps} fps (requestAnimationFrame count over 2 s, measured now; `
    + `machine load average ${loadAvg()})${cover}`);
  try {
    const r = await evaluate(ctx, RECT('#arena-slow-no'));
    if (r && r.shown) { await press(ctx, r.x, r.y); console.log(`    (dismissed with a real ${ctx.size.touch ? 'tap' : 'click'} on "Keep the arena" so the run can go on)`); }
  } catch (e) { /* page went away */ }
  ctx.pausedMs += Date.now() - t0;
}

async function measureFps(ctx) {
  try { return await evaluate(ctx, FPS, true); } catch (e) { return 'unmeasured'; }
}
const loadAvg = () => loadavg().map(x => x.toFixed(1)).join(' / ');

// Read the page until pred holds (stable: that many reads in a row) or timeoutMs passes. The time is taken when a
// read returns, so a page too busy to answer counts against it. grace: after the budget, keep reading this much
// longer only to tell "late" (late: true, still not ok) from "never".
async function waitFor(ctx, pred, timeoutMs, { stable = 1, grace = 0 } = {}) {
  const t0 = Date.now(), p0 = ctx.pausedMs, took = () => Date.now() - t0 - (ctx.pausedMs - p0);
  let s = null, run = 0;
  for (;;) {
    try { s = await snap(ctx); } catch (e) { s = { error: e.message }; }
    run = !s.error && pred(s) ? run + 1 : 0;
    const ms = took();
    if (run >= stable) return ms <= timeoutMs ? { ok: true, s, ms } : { ok: false, late: true, s, ms };
    if (ms > timeoutMs + grace) return { ok: false, late: false, s, ms };
    await sleep(stable > 1 ? 250 : 80);
  }
}
const GRACE_MS = 5000;    // how long past a budget a late card or overview is still waited for (to report it as late)

// "late, in 4.2 s (budget 3.0 s; page at 1.3 fps)" or "not ... after 15.0 s"
async function missed(ctx, w, budget, what) {
  const fps = await measureFps(ctx);
  return w.late ? `${what} late, in ${fmtS(w.ms)} (budget ${fmtS(budget)}; page at ${fps} fps, load average ${loadAvg()})`
    : `${what} NOT after ${fmtS(w.ms)} (page at ${fps} fps): ${brief(w.s)}`;
}

// Wait until the camera holds still enough to aim at: no glide, and no glow in front moving more than driftPx per
// drawn frame, measured between reads at least two frames apart (TWO_FRAMES), since at a low frame rate two quick
// reads can see the same frame. Returns the last read with .settled (false: maxMs passed first), .settleMs and
// .drift (px per frame).
// DRIFT_PX: from the overview, whose sway stays well under it at any frame rate seen here.
// DRAG_DRIFT_PX: after a drag. OrbitControls takes dampingFactor (0.08) off the turn's speed each frame, so a glow
// drifting d px a frame still has about d / 0.08 px to go; this keeps that to half of the 22 px around a glow that a
// mouse click opens. The spin-down is per frame, so it takes far longer at 2 fps than at 60.
const DRIFT_PX = 8, DRAG_DRIFT_PX = 0.85;
const TWO_FRAMES = 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))';
async function settle(ctx, maxMs = 8000, driftPx = DRIFT_PX) {
  const t0 = Date.now();
  let a = await snap(ctx), drift = Infinity;
  while (Date.now() - t0 < maxMs) {
    try { await evaluate(ctx, TWO_FRAMES, true); } catch (e) { await sleep(200); }
    const b = await snap(ctx);
    let moved = 0;
    for (const g of b.glows.filter(q => q.front)) {
      const p = a.glows.find(q => q.spot === g.spot && q.front);
      moved = Math.max(moved, p ? Math.hypot(g.x - p.x, g.y - p.y) : 999);
    }
    drift = moved / 2;
    if (b.state && !b.state.glide && drift < driftPx) return Object.assign(b, { settled: true, settleMs: Date.now() - t0, drift });
    a = b;
  }
  return Object.assign(a, { settled: false, settleMs: Date.now() - t0, drift });
}
const DRAG_SETTLE_MS = 12000;   // the arena glides home by itself 20 s after the last input (IDLE_MS), drags included

const inCanvas = (g, cv) => !!cv && g.front && g.x >= cv.x + 2 && g.x <= cv.x + cv.w - 2 && g.y >= cv.y + 2 && g.y <= cv.y + cv.h - 2;
const fmtS = ms => `${(ms / 1000).toFixed(1)} s`;
const brief = s => (s.error ? `error: ${s.error}` : `data-arena=${s.arena} view=${s.state ? s.state.view : '?'} card=${s.state ? s.state.card : '?'}`
  + ` card_shown=${s.card} title=${JSON.stringify(s.title)} home_btn=${s.home} glide=${s.state ? s.state.glide : '?'} scrollY=${s.scrollY}`
  + ` visibility=${s.vis} focus=${s.focus} url=${s.href}`);

// ------------------------------------------------------------------ real input
// A gesture's events go out on a fixed schedule (ms from its start), each stamped with that time, without waiting
// for the page to take the one before: a finger lifts ~60 ms after it lands however busy the page is. Waiting for
// each event to be taken would make a tap last as long as the page is busy, so a slow page would see a long press.
async function gesture(ctx, method, events) {   // events: [[at ms, params], ...]
  const t0 = Date.now(), sends = [];
  for (const [at, params] of events) {
    const wait = t0 + at - Date.now();
    if (wait > 0) await sleep(wait);
    sends.push(ctx.cdp.send(method, { ...params, timestamp: (t0 + at) / 1000 }, 60000).catch(e => e));
  }
  const err = (await Promise.all(sends)).find(r => r instanceof Error);
  if (err) throw err;
}
const M = (type, x, y, buttons, extra = {}) => ({ type, x, y, buttons, button: buttons || type !== 'mouseMoved' ? 'left' : 'none', ...extra });
const T = (type, x, y) => ({ type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 5, radiusY: 5, force: 1 }] });
async function press(ctx, x, y) {   // a click (mouse) or a tap (finger) at (x, y)
  if (ctx.size.touch) await gesture(ctx, 'Input.dispatchTouchEvent', [[0, T('touchStart', x, y)], [60, T('touchEnd', x, y)]]);
  else await gesture(ctx, 'Input.dispatchMouseEvent', [[0, M('mouseMoved', x, y, 0)], [30, M('mousePressed', x, y, 1, { clickCount: 1 })],
    [90, M('mouseReleased', x, y, 0, { clickCount: 1 })]]);
}
// A horizontal drag (mouse) or swipe (finger) from x0 to x1 at y, in `steps` moves stepMs apart. hold: ms to rest
// at the end before lifting (a finger that stops before lifting leaves no fling).
async function drag(ctx, x0, y, x1, steps = 24, stepMs = 25, hold = 0) {
  const at = i => x0 + (x1 - x0) * i / steps, ev = [];
  const end = steps * stepMs + (hold ? 2 * hold : 0) + stepMs;
  if (ctx.size.touch) {
    ev.push([0, T('touchStart', x0, y)]);
    for (let i = 1; i <= steps; i++) ev.push([i * stepMs, T('touchMove', at(i), y)]);
    if (hold) ev.push([steps * stepMs + hold, T('touchMove', x1, y)]);
    ev.push([end, T('touchEnd', x1, y)]);
    await gesture(ctx, 'Input.dispatchTouchEvent', ev);
  } else {
    ev.push([0, M('mouseMoved', x0, y, 0)], [30, M('mousePressed', x0, y, 1, { clickCount: 1 })]);
    for (let i = 1; i <= steps; i++) ev.push([30 + i * stepMs, M('mouseMoved', at(i), y, 1)]);
    ev.push([30 + end, M('mouseReleased', x1, y, 0, { clickCount: 1 })]);
    await gesture(ctx, 'Input.dispatchMouseEvent', ev);
  }
}
async function escapeKey(ctx) {
  const k = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
  await ctx.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k });
  await ctx.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
}

// ------------------------------------------------------------------ reporting
function report(ctx, ok, scen, text) {   // ok: true PASS, false FAIL, null SKIP (not counted)
  const tag = ok === null ? 'SKIP' : ok ? 'PASS' : 'FAIL';
  if (ok === false) ctx.failures += 1;
  console.log(`${tag} ${scen}@${ctx.size.name}px ${text}`);
}

// ------------------------------------------------------------------ steps shared by the scenarios
async function load(ctx, path = '?debug=1') {
  const before = ctx.origin;
  await ctx.cdp.send('Page.navigate', { url: ctx.base + path });
  const w = await waitFor(ctx, s => s.origin !== before && s.arena === 'ready' && s.debug && s.state && !s.state.glide, LOAD_MS);
  if (w.ok) ctx.origin = w.s.origin;
  if (ctx.rec) await ctx.rec.keepAlive();
  return w;
}

// What the page received for the last press (the passive listeners INPUT_LOG installs), for failure lines. A tap
// is judged by when the page's handlers run (spots.js isTap: down to up within 700 ms), so a main thread busy with
// a long frame can turn a 60 ms tap into a "long press"; this shows when that happened.
async function inputSeen(ctx) {
  let log = [];
  try { log = await evaluate(ctx, '(window.__clickCheckInput || []).slice()'); } catch (e) { return 'input log unreadable'; }
  if (!log.length) return 'the page got no pointer events';
  const t0 = log[0].at;
  const out = log.map(e => `${e.type} on ${e.who} (sent +${e.at - t0}, handled +${e.ran - t0} ms)`);
  const down = log.find(e => e.type === 'pointerdown'), up = log.find(e => e.type === 'pointerup');
  if (down && up && up.ran - down.ran > 700 && up.at - down.at <= 700) {
    out.push(`a ${up.at - down.at} ms press handled ${up.ran - down.ran} ms apart, so the page took it for a long press`);
  }
  return 'the page got: ' + out.join(', ');
}

// Tap the glow of `spot` where it is drawn now; the card must open with the project's title. dragged: the camera
// was dragged away from the overview and must still be there (not glided home by the arena's idle timer).
async function openByGlow(ctx, spot, { dragged = false } = {}) {
  const s = await (dragged ? settle(ctx, DRAG_SETTLE_MS, DRAG_DRIFT_PX) : settle(ctx));
  if (dragged && !s.settled) {
    return { ok: false, text: `${spot}: untestable here: the camera was still turning ${fmtS(s.settleMs)} after the drag (${s.drift.toFixed(1)} px a frame; `
      + `page at ${await measureFps(ctx)} fps; OrbitControls damping runs per frame), and the arena goes home by itself 20 s after the last input` };
  }
  if (dragged && !s.home) return { ok: false, text: `${spot}: the arena left the dragged view by itself before the tap (Whole arena hidden): ${brief(s)}` };
  const g = s.glows.find(q => q.spot === spot);
  if (!g || !inCanvas(g, s.canvas)) return { ok: false, text: `${spot}: glow not in view when aimed at (${g ? `x=${g.x.toFixed(0)} y=${g.y.toFixed(0)} front=${g.front}` : 'no glow'})` };
  const x = Math.round(g.x), y = Math.round(g.y);
  const hit = await evaluate(ctx, HIT(x, y, CANVAS));
  await press(ctx, x, y);
  const want = EXPECT.get(spot).title;
  const w = await waitFor(ctx, q => q.state && q.state.card === spot && q.card && q.title === want, OPEN_MS, { grace: GRACE_MS });
  const where = `glow (${x},${y}) r=${g.r.toFixed(0)} under it: ${hit.what}`;
  if (!hit.ok) return { ok: false, text: `${spot}: ${where}, so the glow is covered; after the ${ctx.size.touch ? 'tap' : 'click'}: ${brief(w.s)}` };
  if (!w.ok) return { ok: false, text: `${spot}: ${where}; ${await missed(ctx, w, OPEN_MS, `card "${want}" open`)}; ${await inputSeen(ctx)}` };
  return { ok: true, text: `${spot}: ${where} -> card "${want}" in ${fmtS(w.ms)}` };
}

// The overview: view overview, card and Whole arena button hidden. Then let the glide home finish.
async function waitHome(ctx, how) {
  const w = await waitFor(ctx, s => s.state && s.state.view === 'overview' && !s.card && !s.home, HOME_MS, { grace: GRACE_MS });
  await waitFor(ctx, s => s.state && !s.state.glide, 4000);
  return { ...w, text: w.ok ? `${how} -> overview in ${fmtS(w.ms)}` : `${how}: ${await missed(ctx, w, HOME_MS, 'overview back')}; ${await inputSeen(ctx)}` };
}

// Tap the Whole arena button; the overview must come back (card and button hidden), then let the glide finish.
async function wholeArena(ctx) {
  const r = await evaluate(ctx, RECT('#arena-home-btn'));
  if (!r || !r.shown) {
    const s = await snap(ctx);
    return { ok: false, text: `Whole arena button not shown: ${brief(s)}` };
  }
  ctx.homeRect = r;
  const x = Math.round(r.x), y = Math.round(r.y);
  const hit = await evaluate(ctx, HIT(x, y, '#arena-home-btn'));
  await press(ctx, x, y);
  const w = await waitHome(ctx, 'Whole arena');
  if (!hit.ok) return { ok: false, text: `Whole arena button (${x},${y}) covered by ${hit.what}; after the ${ctx.size.touch ? 'tap' : 'click'}: ${brief(w.s)}` };
  return { ok: w.ok, text: w.text };
}

// Run a step; if it failed and the "running slowly" note came up meanwhile (it can sit over what was tapped), put
// the arena back and run it once more, saying so.
async function retryIfSlow(ctx, step, again) {
  const before = ctx.slowCount;
  const r = await step();
  if (r.ok || ctx.slowCount === before) return r;
  const first = r.text;
  if (again && !(await again())) return r;   // again() false: nothing to retry from
  const r2 = await step();
  return { ...r2, text: `${r2.text} (second try: the "running slowly" note came up during the first, which said: ${first})` };
}

// Every step starts from the overview (no card, no glide, Whole arena hidden). If a failed step left the arena
// elsewhere, put it back with a real tap on Whole arena (or Escape), else reload ?debug=1, and say so.
const atOverview = s => !!s.state && s.state.view === 'overview' && !s.card && !s.home && !s.state.glide;
async function ensureOverview(ctx) {
  let s = await snap(ctx);
  if (atOverview(s)) return true;
  const w = await waitFor(ctx, atOverview, 2500);   // a glide home still finishing
  if (w.ok) return true;
  s = w.s;
  if (s.home) { await wholeArena(ctx); s = await snap(ctx); if (atOverview(s)) { console.log('    (put back to the overview with Whole arena)'); return true; } }
  if (s.card || (s.state && s.state.view !== 'overview')) {
    await escapeKey(ctx);
    const e = await waitFor(ctx, atOverview, 4000);
    if (e.ok) { console.log('    (put back to the overview with Escape)'); return true; }
  }
  console.log(`    (not at the overview: ${brief(s)}; page at ${await measureFps(ctx)} fps)`);
  const l = await load(ctx);
  console.log(`    (put back to the overview by reloading ?debug=1: ${l.ok ? 'ok' : `FAILED: ${brief(l.s)}`})`);
  return l.ok;
}

async function glowAndBack(ctx, scen, spot, note = '') {
  const dragged = note !== '';
  const o = await retryIfSlow(ctx, () => openByGlow(ctx, spot, { dragged }), dragged ? async () => false : () => ensureOverview(ctx));   // a dragged view cannot be redone in place
  if (!o.ok) { report(ctx, false, scen, note + o.text); return false; }
  const h = await retryIfSlow(ctx, () => wholeArena(ctx), async () => (await snap(ctx)).home);
  report(ctx, h.ok, scen, `${note}${o.text}; ${h.text}`);
  return h.ok;
}

// The spots whose glows are tappable now (in front of the camera, centre inside the canvas), with SKIP lines for the
// rest. The line fails if fewer than `min` are.
function inView(ctx, scen, s, where, min = 1) {
  const ids = [];
  for (const spot of EXPECT.keys()) {
    const g = s.glows.find(q => q.spot === spot);
    if (!g) { report(ctx, false, scen, `${spot}: no glow on the page`); continue; }
    if (inCanvas(g, s.canvas)) ids.push(spot);
    else report(ctx, null, scen, `${spot}: glow not in view ${where} (x=${g.x.toFixed(0)} y=${g.y.toFixed(0)} front=${g.front}; canvas ${s.canvas.w.toFixed(0)}x${s.canvas.h.toFixed(0)} at y=${s.canvas.y.toFixed(0)})`);
  }
  report(ctx, ids.length >= min, scen, `${ids.length} of ${EXPECT.size} glows in view ${where} (at least ${min} needed): ${ids.join(', ') || 'none'}`);
  return ids;
}

async function loadFailed(ctx, scen, w) {
  report(ctx, false, scen, `arena not ready after ${fmtS(w.ms)}: ${brief(w.s)}; page at ${await measureFps(ctx)} fps`);
}

// ------------------------------------------------------------------ the scenarios
async function scenarioA(ctx) {
  const w = await load(ctx);
  if (!w.ok) return await loadFailed(ctx, 'a', w);
  const ids = inView(ctx, 'a', await settle(ctx), 'from the overview', EXPECT.size - ctx.size.overviewMissing);
  for (const spot of ids) {
    if (!(await ensureOverview(ctx))) return report(ctx, false, 'a', `${spot}: could not get back to the overview to try it`);
    await glowAndBack(ctx, 'a', spot);
  }
}

async function dragOnce(ctx, scen, dir) {   // dir -1: right to left, +1: left to right; returns the snap after it settles
  const s0 = await settle(ctx);
  const cv = s0.canvas, y = Math.round(cv.y + cv.h * 0.45);
  const x0 = Math.round(cv.x + cv.w * (dir < 0 ? 0.8 : 0.2)), x1 = Math.round(x0 + dir * 0.6 * cv.w);
  const hit = await evaluate(ctx, HIT(x0, y, CANVAS));
  const td = Date.now();
  await drag(ctx, x0, y, x1);
  const took = Date.now() - td;   // drag() returns once the page has taken every event, so a busy page makes this long
  const w = await waitFor(ctx, s => s.home, HOME_MS, { grace: GRACE_MS });
  const shown = w.ok ? `shown in ${fmtS(w.ms)}` : `${await missed(ctx, w, HOME_MS, 'shown')}; the drag took ${fmtS(took)} to deliver; ${await inputSeen(ctx)}`;
  const s = await settle(ctx, DRAG_SETTLE_MS, DRAG_DRIFT_PX);
  const ok = hit.ok && w.ok && s.scrollY === 0;
  const text = `${ctx.size.touch ? 'swipe' : 'drag'} ${x0}->${x1} at y=${y} (${Math.abs(x1 - x0)} px; start on ${hit.what}): Whole arena button `
    + `${shown}, scrollY=${s.scrollY}; camera ${s.settled ? `still after ${fmtS(s.settleMs)}` : `still turning after ${fmtS(s.settleMs)} (${s.drift.toFixed(1)} px a frame)`}`;
  return { ok, text, s };
}

async function scenarioB(ctx, scen, dir) {
  const w = await load(ctx);
  if (!w.ok) return await loadFailed(ctx, scen, w);
  const first = await dragOnce(ctx, scen, dir);
  report(ctx, first.ok, scen, first.text);
  const ids = inView(ctx, scen, first.s, first.s.settled ? 'after the drag' : 'after the drag (camera still turning)');
  for (let i = 0; i < ids.length; i++) {
    let s = first.s;
    if (i > 0) {   // the last Whole arena took the camera home: drag again so this tap is also from the dragged view
      if (!(await ensureOverview(ctx))) return report(ctx, false, scen, `${ids[i]}: could not get back to the overview to drag again`);
      const again = await dragOnce(ctx, scen, dir);
      if (!again.ok) { report(ctx, false, scen, `re-drag before ${ids[i]}: ${again.text}`); continue; }
      s = again.s;
    }
    const g = s.glows.find(q => q.spot === ids[i]);
    if (!g || !inCanvas(g, s.canvas)) { report(ctx, null, scen, `${ids[i]}: glow not in view after the re-drag`); continue; }
    await glowAndBack(ctx, scen, ids[i], '(dragged view) ');
  }
  if (!(await ensureOverview(ctx))) return report(ctx, false, scen, 'could not get back to the overview for the final drag');
  const last = await dragOnce(ctx, scen, dir);
  if (!last.ok) { report(ctx, false, scen, `final drag: ${last.text}`); return; }
  const h = await retryIfSlow(ctx, () => wholeArena(ctx), async () => (await snap(ctx)).home);
  report(ctx, h.ok, scen, `final drag, then ${h.text} (button hidden again)`);
}

async function scenarioC(ctx) {
  const w = await load(ctx);
  if (!w.ok) return await loadFailed(ctx, 'c', w);
  const s0 = await settle(ctx);
  const spot = [...EXPECT.keys()].find(id => { const g = s0.glows.find(q => q.spot === id); return g && inCanvas(g, s0.canvas); });
  if (!spot) return report(ctx, false, 'c', 'no glow in view to open');
  const o = await openByGlow(ctx, spot);
  if (!o.ok) return report(ctx, false, 'c', o.text);
  const s1 = await snap(ctx);
  const pushed = new URL(s1.href).searchParams.get('spot') === spot;
  const h = await ctx.cdp.send('Page.getNavigationHistory');
  const prev = h.entries[h.currentIndex - 1];
  if (!prev) return report(ctx, false, 'c', `${o.text}; no previous history entry to go Back to`);
  await ctx.cdp.send('Page.navigateToHistoryEntry', { entryId: prev.id });
  const b = await waitHome(ctx, 'Back');
  const s = b.s.error ? await snap(ctx).catch(() => b.s) : b.s;
  const u = s.href ? new URL(s.href) : null;
  const site = !!u && u.host === new URL(ctx.base).host && u.pathname === BASE;
  const same = s.origin === s1.origin, noSpot = !!u && !u.searchParams.has('spot');
  const ok = pushed && b.ok && site && same && noSpot;
  report(ctx, ok, 'c', `${o.text}; URL then ${s1.href.replace(ctx.base, BASE)}${pushed ? '' : ' (NO ?spot entry)'}; Back to `
    + `${prev.url.replace(ctx.base, BASE)}: ${b.text}`
    + `, URL ${s.href ? s.href.replace(ctx.base, BASE) : '?'}, ${same ? 'same document' : 'a different document'}`
    + `${site ? '' : ' (LEFT the site)'}${noSpot ? '' : ' (still has ?spot)'}; ${brief(s)}`);
}

const chipShown = (c, left, right) => c.l >= left - 1 && c.r <= right + 1;   // whole chip between left and right (1 px slack)

// 390: swipe the chip strip (a real touch swipe, only as far as needed, resting before lifting so it does not
// fling) until the chip is fully on screen. Returns the chip's rect (stuck: true if a swipe did not scroll), or null.
async function revealChip(ctx, spot, notes) {
  for (let i = 0; i < 6; i++) {
    const chip = (await evaluate(ctx, CHIPS)).find(c => c.spot === spot);
    const strip = await evaluate(ctx, STRIP);
    if (!chip) return null;
    const left = Math.max(0, strip.l), right = Math.min(ctx.size.width, strip.r);
    if (chipShown(chip, left, right)) return chip;
    // px the strip has to move, plus Chrome's touch slop (the first ~15 px of a swipe do not scroll) and a margin
    const need = (chip.r > right ? chip.r - right : left - chip.l) + 30;
    const dir = chip.r > right ? -1 : 1;   // chip off the right edge: swipe right to left
    const x0 = Math.round(dir < 0 ? right - 20 : left + 20), x1 = Math.round(x0 + dir * Math.min(need, right - left - 40)), y = Math.round(strip.y);
    await drag(ctx, x0, y, x1, Math.max(6, Math.round(Math.abs(x1 - x0) / 10)), 30, 150);
    await sleep(500);
    const after = await evaluate(ctx, STRIP);
    notes.push(`swipe ${x0}->${x1}: scrollLeft ${strip.scrollLeft.toFixed(0)}->${after.scrollLeft.toFixed(0)}`);
    if (Math.abs(after.scrollLeft - strip.scrollLeft) < 1) return { ...chip, stuck: true };
  }
  return (await evaluate(ctx, CHIPS)).find(c => c.spot === spot) || null;
}

// Tap (or click) the chip for `spot`; its card must open. Then Escape (1280) or Whole arena (390) goes home.
async function chipStep(ctx, spot) {
  const notes = [];
  const chip = ctx.size.touch ? await revealChip(ctx, spot, notes) : (await evaluate(ctx, CHIPS)).find(c => c.spot === spot);
  const onScreen = chip && chipShown(chip, 0, ctx.size.width) && chip.t >= 0 && chip.b <= ctx.size.height + 1;
  if (!chip || !onScreen) {
    return { ok: false, text: `${spot}: chip not on screen${chip && chip.stuck ? ' (the strip did not scroll with a swipe)' : ''}`
      + `${chip ? ` (left ${chip.l.toFixed(0)}, right ${chip.r.toFixed(0)})` : ''}${notes.length ? '; ' + notes.join('; ') : ''}` };
  }
  const x = Math.round(chip.x), y = Math.round(chip.y);
  const hit = await evaluate(ctx, HIT(x, y, `[data-spot="${spot}"]`));
  await press(ctx, x, y);
  const want = EXPECT.get(spot).title;
  const o = await waitFor(ctx, s => s.state && s.state.card === spot && s.card && s.title === want, OPEN_MS, { grace: GRACE_MS });
  const head = `${spot}: chip "${chip.text}" (${x},${y}) under it: ${hit.what}${notes.length ? ' [' + notes.join('; ') + ']' : ''}`;
  if (!hit.ok) return { ok: false, text: `${head}, so the chip is covered; after the ${ctx.size.touch ? 'tap' : 'click'}: ${brief(o.s)}` };
  if (!o.ok) return { ok: false, text: `${head}; ${await missed(ctx, o, OPEN_MS, `card "${want}" open`)}; ${await inputSeen(ctx)}` };
  return { ok: true, text: `${head} -> card "${want}" in ${fmtS(o.ms)}` };
}

async function scenarioD(ctx) {
  const w = await load(ctx);
  if (!w.ok) return await loadFailed(ctx, 'd', w);
  const chips = await evaluate(ctx, CHIPS);
  const missing = [...EXPECT.keys()].filter(id => !chips.some(c => c.spot === id));
  report(ctx, missing.length === 0 && chips.length === EXPECT.size, 'd', `${chips.length} chips for ${EXPECT.size} spots`
    + (missing.length ? `; no chip for ${missing.join(', ')}` : '') + `: ${chips.map(c => c.text).join(' | ')}`);
  for (const spot of EXPECT.keys()) {
    if (!chips.some(c => c.spot === spot)) continue;
    if (!(await ensureOverview(ctx))) return report(ctx, false, 'd', `${spot}: could not get back to the overview to try it`);
    const o = await retryIfSlow(ctx, () => chipStep(ctx, spot), () => ensureOverview(ctx));
    if (!o.ok) { report(ctx, false, 'd', o.text); continue; }
    let home;
    if (ctx.size.touch) {
      home = await retryIfSlow(ctx, () => wholeArena(ctx), async () => (await snap(ctx)).home);
    } else {
      await escapeKey(ctx);
      home = await waitHome(ctx, 'Escape');
    }
    report(ctx, home.ok, 'd', `${o.text}; ${home.text}`);
  }
}

async function scenarioE(ctx) {
  const w = await load(ctx);
  if (!w.ok) return await loadFailed(ctx, 'e', w);
  const s0 = await settle(ctx);
  const ids = [ENTER_SPOT, ...EXPECT.keys()].filter(id => EXPECT.has(id));
  const spot = ids.find(id => { const g = s0.glows.find(q => q.spot === id); return g && inCanvas(g, s0.canvas); });
  if (!spot) return report(ctx, false, 'e', 'no glow in view to open');
  const o = await openByGlow(ctx, spot);
  if (!o.ok) return report(ctx, false, 'e', o.text);
  const want = EXPECT.get(spot), target = new URL(want.href, ctx.base).href;
  const r = await evaluate(ctx, RECT('#arena-card-enter'));
  if (!r || !r.shown) return report(ctx, false, 'e', `${o.text}; Enter link not shown`);
  const ex = Math.round(r.x), ey = Math.round(r.y);
  const hit = await evaluate(ctx, HIT(ex, ey, '#arena-card-enter'));
  const arenaOrigin = (await snap(ctx)).origin;
  await press(ctx, ex, ey);
  const p = await waitFor(ctx, s => s.href === target && s.ready === 'complete' && s.origin !== arenaOrigin, 30000);
  if (!hit.ok || !p.ok) return report(ctx, false, 'e', `${o.text}; Enter (${ex},${ey}) under it: ${hit.what}; `
    + `project page ${target.replace(ctx.base, BASE)} ${p.ok ? 'loaded' : 'NOT loaded after 30 s'}: ${p.s.href || p.s.error}`);
  if (ctx.rec) await ctx.rec.keepAlive();
  await sleep(1500);   // let the project page finish its own start-up (its errors count too)
  const h = await ctx.cdp.send('Page.getNavigationHistory');
  const prev = h.entries[h.currentIndex - 1];
  await ctx.cdp.send('Page.navigateToHistoryEntry', { entryId: prev.id });
  // that card, or the overview (card and Whole arena hidden), for two reads in a row, so the first frame of a
  // reload (before ?spot= starts its glide) is not mistaken for the overview
  const b = await waitFor(ctx, s => s.arena === 'ready' && new URL(s.href).pathname === BASE
    && ((s.card && s.title === want.title) || (!s.card && !s.home)), LOAD_MS, { stable: 2 });
  if (ctx.rec) await ctx.rec.keepAlive();
  const s = b.s;
  const how = s.origin === arenaOrigin ? 'restored from the back/forward cache' : s.origin ? 'reloaded' : '?';
  const showing = s.card ? `card "${s.title}"` : 'the overview';
  report(ctx, b.ok, 'e', `${o.text}; Enter under it: ${hit.what} -> ${target.replace(ctx.base, BASE)} (h1 "${(p.s.h1 || '').trim()}") `
    + `in ${fmtS(p.ms)}; Back to ${prev.url.replace(ctx.base, BASE)}: ` + (b.ok ? `arena ready with ${showing} in ${fmtS(b.ms)} (${how})` : `NOT back after ${fmtS(LOAD_MS)}: ${brief(s)}`));
}

const box = r => `(${r.l.toFixed(0)},${r.t.toFixed(0)})-(${r.r.toFixed(0)},${r.b.toFixed(0)})`;
const overlaps = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
// The first spot (jumbotron first) whose glow is tappable from where the camera is now.
const firstInView = s => [ENTER_SPOT, ...EXPECT.keys()].filter(id => EXPECT.has(id))
  .find(id => { const g = s.glows.find(q => q.spot === id); return g && inCanvas(g, s.canvas); });

async function scenarioG(ctx) {
  const w = await load(ctx);
  if (!w.ok) return await loadFailed(ctx, 'g', w);
  const spot = firstInView(await settle(ctx));
  if (!spot) return report(ctx, false, 'g', 'no glow in view to open');
  const o = await openByGlow(ctx, spot);
  if (!o.ok) return report(ctx, false, 'g', o.text);
  ctx.slowSeen.add((await snap(ctx)).origin);   // the note below is the check's, not the page's: not an f line
  await evaluate(ctx, "document.getElementById('arena-slow').hidden = false");
  const note = await evaluate(ctx, RECT('#arena-slow'));
  if (!note || !note.shown) return report(ctx, false, 'g', `${o.text}; the note did not show when unhidden`);
  const covered = [];
  for (const [name, sel] of [['Whole arena', '#arena-home-btn'], ["the card's x", '#arena-card-close']]) {
    const r = await evaluate(ctx, RECT(sel));
    if (!r || !r.shown) covered.push(`${name} not shown`);
    else if (overlaps(note, r)) covered.push(`${name} ${box(r)}`);
  }
  const h = await wholeArena(ctx);   // a real tap on the button's centre, the note still up
  let hidden = false;
  const k = await evaluate(ctx, RECT('#arena-slow-no'));
  if (k && k.shown) {
    await press(ctx, Math.round(k.x), Math.round(k.y));
    hidden = (await waitFor(ctx, s => !s.slow, 2000)).ok;
  }
  report(ctx, covered.length === 0 && h.ok && hidden, 'g', `${o.text}; the note ${box(note)} shown by the check `
    + (covered.length ? `COVERS ${covered.join(', ')}` : "covers neither Whole arena nor the card's x")
    + `; with the note up, ${h.text}; "Keep the arena" ${hidden ? 'hid the note' : 'did NOT hide the note'}`);
}

const BUSY_MS = 900;   // h: how long the page's main thread is kept busy between the press and the lift
async function scenarioH(ctx) {
  const w = await load(ctx);
  if (!w.ok) return await loadFailed(ctx, 'h', w);
  const s = await settle(ctx);
  const spot = firstInView(s);
  if (!spot) return report(ctx, false, 'h', 'no glow in view to tap');
  const g = s.glows.find(q => q.spot === spot), x = Math.round(g.x), y = Math.round(g.y);
  const hit = await evaluate(ctx, HIT(x, y, CANVAS));
  const method = ctx.size.touch ? 'Input.dispatchTouchEvent' : 'Input.dispatchMouseEvent';
  if (!ctx.size.touch) await ctx.cdp.send(method, M('mouseMoved', x, y, 0));
  const t0 = Date.now();
  await ctx.cdp.send(method, { ...(ctx.size.touch ? T('touchStart', x, y) : M('mousePressed', x, y, 1, { clickCount: 1 })), timestamp: t0 / 1000 });
  // the page's main thread is busy from here (a long frame, a garbage collection), while the finger lifts at +60 ms
  const busy = evaluate(ctx, `(() => { const t = performance.now(); while (performance.now() - t < ${BUSY_MS}); return true; })()`).catch(e => e);
  await sleep(Math.max(0, t0 + 60 - Date.now()));
  const lift = ctx.cdp.send(method, { ...(ctx.size.touch ? T('touchEnd', x, y) : M('mouseReleased', x, y, 0, { clickCount: 1 })), timestamp: (t0 + 60) / 1000 }, 60000).catch(e => e);
  await Promise.all([busy, lift]);
  const want = EXPECT.get(spot).title;
  const o = await waitFor(ctx, q => q.state && q.state.card === spot && q.card && q.title === want, OPEN_MS, { grace: GRACE_MS });
  const seen = await inputSeen(ctx);
  report(ctx, hit.ok && o.ok, 'h', `${spot}: glow (${x},${y}) under it: ${hit.what}; a 60 ms ${ctx.size.touch ? 'tap' : 'click'} with the page busy `
    + `${BUSY_MS} ms in between -> ${o.ok ? `card "${want}" in ${fmtS(o.ms)}` : await missed(ctx, o, OPEN_MS, `card "${want}" open`)}; ${seen}`);
}

// ------------------------------------------------------------------ recording
function recorder(ctx, framesDir) {
  const rec = { frames: [], marks: {} };
  ctx.cdp.on('Page.screencastFrame', p => {
    const file = join(framesDir, `f${String(rec.frames.length).padStart(6, '0')}.jpg`);
    writeFileSync(file, Buffer.from(p.data, 'base64'));
    rec.frames.push({ file, ts: (p.metadata && p.metadata.timestamp) || Date.now() / 1000 });
    ctx.cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
  });
  const opts = { format: 'jpeg', quality: 70, maxWidth: ctx.size.width * ctx.size.dsf, maxHeight: ctx.size.height * ctx.size.dsf, everyNthFrame: 1 };
  rec.start = () => ctx.cdp.send('Page.startScreencast', opts);
  rec.stop = () => ctx.cdp.send('Page.stopScreencast').catch(() => {});
  rec.mark = name => { rec.marks[name] = rec.frames.length; };
  // After a cross-document navigation: if no frame comes in 800 ms (a still page sends none, the animated arena
  // always does), restart the screencast; a restart is harmless and sends the current frame.
  rec.restarts = 0;
  rec.keepAlive = async () => {
    const since = rec.frames.length;
    await sleep(800);
    if (rec.frames.length === since) { rec.restarts += 1; await rec.stop(); await rec.start(); }
  };
  return rec;
}

// Frames to an mp4 (H.264, yuv420p in TV range, 15 fps, at most 1280 wide) or a small GIF (200 wide, 5 fps, sped
// up to last at most 30 s). Each frame is shown until the next one's timestamp (the screencast sends frames only
// when the page changes). Returns a problem string, or null; the note (GIF speed) goes in out.notes.
function encode(frames, out, { gif = false, notes = [], srcWidth = 1280, width = 1280, crf = 34, again = false } = {}) {
  if (frames.length < 2) return `${out}: too few frames (${frames.length})`;
  const list = join(dirname(frames[0].file), gif ? 'gif.txt' : 'mp4.txt');
  const lines = ['ffconcat version 1.0'];
  let total = 0;
  frames.forEach((f, i) => {
    const next = frames[i + 1];
    const d = next ? Math.min(10, Math.max(0.001, next.ts - f.ts)) : 1 / 15;
    total += d;
    lines.push(`file '${f.file}'`, `duration ${d.toFixed(4)}`);
  });
  lines.push(`file '${frames[frames.length - 1].file}'`);   // the concat demuxer's last duration needs one more entry
  writeFileSync(list, lines.join('\n') + '\n');
  const speed = gif ? Math.max(1, total / 30) : 1;
  if (speed > 1) notes.push(`${out}: ${speed.toFixed(1)}x speed (${total.toFixed(0)} s of scenario a in ${(total / speed).toFixed(0)} s)`);
  const range = 'in_range=pc:out_range=tv';   // screencast JPEGs are full range
  const vf = gif
    ? `setpts=PTS/${speed.toFixed(3)},fps=5,scale=200:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=48:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3`
    : `fps=15,scale=trunc(min(iw\\,${width})/2)*2:-2:flags=lanczos:${range},format=yuv420p`;
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', vf,
    ...(gif ? ['-loop', '0'] : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-maxrate', '1000k', '-bufsize', '2000k',
      '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-movflags', '+faststart']), out];
  const r = spawnSync(FFMPEG, args, { encoding: 'utf8', timeout: 900000 });
  if (r.status !== 0) return `${out}: ffmpeg failed (${r.status}): ${(r.stderr || r.error || '').toString().slice(-400)}`;
  // keep a recording small enough to attach to a PR (10 MB): once more, at 960 wide if the frames are wider, else
  // at a lower quality (it can still end up larger on a long run)
  if (!gif && !again && statSync(out).size > ATTACH_BYTES) {
    const narrower = Math.min(width, srcWidth) > 960;
    notes.push(`${out}: over ${ATTACH_BYTES / 1e6} MB, encoded again ${narrower ? 'at 960 wide' : 'at a lower quality'}`);
    return encode(frames, out, { notes, srcWidth, width: narrower ? 960 : width, crf: crf + (narrower ? 2 : 4), again: true });
  }
  return null;
}
const ATTACH_BYTES = 10e6;

// ------------------------------------------------------------------ one run per size
async function runSize(size, opts, origin) {
  const ctx = { size, base: `${origin}${BASE}`, failures: 0, errors: [], scen: 'start', slowSeen: new Set(), slowCount: 0,
    snaps: 0, pausedMs: 0, origin: null, rec: null, stopAt: opts.stopAt };
  console.log(`== ${size.name}px: ${size.width} x ${size.height}, ${size.touch ? 'touch (Input.dispatchTouchEvent)' : 'mouse (Input.dispatchMouseEvent)'}`
    + `; machine load average ${loadAvg()} (1/5/15 min, ${cpus().length} CPUs) ==`);
  const t0 = Date.now();
  const { cdp } = await launchChrome(size, opts.swiftshader);
  ctx.cdp = cdp;
  const addErr = (kind, text) => {
    if (IGNORED.some(([rx]) => rx.test(text))) return;
    ctx.errors.push({ scen: ctx.scen, kind, text: String(text).replace(/\s+/g, ' ').slice(0, 300) });
  };
  cdp.on('Runtime.exceptionThrown', p => {
    const d = p.exceptionDetails || {};
    addErr('exception', `${(d.exception && d.exception.description) || d.text} (${d.url || ''}:${d.lineNumber})`);
  });
  cdp.on('Runtime.consoleAPICalled', p => {
    if (p.type === 'error' || p.type === 'assert') addErr(`console.${p.type}`, (p.args || []).map(a => a.value !== undefined ? a.value : a.description || '').join(' '));
  });
  cdp.on('Log.entryAdded', p => { if (p.entry.level === 'error') addErr(`log.${p.entry.source}`, `${p.entry.text} ${p.entry.url || ''}`); });
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Log.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INPUT_LOG });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: size.dsf, mobile: size.mobile });
  // the page has focus, as in a window someone is using (unfocused, headless Chrome turns the page hidden on an
  // Escape key press, which stops the arena's frame loop)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (size.touch) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  let framesDir = null;
  if (opts.record) {
    framesDir = mkdtempSync(join(TMP, `hu_click_frames_${size.name}_`));
    live.frames.add(framesDir);
    ctx.rec = recorder(ctx, framesDir);
    await ctx.rec.start();
  }
  const scenarios = [
    ['a', () => scenarioA(ctx)], ['b1', () => scenarioB(ctx, 'b1', -1)], ['b2', () => scenarioB(ctx, 'b2', 1)],
    ['c', () => scenarioC(ctx)], ['d', () => scenarioD(ctx)], ['e', () => scenarioE(ctx)],
    ['g', () => scenarioG(ctx)], ['h', () => scenarioH(ctx)],
  ].filter(([k]) => !opts.only || opts.only.has(k[0]));
  let fpsStart = null;
  for (const [key, fn] of scenarios) {
    ctx.scen = key;
    if (ctx.rec) ctx.rec.mark(`${key}_start`);
    const t = Date.now();
    let stopped = false;
    try { await fn(); } catch (e) {
      stopped = e instanceof Stop;
      report(ctx, false, key, stopped ? `stopped: the --deadline of ${opts.deadline} s came first; later scenarios not run` : `stopped by an error in the check: ${e.message}`);
    }
    if (ctx.rec) ctx.rec.mark(`${key}_end`);
    console.log(`    (${key} took ${fmtS(Date.now() - t)})`);
    if (stopped) break;
    if (fpsStart === null) fpsStart = await measureFps(ctx);
  }
  ctx.stopAt = 0;   // past the deadline, still report and encode what was recorded
  ctx.scen = 'end';
  let fpsEnd = 'unmeasured';
  try { fpsEnd = await evaluate(ctx, FPS, true); } catch (e) { /* page gone */ }
  if (ctx.rec) await ctx.rec.stop();
  report(ctx, ctx.errors.length === 0, 'f', `page errors: ${ctx.errors.length}`
    + ` (uncaught exceptions ${ctx.errors.filter(e => e.kind === 'exception').length}, console errors ${ctx.errors.filter(e => e.kind !== 'exception').length})`);
  for (const e of ctx.errors.slice(0, 8)) console.log(`    [${e.scen}] ${e.kind}: ${e.text}`);
  report(ctx, ctx.slowCount === 0, 'f', `"running slowly" note ${ctx.slowCount ? `appeared on ${ctx.slowCount} page load(s)` : 'stayed hidden'}`
    + ` (${ctx.snaps} reads; ${fpsStart} fps after the first scenario, ${fpsEnd} fps at the end; load average ${loadAvg()})`);
  cdp.close();
  await stopChrome();
  const out = {};
  if (opts.record && ctx.rec) {
    mkdirSync(opts.record, { recursive: true });
    out.mp4 = join(opts.record, `click_check_${size.name}.mp4`);
    const notes = [];
    const problems = [encode(ctx.rec.frames, out.mp4, { notes, srcWidth: size.width })];
    if (size.touch && ctx.rec.marks.a_start !== undefined) {
      out.gif = join(opts.record, `click_check_a_${size.name}.gif`);
      problems.push(encode(ctx.rec.frames.slice(ctx.rec.marks.a_start, ctx.rec.marks.a_end), out.gif, { gif: true, notes }));
    }
    for (const p of problems.filter(Boolean)) report(ctx, false, 'rec', p);
    for (const n of notes) console.log(`    (${n})`);
    console.log(`    recording: ${ctx.rec.frames.length} frames (screencast restarts: ${ctx.rec.restarts}) -> ${[out.mp4, out.gif].filter(Boolean).map(f => { try { return `${f} (${(statSync(f).size / 1e6).toFixed(1)} MB)`; } catch (e) { return `${f} (missing)`; } }).join(', ')}`);
    rmSync(framesDir, { recursive: true, force: true });
    live.frames.delete(framesDir);
  }
  console.log(`    (${size.name}px run took ${fmtS(Date.now() - t0)})`);
  return { failures: ctx.failures, ...out };
}

// ------------------------------------------------------------------ main
function parseArgs(argv) {
  const opts = { record: null, sizes: ['1280', '390'], only: null, deadline: 1500, swiftshader: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === '--record' && v) { opts.record = resolve(v); i++; }
    else if (a === '--size' && v && SIZES[v]) { opts.sizes = [v]; i++; }
    else if (a === '--only' && v) { opts.only = new Set(v.split(',').map(x => x.trim()[0])); i++; }
    else if (a === '--deadline' && v && Number(v) > 0) { opts.deadline = Number(v); i++; }
    else if (a === '--swiftshader') opts.swiftshader = true;
    else { console.log(`click_check: unknown argument ${a}\n${USAGE}`); process.exit(2); }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGALRM']) {
    process.on(sig, () => { console.log(`click_check: stopped by ${sig}; Chrome and temp folders removed`); cleanupNow(); process.exit(1); });
  }
  process.on('exit', cleanupNow);
  // --deadline stops the scenarios (what was recorded is still encoded); 3 minutes later everything is killed
  opts.stopAt = Date.now() + opts.deadline * 1000;
  const deadline = setTimeout(() => {
    console.log(`click_check: ${opts.deadline} s deadline passed 3 minutes ago; killing Chrome and removing temp folders`);
    cleanupNow(); process.exit(1);
  }, opts.deadline * 1000 + 180000);
  if (opts.swiftshader) console.log('click_check: --swiftshader: WebGL on the CPU, as render_check.py. A diagnostic, not the check\'s result: on a busy Mac the arena runs at a few fps this way.');
  live.server = await startServer();
  const origin = `http://127.0.0.1:${live.server.address().port}`;
  console.log(`click_check: serving site/ at ${origin}${BASE}; spots from projects.json: ${[...EXPECT].map(([k, v]) => `${k} (${v.title})`).join(', ')}`);
  let failures = 0;
  const outputs = [];
  for (const name of opts.sizes) {
    try {
      const r = await runSize(SIZES[name], opts, origin);
      failures += r.failures;
      outputs.push(r.mp4, r.gif);
    } catch (e) {
      failures += 1;
      console.log(`FAIL ${name}px run stopped: ${e.message}`);
      await stopChrome();
    }
  }
  clearTimeout(deadline);
  live.server.closeAllConnections?.(); live.server.close(); live.server = null;
  const rec = outputs.filter(Boolean);
  console.log(`click_check: ${failures ? `${failures} failures` : 'ok'}${rec.length ? ` (recordings: ${rec.join(', ')})` : ''}`);
  process.exitCode = failures ? 1 : 0;
}

main().catch(e => { console.log(`click_check: ${e.stack || e.message}`); cleanupNow(); process.exit(1); });
