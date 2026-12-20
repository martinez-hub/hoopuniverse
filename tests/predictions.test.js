// predictions.js run in a vm context against a small fake DOM (no browser): which sections render from a given
// latest.json and backtest.json, what a visitor sees when a fetch or one section fails, the ?data= override, the
// date filter and the ET formatting. HU_SITE points the tests at another site folder (default: this repo's site/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const SITE = process.env.HU_SITE ? pathToFileURL(process.env.HU_SITE.replace(/\/?$/, '/')) : new URL('../site/', import.meta.url);
const SRC = readFileSync(new URL('assets/predictions.js', SITE), 'utf8');
const CSS = readFileSync(new URL('assets/predictions.css', SITE), 'utf8');
const PAGE = 'https://martinez-hub.github.io/hoopuniverse/predictions/';
const DATA = 'https://martinez-hub.github.io/nbaPredicts/data/';
const NOW = '2026-12-20T15:00:00Z';   // 10:00 AM ET, Sunday December 20

const EMPTY_SLATE = 'No games in the next three days. New picks appear after the morning update.';
const LOAD_FAILED = 'The predictions could not be loaded right now. Reload the page, or check back after the next update.';
const BT_MISSING = 'The backtest results are not published yet. They are recomputed every Monday.';
const BT_FAILED = 'The backtest results could not be shown right now.';

// ------------------------------------------------------------------ fake DOM
function node(tag) {
  const n = {
    tag, children: [], attrs: {}, style: {}, hidden: false, className: '', _text: tag === 'br' ? '\n' : '',
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; },
    addEventListener() {},
  };
  Object.defineProperty(n, 'textContent', {
    get() { return this._text + this.children.map(c => c.textContent).join(''); },
    set(v) { this._text = String(v); this.children = []; },
  });
  return n;
}
// Every descendant of n (depth first) for which pred is true.
function findAll(n, pred, out = []) {
  for (const c of n.children) {
    if (pred(c)) out.push(c);
    findAll(c, pred, out);
  }
  return out;
}
const hasClass = cls => n => n.className.split(' ').includes(cls);
// Whitespace collapsed, so a narrow no-break space before AM/PM compares as a space.
const text = n => n.textContent.replace(/\s+/g, ' ').trim();

// Runs predictions.js once and waits for its fetches to settle. A file value is the JSON body, a number an HTTP
// status, an Error a rejected fetch; a file left out is a 404.
async function load({ latest, backtest, search = '', now = NOW, page = PAGE, origin = new URL(PAGE).origin, prelude = '' } = {}) {
  const ids = {};
  for (const id of ['nba', 'stamp', 'slate', 'record', 'results', 'backtest', 'method']) ids[id] = node(id === 'stamp' ? 'p' : 'div');
  ids.stamp._text = 'Loading the latest predictions.';   // as in predictions/index.html
  const files = { 'latest.json': latest, 'backtest.json': backtest };
  const fetched = [];
  const errors = [];
  const RealDate = Date;
  // The clock reads `now`, and a date formatted without a named locale comes out in German, as in a de-DE browser.
  class FixedDate extends RealDate {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return RealDate.parse(now); }
    toLocaleDateString(locale, opts) { return super.toLocaleDateString(locale ?? 'de-DE', opts); }
    toLocaleTimeString(locale, opts) { return super.toLocaleTimeString(locale ?? 'de-DE', opts); }
    toLocaleString(locale, opts) { return super.toLocaleString(locale ?? 'de-DE', opts); }
  }
  const ctx = vm.createContext({
    document: {
      getElementById: id => ids[id] || null, createElement: node, createElementNS: (ns, tag) => node(tag),
      createTextNode: t => { const x = node('#text'); x._text = String(t); return x; }, body: node('body'),
    },
    location: { search, href: page + search, origin },
    URL, URLSearchParams, Date: FixedDate,
    window: { innerWidth: 1280, scrollX: 0, scrollY: 0 },
    requestAnimationFrame: () => 0,
    console: { ...console, error: (...a) => errors.push(a.map(String).join(' ')), warn: (...a) => errors.push(a.map(String).join(' ')) },
    fetch: async url => {
      fetched.push(url);
      const v = files[url.slice(url.lastIndexOf('/') + 1)];
      if (v instanceof Error) throw v;
      if (v === undefined || typeof v === 'number') return { ok: false, status: v === undefined ? 404 : v };
      return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(v)) };
    },
  });
  // Numbers formatted without a named locale come out in German too (the page's numbers use this realm's Number).
  vm.runInContext(`{ const f = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (locale, opts) { return f.call(this, locale ?? 'de-DE', opts); }; }`, ctx);
  if (prelude) vm.runInContext(prelude, ctx);
  vm.runInContext(SRC, ctx);
  for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
  return { ids, fetched, errors, text: id => text(ids[id]) };
}

