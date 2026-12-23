// The draft and WNBA project pages (no browser): the answer comes first in plain words, the draft data and names are
// what they should be, chart text is at least 11 px as shown on a phone, and every wide table says that it scrolls.
// The draft page's script runs here against a small stand-in for the browser's page objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = slug => readFileSync(new URL(`../site/projects/${slug}/index.html`, import.meta.url), 'utf8');
const draft = read('draft'), wnba = read('wnba');
const script = html => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
const styles = html => [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
const words = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&minus;/g, '−')
  .replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const literal = name => draft.match(new RegExp(`^const ${name} = (.*);$`, 'm'))?.[1] ?? 'null';
const ROWS = JSON.parse(literal('ROWS')), NAMES = JSON.parse(literal('NAMES')) || {};

class Node_ {
  constructor(tag, sizes) { Object.assign(this, { tag, sizes, children: [], attrs: {}, style: {}, handlers: {}, className: '', scrollLeft: 0, scrollTop: 0, own: '' }); }
  get size() { return this.sizes[this.className] || this.sizes['*']; }
  get clientWidth() { return this.size.w; } get scrollWidth() { return this.size.sw ?? this.size.w; }
  get clientHeight() { return this.size.h ?? 500; } get scrollHeight() { return this.size.sh ?? this.clientHeight; }
  get offsetWidth() { return 170; }
  get firstChild() { return this.children[0] || null; }
  get classList() {
    const set = new Set(this.className.split(' ').filter(Boolean));
    return { toggle: (c, on) => { if (on) set.add(c); else set.delete(c); this.className = [...set].join(' '); } };
  }
  put(c) { c.parent = this; return c; }
  appendChild(c) { this.children.push(this.put(c)); return c; }
  insertBefore(c, at) { this.children.splice(at ? this.children.indexOf(at) : this.children.length, 0, this.put(c)); return c; }
  replaceChildren(...c) { this.children = c.map(x => this.put(x)); }
  remove() { this.parent.children = this.parent.children.filter(x => x !== this); }
  setAttribute(k, v) { assert.ok(!/NaN|undefined/.test(String(v)), `${this.tag} ${k}=${v}`); this.attrs[k] = String(v); }
  addEventListener(name, f) { (this.handlers[name] ||= []).push(f); }
  fire(name, event = {}) { for (const f of this.handlers[name] || []) f({ preventDefault() {}, ...event }); }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth }; }
  get textContent() { return this.own + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { assert.ok(!/NaN|undefined/.test(String(v)), String(v)); this.children = []; this.own = String(v); }
  createTHead() { return this.appendChild(new Node_('thead', this.sizes)); }
  createTBody() { return this.appendChild(new Node_('tbody', this.sizes)); }
  insertRow() { return this.appendChild(new Node_('tr', this.sizes)); }
  insertCell() { return this.appendChild(new Node_('td', this.sizes)); }
  all(tag) { return this.children.flatMap(c => [...(c.tag === tag ? [c] : []), ...c.all(tag)]); }
  querySelector(tag) { return this.all(tag)[0] || null; }
}

// Runs the draft page's script with every box `width` px wide; `scroll` is the size of the scrolling table boxes.
function runDraft(width, scroll = { w: width, sw: width }, code = script(draft)) {
  const sizes = { '*': { w: width }, scroll }, byId = {}, observers = [];
  const make = tag => new Node_(tag, sizes);
  const document = {
    getElementById: id => (byId[id] ||= make(id)), createElement: make, createElementNS: (_, tag) => make(tag),
    createTextNode: s => { const n = make('#text'); n.textContent = s; return n; },
  };
  vm.runInNewContext(code, { document, ResizeObserver: class { constructor(f) { this.f = f; } observe() { observers.push(this.f); } } });
  return { byId, resize: w => { sizes['*'].w = w; observers.forEach(f => f()); } };
}

test('each page gives the question, the answer and how sure it is before any chart or statistics', () => {
  const jargon = /log loss|\bElo\b|\bB[01]\b|\bCI\b|MIN5|interval|Brier|bootstrap|calibration|pre-registered|validation|baseline/i;
  const cases = [[draft, 'No measurable gain', /A tiny gain is still possible/], [wnba, 'Better than our simplest guess', /that is all we have compared it with\. It is too kind to home teams/]];
  for (const [html, verdict, sure] of cases) {
    const start = html.indexOf('<h1>'), end = html.indexOf('</section>');
    assert.ok(start > 0 && end > start);
    const first = html.slice(start, end), text = words(first);
    assert.match(first, /<p class="question">[^<]*\?<\/p>\s*<section class="answer"/);
    assert.ok(first.includes(`<h2>${verdict}</h2>`), verdict);
    assert.match(text, /How sure are we\?/);
    assert.match(text, sure);
    assert.doesNotMatch(text, jargon);
    assert.ok(text.split(' ').length < 170, 'short enough for one phone screen');
    assert.doesNotMatch(first, /<svg|<table|class="chart"/);
  }
  assert.match(words(wnba.slice(wnba.indexOf('<h1>'))), /^WNBA game predictor \(experimental\)/);
  assert.match(words(draft), /Teams give minutes to high picks, so the pick "predicting" minutes is partly the pick itself/);
});

