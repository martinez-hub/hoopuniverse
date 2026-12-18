// arena-home.js startup, run against a tiny fake DOM (no browser, no WebGL): which mode the page lands in, whether
// the "Show the arena anyway" offer shows, and that the list paths print nothing while a failed load warns once.
import { test } from 'node:test';
import assert from 'node:assert/strict';

function fakePage({ search = '', webgl = true, reducedMotion = false } = {}) {
  const els = new Map();
  const el = id => {
    if (!els.has(id)) {
      els.set(id, { id, hidden: true, textContent: '', style: { setProperty() {} }, listeners: {},
        addEventListener(type, fn) { this.listeners[type] = fn; }, scrollIntoView() {}, focus() {}, appendChild() {} });
    }
    return els.get(id);
  };
  const logs = [];
  const g = globalThis;
  const saved = {};
  const set = (k, v) => { saved[k] = Object.getOwnPropertyDescriptor(g, k); Object.defineProperty(g, k, { value: v, configurable: true, writable: true }); };
  set('document', {
    readyState: 'complete', hidden: false, body: { dataset: {} }, head: { appendChild() {} },
    getElementById: el, querySelector: sel => (sel === '.nav' ? { offsetHeight: 60 } : el(sel)),
    createElement: tag => (tag === 'canvas'
      ? { getContext: () => (webgl ? { getExtension: () => ({ loseContext() {} }) } : null) }
      : { style: {} }),
    addEventListener() {},
  });
  set('location', { search });
  set('matchMedia', q => ({ matches: q.includes('reduce') && reducedMotion }));
  set('addEventListener', () => {});
  set('innerWidth', 1280);
  set('devicePixelRatio', 2);
  set('fetch', async () => { throw new Error('offline in this test'); });
  set('console', { ...console, warn: (...a) => logs.push(['warn', ...a]), error: (...a) => logs.push(['error', ...a]), log: (...a) => logs.push(['log', ...a]) });
  const restore = () => { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; } };
  return { el, logs, body: g.document.body, restore };
}

let n = 0;
async function boot(opts) {
  const page = fakePage(opts);
  try {
    await import(`../site/assets/arena/arena-home.js?case=${++n}`);
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));   // let a failed load settle
    return { mode: page.body.dataset.arena, offer: !page.el('arena-offer').hidden, label: page.el('arena-offer-btn').textContent, logs: page.logs };
  } finally {
    page.restore();
  }
}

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

test('a load error falls back to the list with exactly one console.warn', async () => {
  const r = await boot({});
  assert.equal(r.mode, 'list');
  assert.equal(r.offer, false);
  assert.equal(r.logs.length, 1);
  assert.equal(r.logs[0][0], 'warn');
});
