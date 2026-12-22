// home.js run against a tiny fake page (no browser): the next-games list and the project cards, from stubbed
// fetches and a fixed clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const TEAMS = { '1': { abbr: 'BOS' }, '2': { abbr: 'LAL' }, '3': { abbr: 'NYK' }, '4': { abbr: 'MIA' } };
const G = (id, date, start, p_home = 0.6, home = '2', away = '1') => ({ game_id: id, date, start, home, away, p_home });
const EMPTY_SLATE = '<p class="empty">No games in the next three days. New picks appear after the morning update.</p>';
const NO_PROJECTS = '<p class="empty">The project list could not be loaded right now. Reload to try again.</p>';

let n = 0;
// Loads home.js once. fetch answers from `files` by file name: a value is the JSON body, a number an HTTP status,
// a function returns the reply (or a promise of it); a file left out is a 404. The clock reads `now`.
async function home({ files = {}, now = '2026-12-19T15:00:00Z' } = {}) {
  const els = { slate: { innerHTML: '<p class="empty">Loading the latest picks.</p>' }, projects: { innerHTML: '' } };
  const logs = [];
  const g = globalThis, saved = {};
  const set = (k, v) => { saved[k] = Object.getOwnPropertyDescriptor(g, k); Object.defineProperty(g, k, { value: v, configurable: true, writable: true }); };
  const RealDate = Date;
  set('Date', class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return RealDate.parse(now); }
  });
  set('document', { getElementById: id => els[id] || null });
  set('console', { ...console, error: (...a) => logs.push(a.map(String).join(' ')) });
  set('fetch', async url => {
    const v = files[String(url).split('/').pop()];
    if (typeof v === 'function') return v();
    if (v === undefined || typeof v === 'number') return { ok: false, status: v || 404 };
    return { ok: true, status: 200, json: async () => structuredClone(v) };
  });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  const restore = () => { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; } };
  try {
    await import(`../site/assets/home.js?case=${++n}`);
  } catch (e) {
    restore();
    throw e;
  }
  return { els, logs, settle, restore };
}

test('the project cards say they are loading, then say so plainly when projects.json cannot be loaded', async () => {
  for (const failure of [() => ({ ok: false, status: 404 }), () => Promise.reject(new TypeError('Failed to fetch'))]) {
    let answer;
    const page = await home({ files: { 'projects.json': () => new Promise(r => { answer = r; }), 'latest.json': { teams: TEAMS, games: [] } } });
    try {
      assert.equal(page.els.projects.innerHTML, '<p class="empty">Loading the projects.</p>');
      answer(failure());
      await page.settle();
      assert.equal(page.els.projects.innerHTML, NO_PROJECTS);
      assert.equal(page.logs.length, 1);
    } finally {
      page.restore();
    }
  }
});

test('an empty slate uses the same sentence as the predictions page', async () => {
  const page = await home({ files: { 'latest.json': { teams: TEAMS, games: [] }, 'projects.json': [] } });
  try {
    await page.settle();
    assert.equal(page.els.slate.innerHTML, EMPTY_SLATE);
  } finally {
    page.restore();
  }
});

test('a game without a win probability says "no pick yet"', async () => {
  const games = [G('1', '2026-12-19', '2026-12-20T00:00:00Z', null), G('2', '2026-12-19', '2026-12-20T01:00:00Z', 0.7, '4', '3')];
  const page = await home({ files: { 'latest.json': { teams: TEAMS, games }, 'projects.json': [] } });
  try {
    await page.settle();
    const html = page.els.slate.innerHTML;
    assert.match(html, /<span class="pick-fav">no pick yet<\/span>/);
    assert.match(html, /<span class="pick-fav">MIA 70%<\/span>/);
    assert.ok(!/NaN|100%/.test(html), html);
  } finally {
    page.restore();
  }
});

test('a tip time that does not parse leaves the time cell empty, not "Invalid Date"', async () => {
  const games = [G('1', '2026-12-19', 'TBD'), G('2', '2026-12-19', '2026-12-20T01:00:00Z', 0.7, '4', '3')];
  const page = await home({ files: { 'latest.json': { teams: TEAMS, games }, 'projects.json': [] } });
  try {
    await page.settle();
    const html = page.els.slate.innerHTML;
    assert.ok(!html.includes('Invalid'), html);
    assert.match(html, /<span class="pick-time"><\/span>/);
    assert.match(html, /<span class="pick-time">8:00 PM ET<\/span>/);
  } finally {
    page.restore();
  }
});

test('games that tipped off more than 3 hours ago are left out of "Next games"', async () => {
  // 11:30 PM ET on Saturday the 19th: the 7 PM game is over, so the list is Sunday's
  const games = [G('1', '2026-12-19', '2026-12-20T00:00:00Z'), G('2', '2026-12-20', '2026-12-21T00:00:00Z', 0.7, '4', '3')];
  const page = await home({ files: { 'latest.json': { teams: TEAMS, games }, 'projects.json': [] }, now: '2026-12-20T04:30:00Z' });
  try {
    await page.settle();
    assert.match(page.els.slate.innerHTML, /<h3 class="slate-day">Sunday, December 20<\/h3>/);
    assert.ok(!page.els.slate.innerHTML.includes('BOS'));
  } finally {
    page.restore();
  }
});