test('the draft picks, measurements, minutes and test result are the published ones', () => {
  const sha = name => createHash('sha256').update(literal(name)).digest('hex').slice(0, 16);
  assert.deepEqual({ VC: sha('VC'), ROWS: sha('ROWS'), TEST: sha('TEST') }, { VC: 'b91705fa2d4a2981', ROWS: 'c2207fc7ec82bc1f', TEST: 'c90f77cb7e0b4f30' });
});

test('every draft player is named by NBA id, and the page says where the names come from', () => {
  const ids = Object.values(ROWS).flat().map(r => String(r[2]));
  assert.equal(new Set(ids).size, 1191);
  for (const [id, name] of Object.entries(NAMES)) { assert.ok(ids.includes(id), id); assert.match(name, /^\p{Lu}[\p{L}.'’ -]+$/u); if (name !== 'Bol Bol') assert.doesNotMatch(name, /^(\S+) \1$|\b[A-Z]{2}[a-z]{2}/); }
  const pick = (year, n) => NAMES[ROWS[year].find(r => r[0] === n)[2]];
  assert.deepEqual([pick(2003, 1), pick(2009, 7), pick(2013, 15), pick(2020, 1)],
    ['LeBron James', 'Stephen Curry', 'Giannis Antetokounmpo', 'Anthony Edwards']);
  assert.deepEqual([pick(2009, 34), pick(2011, 54)], ['Sergio Llull', 'Milan Macvan']);   // only the draft data names these
  assert.deepEqual(ids.filter(id => !NAMES[id]), []);
  assert.match(words(draft), /107 of the 1,191 players have no name in the career data, so their names come from the NBA draft data\./);
  assert.match(words(draft), /Player names: eoinamoore \(CC0\), or the NBA draft data where that has none\./);
  const about = words(readFileSync(new URL('../site/about/index.html', import.meta.url), 'utf8'));
  assert.match(about, /Player names come from the Kaggle dataset, or from the NBA draft data where it has none\./);
});

test('a draft player with no name is shown by NBA id', () => {
  const code = script(draft).replace('"1630162":"Anthony Edwards",', '');
  assert.notEqual(code, script(draft));
  const row = runDraft(358, undefined, code).byId.classtable.all('tr')[1].children;
  assert.deepEqual([row[1].textContent, row[1].className], ['No name (id 1630162)', 'noname']);
});

test('the draft table shows pick, name and minutes first, then every measurement, for each class', () => {
  const { byId } = runDraft(358), sel = byId.cls;
  for (const year of Object.keys(ROWS)) {
    sel.value = year; sel.fire('change');
    const [head, ...rows] = byId.classtable.all('tr').map(tr => tr.children.map(c => c.textContent));
    assert.deepEqual(head.slice(0, 3), ['Pick', 'Player', 'Minutes (MIN5)']);
    assert.equal(head.length, 17);
    assert.equal(rows.length, ROWS[year].length);
    rows.forEach((cells, i) => {
      const r = ROWS[year][i];
      assert.equal(cells[0], String(r[0]));
      assert.equal(cells[1], NAMES[r[2]] || `No name (id ${r[2]})`);
      assert.deepEqual(cells.slice(5, 15), r.slice(3, 13).map(v => v === null ? '–' : v.toFixed(2)));
      assert.equal(cells[16], String(r[2]));
    });
  }
});

test('draft charts are drawn one unit to the pixel at every width, with text of 11 px or more inside the chart', () => {
  const css = styles(draft);
  const sizes = [...css.matchAll(/^svg [^{]*\{[^}]*font-size: ([\d.]+)px/gm)].map(m => +m[1]);
  assert.ok(sizes.length >= 1 && Math.min(...sizes) >= 11, String(sizes));
  assert.doesNotMatch(css.match(/^svg \{[^}]*\}/m)[0], /width/);
  const check = (byId, w) => {
    for (const id of ['vc', 'ci1', 'ci2']) {
      const svgs = byId[id].all('svg');
      assert.equal(svgs.length, 1, `${id} at ${w}`);
      assert.equal(svgs[0].attrs.width, String(w));
      assert.equal(svgs[0].attrs.viewBox, `0 0 ${w} ${svgs[0].attrs.height}`);
      for (const t of svgs[0].all('text')) {
        const wide = t.textContent.length * 6.4, x = +t.attrs.x;
        const left = { end: x - wide, middle: x - wide / 2 }[t.attrs['text-anchor']] ?? x;
        assert.ok(left > -8 && left + wide < w + 8, `${id} at ${w}: ${t.textContent}`);
      }
    }
  };
  for (const w of [328, 358, 948]) check(runDraft(w).byId, w);
  const page = runDraft(948); page.resize(328); check(page.byId, 328);
});

test('a touch on the draft chart reads that pick and the reading stays after the finger lifts', () => {
  const { byId } = runDraft(358), hit = byId.vc.all('rect')[0], tip = byId.vctip;
  hit.fire('pointerdown', { clientX: 50 });
  assert.equal(tip.style.opacity, 1);
  assert.equal(tip.textContent, '10,671 min (median)Pick 1, n = 2080% band: 3,050 to 14,209Rotation players: 90%0 minutes: 0%');
  hit.fire('pointerleave', { pointerType: 'touch' });
  assert.equal(tip.style.opacity, 1);
  hit.fire('keydown', { key: 'ArrowRight' });
  assert.match(tip.textContent, /Pick 2,/);
  hit.fire('pointerleave', { pointerType: 'mouse' });
  assert.equal(tip.style.opacity, 0);
});

test('a draft table that does not fit says which way it scrolls; one that fits says nothing', () => {
  const hint = page => page.byId.classtable.all('p')[0], frame = page => page.byId.classtable.all('div')[0];
  const cut = runDraft(358, { w: 358, sw: 1400, h: 560, sh: 1900 });
  assert.equal(hint(cut).hidden, false);
  assert.equal(hint(cut).textContent, 'Scroll → for all 17 columns, ↓ for all 60 picks');
  assert.equal(frame(cut).className, 'frame more-x more-y');
  assert.deepEqual([frame(cut).children[0].tabIndex, frame(cut).children[0].attrs.role], [0, 'region']);
  const fits = runDraft(358);
  assert.equal(hint(fits).hidden, true);
  assert.equal(frame(fits).className, 'frame');
});

test('WNBA chart text is 11 px or more on a 360 px phone and on a wide screen', () => {
  const css = styles(wnba), units = +wnba.match(/<svg viewBox="0 0 (\d+) /)[1];
  const rules = [...css.matchAll(/(@media \(min-width:(\d+)px\)\{)?\.tick,\.axl\{[^}]*font-size:([\d.]+)px/g)].map(m => ({ from: +(m[2] || 0), size: +m[3] }));
  assert.deepEqual(rules.map(r => r.from), [0, 480]);
  const card = 2 * (16 + 14 + 1);   // the page gutter, the card's padding and its border, on both sides
  for (const r of rules) assert.ok(r.size * (Math.max(360, r.from) - card) / units >= 11, JSON.stringify(r));
  for (const m of wnba.matchAll(/<text class="([^"]*)"/g)) assert.ok(['tick', 'axl'].includes(m[1]), m[1]);
});

test('every WNBA table sits in a box that says it scrolls', () => {
  const tables = wnba.split('<table').length - 1;
  const boxes = [...wnba.matchAll(/<p class="hint">Scroll → for all (\d+) columns<\/p><div class="frame"><div class="scroll" role="region" aria-label="[^"]+" tabindex="0"><table[^>]*><thead><tr>(.*?)<\/tr>/g)];
  assert.equal(boxes.length, tables);
  assert.ok(tables >= 10);
  for (const [, n, head] of boxes) assert.equal(head.split('<th ').length - 1, +n);
  assert.match(script(wnba), /h\.hidden=extra<=1;/);
});

test('the WNBA page gives no prediction or score for 2024-2026 and uses no internal labels', () => {
  const rows = [...wnba.matchAll(/<tr>(.*?)<\/tr>/g)].map(m => words(m[1].replace(/<\/t[hd]>/g, ' | ')));
  const late = rows.filter(r => /^202[456] /.test(r));
  assert.equal(late.length, 9);   // games, sources and rosters: three seasons each
  for (const r of late) assert.doesNotMatch(r, /\d\.\d/, r);
  assert.equal(late.filter(r => r.split('not computed (set aside)').length === 3).length, 3);
  const scored = [...wnba.matchAll(/aria-label="([^"]+)" tabindex="0"><table[^>]*>(.*?)<\/table>/g)].filter(m => /\[-?0\.\d+, -?0\.\d+\]/.test(m[2]));
  assert.deepEqual(scored.map(m => m[1]), ['Scores, 2021-2023 regular season', 'Scores, 2021-2023 with playoffs added', 'Scores by season, 2021-2023']);
  assert.deepEqual([...new Set([...scored[2][2].matchAll(/<th scope=row>(\d+)</g)].map(m => m[1]))], ['2021', '2022', '2023']);
  assert.match(words(wnba), /2024-2026 seasons are set aside, so we show no predictions or scores/);
  assert.doesNotMatch(words(wnba), /\bB[01]\b|holdout|\bphase\b/i);
});