// ------------------------------------------------------------------ fixtures
const TEAMS = {
  '1': { abbr: 'BOS', name: 'Boston Celtics', short: 'Celtics' },
  '2': { abbr: 'LAL', name: 'Los Angeles Lakers', short: 'Lakers' },
};
const game = (date, start, extra = {}) => ({
  game_id: date.replace(/-/g, '') + start.slice(11, 13), date, start, home: '2', away: '1', p_home: 0.62, p_model: 0.6,
  uses_line: false, novelty: 0.4,
  points: { home: { mid: 112, lo: 100, hi: 124 }, away: { mid: 108, lo: 96, hi: 120 } },
  players: { home: [], away: [] }, injuries: { home: [], away: [] }, ...extra,
});
const latest = (over = {}) => ({
  generated_at: '2026-12-20T12:03:00Z', season: '2026-27',
  data: { first_season: '2012-13', games: 18527, player_games: 393858, through: '2026-12-19' },
  models: { winner: { features: [1, 2, 3], embedding: 'a small MLP', trained_on: 18000, mirrored: true, stacked: false }, forecast: { context: 64 } },
  teams: TEAMS,
  games: [game('2026-12-20', '2026-12-21T00:30:00Z'), game('2026-12-21', '2026-12-22T03:30:00Z')],
  results: [{ date: '2026-12-19', home: '2', away: '1', p_home: 0.55, home_pts: 110, away_pts: 104, pred_home_pts: 111, pred_away_pts: 106, correct: true }],
  record: { n: 10, correct: 7, accuracy: 0.7, brier: 0.2, team_pts_mae: 9.1 },
  ...over,
});
const SEASON = { equine_market: { accuracy: 0.68, brier: 0.2 }, market: { accuracy: 0.69, brier: 0.199 } };
const backtest = { winner: { seasons: [{ season: 2025, ...SEASON }, { season: 2026, ...SEASON }], reliability: [{ predicted: 0.3, observed: 0.31, n: 1234 }] } };
const hours = h => new Date(Date.parse(NOW) - h * 3600e3).toISOString();
const cards = page => findAll(page.ids.slate, hasClass('game'));

// ------------------------------------------------------------------ tests
test('well-formed data renders every section and logs nothing', async () => {
  const p = await load({ latest: latest(), backtest });
  assert.match(p.text('stamp'), /^Updated /);
  assert.equal(cards(p).length, 2);
  assert.match(p.text('record'), /Winners picked/);
  assert.match(p.text('results'), /The last seven days/);
  assert.match(p.text('method'), /^Data\. /);
  assert.match(p.text('backtest'), /Winners picked correctly/);
  assert.deepEqual(p.errors, []);
});

test('a latest.json without "results" still renders the stamp, the slate, the record and the method', async () => {
  const data = latest();
  delete data.results;
  const p = await load({ latest: data, backtest });
  assert.match(p.text('stamp'), /^Updated /);
  assert.equal(cards(p).length, 2);
  assert.match(p.text('record'), /Winners picked/);
  assert.match(p.text('method'), /^Data\. /);
  assert.ok(!/Cannot read|undefined/.test(p.text('stamp') + p.text('results')));
  assert.ok(p.errors.length >= 1, 'the failed section is logged');
});

