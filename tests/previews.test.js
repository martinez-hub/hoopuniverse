import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UNAVAILABLE, SIMULATED, TEAM_COLORS, inkOn, groupPreviews, previewsHTML, loadPreviews } from '../site/assets/previews.js';
import { fmtTip, fmtDay } from '../site/assets/lib.js';

const G = (date, id, tip, extra = {}) => ({
  date, id, away: 'LAC', home: 'MIA', away_name: 'Clippers', home_name: 'Heat', tip_utc: tip,
  asset: `${date}_${id}.tar.gz`, sha256: 'a'.repeat(64), bytes: 10, ...extra,
});
const manifest = {
  schema: 1, generated: '2026-12-19T03:00:00Z',
  games: [
    G('2026-12-17', '401910130', '2026-12-18T00:00:00Z'),
    G('2026-12-18', '401910134', '2026-12-19T01:00:00Z'),
    G('2026-12-18', '401910133', '2026-12-19T00:00:00Z', { away: 'OKC', home: 'CHA', away_name: 'Thunder', home_name: 'Hornets' }),
    G('2026-12-18', '401910140', '2026-12-19T01:00:00Z'),
  ],
};

test('fmtTip gives the US Eastern tip time; fmtDay the weekday and date', () => {
  assert.equal(fmtTip('2026-12-19T00:00:00Z'), '7:00 PM ET');
  assert.equal(fmtTip('2026-12-19T01:30:00Z'), '8:30 PM ET');
  assert.equal(fmtDay('2026-12-18'), 'Friday, December 18');
});

test('groupPreviews: newest date first, games by tip then id, each linking to its 3D page', () => {
  const groups = groupPreviews(manifest);
  assert.deepEqual(groups.map(g => g.date), ['2026-12-18', '2026-12-17']);
  assert.deepEqual(groups[0].games.map(g => g.id), ['401910133', '401910134', '401910140']);
  assert.deepEqual(groups[0].games[0], {
    id: '401910133', title: 'Thunder at Hornets', away: 'OKC', home: 'CHA', tip: '7:00 PM ET',
    href: '2026-12-18/401910133/?style=3d',
  });
  assert.equal(groups[0].label, 'Friday, December 18');
});

test('groupPreviews skips malformed entries and survives anything', () => {
  for (const bad of [null, undefined, 42, 'x', {}, { games: 'x' }, { schema: 2, games: manifest.games }, []]) {
    assert.deepEqual(groupPreviews(bad), [], JSON.stringify(bad));
  }
  const odd = { schema: 1, games: [
    G('2026-12-18', '../x', '2026-12-19T00:00:00Z'), G('2026/12/18', '1', '2026-12-19T00:00:00Z'),
    G('2026-12-18', '2', 'tonight'), G('2026-12-18', '3', '2026-12-19T00:00:00Z', { away: '<b>' }),
    G('2026-12-18', '4', '2026-12-19T00:00:00Z', { home_name: '' }), null, 'x',
    G('2026-12-18', '5', '2026-12-19T00:00:00Z'),
  ] };
  assert.deepEqual(groupPreviews(odd).flatMap(g => g.games.map(x => x.id)), ['5']);
});

test('previewsHTML: cards with no outcome, probability or predictions link; names escaped', () => {
  const m = { schema: 1, games: [G('2026-12-18', '7', '2026-12-19T00:00:00Z', {
    home_name: 'Heat & <i>Co</i>', p_home: 0.81, final: [120, 114], winner: 'MIA', result: 'W', home_score: 120 })] };
  const html = previewsHTML(groupPreviews(m));
  assert.match(html, /LAC<\/b><b[^>]*>MIA<\/b>/);
  assert.match(html, /Clippers at Heat/);
  assert.match(html, /Simulated, not real/);
  assert.match(html, /href="2026-12-18\/7\/\?style=3d"/);
  assert.match(html, /Heat &amp; &lt;i&gt;Co&lt;\/i&gt;/);
  for (const bad of ['81', '120', '114', 'winner', 'MIA wins', 'predictions', '%']) assert.ok(!html.includes(bad), bad);
  assert.equal((html.match(/class="card pv-card"/g) || []).length, 1);
});

test('previewsHTML with nothing to show says unavailable', () => {
  assert.equal(UNAVAILABLE, 'Game Previews are unavailable for now.');
  assert.match(previewsHTML([]), /Game Previews are unavailable for now\./);
});

const quiet = async fn => {
  const saved = { ...console };
  const calls = [];
  for (const k of ['log', 'warn', 'error', 'info', 'debug']) console[k] = (...a) => calls.push([k, ...a]);
  try { return [await fn(), calls]; } finally { Object.assign(console, saved); }
};

