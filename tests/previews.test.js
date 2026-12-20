import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNAVAILABLE, groupPreviews, previewsHTML, loadPreviews } from '../site/assets/previews.js';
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
    id: '401910133', title: 'Simulated preview: OKC at CHA', teams: 'Thunder at Hornets', tip: '7:00 PM ET',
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
  assert.match(html, /Simulated preview: LAC at MIA/);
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
