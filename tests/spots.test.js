import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPOT_IDS, spotsFrom, tourStops, boardLines, startMode, fpsWatch } from '../site/assets/arena/spots.js';

const P = (slug, spot, extra = {}) => ({
  slug, title: `Title ${slug}`, blurb: `Blurb ${slug}.`, href: `projects/${slug}/`, status: 'live', added: '2026-12-18',
  ...(spot ? { arena: { spot } } : {}), ...extra,
});

test('SPOT_IDS lists the seven places in arena order', () => {
  assert.deepEqual(SPOT_IDS, ['jumbotron', 'floor', 'rafters', 'scorers-table', 'wnba-banner', 'center-court', 'tunnel']);
});

test('spotsFrom returns one entry per placed project, in SPOT_IDS order', () => {
  const list = [P('wnba', 'wnba-banner'), P('elo', 'rafters'), P('predictions', 'jumbotron'), P('shots', 'floor'), P('draft', 'scorers-table')];
  const spots = spotsFrom(list);
  assert.deepEqual(spots.map(s => s.spot), ['jumbotron', 'floor', 'rafters', 'scorers-table', 'wnba-banner']);
  assert.deepEqual(spots[0], { spot: 'jumbotron', slug: 'predictions', title: 'Title predictions', blurb: 'Blurb predictions.', href: 'projects/predictions/', status: 'live' });
});

test('spotsFrom skips projects without a spot and ignores unknown spots', () => {
  const spots = spotsFrom([P('a', null), P('b', 'parking-lot'), P('c', 'tunnel', { status: 'experimental' }), P('d', 'floor')]);
  assert.deepEqual(spots.map(s => [s.spot, s.slug, s.status]), [['floor', 'd', 'live'], ['tunnel', 'c', 'experimental']]);
  assert.deepEqual(spotsFrom([P('e', null)]), []);
  assert.deepEqual(spotsFrom(null), []);
  assert.deepEqual(spotsFrom([null, { arena: null }, { arena: { spot: 'floor' }, slug: 'f' }]).map(s => s.slug), ['f']);
});

test('spotsFrom keeps the first project when two claim the same spot', () => {
  assert.deepEqual(spotsFrom([P('first', 'floor'), P('second', 'floor')]).map(s => s.slug), ['first']);
});

test('tourStops: jumbotron, floor, rafters, then the next present spot', () => {
  const all = spotsFrom(SPOT_IDS.map((id, i) => P(`p${i}`, id)));
  assert.deepEqual(tourStops(all).map(s => s.spot), ['jumbotron', 'floor', 'rafters', 'scorers-table']);
  const shuffled = [...all].reverse();
  assert.deepEqual(tourStops(shuffled).map(s => s.spot), ['jumbotron', 'floor', 'rafters', 'scorers-table']);
  const noTable = all.filter(s => s.spot !== 'scorers-table');
  assert.deepEqual(tourStops(noTable).map(s => s.spot), ['jumbotron', 'floor', 'rafters', 'wnba-banner']);
});

test('tourStops gives 3 stops when only 3 spots are present, and fills from later spots when one is missing', () => {
  const three = spotsFrom([P('a', 'rafters'), P('b', 'jumbotron'), P('c', 'floor')]);
  assert.deepEqual(tourStops(three).map(s => s.spot), ['jumbotron', 'floor', 'rafters']);
  const noFloor = spotsFrom([P('a', 'jumbotron'), P('b', 'rafters'), P('c', 'scorers-table'), P('d', 'wnba-banner'), P('e', 'tunnel')]);
  assert.deepEqual(tourStops(noFloor).map(s => s.spot), ['jumbotron', 'rafters', 'scorers-table', 'wnba-banner']);
  assert.deepEqual(tourStops([]), []);
});

// nextSlate()-shaped input: { date, games: [{ id, start, away, home, fav, prob }] }
const game = (i, extra = {}) => ({ id: String(i), start: `2026-12-19T0${i % 10}:00:00Z`, away: 'OKC', home: 'CHA', fav: 'OKC', prob: 0.62, ...extra });
const slate = (date, n) => ({ date, games: Array.from({ length: n }, (_, i) => game(i)) });
const fmtTime = iso => `T${iso.slice(11, 13)}`;

test('boardLines with no games says NO GAMES', () => {
  assert.deepEqual(boardLines({ date: null, games: [] }, 8, { fmtTime, today: '2026-12-18' }), { title: 'NO GAMES', lines: [] });
  assert.deepEqual(boardLines(null, 8), { title: 'NO GAMES', lines: [] });
});