const ok = body => async () => ({ ok: true, status: 200, json: async () => body });

test('loadPreviews never throws and logs nothing when there is no manifest or it has no games', async () => {
  const cases = [
    async () => ({ ok: false, status: 404, json: async () => ({}) }),
    async () => { throw new TypeError('network down'); },
    async () => ({ ok: true, status: 200, json: async () => { throw new TypeError('connection lost while reading'); } }),
    ok({ schema: 1, games: [] }),
  ];
  for (const f of cases) {
    const [html, calls] = await quiet(() => loadPreviews(f));
    assert.match(html, /unavailable for now/);
    assert.deepEqual(calls, []);
  }
});

test('loadPreviews warns once when a manifest loads but is rejected, and still shows the unavailable state', async () => {
  const cases = [
    ok({ schema: 2, games: [] }),
    ok({ schema: 2, games: manifest.games }),
    ok(null),
    ok({ schema: 1, games: 'x' }),
    ok({ schema: 1, games: [G('2026-12-18', '1', '2026-12-19T00:00:00.000Z'), G('2026-12-18', '../2', '2026-12-19T00:00:00Z')] }),
    async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token < in JSON'); } }),
  ];
  for (const f of cases) {
    const [html, calls] = await quiet(() => loadPreviews(f));
    assert.match(html, /unavailable for now/);
    assert.equal(calls.length, 1, JSON.stringify(calls));
    assert.equal(calls[0][0], 'warn');
    assert.match(String(calls[0][1]), /^previews: manifest rejected/);
  }
});

test('groupPreviews reports how many games it kept, of how many, and why it rejected the manifest', () => {
  const bad = G('2026-12-18', '../x', '2026-12-19T00:00:00Z');
  const rejected = { kept: 0, total: 0, reason: 'not a schema 1 manifest' };
  const cases = [
    [manifest, { kept: 4, total: 4, reason: '' }],
    [{ schema: 1, games: [] }, { kept: 0, total: 0, reason: '' }],
    [{ schema: 1, games: [bad, manifest.games[0]] }, { kept: 1, total: 2, reason: '' }],
    [{ schema: 1, games: [bad, bad] }, { kept: 0, total: 2, reason: '0 of 2 games kept' }],
    [{ schema: 2, games: manifest.games }, rejected],
    [{ schema: 1, games: 'x' }, rejected],
    [null, rejected],
  ];
  for (const [m, want] of cases) {
    const report = {};
    const groups = groupPreviews(m, report);
    assert.deepEqual(report, want, JSON.stringify(m));
    assert.equal(groups.reduce((n, d) => n + d.games.length, 0), want.kept);
  }
});

test('loadPreviews logs an error, and shows the unavailable state, when showing a fetched manifest throws', async () => {
  for (const E of [TypeError, SyntaxError]) {
    const game = { ...manifest.games[0] };
    Object.defineProperty(game, 'date', { get() { throw new E('a bug while reading the game'); }, enumerable: true });
    const [html, calls] = await quiet(() => loadPreviews(ok({ schema: 1, games: [game] })));
    assert.match(html, /unavailable for now/);
    assert.equal(calls.length, 1, JSON.stringify(calls));
    assert.equal(calls[0][0], 'error', E.name);
    assert.match(String(calls[0][1]), /^previews: /);
  }
});

test('loadPreviews stays quiet when some games are left out but others show', async () => {
  const [html, calls] = await quiet(() => loadPreviews(ok({ schema: 1, games: [G('2026-12-18', '../x', '2026-12-19T00:00:00Z'), manifest.games[0]] })));
  assert.equal((html.match(/class="card pv-card"/g) || []).length, 1);
  assert.deepEqual(calls, []);
});

test('loadPreviews fetches manifest.json without the cache and renders it', async () => {
  let asked;
  const html = await loadPreviews(async (url, opts) => { asked = [url, opts]; return { ok: true, status: 200, json: async () => manifest }; });
  assert.deepEqual(asked, ['manifest.json', { cache: 'no-cache' }]);
  assert.equal((html.match(/class="card pv-card"/g) || []).length, 4);
  assert.ok(html.indexOf('Friday, December 18') < html.indexOf('Thursday, December 17'));
});

