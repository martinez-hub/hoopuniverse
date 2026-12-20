import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { escapeHTML, etDate, nextSlate, validateProjects, projectCardHTML, DATA_URL } from '../site/assets/lib.js';
import * as lib from '../site/assets/lib.js';
import { SPOT_IDS } from '../site/assets/arena/spots.js';

const latest = {
  teams: {
    '1': { abbr: 'ATL', short: 'Hawks' },
    '2': { abbr: 'BOS', short: 'Celtics' },
    '3': { abbr: 'CHI', short: 'Bulls' },
    '4': { abbr: 'DAL', short: 'Mavericks' },
  },
  games: [
    { game_id: '9', date: '2026-12-19', start: '2026-12-20T00:00:00Z', home: '1', away: '2', p_home: 0.6 },
    { game_id: '7', date: '2026-12-18', start: '2026-12-19T01:00:00Z', home: '3', away: '4', p_home: 0.3 },
    { game_id: '5', date: '2026-12-18', start: '2026-12-19T00:00:00Z', home: '1', away: '2', p_home: 0.55 },
    { game_id: '3', date: '2026-12-17', start: '2026-12-18T00:00:00Z', home: '2', away: '3', p_home: 0.5 },
  ],
};

test('escapeHTML escapes the five HTML characters', () => {
  assert.equal(escapeHTML(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('etDate gives the US Eastern calendar date', () => {
  assert.equal(etDate(new Date('2026-12-19T03:30:00Z')), '2026-12-18');
  assert.equal(etDate(new Date('2026-12-19T05:30:00Z')), '2026-12-19');
});

test('etDate builds YYYY-MM-DD from the formatter\'s parts, not from a locale\'s date pattern', () => {
  const Real = Intl.DateTimeFormat;
  // A formatter whose format() uses another pattern, as an ICU update can do to a locale.
  Intl.DateTimeFormat = class extends Real {
    format(d) { const p = Object.fromEntries(this.formatToParts(d).map(x => [x.type, x.value])); return `${p.month}/${p.day}/${p.year}`; }
  };
  try {
    assert.equal(etDate(new Date('2026-12-20T04:59:00Z')), '2026-12-19');   // 11:59 PM EST
    assert.equal(etDate(new Date('2026-12-20T05:00:00Z')), '2026-12-20');   // midnight EST
    assert.equal(etDate(new Date('2026-07-01T03:59:00Z')), '2026-06-30');   // 11:59 PM EDT
  } finally {
    Intl.DateTimeFormat = Real;
  }
});

test('nextSlate takes the first date on or after today, in tip order', () => {
  const s = nextSlate(latest, '2026-12-18');
  assert.equal(s.date, '2026-12-18');
  assert.deepEqual(s.games.map(g => g.id), ['5', '7']);
  assert.deepEqual(s.games[0], { id: '5', start: '2026-12-19T00:00:00Z', away: 'BOS', home: 'ATL', fav: 'ATL', prob: 0.55 });
  assert.equal(s.games[1].fav, 'DAL');
  assert.ok(Math.abs(s.games[1].prob - 0.7) < 1e-9);
});

test('nextSlate skips past dates and handles an empty schedule', () => {
  assert.equal(nextSlate(latest, '2026-12-19').games[0].id, '9');
  assert.deepEqual(nextSlate(latest, '2026-12-20'), { date: null, games: [] });
  assert.deepEqual(nextSlate({}, '2026-12-18'), { date: null, games: [] });
});

test('nextSlate treats an even game as a home pick', () => {
  assert.equal(nextSlate(latest, '2026-12-17').games[0].fav, 'BOS');
});

test('nextSlate gives a game without a finite win probability no favourite and no probability', () => {
  for (const p_home of [null, undefined, 'x', NaN]) {
    const s = nextSlate({ teams: latest.teams, games: [{ game_id: '1', date: '2026-12-18', start: '2026-12-19T00:00:00Z', home: '1', away: '2', p_home }] }, '2026-12-18');
    assert.equal(s.games[0].fav, null, String(p_home));
    assert.equal(s.games[0].prob, null, String(p_home));
  }
});

test('nextSlate with now drops games that tipped off more than 3 hours earlier', () => {
  const at = iso => Date.parse(iso);
  // 03:30Z: the 00:00Z tip is 3.5 h past, the 01:00Z tip 2.5 h, so the 18th keeps one game.
  assert.deepEqual(nextSlate(latest, '2026-12-18', at('2026-12-19T03:30:00Z')).games.map(g => g.id), ['7']);
  // 04:30Z: both of the 18th's games are over, so the slate is the 19th's.
  const s = nextSlate(latest, '2026-12-18', at('2026-12-19T04:30:00Z'));
  assert.deepEqual([s.date, s.games.map(g => g.id)], ['2026-12-19', ['9']]);
  // exactly 3 h is kept; a start that does not parse is kept
  assert.deepEqual(nextSlate(latest, '2026-12-18', at('2026-12-19T04:00:00Z')).games.map(g => g.id), ['7']);
  const tbd = { teams: latest.teams, games: [{ game_id: '1', date: '2026-12-18', start: 'TBD', home: '1', away: '2', p_home: 0.6 }] };
  assert.equal(nextSlate(tbd, '2026-12-18', at('2026-12-19T12:00:00Z')).games.length, 1);
});

test('fmtTip and fmtDay give the ET tip time and the weekday and date', () => {
  assert.equal(lib.fmtTip('2026-12-19T00:00:00Z'), '7:00 PM ET');
  assert.equal(lib.fmtTip('2026-07-01T23:30:00Z'), '7:30 PM ET');
  assert.equal(lib.fmtDay('2026-12-18'), 'Friday, December 18');
});

test('fmtTip gives an empty string for a tip time that is not a valid timestamp', () => {
  for (const v of ['TBD', '', null, undefined, 0, '2026-13-45T99:00:00Z']) assert.equal(lib.fmtTip(v), '', String(v));
});

// Runs fn with globalThis.fetch replaced and a fresh document (a new page); returns the URLs fetched.
async function withFetch(reply, fn) {
  const saved = { fetch: globalThis.fetch, document: globalThis.document };
  const urls = [];
  globalThis.fetch = async (url, opts) => { urls.push([String(url), opts && opts.cache]); return reply(String(url), urls.length); };
  globalThis.document = {};
  try {
    await fn(urls);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.document === undefined) delete globalThis.document; else globalThis.document = saved.document;
  }
  return urls;
}
const ok = body => ({ ok: true, status: 200, json: async () => body });

test('getJSON revalidates by default and names the file and status on an HTTP error', async () => {
  await withFetch(url => (url.endsWith('a.json') ? ok({ a: 1 }) : { ok: false, status: 404 }), async urls => {
    assert.deepEqual(await lib.getJSON('x/a.json'), { a: 1 });
    await assert.rejects(lib.getJSON(new URL('https://example.org/d/b.json'), 'default'), /\/d\/b\.json: HTTP 404/);
    assert.deepEqual(urls.map(u => u[1]), ['no-cache', 'default']);
  });
});

test('loadLatest and loadProjects fetch once per page; a failed fetch is tried again', async () => {
  await withFetch(() => ok({ games: [] }), async urls => {
    const [a, b] = await Promise.all([lib.loadLatest(), lib.loadLatest()]);
    assert.equal(a, b);
    await lib.loadProjects();
    await lib.loadProjects();
    assert.deepEqual(urls.map(u => u[0]), [DATA_URL + 'latest.json', new URL('../site/projects.json', import.meta.url).href]);
  });
  // a new page fetches again
  assert.equal((await withFetch(() => ok({}), () => lib.loadLatest())).length, 1);
  // a failure is not kept: the next call fetches again and can succeed
  const urls = await withFetch((url, n) => (n === 1 ? Promise.reject(new Error('offline')) : ok({ games: [] })), async () => {
    await assert.rejects(lib.loadLatest(), /offline/);
    assert.deepEqual(await lib.loadLatest(), { games: [] });
  });
  assert.equal(urls.length, 2);
});

test('validateProjects accepts a good list and names each problem', () => {
  const ok = [{ slug: 'predictions', title: 'Predictions', blurb: 'Daily picks.', href: 'predictions/', status: 'live', added: '2026-12-18' }];
  assert.deepEqual(validateProjects(ok), []);
  const bad = [
    { slug: 'a', title: 'A', blurb: 'x', href: '/abs/', status: 'live', added: '2026-12-18' },
    { slug: 'a', title: '', blurb: 'x', href: 'a/', status: 'beta', added: '2026-12-18' },
  ];
  const errs = validateProjects(bad);
  assert.ok(errs.some(e => e.includes('href must be relative')));
  assert.ok(errs.some(e => e.includes('missing title')));
  assert.ok(errs.some(e => e.includes('status must be live or experimental')));
  assert.ok(errs.some(e => e.includes('duplicate slug a')));
  assert.deepEqual(validateProjects('nope'), ['projects.json must be a list']);
});

const proj = (slug, arena) => ({ slug, title: 'T', blurb: 'b', href: `${slug}/`, status: 'live', added: '2026-12-18', ...(arena === undefined ? {} : { arena }) });

test('validateProjects: arena is optional, and its spot must be a known arena spot', () => {
  assert.deepEqual(validateProjects([proj('a'), proj('b', { spot: 'floor' })]), []);
  assert.deepEqual(validateProjects(SPOT_IDS.map(id => proj(`p-${id}`, { spot: id }))), []);
  const errs = validateProjects([proj('a', { spot: 'parking-lot' }), proj('b', 'floor'), proj('c', {}), proj('d', null)]);
  assert.equal(errs.filter(e => e.includes('arena.spot must be one of')).length, 4);
  assert.ok(errs.some(e => e.startsWith('project 0:')) && errs.some(e => e.startsWith('project 3:')));
});

test('validateProjects: no two projects may share an arena spot', () => {
  const errs = validateProjects([proj('a', { spot: 'jumbotron' }), proj('b', { spot: 'floor' }), proj('c', { spot: 'jumbotron' })]);
  assert.deepEqual(errs, ['project 2: arena spot jumbotron is already used by project 0']);
});

test('the real projects.json places seven projects in the arena', () => {
  const list = JSON.parse(readFileSync(new URL('../site/projects.json', import.meta.url), 'utf8'));
  const placed = Object.fromEntries(list.filter(p => p.arena).map(p => [p.slug, p.arena.spot]));
  assert.deepEqual(placed, { predictions: 'jumbotron', previews: 'center-court', shots: 'floor', elo: 'rafters', draft: 'scorers-table', wnba: 'wnba-banner', kobe: 'jerseys' });
});

test('projectCardHTML escapes text and marks experimental projects', () => {
  const html = projectCardHTML({ slug: 'r', title: 'Returns <beta>', blurb: 'A & B', href: 'projects/returns/', status: 'experimental', added: '2026-12-18' });
  assert.ok(html.startsWith('<a class="card" href="projects/returns/">'));
  assert.ok(html.includes('Returns &lt;beta&gt;'));
  assert.ok(html.includes('A &amp; B'));
  assert.ok(html.includes('<span class="badge">Experimental</span>'));
  assert.ok(!projectCardHTML({ slug: 'p', title: 'P', blurb: 'b', href: 'p/', status: 'live', added: '2026-12-18' }).includes('badge'));
});

test('the real projects.json is valid', () => {
  const list = JSON.parse(readFileSync(new URL('../site/projects.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateProjects(list), []);
});

test('DATA_URL points at the nbaPredicts public data', () => {
  assert.equal(DATA_URL, 'https://martinez-hub.github.io/nbaPredicts/data/');
});