test('a stamp with fields missing shows the parts it has, and the slate still renders', async () => {
  const noSeason = latest();
  delete noSeason.season;
  let p = await load({ latest: noSeason, backtest });
  assert.equal(p.text('stamp'), 'Updated Dec 20, 7:03 AM ET, with box scores through December 19.');
  assert.equal(cards(p).length, 2);
  for (const data of [{ first_season: '2012-13', through: null }, undefined]) {
    p = await load({ latest: latest({ data }) });
    assert.equal(p.text('stamp'), 'Updated Dec 20, 7:03 AM ET. Season 2026\u201327.', JSON.stringify(data));
  }
});

test('a failed latest.json fetch shows a fixed sentence and logs the error', async () => {
  for (const reply of [new Error('socket hang up'), 500]) {
    const p = await load({ latest: reply, backtest });
    assert.equal(p.text('stamp'), LOAD_FAILED);
    assert.equal(p.text('slate'), '');
    assert.ok(p.errors.some(e => /socket hang up|HTTP 500/.test(e)), 'the error is logged');
  }
});

test('?data= is used only when it resolves to this site\'s origin', async () => {
  for (const search of ['?data=/%5Cevil.example/', '?data=//evil.example/', '?data=https://evil.example/data/']) {
    const p = await load({ latest: latest(), search });
    assert.equal(p.fetched[0], DATA + 'latest.json', search);
  }
  // Same-origin values whose resolved path starts with "//": every fetch must still go to this origin.
  for (const search of ['?data=/.//evil.example/', '?data=/%252e//evil.example/', '?data=https://martinez-hub.github.io//evil.example/']) {
    const p = await load({ latest: latest(), search });
    assert.equal(p.fetched.length, 2, search);
    for (const url of p.fetched) assert.equal(new URL(url, PAGE).origin, new URL(PAGE).origin, `${search} fetched ${url}`);
  }
  const local = await load({ latest: latest(), search: '?data=/fixture/' });
  assert.deepEqual(local.fetched, ['https://martinez-hub.github.io/fixture/latest.json', 'https://martinez-hub.github.io/fixture/backtest.json']);
  const relative = await load({ latest: latest(), search: '?data=fixture' });
  assert.equal(relative.fetched[0], 'https://martinez-hub.github.io/hoopuniverse/predictions/fixture/latest.json');
});

test('games dated before today in US Eastern time are dropped', async () => {
  const data = latest({ games: [game('2026-12-19', '2026-12-20T00:30:00Z'), ...latest().games] });
  const p = await load({ latest: data });
  assert.equal(cards(p).length, 2);
  assert.ok(!p.text('slate').includes('December 19'));
  // 10 PM ET on December 20 is already December 21 in UTC; the December 20 game stays.
  const late = await load({ latest: latest(), now: '2026-12-21T03:00:00Z' });
  assert.equal(cards(late).length, 2);
});

test('games that tipped off more than 3 hours ago are dropped from the upcoming games', async () => {
  // 11:30 PM ET on Sunday the 20th: the 7:00 PM game is over; the 8:30 PM game (exactly 3 h), a tip time that does
  // not parse and Monday's game stay
  const games = [game('2026-12-20', '2026-12-21T00:00:00Z'), game('2026-12-20', '2026-12-21T01:30:00Z'),
    game('2026-12-20', 'not a time'), game('2026-12-21', '2026-12-22T03:30:00Z')];
  const p = await load({ latest: latest({ games }), now: '2026-12-21T04:30:00Z' });
  assert.equal(cards(p).length, 3);
  assert.deepEqual(findAll(p.ids.slate, n => n.tag === 'time').map(text), ['8:30 PM ET', '', '10:30 PM ET']);
  // once all of Sunday's games are over, the slate starts on Monday
  const later = await load({ latest: latest({ games: games.slice(0, 2).concat(games.slice(3)) }), now: '2026-12-21T05:00:00Z' });
  assert.deepEqual(findAll(later.ids.slate, hasClass('day-date')).map(text), ['Monday December 21']);
});