test('today\'s games come first, then later days, then past days from the newest', () => {
  const m = { schema: 1, games: ['17', '18', '19', '20', '21'].map((d, i) => G(`2026-12-${d}`, String(i + 1), `2026-12-${d}T23:00:00Z`)) };
  const days = today => groupPreviews(m, {}, today).map(g => `${g.date.slice(8)} ${g.when}`.trim());
  assert.deepEqual(days('2026-12-19'), ['19 Today', '20 Tomorrow', '21', '18 Yesterday', '17']);
  assert.deepEqual(days('2026-12-21'), ['21 Today', '20 Yesterday', '19', '18', '17']);
  assert.deepEqual(days('2027-01-01'), ['21', '20', '19', '18', '17']);
  // the day before the 1st is in the month before
  const jan = { schema: 1, games: [G('2026-12-31', '1', '2027-01-01T00:00:00Z')] };
  assert.equal(groupPreviews(jan, {}, '2027-01-01')[0].when, 'Yesterday');
});

test('the list says when it has no preview for today, and names the nearest days', async () => {
  const note = 'No previews posted for today. The newest are below.';
  const html = await loadPreviews(ok(manifest), '2026-12-19');
  assert.ok(html.startsWith(`<p class="pv-none">${note}</p>`), html.slice(0, 120));
  assert.match(html, /aria-label="Yesterday, Friday, December 18"><h2 class="section-title">Yesterday <span class="pv-date">Friday, December 18<\/span>/);
  const onTheDay = await loadPreviews(ok(manifest), '2026-12-18');
  assert.ok(!onTheDay.includes(note));
  assert.match(onTheDay, /^<section class="pv-day" aria-label="Today, Friday, December 18">/);
  assert.ok(!previewsHTML([]).includes(note), 'with nothing at all it only says unavailable');
});

test('every card puts the matchup first and says "simulated" and "not real"; the page says both too', () => {
  const html = previewsHTML(groupPreviews(manifest));
  const cards = html.match(/<a class="card pv-card"[\s\S]*?<\/a>/g);
  assert.equal(cards.length, 4);
  for (const c of cards) {
    const words = c.replace(/<span class="pv-marks" aria-hidden="true">[\s\S]*?<\/b><\/span>/, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
    assert.match(words, /^\|\w[\w ]* at \w[\w ]*\|\d+:\d\d PM ET\|Simulated, not real\|$/);
  }
  assert.match(SIMULATED, /simulated.*not real/i);
  const page = readFileSync(new URL('../site/previews/index.html', import.meta.url), 'utf8').replace(/<\/?strong>/g, '');
  assert.match(page, /<p class="kicker">Simulated, not real<\/p>\s*<h1/);
  assert.match(page, /Simulations, not real games; positions illustrative\./);
});

test('a team\'s mark is readable on its color, and a team without a color still gets a mark', () => {
  const lum = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  assert.equal(Object.keys(TEAM_COLORS).length, 30);
  for (const [abbr, color] of Object.entries(TEAM_COLORS)) {
    assert.match(color, /^#[0-9a-f]{6}$/, abbr);
    const ink = inkOn(color) === '#fff' ? 1 : 0, l = lum(color);
    assert.ok((Math.max(ink, l) + 0.05) / (Math.min(ink, l) + 0.05) >= 4.5, abbr);
  }
  const html = previewsHTML(groupPreviews({ schema: 1, games: [G('2026-12-18', '1', '2026-12-19T00:00:00Z', { away: 'ZZZ', away_name: 'Stars' })] }));
  assert.match(html, /<b>ZZZ<\/b><b style="background:#98002e;color:#fff">MIA<\/b>/);
});

test('the list keeps the footer below the screen while it loads, so nothing is pushed away', () => {
  const css = readFileSync(new URL('../site/assets/hu.css', import.meta.url), 'utf8');
  assert.match(css, /#previews\{ min-height:calc\(100vh - 8rem\); \}/);
});

test('when the script itself does not load, the page stops saying it is loading', () => {
  const page = readFileSync(new URL('../site/previews/index.html', import.meta.url), 'utf8');
  const tag = page.match(/<script type="module" src="\.\.\/assets\/previews\.js" onerror="([^"]+)"><\/script>/);
  assert.ok(tag, 'the script tag has an onerror handler');
  assert.match(page, /<div id="previews"[^>]*><p class="empty">Loading the previews\.<\/p><\/div>/);
  const line = { textContent: 'Loading the previews.' }, attrs = { 'aria-busy': 'true' };
  const box = { children: [line], setAttribute(k, v) { attrs[k] = v; } };
  new Function('document', tag[1])({ getElementById: id => (id === 'previews' ? box : null) });
  assert.match(line.textContent, /could not be loaded/);
  assert.equal(attrs['aria-busy'], 'false');
  // render_check.py looks for UNAVAILABLE in the page to see that previews.js ran, so the page itself must not hold it
  assert.ok(!page.includes(UNAVAILABLE));
});
