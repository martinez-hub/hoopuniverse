// arena-home.js run against a tiny fake DOM (no browser, no WebGL). Startup cases: which mode the page lands in,
// whether the "Show the arena anyway" offer shows, and that the list paths print nothing while a failed load warns
// once. Built cases: fetch serves the real projects.json and arena-data.json, the classic scripts "load" at once,
// THREE, THREE_ADDONS and R3A are inert stand-ins (R3A.frame and R3A.setDof are recorded) and the clock and the
// animation frames are stepped by hand; they cover the tour and card exits, keyboard focus, Escape, the frame loop
// under reduced motion and the fetches the home page shares with home.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SITE = new URL('../site/', import.meta.url);
const ARENA_FILES = {
  'projects.json': JSON.parse(readFileSync(new URL('projects.json', SITE), 'utf8')),
  'arena-data.json': JSON.parse(readFileSync(new URL('assets/arena/arena-data.json', SITE), 'utf8')),
};
// Any property, call or construction gives this back; it compares as 100 (so no camera is ever "already there").
const U = new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => 100 : k === 'then' ? undefined : U), apply: () => U, construct: () => U, set: () => true,
});
// What index.html renders hidden, and which of its elements sit inside #arena-wrap.
const HIDDEN = new Set(['arena-offer', 'arena-tour-chip', 'arena-home-btn', 'arena-card', 'arena-card-badge', 'arena-card-next', 'arena-slow']);
const IN_WRAP = id => id.startsWith('arena-') && !['arena-wrap', 'arena-offer', 'arena-offer-btn', 'arena-list-btn'].includes(id);

