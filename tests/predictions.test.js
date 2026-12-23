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
const HTML = readFileSync(new URL('predictions/index.html', SITE), 'utf8');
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
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    fire(type) { for (const fn of this.listeners[type] || []) fn({ type, target: this }); },
    scrolledTo: 0,
    scrollIntoView() { this.scrolledTo++; },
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
// Opens a <details> as a click on its <summary> does; byToggle: as find-in-page does, with no click.
function open(details, byToggle = false) {
  if (!byToggle) details.children[0].fire('click');
  details.open = true;
  details.fire('toggle');
}
const closedText = d => text(d.children[1]);   // what a <details> holds besides its <summary>
// Whitespace collapsed, so a narrow no-break space before AM/PM compares as a space.
const text = n => n.textContent.replace(/\s+/g, ' ').trim();

// Runs predictions.js once and waits for its fetches to settle. A file value is the JSON body, a number an HTTP
// status, an Error a rejected fetch; a file left out is a 404.
async function load({ latest, backtest, search = '', hash = '', now = NOW, page = PAGE, origin = new URL(PAGE).origin, prelude = '' } = {}) {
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
    location: { search, hash, href: page + search, origin },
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

// ------------------------------------------------------------------ what is drawn at first, and what opens
const PLAYER = { name: 'Jayson Tatum', status: 'Questionable', pts: 27.4, pts_lo: 15, pts_hi: 40, reb: 8, reb_lo: 4, reb_hi: 12, ast: 5, ast_lo: 2, ast_hi: 9, fg3m: 3, fg3m_lo: 1, fg3m_hi: 6 };
const withPeople = { players: { home: [{ ...PLAYER, name: 'Luka Doncic', status: null }], away: [PLAYER] }, injuries: { home: [], away: [{ name: 'Al Horford', status: 'Out' }] } };
const twoDays = (extra = {}) => latest({ games: [game('2026-12-20', '2026-12-21T00:30:00Z', withPeople), game('2026-12-21', '2026-12-22T03:30:00Z', { ...withPeople, ...extra })] });
const tables = n => findAll(n, hasClass('ptable')).length;

test('the first day is drawn in full; a later day\'s game is one line with its teams, pick and tip time', async () => {
  const p = await load({ latest: twoDays() });
  const [today, later] = cards(p);
  assert.equal(today.tag, 'article');
  assert.equal(findAll(today, hasClass('strip')).length, 1);
  assert.match(text(today), /Projected score BOS 108, LAL 112/);
  assert.equal(later.tag, 'details');
  assert.equal(later.children[0].tag, 'summary');
  assert.equal(text(later.children[0]), 'Celtics at LakersLAL 62%10:30 PM ET');
  assert.equal(findAll(later, hasClass('strip')).length, 0);
  open(later);
  assert.equal(findAll(later, hasClass('strip')).length, 1);
  assert.match(text(later), /Projected score BOS 108, LAL 112 \(80% ranges 96–120 and 100–124\)/);
  assert.deepEqual(p.errors, []);
});

test('player tables and injury lists are built when opened; until then the names are there for find-in-page', async () => {
  const p = await load({ latest: twoDays() });
  const [today, later] = cards(p);
  assert.equal(tables(p.ids.slate), 0);
  assert.equal(closedText(later), 'Jayson Tatum, Luka Doncic');
  const [players, injuries] = findAll(today, hasClass('g-more'));
  assert.equal(closedText(players), 'Jayson Tatum, Luka Doncic');
  assert.equal(closedText(injuries), 'Al Horford');
  open(players);
  assert.equal(tables(today), 2);
  assert.match(text(players), /Jayson Tatum questionable27\.415–40/);
  assert.match(text(players), /Median forecast with the 80% range under it\. Players listed out are left off\./);
  open(injuries);
  assert.equal(closedText(injuries), 'BOS Al Horford Out');
  open(later);
  const inLater = findAll(later, hasClass('g-more'))[0];
  open(inLater);
  assert.equal(tables(later), 2);
});

test('a <details> opened without a click (find-in-page) is filled too, and only once', async () => {
  const p = await load({ latest: twoDays() });
  const later = cards(p)[1];
  later.fire('toggle');   // a toggle that leaves it closed builds nothing
  assert.equal(findAll(later, hasClass('strip')).length, 0);
  open(later, true);
  assert.equal(findAll(later, hasClass('strip')).length, 1);
  open(findAll(later, hasClass('g-more'))[0]);
  open(later);
  assert.equal(findAll(later, hasClass('strip')).length, 1);
  assert.equal(tables(later), 2, 'opening it again keeps what is open inside');
});

test('a later game with a broken part keeps its line; opening it says the part could not be shown', async () => {
  const p = await load({ latest: twoDays({ points: undefined }) });
  const later = cards(p)[1];
  assert.match(text(later.children[0]), /LAL 62%/);
  assert.deepEqual(p.errors, []);
  open(later);
  assert.equal(closedText(later), 'This part could not be shown right now.');
  assert.equal(p.errors.length, 1);
});

test('a later day says which picks have no betting line behind them, and a line keeps its rare-matchup flag', async () => {
  const market = { p_market: 0.58, books: 2, spread: -3.5 };
  const day = (...extras) => latest({ games: [game('2026-12-20', '2026-12-21T00:30:00Z'), ...extras.map(e => game('2026-12-21', '2026-12-22T03:30:00Z', e))] });
  const note = async data => text(findAll((await load({ latest: data })).ids.slate, hasClass('nba-note'))[0]);
  const base = 'Open a game for its projected score, player lines and injuries.';
  assert.equal(await note(day({}, {})), base + ' No betting line posted yet: these picks come from team form alone.');
  assert.equal(await note(day({}, { market, uses_line: true })), base + ' No betting line posted yet for 1 of the 2 games: those picks come from team form alone.');
  const early = { uses_line: false, basis: 'earlier lines' };
  assert.equal(await note(day(early, early)), base + ' No betting line posted yet: these picks come from the betting lines of each team’s earlier games and who is out.');
  assert.equal(await note(day(early, { uses_line: false, basis: 'form' })), base + ' No betting line posted yet: these picks come from the betting lines of each team’s earlier games and who is out, or team form alone.');
  assert.equal(await note(day({ market, uses_line: true })), base);
  const p = await load({ latest: day({ novelty: 0.95 }, { novelty: 0.5 }, { p_home: null }) });
  const lines = cards(p).slice(1).map(c => text(c.children[0]));
  assert.match(lines[0], /Rare matchup$/);
  assert.doesNotMatch(lines[1], /Rare/);
  assert.match(lines[2], /No pick yet/);
});

test('the newest day of results is shown and the earlier games open from one line', async () => {
  const r = (date, extra = {}) => ({ ...latest().results[0], date, ...extra });
  const p = await load({ latest: latest({ results: [r('2026-12-19'), r('2026-12-19', { correct: false }), r('2026-12-18', { backfilled: true }), r('2026-12-17')] }) });
  const rows = () => findAll(p.ids.results, n => n.tag === 'tr' && n.className).map(text);
  assert.equal(rows().length, 2);
  const [rest] = findAll(p.ids.results, n => n.tag === 'details');
  assert.equal(text(rest.children[0]), 'Earlier games (2)');
  assert.equal(closedText(rest), 'BOS 104, LAL 110; BOS 104, LAL 110');
  open(rest);
  assert.deepEqual(rows(), ['Dec 19BOS 104, LAL 110LAL 55%106–111Right', 'Dec 19BOS 104, LAL 110LAL 55%106–111Wrong',
    'Dec 18BOS 104, LAL 110LAL 55% after106–111Right', 'Dec 17BOS 104, LAL 110LAL 55%106–111Right']);
});

test('the strip carries its own width, so one drawn later needs no script to open', async () => {
  const p = await load({ latest: latest() });
  assert.equal(findAll(p.ids.slate, hasClass('s-away'))[0].attrs.style, 'flex-basis:38.00%');
  assert.match(CSS, /@keyframes strip-open\{\s*from\{\s*flex-basis:50%/);
  assert.match(CSS, /prefers-reduced-motion:reduce\)\{ \.s-away\{ animation:none/);
});

test('while the data loads the slate holds a screen of space and the sections after it wait, so nothing is pushed down', async () => {
  assert.match(HTML, /<main\b[^>]*\sid="nba"[^>]*\sdata-state="loading"/);
  assert.match(CSS, /#nba\{ min-height:100vh; \}/);
  assert.match(CSS, /#nba\[data-state="loading"\] \.slate\{ min-height:100vh; \}/);
  assert.match(CSS, /#nba\[data-state="loading"\] section ~ section[^{]*\{ display:none; \}/);
  assert.match(CSS, /@media \(scripting:none\)\{ #nba\[data-state="loading"\] section ~ section\{ display:block; \}/);
  for (const [reply, state] of [[latest(), 'ready'], [latest({ games: [] }), 'ready'], [{}, 'ready'], [500, 'failed'], [new Error('offline'), 'failed']]) {
    assert.equal((await load({ latest: reply })).ids.nba.attrs['data-state'], state);
  }
  // the parts latest.json fills are left out when it fails; the message, the explanation and the backtest stay
  assert.match(CSS, /#nba\[data-state="failed"\] \.from-latest\{ display:none; \}/);
  assert.match(CSS, /#nba\[data-state="failed"\] \.nba-stamp\{[^}]*color:var\(--text\)/, 'the error message is not in the faint stamp color');
  assert.deepEqual([...HTML.matchAll(/<section aria-labelledby="([\w-]+)"([^>]*)>/g)].map(m => [m[1], /\bfrom-latest\b/.test(m[2])]),
    [['slate-h', true], ['record-h', true], ['backtest-h', false], ['method-h', true]]);
});

test('when the script itself does not load, the page leaves the loading state and says so', () => {
  const tag = HTML.match(/<script src="\.\.\/assets\/predictions\.js" onerror="([^"]+)"><\/script>/);
  assert.ok(tag, 'the script tag has an onerror handler');
  const nodes = { nba: { dataset: { state: 'loading' } }, stamp: { textContent: 'Loading the latest predictions.' } };
  new Function('document', tag[1])({ getElementById: id => nodes[id] });
  assert.equal(nodes.nba.dataset.state, 'failed');
  assert.match(nodes.stamp.textContent, /could not be loaded/);
});

test('an address that names a section is followed once the section is on the page', async () => {
  const p = await load({ latest: latest(), hash: '#record' });
  assert.equal(p.ids.record.scrolledTo, 1);
  const skip = await load({ latest: latest(), hash: '#nba' });
  assert.equal(skip.ids.nba.scrolledTo, 0, 'the skip link\'s target is already there');
  for (const hash of ['#nowhere', '#', '']) assert.deepEqual((await load({ latest: latest(), hash })).errors, []);
});

test('the page still explains the model and says the picks are for fun', () => {
  const about = HTML.match(/<details class="g-more about-model">([\s\S]*?)<\/details>/);
  assert.ok(about);
  const words = about[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  for (const claim of ['Win probabilities come from a neural network with a Gaussian-process head, which also says when a matchup is unlike the games it learned from; scores and stat lines come from Google\'s TimesFM forecasting model.',
    'The win model retrains at every update on every box score since 2012; TimesFM reads each team\'s and player\'s recent games, and its output head is re-tuned at every update when that beats the released model.']) {
    assert.ok(words.includes(claim), claim);
  }
  assert.match(HTML, /<p class="lead">[^<]*For fun, not betting advice\.<\/p>/);
  assert.match(HTML, /Predictions are for fun, not betting advice/);
});

test('the calibration caption says which way accuracy goes with rarity, from the numbers', async () => {
  const caption = async (...acc) => {
    const by_novelty = acc.map((accuracy, tercile) => ({ tercile, n: 1320, accuracy, ece: [0.0248, 0.0298, 0.0173][tercile] }));
    const p = await load({ latest: latest(), backtest: { winner: { ...backtest.winner, by_novelty } } });
    return text(findAll(p.ids.backtest, n => n.tag === 'figcaption')[0]);
  };
  const falling = await caption(0.7464, 0.6576, 0.6192);
  assert.match(falling, /picked 75% of the most ordinary third correctly, 66% of the middle third and 62% of the rarest third: the rarer the matchup, the less often it was right\. The probabilities stayed calibrated in every third \(calibration error at most 0\.030\)\.$/);
  assert.match(await caption(0.61, 0.66, 0.75), /: the rarer the matchup, the more often it was right\./);
  // mixed, and steps too small to show in the percentages
  for (const acc of [[0.70, 0.62, 0.66], [0.62, 0.70, 0.66], [0.664, 0.661, 0.62], [0.66, 0.66, 0.66]]) {
    assert.match(await caption(...acc), /: how often it was right did not steadily rise or fall with rarity\./, String(acc));
  }
  assert.doesNotMatch(falling, /lopsided|easier/);
});

test('the method text accounts for the network\'s extra input, and for TimesFM\'s retrained head', async () => {
  const method = async (winner, forecast) => {
    const base = latest().models;
    return (await load({ latest: latest({ models: { winner: { ...base.winner, ...winner }, forecast: { ...base.forecast, ...forecast } } }) })).text('method');
  };
  const fine_tune = { used: false, mae_ratio: 0.9997, holdout_games: 150 };
  const both = await method({ mirrored: true }, { fine_tune });
  assert.match(both, /embeds those numbers, plus one that marks which side has home court, and a Gaussian-process head/);
  assert.match(both, /The released model does this without any training on basketball; the daily fine-tuning below retrains only its output head, on NBA series\. Its XReg/);
  assert.match(both, /Daily fine-tuning\./);
  const neither = await method({ mirrored: false }, { fine_tune: null });
  assert.match(neither, /embeds those numbers and a Gaussian-process head/);
  assert.match(neither, /The released model does this without any training on basketball\. Its XReg/);
  assert.doesNotMatch(neither, /fine-tuning/);
});

test('the projected margin comes from the scores before rounding', async () => {
  const shown = async (away, home) => {
    const points = { home: { mid: home, lo: 98, hi: 129 }, away: { mid: away, lo: 98, hi: 128 } };
    const p = await load({ latest: latest({ games: [game('2026-12-20', '2026-12-21T00:30:00Z', { points })] }) });
    return findAll(p.ids.slate, hasClass('g-margin')).map(text);
  };
  assert.deepEqual(await shown(113.053, 113.2991), ['Projected margin LAL by under half a point']);
  assert.deepEqual(await shown(113.3, 113.053), ['Projected margin BOS by under half a point']);
  assert.deepEqual(await shown(113.5991, 115.9977), ['Projected margin LAL by 2.4']);
  assert.deepEqual(await shown(118.1088, 112.8288), ['Projected margin BOS by 5.3']);
  assert.deepEqual(await shown(110, 110.5), ['Projected margin LAL by 0.5']);
  assert.deepEqual(await shown(110, 110), ['Projected margin even']);
  assert.deepEqual(await shown(null, 110), []);
});

test('on a narrow phone the results table gives up padding and lets the pick, then the date, take two lines', async () => {
  const narrow = CSS.slice(CSS.indexOf('@media(max-width:380px){'), CSS.indexOf('@media(max-width:340px){'));
  assert.match(narrow, /\.rtable th, \.rtable td,[^{]*\{ padding-left:\.25rem; padding-right:\.25rem; \}/);
  assert.match(narrow, /\.rtable td\.pk\{ white-space:normal; \}/);
  assert.match(CSS.slice(CSS.indexOf('@media(max-width:340px){')), /\.rtable td\.mono\{ white-space:normal; \}/);
  const p = await load({ latest: latest() });
  assert.deepEqual(findAll(p.ids.results, n => n.tag === 'td').map(n => n.className), ['mono', 'fin', 'pk', '', 'res']);
});

test('the note under the player tables clears them, and the calibration labels are readable and apart', async () => {
  assert.match(CSS, /\.ptables \+ \.nba-note\{ margin-top:\.7rem; \}/);
  const size = cls => Number(CSS.match(new RegExp(`\\.calib \\.${cls}\\{[^}]*font-size:([\\d.]+)px`))[1]);
  // 320 units wide, drawn 288px wide on a 320px screen
  for (const cls of ['tick', 'axis']) assert.ok(size(cls) * 288 / 320 >= 11, cls);
  const p = await load({ latest: latest(), backtest });
  const labels = findAll(p.ids.backtest, n => n.tag === 'text');
  const observed = Number(labels.find(n => text(n) === 'Observed').attrs.x);   // turned on its side: x is its baseline
  const left = labels.filter(n => n.attrs['text-anchor'] === 'end').map(n => n.attrs.x - (text(n) === '100%' ? 0 : text(n).length * 0.6 * size('tick')));
  assert.equal(left.length, 5);
  for (const x of left) assert.ok(x > observed + 0.25 * size('axis'), `a tick label starts at ${x}`);
});
