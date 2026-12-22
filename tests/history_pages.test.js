// The Elo history and Shot chart explorer pages, run against a small fake DOM built from their own HTML (no browser, no layout).
// Covered: what the first load asks for, the one-file-per-franchise data, picking franchises, the team and player index that
// loads on demand, and the text that used to run past its drawing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import vm from 'node:vm';

const DIR = slug => new URL(`../site/projects/${slug}/`, import.meta.url);
const text = (slug, file) => readFileSync(new URL(file, DIR(slug)), 'utf8');
const named = html => [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);

class N {
  constructor(tag, doc) { Object.assign(this, { tagName: tag.toUpperCase(), doc, childNodes: [], parentNode: null, attrs: {}, on: {}, style: {}, data: '', nodeType: tag === '#text' ? 3 : 1 }); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  get id() { return this.attrs.id || ''; }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get tBodies() { return this.children.filter(n => n.tagName === 'TBODY'); }
  get tHead() { return this.children.find(n => n.tagName === 'THEAD'); }
  get classList() {
    const get = () => new Set((this.attrs.class || '').split(/\s+/).filter(Boolean)), put = s => { this.attrs.class = [...s].join(' '); };
    return { contains: c => get().has(c), add: c => put(get().add(c)), remove: c => { const s = get(); s.delete(c); put(s); }, toggle: (c, f) => { const s = get(), want = f ?? !s.has(c); if (want) s.add(c); else s.delete(c); put(s); return want; } };
  }
  appendChild(c) {
    if (c.tagName === '#FRAG') { [...c.childNodes].forEach(x => this.appendChild(x)); return c; }
    c.parentNode?.removeChild(c); c.parentNode = this; this.childNodes.push(c);
    if (c.tagName === 'SCRIPT' && c.src) this.doc.asked.push(c);
    return c;
  }
  removeChild(c) { this.childNodes = this.childNodes.filter(x => x !== c); c.parentNode = null; return c; }
  get textContent() { return this.nodeType === 3 ? this.data : this.childNodes.map(c => c.textContent).join(''); }
  set textContent(v) { if (this.nodeType === 3) { this.data = String(v); return; } this.childNodes = []; if (v !== '') { const t = new N('#text', this.doc); t.data = String(v); this.appendChild(t); } }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  matches(sel) { return [...sel.matchAll(/^[a-z]+|#[\w-]+|\.[\w-]+|\[[\w-]+(?:="?[^"\]]*"?)?\]/g)].every(([s]) => s[0] === '#' ? this.id === s.slice(1) : s[0] === '.' ? this.classList.contains(s.slice(1)) : s[0] === '[' ? (([k, v]) => k in this.attrs && (v === undefined || this.attrs[k] === v.replace(/"/g, '')))(s.slice(1, -1).split('=')) : this.tagName === s.toUpperCase()); }
  querySelectorAll(sel) { const [last, ...up] = sel.trim().split(/\s+/).reverse(); return this.all().filter(n => { if (!n.matches(last)) return false; let p = n.parentNode, i = 0; while (p && i < up.length) { if (p.matches(up[i])) i++; p = p.parentNode; } return i === up.length; }); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  fire(type, more = {}) { (this.on[type] || []).forEach(f => f({ type, target: this, preventDefault() {}, ...more })); }
  focus() { this.doc.activeElement = this; }
  get value() { if (this.tagName !== 'SELECT') return this._v ?? this.attrs.value ?? ''; const o = this.querySelectorAll('option'); return this._v ?? (o.find(x => x.selected || 'selected' in x.attrs) || o[0])?.attrs.value ?? ''; }
  set value(v) { this._v = String(v); }
  get clientWidth() { return this.doc.width; }
  html() { if (this.nodeType === 3) return this.data; return `<${this.tagName} ${Object.keys(this.attrs).sort().map(k => `${k}=${this.attrs[k]}`).join(' ')}>${this.childNodes.map(c => c.html()).join('')}</>`; }
}

// The page's body as fake nodes, then its data files and inline scripts, in the order the HTML has them. asked holds the scripts added later;
// load(node) runs one of them and fail(node) refuses it.
function page(slug, { width = 332, before = () => {}, hash = '' } = {}) {
  const src = text(slug, 'index.html'), doc = { asked: [], width, activeElement: null, title: '' };
  Object.assign(doc, { createElement: t => new N(t, doc), createElementNS: (_, t) => new N(t, doc), createDocumentFragment: () => new N('#frag', doc), createTextNode: d => Object.assign(new N('#text', doc), { data: d }), addEventListener() {} });
  doc.documentElement = new N('html', doc); doc.head = new N('head', doc); doc.body = new N('body', doc);
  doc.getElementById = id => doc.body.all().find(n => n.id === id) || null;
  doc.querySelectorAll = s => doc.body.querySelectorAll(s); doc.querySelector = s => doc.body.querySelector(s);
  const body = src.slice(src.search(/<body\b[^>]*>/), src.indexOf('</body>')).replace(/<script\b[\s\S]*?<\/script>|<!--[\s\S]*?-->/g, '');
  const stack = [doc.body], VOID = /^(INPUT|META|BR|IMG|LINK)$/, decode = s => s.replace(/&hellip;/g, '…').replace(/&#9733;/g, '★').replace(/&amp;/g, '&');
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|[^">])*)>|([^<]+)/g)) {
    const top = stack.at(-1);
    if (m[4] !== undefined) { if (m[4].trim()) top.childNodes.push(Object.assign(doc.createTextNode(decode(m[4])), { parentNode: top })); continue; }
    if (m[2] === 'body') continue;
    if (m[1]) { stack.pop(); continue; }
    const n = new N(m[2], doc);
    for (const a of m[3].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) n.attrs[a[1]] = a[2] ?? '';
    n.checked = 'checked' in n.attrs; n.disabled = false; n.hidden = false; n.open = 'open' in n.attrs;
    top.appendChild(n); if (!VOID.test(n.tagName)) stack.push(n);
  }
  const w = { document: doc, console: { log() {}, error() {} }, location: { hash, search: '' }, history: { replaceState() {} }, setTimeout, clearTimeout, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '#808080' }) };
  w.window = w; vm.createContext(w);
  const run = f => vm.runInContext(text(slug, f), w, { filename: f });
  before(doc);
  for (const m of src.matchAll(/<script(?: src="([^"]+)"| id="[^"]*")?>([\s\S]*?)<\/script>/g)) if (m[1]) run(m[1]); else if (!m[2].includes('hu-theme')) vm.runInContext(m[2], w);
  const $ = id => doc.getElementById(id);
  return { doc, w, $, load: n => { run(n.src); n.onload(); }, fail: n => n.onerror(), settle: () => new Promise(r => setImmediate(r)) };
}

const elo = () => { const w = {}; w.window = w; vm.createContext(w); for (const f of named(text('elo', 'index.html'))) vm.runInContext(text('elo', f), w); return JSON.parse(vm.runInContext('JSON.stringify({ M: HIST_META, F: HIST_FRAN, L: HIST_LINES, T: HIST_TABLES })', w)); };
const drawn = p => p.doc.querySelectorAll('#lineChart path[data-fran]').map(n => n.attrs['data-fran']);
const pick = (p, id, on = true) => { const c = p.$('fr-' + id); c.checked = on; c.fire('change'); };

test('elo: the first load is under 300 kB gzipped and carries only the franchises drawn at the start', () => {
  const html = text('elo', 'index.html'), size = [html, ...named(html).map(f => text('elo', f))].reduce((a, s) => a + gzipSync(s).length, 0);
  assert.ok(size < 300_000, `${size} bytes`);
  const { M, L } = elo();
  assert.deepEqual(Object.keys(L), M.defaults);
});

test('elo: every other franchise has its own file, and together they hold every rated game', () => {
  const { M, F, L } = elo(), files = readdirSync(new URL('data/', DIR('elo'))).filter(f => f.startsWith('lines_'));
  assert.deepEqual(files.sort(), F.filter(f => !L[f.id]).map(f => `lines_${f.id}.js`).sort());
  const w = vm.createContext({}); vm.runInContext('var window = this, HIST_LINES = {};', w); for (const f of files) vm.runInContext(text('elo', 'data/' + f), w);
  const all = { ...L, ...JSON.parse(vm.runInContext('JSON.stringify(HIST_LINES)', w)) }, sum = a => a.reduce((x, y) => x + y, 0);
  assert.equal(sum(F.map(f => all[f.id].d.length)), M.nPoints);
  assert.equal(M.nPoints, 2 * M.nGames);
  assert.equal(Math.max(...F.map(f => sum(all[f.id].d))), (Date.parse(M.lastGame) - Date.parse(M.epoch)) / 864e5);
  for (const f of F) {   // the code runs by day say the same as the code runs by game
    let day = 0; const days = all[f.id].d.map(x => (day += x));
    assert.deepEqual(f.runs, all[f.id].c.map(([i, code]) => [days[i], code]), f.id);
  }
});

test('elo: the chart comes before the picker, and the HTML already holds the chips and legend the script draws', () => {
  const html = text('elo', 'index.html'), { F } = elo();
  assert.ok(html.indexOf('id="lineChart"') < html.indexOf('id="franSearch"') && html.indexOf('id="franSearch"') < html.indexOf('class="chip'));
  assert.equal((html.match(/<input type="checkbox"/g) || []).length, F.length);
  let first; const p = page('elo', { before: doc => { first = ['legend', 'chip-Celtics', 'chip-Suns', 'pickCount', 'pickNote'].map(id => doc.getElementById(id).html()); } });
  assert.deepEqual(['legend', 'chip-Celtics', 'chip-Suns', 'pickCount', 'pickNote'].map(id => p.$(id).html()), first);
  assert.equal(p.$('render-status').attrs['data-ok'], '1');
  assert.match(html, /#lineChart \{ height: 420px; \}/);
});

test('elo: picking a franchise loads its file once, then draws it in a free colour; a failed file can be picked again', () => {
  const p = page('elo'), start = drawn(p);
  assert.equal(start.length, 4); assert.equal(p.doc.asked.length, 0);
  pick(p, 'Suns');
  assert.deepEqual(p.doc.asked.map(s => s.src), ['data/lines_Suns.js']);
  assert.deepEqual(drawn(p), start); assert.equal(p.$('pickNote').textContent, 'Loading PHO Suns…');
  p.load(p.doc.asked[0]);
  assert.deepEqual(drawn(p), [...start, 'Suns']); assert.equal(p.$('chip-Suns').attrs['data-slot'], '4');
  pick(p, 'Suns', false); pick(p, 'Suns');
  assert.equal(p.doc.asked.length, 1); assert.deepEqual(drawn(p), [...start, 'Suns']);
  pick(p, 'Heat'); p.fail(p.doc.asked[1]);
  assert.match(p.$('pickNote').textContent, /^MIA Heat did not load/); assert.equal(p.$('fr-Heat').checked, false);
  pick(p, 'Heat'); assert.equal(p.doc.asked.length, 3); p.load(p.doc.asked[2]); assert.ok(drawn(p).includes('Heat'));
  pick(p, 'Jazz'); pick(p, 'Jazz', false); p.load(p.doc.asked[3]); assert.ok(!drawn(p).includes('Jazz'), 'taken off before its file came');
});

test('elo: the search takes a code from any era, opens the older franchises only while it needs them, and Enter picks', () => {
  const p = page('elo'), s = p.$('franSearch'), type = v => { s.value = v; s.fire('input'); };
  type('sea'); assert.equal(p.$('pickNote').textContent, 'Enter picks OKC Thunder.'); assert.equal(p.$('chip-Suns').style.display, 'none'); assert.equal(p.$('oldFran').open, false);
  type('colonels'); assert.equal(p.$('oldFran').open, true);
  s.fire('keydown', { key: 'Enter' });
  assert.equal(p.doc.asked[0].src, 'data/lines_Colonels.js'); assert.equal(s.value, ''); assert.equal(p.$('oldFran').open, false); assert.equal(p.$('chip-Suns').style.display, '');
  type('zzz'); assert.equal(p.$('pickNote').textContent, 'No franchise matches.'); s.fire('keydown', { key: 'Enter' }); assert.equal(p.doc.asked.length, 1);
});

test('elo: a legend button takes its franchise off, and eight is the most', () => {
  const p = page('elo'), first = p.$('legend').children[0];
  first.fire('click'); assert.ok(!drawn(p).includes('Celtics')); assert.equal(p.doc.activeElement, p.$('legend').children[0]);
  ['Suns', 'Heat', 'Jazz', 'Nets', 'Kings'].forEach(id => pick(p, id)); p.doc.asked.forEach(n => p.load(n));
  assert.equal(drawn(p).length, 8); assert.equal(p.$('fr-Bucks').disabled, true); assert.match(p.$('pickNote').textContent, /^Eight franchises/);
});

test('shots: the league view draws without the player index, which loads when a team or player view needs it', async () => {
  assert.ok(!named(text('shots', 'index.html')).includes('data/index.js'));
  const p = page('shots'); await p.settle();
  assert.ok(p.doc.querySelectorAll('#court path.hx').length > 300); assert.equal(p.doc.asked.length, 0); assert.ok(!p.$('wrap').classList.contains('loading'));
  const player = p.doc.querySelector('#view input[value="player"]'); player.checked = true; player.fire('change'); await p.settle();
  assert.deepEqual(p.doc.asked.map(s => s.src), ['data/index.js']);
  p.load(p.doc.asked[0]); await p.settle(); await p.settle();
  assert.match(p.doc.asked[1].src, /^data\/s\d{4}_rs\.js$/); p.load(p.doc.asked[1]); await p.settle(); await p.settle();
  assert.match(p.$('title').textContent, / regular season$/); assert.ok(p.doc.querySelectorAll('#list tr').length > 1);
});

test('shots: a link to a player shows the player box before the index has come, then opens that player', async () => {
  const p = page('shots', { hash: '#v=player&s=2016&po=0&p=201939' });
  assert.ok(!p.$('player-ctl').classList.contains('hidden') && p.$('team-ctl').classList.contains('hidden'));
  p.load(p.doc.asked[0]); await p.settle(); await p.settle(); p.load(p.doc.asked[1]); await p.settle(); await p.settle();
  assert.equal(p.$('title').textContent, 'Stephen Curry, 2015-16 regular season');
});

test('shots: a failed index falls back to the league view and can be tried again', async () => {
  const p = page('shots'); await p.settle();
  const go = v => { const i = p.doc.querySelector(`#view input[value="${v}"]`); i.checked = true; i.fire('change'); };
  go('team'); p.fail(p.doc.asked[0]); for (let i = 0; i < 6; i++) await p.settle();
  assert.match(p.$('info').textContent, /did not load/); assert.match(p.$('title').textContent, /^League/);
  go('team'); assert.equal(p.doc.asked.length, 2);
});

test('shots: the legend and the season axis fit their drawings', async () => {
  for (const width of [326, 358, 532]) {
    const p = page('shots', { width }); await p.settle();
    const size = p.$('legend').querySelectorAll('svg')[0], more = size.querySelector('text');
    assert.ok(+more.attrs.x + more.textContent.length * 6 <= +size.attrs.width, 'more shots');
    const last = p.doc.querySelectorAll('#spark text').find(t => t.textContent === '2026-27');
    assert.equal(p.$('spark').attrs.viewBox, `0 0 ${width} 190`); assert.equal(last.attrs['text-anchor'], 'end'); assert.ok(+last.attrs.x < width);
  }
});