// now (optional): an ISO time the page's Date reads as the current time. brokenControls: constructing the orbit
// controls throws, so build() fails after it has set A.
function fakePage({ search = '', webgl = true, reducedMotion = false, files = null, now: clock = null, brokenControls = false, gpu = '' } = {}) {
  const g = globalThis;
  const saved = {};
  const set = (k, v) => { saved[k] = Object.getOwnPropertyDescriptor(g, k); Object.defineProperty(g, k, { value: v, configurable: true, writable: true }); };
  const logs = [], inits = [], frames = [], dofs = [], fetched = [], frameQueue = [], texts = [];
  // 2D canvas contexts: inert, except that the text they draw is recorded
  const ctx2d = new Proxy(U, { get: (t, k) => (k === 'fillText' ? text => { texts.push(String(text)); } : U) });
  const docListeners = {}, winListeners = {};
  let now = 1000, frameId = 0, histState = null;
  const doc = {
    readyState: 'complete', hidden: false, activeElement: null, head: { appendChild(s) { setImmediate(() => s.onload && s.onload()); } },
    getElementById: id => el(id),
    querySelector: sel => {
      if (sel === '.nav') return { offsetHeight: 60 };
      if (sel === 'main') return el('main');
      const m = /^#arena-spots \[data-spot="(.+)"\]$/.exec(sel);
      return m ? chip(m[1]) : null;
    },
    createElement: tag => (tag === 'canvas'
      ? { width: 300, height: 150, getContext: type => (type === 'webgl2' ? (webgl ? { getExtension: () => ({ loseContext() {}, UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => gpu } : null) : ctx2d) }
      : node({ tag })),
    addEventListener: (type, fn) => { docListeners[type] = fn; },
  };
  function node(props) {
    return Object.assign({
      hidden: false, textContent: '', innerHTML: '', dataset: {}, style: { setProperty() {} }, listeners: {}, children: [], parentNode: null,
      clientWidth: 1280, clientHeight: 740,
      addEventListener(type, fn) { this.listeners[type] = fn; },
      setAttribute(k, v) { this[k] = String(v); },
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
      contains(x) { for (let p = x; p; p = p.parentNode) if (p === this) return true; return false; },
      focus() { doc.activeElement = this; if (this.listeners.focus) this.listeners.focus(); },
      matches: () => true,   // ':focus-visible', as after a key press
      scrollIntoView() {},
    }, props);
  }
  const els = new Map();
  function el(id) {
    if (!els.has(id)) {
      const n = node({ id, hidden: HIDDEN.has(id) });
      els.set(id, n);
      if (IN_WRAP(id)) n.parentNode = el('arena-wrap');
    }
    return els.get(id);
  }
  doc.body = node({ tag: 'body' });
  // The chip button for a spot, from the list arena-home.js builds in #arena-spots.
  function chip(spot) {
    for (const li of el('arena-spots').children) for (const b of li.children) if (b.dataset.spot === spot) return b;
    return null;
  }
  if (clock) {
    const RealDate = Date;
    set('Date', class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [clock])); }
      static now() { return RealDate.parse(clock); }
    });
  }
  set('window', g);
  set('document', doc);
  set('location', { search, pathname: '/hoopuniverse/' });
  set('history', {
    get state() { return histState; },
    pushState(s) { histState = s; }, replaceState(s) { histState = s; },
    back() { histState = null; setImmediate(() => winListeners.popstate && winListeners.popstate({ state: null })); },
  });
  set('localStorage', { getItem: () => null, setItem() {} });
  set('matchMedia', q => ({ matches: q.includes('reduce') && reducedMotion }));
  set('addEventListener', (type, fn) => { winListeners[type] = fn; });
  set('innerWidth', 1280);
  set('devicePixelRatio', 2);
  set('scrollTo', () => {});
  set('performance', { now: () => now });
  set('requestAnimationFrame', fn => { frameQueue.push([++frameId, fn]); return frameId; });
  set('cancelAnimationFrame', id => { const i = frameQueue.findIndex(([k]) => k === id); if (i >= 0) frameQueue.splice(i, 1); });
  set('THREE', U);
  set('THREE_ADDONS', brokenControls ? { OrbitControls: function () { throw new Error('no controls in this test'); } } : U);
  set('R3A', new Proxy(U, { get: (t, k) => (k === 'init' ? o => { inits.push(o); return U; } : k === 'frame' ? T => { frames.push(T); } : k === 'setDof' ? f => { dofs.push(f); } : U) }));
  set('fetch', async url => {
    const name = String(url).split('/').pop();
    fetched.push(name);
    if (files && name in files) return { ok: true, status: 200, json: async () => structuredClone(files[name]) };
    throw new Error('offline in this test');
  });
  set('console', { ...console, warn: (...a) => logs.push(['warn', ...a]), error: (...a) => logs.push(['error', ...a]), log: (...a) => logs.push(['log', ...a]) });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  // Runs the animation frames for `ms` of page time, 16 ms apart.
  const tick = async ms => {
    for (let t = 0; t < ms; t += 16) { now += 16; frameQueue.splice(0).forEach(([, fn]) => fn(now)); }
    await settle();
  };
  const restore = () => {
    for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; }
    delete g.__huArena;   // the ?debug=1 accessor
    delete g.R3X;         // set by build() for arena-core
  };
  return {
    el, chip, doc, logs, inits, frames, dofs, fetched, texts, settle, tick, restore, body: doc.body,
    state: () => (g.__huArena ? g.__huArena.state() : null),
    key: (key, activeElement = doc.activeElement) => { doc.activeElement = activeElement; docListeners.keydown({ key }); },
    popstate: state => { histState = state; winListeners.popstate({ state }); },   // the browser's Back or Forward
  };
}

let n = 0;
// Loads arena-home.js (and home.js first, when asked) in a fresh fake page, runs fn(page), then puts the globals back.
async function withPage(opts, fn) {
  const page = fakePage(opts);
  try {
    if (opts.home) await import(`../site/assets/home.js?case=${++n}`);
    await import(`../site/assets/arena/arena-home.js?case=${++n}`);
    await page.settle();   // let the load (or its failure) settle
    return await fn(page);
  } finally {
    page.restore();
  }
}
const boot = opts => withPage(opts, page => ({
  mode: page.body.dataset.arena, offer: !page.el('arena-offer').hidden, label: page.el('arena-offer-btn').textContent, logs: page.logs,
  exposed: '__huArena' in globalThis, debug: globalThis.__huArena,
}));
const built = (opts, fn) => withPage({ files: ARENA_FILES, search: '?debug=1', ...opts }, async page => {
  await page.tick(100);   // the first frame marks the arena ready
  return fn(page);
});

test('?list=1 gives the list with the "Show the arena anyway" offer, silently', async () => {
  const r = await boot({ search: '?list=1' });
  assert.deepEqual([r.mode, r.offer, r.label, r.logs], ['list', true, 'Show the arena anyway', []]);
});