test('a latest.json over 36 hours old says today\'s update has not run yet', async () => {
  const stale = await load({ latest: latest({ generated_at: hours(37) }) });
  assert.equal(text(stale.ids.slate.children[0]), 'These picks are from December 18; today’s update has not run yet.');
  for (const generated_at of [hours(35), undefined, 'not a date']) {
    const p = await load({ latest: latest({ generated_at }) });
    assert.ok(!/update has not run|Invalid/.test(p.text('slate')), String(generated_at));
    assert.equal(cards(p).length, 2);
  }
});

test('an empty or all-past slate shows the shared empty-slate sentence', async () => {
  const none = await load({ latest: latest({ games: [] }) });
  assert.equal(none.text('slate'), EMPTY_SLATE);
  const past = await load({ latest: latest({ generated_at: hours(40), games: [game('2026-12-18', '2026-12-19T00:30:00Z')] }) });
  assert.equal(cards(past).length, 0);
  assert.equal(text(past.ids.slate.children.at(-1)), EMPTY_SLATE);
  assert.match(text(past.ids.slate.children[0]), /today’s update has not run yet/);
});

test('backtest: a 404 says not published yet; any other failure is logged and says could not be shown', async () => {
  const missing = await load({ latest: latest() });
  assert.equal(missing.text('backtest'), BT_MISSING);
  const down = await load({ latest: latest(), backtest: 503 });
  assert.equal(down.text('backtest'), BT_FAILED);
  assert.ok(down.errors.some(e => e.includes('HTTP 503')));
  // No reliability points: the season table is drawn, then the chart throws. The half-drawn table is cleared.
  const broken = await load({ latest: latest(), backtest: { winner: { seasons: backtest.winner.seasons } } });
  assert.equal(broken.text('backtest'), BT_FAILED);
  assert.ok(broken.errors.length >= 1);
});