test('boardLines with 3 games tonight: one line per game, favourite first', () => {
  const s = slate('2026-12-18', 3);
  s.games[1] = game(1, { away: 'BOS', home: 'ATL', fav: 'ATL', prob: 0.555 });
  assert.deepEqual(boardLines(s, 8, { fmtTime, today: '2026-12-18' }), {
    title: 'TONIGHT',
    lines: ['OKC 62% · OKC at CHA T00', 'ATL 56% · BOS at ATL T01', 'OKC 62% · OKC at CHA T02'],
  });
});

test('boardLines with 15 games on a later day: capped, titled with the weekday', () => {
  const out = boardLines(slate('2026-12-19', 15), 8, { fmtTime, today: '2026-12-18' });
  assert.equal(out.title, 'SATURDAY');
  assert.equal(out.lines.length, 8);
  assert.equal(out.lines[7], 'OKC 62% · OKC at CHA T07');
  assert.equal(boardLines(slate('2026-12-21', 15), 20, { fmtTime }).lines.length, 15);
  assert.equal(boardLines(slate('2026-12-21', 15), 20, { fmtTime }).title, 'MONDAY');
});

test('boardLines leaves the time off when no formatter is given', () => {
  assert.deepEqual(boardLines(slate('2026-12-18', 1), 8, { today: '2026-12-18' }).lines, ['OKC 62% · OKC at CHA']);
});

test('boardLines truncates long team names to 26 characters', () => {
  const long = 'Team Without An Abbreviation 1610612737';
  const s = { date: '2026-12-18', games: [game(0, { away: long, fav: long, prob: 0.7 })] };
  const [line] = boardLines(s, 8, { fmtTime, today: '2026-12-18' }).lines;
  const cut = long.slice(0, 25) + '…';
  assert.equal(cut.length, 26);
  assert.equal(line, `${cut} 70% · ${cut} at CHA T00`);
});

test('startMode: ?list=1, no WebGL or reduced motion give the list', () => {
  assert.deepEqual(startMode({ listParam: true, webgl: true, reducedMotion: false }), { mode: 'list', reason: 'param', offerArena: true });
  assert.deepEqual(startMode({ listParam: false, webgl: true, reducedMotion: true }), { mode: 'list', reason: 'reduced-motion', offerArena: true });
  assert.deepEqual(startMode({ listParam: false, webgl: false, reducedMotion: false }), { mode: 'list', reason: 'no-webgl', offerArena: false });
  assert.deepEqual(startMode({ listParam: true, webgl: false, reducedMotion: true }), { mode: 'list', reason: 'no-webgl', offerArena: false });
  assert.deepEqual(startMode({ listParam: false, webgl: true, reducedMotion: false }), { mode: 'arena', reason: null, offerArena: false });
});

test('startMode: "Show the arena anyway" wins over the param and reduced motion, never over missing WebGL', () => {
  assert.equal(startMode({ listParam: true, webgl: true, reducedMotion: true, forced: true }).mode, 'arena');
  assert.equal(startMode({ listParam: false, webgl: false, reducedMotion: false, forced: true }).mode, 'list');
});

const run = (watch, fps, seconds) => {
  let trips = 0;
  for (let t = 0; t < seconds - 1e-9; t += 1 / fps) trips += watch.tick(1 / fps) ? 1 : 0;
  return trips;
};

test('fpsWatch never trips at 60 fps and trips once after 3 s under 20 fps', () => {
  assert.equal(run(fpsWatch(), 60, 10), 0);
  const w = fpsWatch();
  assert.equal(run(w, 10, 2.9), 0);
  assert.equal(run(w, 10, 0.3), 1);
  assert.equal(w.tripped, true);
  assert.equal(run(w, 10, 5), 0);
});

test('fpsWatch needs 3 s in a row: a fast patch or a paused tab resets it', () => {
  const w = fpsWatch();
  assert.equal(run(w, 10, 2) + run(w, 60, 1) + run(w, 10, 2), 0);
  const h = fpsWatch();
  assert.equal(run(h, 10, 2), 0);
  assert.equal(h.tick(5), false);   // a hidden tab's gap is not a slow frame
  assert.equal(run(h, 10, 2), 0);
  assert.equal(run(h, 10, 1.2), 1);
});