test('prefers-reduced-motion gives the list with the offer, silently', async () => {
  const r = await boot({ reducedMotion: true });
  assert.deepEqual([r.mode, r.offer, r.logs], ['list', true, []]);
});

test('no WebGL gives the list without the offer, silently', async () => {
  const r = await boot({ webgl: false, search: '?list=1' });
  assert.deepEqual([r.mode, r.offer, r.logs], ['list', false, []]);
});

test('the Plain list button is hidden when there is no WebGL, and shown when there is', async () => {
  assert.equal(await withPage({ webgl: false }, page => page.el('arena-list-btn').hidden), true);
  assert.equal(await withPage({ search: '?list=1' }, page => page.el('arena-list-btn').hidden), false);
});

test('without ?debug=1 the click-check accessor is not exposed', async () => {
  for (const search of ['', '?list=1', '?debug=0', '?debug=true', '?spot=floor', '?tour=1']) {
    const r = await boot({ search });
    assert.equal(r.exposed, false, `window.__huArena with ${JSON.stringify(search)}`);
  }
});

test('?debug=1 exposes a frozen read-only accessor and changes nothing else', async () => {
  const plain = await boot({ search: '?list=1' });
  const r = await boot({ search: '?list=1&debug=1' });
  assert.equal(r.exposed, true);
  assert.ok(Object.isFrozen(r.debug));
  assert.deepEqual(Object.keys(r.debug).sort(), ['glows', 'state']);
  assert.deepEqual([r.debug.glows(), r.debug.state()], [[], null]);   // no arena built (list mode): nothing to report
  assert.deepEqual([r.mode, r.offer, r.label, r.logs], [plain.mode, plain.offer, plain.label, plain.logs]);
  const failed = await boot({ search: '?debug=1' });   // the load-error path behaves as without the flag
  assert.deepEqual([failed.mode, failed.offer, failed.logs.length], ['list', false, 1]);
});

test('"Show the arena anyway" builds the arena from the list', async () => {
  for (const opts of [{ search: '?list=1&debug=1' }, { reducedMotion: true }]) {
    await withPage({ files: ARENA_FILES, search: '?debug=1', ...opts }, async page => {
      assert.equal(page.body.dataset.arena, 'list');
      page.el('arena-offer-btn').listeners.click();
      await page.settle();
      await page.tick(100);
      assert.deepEqual([page.body.dataset.arena, page.el('arena-offer').hidden, page.logs], ['ready', true, []], JSON.stringify(opts));
    });
  }
});

test('under reduced motion the arena shown anyway is still: every frame is drawn at time 0', async () => {
  await withPage({ files: ARENA_FILES, reducedMotion: true }, async page => {
    page.el('arena-offer-btn').listeners.click();
    await page.settle();
    await page.tick(500);
    assert.ok(page.frames.length > 10);
    assert.deepEqual([...new Set(page.frames)], [0]);
  });
  await built({}, async page => {   // with motion, time runs
    await page.tick(500);
    assert.ok(page.frames.some(T => T > 0));
  });
});

// The tour at its first stop, then Next: the camera is gliding to the second stop.
async function midTourGlide(page) {
  await page.tick(1600);
  assert.deepEqual([page.state().tour, page.state().card], [0, 'jumbotron']);
  page.el('arena-card-next').listeners.click({ detail: 1 });
  await page.tick(300);
  assert.equal(page.state().glide, true);
}

test('Next on the tour keeps the chips hidden during the glide to the next stop', async () => {
  await built({ search: '?tour=1&debug=1' }, async page => {
    await midTourGlide(page);
    assert.deepEqual([page.el('arena-wrap').dataset.card, page.el('arena-card').hidden], ['1', true]);
  });
});

const TOUR_EXITS = {
  Escape: page => page.key('Escape'),
  'Whole arena': page => page.el('arena-home-btn').listeners.click({ detail: 1 }),
  'Plain list and back': page => {
    page.el('arena-list-btn').listeners.click({ preventDefault() {} });
    assert.equal(page.body.dataset.arena, 'list');
    page.el('arena-offer-btn').listeners.click();
  },
};
for (const [name, exit] of Object.entries(TOUR_EXITS)) {
  test(`${name} during a tour glide leaves no card state behind`, async () => {
    await built({ search: '?tour=1&debug=1' }, async page => {
      await midTourGlide(page);
      exit(page);
      await page.settle();
      await page.tick(1600);
      const s = page.state();
      assert.deepEqual([s.card, s.tour, page.el('arena-wrap').dataset.card, page.dofs.at(-1), page.el('arena-card').hidden],
        [null, -1, '', 0, true]);
      assert.deepEqual([s.view, s.glide], ['overview', false]);
    });
  });
}