test('tip times and the Updated stamp are US Eastern with " ET" in any viewer time zone', async () => {
  const saved = process.env.TZ;
  process.env.TZ = 'Europe/Paris';
  try {
    assert.equal(new Date('2026-12-21T00:30:00Z').getHours(), 1, 'the process now runs on Paris time');
    const p = await load({ latest: latest() });
    const times = findAll(p.ids.slate, n => n.tag === 'time').map(text);
    assert.deepEqual(times, ['7:30 PM ET', '10:30 PM ET']);
    assert.match(p.text('stamp'), /^Updated Dec 20, 7:03 AM ET, with box scores through December 19\. /);
    const days = findAll(p.ids.slate, hasClass('day-date')).map(text);
    assert.deepEqual(days, ['Sunday December 20', 'Monday December 21']);
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

test('a missing or invalid generated_at leaves the update time out of the stamp', async () => {
  for (const generated_at of [undefined, null, 'not a date', 0]) {
    const p = await load({ latest: latest({ generated_at }) });
    assert.equal(p.text('stamp'), 'Box scores through December 19. Season 2026\u201327.', String(generated_at));
    assert.ok(!/picks are from/.test(p.text('slate')), String(generated_at));
  }
});

test('counts in the text use US digit grouping in any browser locale', async () => {
  const p = await load({ latest: latest(), backtest });
  assert.match(p.text('method'), /18,527 games and 393,858 player appearances/);
  assert.match(p.text('method'), /retrained at every update on 18,000 games/);
  const points = findAll(p.ids.backtest, n => (n.attrs['aria-label'] || '').startsWith('Predicted '));
  assert.deepEqual(points.map(n => n.attrs['aria-label']), ['Predicted 30%, home team won 31% of 1,234 games']);
});

test('a game without a finite win probability shows "No pick yet" and no bar', async () => {
  for (const p_home of [null, undefined, 'x']) {
    const data = latest({ games: [game('2026-12-20', '2026-12-21T00:30:00Z', { p_home }), game('2026-12-20', '2026-12-21T03:00:00Z')] });
    const p = await load({ latest: data });
    const [nopick, normal] = cards(p);
    assert.equal(findAll(nopick, hasClass('strip')).length, 0, String(p_home));
    assert.match(text(nopick), /No pick yet/);
    assert.ok(!/NaN|(?<![\d.])(?:100|0)%/.test(text(nopick)), text(nopick));
    assert.equal(findAll(normal, hasClass('strip')).length, 1);
  }
});

test('game headings sit under the day headings, and the results column is headed "Result"', async () => {
  const p = await load({ latest: latest() });
  assert.deepEqual([...new Set(findAll(p.ids.slate, hasClass('day-date')).map(n => n.tag))], ['h3']);
  assert.deepEqual([...new Set(findAll(p.ids.slate, hasClass('g-teams')).map(n => n.tag))], ['h4']);
  const heads = findAll(p.ids.results, n => n.tag === 'th').map(text);
  assert.deepEqual(heads, ['Date', 'Final', 'Model pick', 'Projected score', 'Result']);
});

test('calibration points keep their keyboard focus ring', () => {
  assert.ok(!/\.calib \.pt\s*\{[^}]*outline\s*:\s*none/.test(CSS), 'no rule removes the outline from every .calib .pt');
  assert.match(CSS, /\.pt:focus-visible[^{]*\{[^}]*outline\s*:\s*2px solid/);
});

test('one game that cannot be drawn leaves the other games on the slate', async () => {
  const bad = game('2026-12-20', '2026-12-21T00:30:00Z');
  delete bad.points;
  const p = await load({ latest: latest({ games: [bad, game('2026-12-20', '2026-12-21T03:00:00Z')] }) });
  assert.equal(cards(p).length, 1);
  assert.match(p.text('slate'), /This game could not be shown right now\./);
  assert.equal(p.errors.length, 1);
});

test('a missing tip time or result date prints nothing rather than "Invalid Date"', async () => {
  for (const start of [null, 'not a time']) {
    const data = latest({ games: [game('2026-12-20', '2026-12-21T00:30:00Z', { start })] });
    data.results[0].date = null;
    const p = await load({ latest: data });
    assert.equal(cards(p).length, 1);
    assert.ok(!/Invalid Date|\d:\d\d [AP]M/.test(p.text('slate')), p.text('slate'));
    assert.ok(!/Invalid Date/.test(p.text('results')), p.text('results'));
  }
});

test('a game without a win probability still shows its betting line', async () => {
  const market = { p_market: 0.58, books: 2, spread: -3.5 };
  const p = await load({ latest: latest({ games: [game('2026-12-20', '2026-12-21T00:30:00Z', { p_home: null, market })] }) });
  assert.match(p.text('slate'), /No pick yet\./);
  assert.match(p.text('slate'), /Betting line \(2 books\): LAL 58%/);
});

test('?data= is ignored on a page without an origin (file://)', async () => {
  const page = 'file:///Users/x/site/predictions/index.html';
  const p = await load({ latest: latest(), search: '?data=../data/', page, origin: 'null' });
  assert.equal(p.fetched[0], DATA + 'latest.json');
});

test('the ET date does not depend on the en-CA date pattern', async () => {
  // Some ICU versions have formatted en-CA dates as M/D/YYYY.
  const prelude = `{ const F = Intl.DateTimeFormat;
    Intl.DateTimeFormat = function (loc, o) {
      const d = new F(loc, o);
      if (loc === 'en-CA') Object.defineProperty(d, 'format', { value: () => '12/20/2026' });
      return d;
    };
    Intl.DateTimeFormat.prototype = F.prototype; }`;
  const data = latest({ games: [game('2026-12-19', '2026-12-20T00:30:00Z'), game('2026-12-20', '2026-12-21T00:30:00Z')] });
  const p = await load({ latest: data, prelude });
  assert.equal(cards(p).length, 1);
});