test('Plain list and back from an open card returns to the whole arena', async () => {
  await built({}, async page => {
    page.chip('floor').listeners.click({ detail: 1 });
    await page.tick(1300);
    assert.equal(page.state().card, 'floor');
    page.el('arena-list-btn').listeners.click({ preventDefault() {} });
    page.el('arena-offer-btn').listeners.click();
    await page.settle();
    await page.tick(100);
    const s = page.state();
    assert.deepEqual([s.view, s.card, s.glide, s.away, page.el('arena-home-btn').hidden], ['overview', null, false, false, true]);
  });
});

// Tab to a spot's chip (it glides there), then Enter: its card opens with focus on Enter.
async function openByKeyboard(page, spot) {
  const b = page.chip(spot);
  b.focus();
  await page.tick(1300);
  b.listeners.click({ detail: 0 });
  await page.tick(1300);
  assert.deepEqual([page.state().card, page.doc.activeElement && page.doc.activeElement.id], [spot, 'arena-card-enter']);
  return b;
}

const KEY_CLOSES = { Escape: page => page.key('Escape'), 'the close button': page => page.el('arena-card-close').listeners.click({ detail: 0 }) };
for (const [name, close] of Object.entries(KEY_CLOSES)) {
  test(`a card opened from its chip by keyboard gives focus back to that chip when closed with ${name} by keyboard`, async () => {
    await built({}, async page => {
      const b = await openByKeyboard(page, 'floor');
      close(page);
      await page.settle();
      await page.tick(1300);
      assert.equal(page.doc.activeElement, b);
      assert.deepEqual([page.state().view, page.state().card, page.el('arena-wrap').dataset.card], ['overview', null, '']);
    });
  });
}

test('a card opened by mouse and closed by keyboard puts focus on the arena', async () => {
  await built({}, async page => {
    page.chip('floor').listeners.click({ detail: 1 });
    await page.tick(1300);
    assert.equal(page.state().card, 'floor');
    page.key('Escape', null);
    await page.settle();
    await page.tick(1300);
    assert.deepEqual([page.doc.activeElement.id, page.state().view], ['arena-wrap', 'overview']);
  });
});

test('Escape goes back to the whole arena only when focus is in the arena or on the page body', async () => {
  await built({}, async page => {
    page.chip('floor').listeners.click({ detail: 1 });
    await page.tick(1300);
    page.key('Escape', page.el('outside'));   // focus in the page's own content, e.g. a link below the arena
    await page.settle();
    await page.tick(1300);
    assert.equal(page.state().card, 'floor');
    page.key('Escape', page.body);
    await page.settle();
    await page.tick(1300);
    assert.deepEqual([page.state().card, page.state().view], [null, 'overview']);
  });
});

test('Escape from <main> itself (focused by the skip link or a click in it) goes back to the whole arena, like the body', async () => {
  await built({}, async page => {
    page.chip('floor').listeners.click({ detail: 1 });
    await page.tick(1300);
    assert.equal(page.state().card, 'floor');
    page.key('Escape', page.el('main'));
    await page.settle();
    await page.tick(1300);
    assert.deepEqual([page.state().card, page.state().view], [null, 'overview']);
  });
});

test('home.js and the arena share one fetch each of latest.json and projects.json', async () => {
  const latest = { teams: {}, games: [] };
  await withPage({ files: { ...ARENA_FILES, 'latest.json': latest }, search: '?debug=1', home: true }, async page => {
    await page.tick(200);
    assert.equal(page.body.dataset.arena, 'ready');
    const count = name => page.fetched.filter(f => f === name).length;
    assert.deepEqual([count('latest.json'), count('projects.json'), count('arena-data.json')], [1, 1, 1]);
  });
});

test('the lit house and the detailed crowd are left out where WebGL runs on the processor', async () => {
  for (const [gpu, show] of [['ANGLE (Apple, ANGLE Metal Renderer: Apple M1)', true], ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)))', false], ['llvmpipe (LLVM 15.0.7, 256 bits)', false], ['', true]]) {
    await built({ gpu }, page => assert.deepEqual([page.inits[0].show, page.inits[0].lightCrowd], [show, !show], gpu));
  }
});

test('the scoreboard leaves out games that tipped off more than 3 hours ago', async () => {
  // 11:30 PM ET on Saturday the 19th: the 7 PM game is over, so the board shows Sunday's game, not TONIGHT
  const latest = { teams: {}, games: [
    { game_id: '1', date: '2026-12-19', start: '2026-12-20T00:00:00Z', home: 'BOS', away: 'LAL', p_home: 0.6 },
    { game_id: '2', date: '2026-12-20', start: '2026-12-21T00:00:00Z', home: 'MIA', away: 'NYK', p_home: 0.7 },
  ] };
  await built({ files: { ...ARENA_FILES, 'latest.json': latest }, now: '2026-12-20T04:30:00Z' }, async page => {
    await page.tick(100);
    assert.ok(page.texts.includes('SUNDAY'), page.texts.join(' | '));
    assert.ok(!page.texts.includes('TONIGHT'));
    assert.ok(page.texts.includes('MIA 70%') && page.texts.some(t => t.startsWith('NYK at MIA')));
    assert.ok(!page.texts.some(t => t.includes('LAL at BOS')));
  });
});

test('a build that fails part-way still falls back to the list with one console.warn', async () => {
  const unhandled = [];
  const onUnhandled = e => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    await withPage({ files: ARENA_FILES, brokenControls: true }, async page => {
      await page.tick(100);
      assert.deepEqual([page.body.dataset.arena, page.logs.length, page.logs[0] && page.logs[0][0]], ['list', 1, 'warn']);
    });
    await new Promise(r => setImmediate(r));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.deepEqual(unhandled, []);
});

for (const [name, state] of [['Back', null], ['Forward', { huSpot: 'floor' }]]) {
  test(`${name} while the plain list is shown leaves the camera alone: the arena comes back whole`, async () => {
    await built({}, async page => {
      page.chip('floor').listeners.click({ detail: 1 });
      await page.tick(1300);
      page.el('arena-list-btn').listeners.click({ preventDefault() {} });
      page.popstate(state);
      await page.settle();
      page.el('arena-offer-btn').listeners.click();
      await page.settle();
      await page.tick(100);
      const s = page.state();
      assert.deepEqual([s.view, s.card, s.glide], ['overview', null, false]);
    });
  });
}

test('the scoreboard gives up to four games a tall row each, and more games one line each', async () => {
  const games = n => Array.from({ length: n }, (_, i) => ({ game_id: String(i), date: '2026-12-20', start: `2026-12-21T0${i}:00:00Z`, home: 'MIA', away: 'NYK', p_home: 0.6 + i / 100 }));
  for (const [n, tall] of [[4, true], [5, false]]) {
    await built({ files: { ...ARENA_FILES, 'latest.json': { teams: { 1: { abbr: 'MIA', color: '#98002e' } }, games: games(n) } }, now: '2026-12-20T15:00:00Z' }, async page => {
      await page.tick(100);
      assert.equal(page.texts.filter(t => /^MIA 6\d%$/.test(t)).length, tall ? n : 0);
      assert.equal(page.texts.filter(t => /^MIA 6\d% · NYK at MIA/.test(t)).length, tall ? 0 : n);
      assert.equal(page.logs.length, 0, JSON.stringify(page.logs));
    });
  }
});

test('a tip time that does not parse leaves the time off the scoreboard line', async () => {
  const latest = { teams: {}, games: [{ game_id: '2', date: '2026-12-20', start: 'TBD', home: 'MIA', away: 'NYK', p_home: 0.7 }] };
  await built({ files: { ...ARENA_FILES, 'latest.json': latest }, now: '2026-12-20T15:00:00Z' }, async page => {
    await page.tick(100);
    assert.ok(page.texts.includes('MIA 70%') && page.texts.includes('NYK at MIA'), page.texts.join(' | '));
    assert.ok(!page.texts.some(t => t.includes('Invalid')));
  });
});

test('a load error falls back to the list with exactly one console.warn', async () => {
  const r = await boot({});
  assert.equal(r.mode, 'list');
  assert.equal(r.offer, false);
  assert.equal(r.logs.length, 1);
  assert.equal(r.logs[0][0], 'warn');
});
