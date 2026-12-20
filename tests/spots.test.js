import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPOT_IDS, SPOT_PLACES, spotsFrom, tourStops, boardLines, startMode, fpsWatch, pickSpot, isTap, pressPoint } from '../site/assets/arena/spots.js';

const P = (slug, spot, extra = {}) => ({
  slug, title: `Title ${slug}`, blurb: `Blurb ${slug}.`, href: `projects/${slug}/`, status: 'live', added: '2026-12-18',
  ...(spot ? { arena: { spot } } : {}), ...extra,
});

test('SPOT_IDS lists the eight places in arena order', () => {
  assert.deepEqual(SPOT_IDS, ['jumbotron', 'floor', 'rafters', 'scorers-table', 'wnba-banner', 'center-court', 'tunnel', 'jerseys']);
});

test('SPOT_PLACES names every spot, and the retired jerseys by name', () => {
  for (const id of SPOT_IDS) assert.equal(typeof SPOT_PLACES[id], 'string', id);
  assert.equal(SPOT_PLACES.jerseys, 'the retired jerseys');
});

test('the jerseys spot comes last, so the first-visit tour is unchanged', () => {
  const all = spotsFrom(SPOT_IDS.map((id, i) => P(`p${i}`, id)));
  assert.deepEqual(all.map(s => s.spot).slice(-1), ['jerseys']);
  assert.deepEqual(tourStops(spotsFrom([P('k', 'jerseys'), P('a', 'jumbotron'), P('b', 'floor'), P('c', 'rafters')])).map(s => s.spot),
    ['jumbotron', 'floor', 'rafters', 'jerseys']);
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

test('boardLines says "no pick yet" for a game without a probability', () => {
  const s = { date: '2026-12-18', games: [game(0, { fav: null, prob: null }), game(1)] };
  assert.deepEqual(boardLines(s, 8, { fmtTime, today: '2026-12-18' }).lines, ['no pick yet · OKC at CHA T00', 'OKC 62% · OKC at CHA T01']);
});

test('boardLines leaves the time off when the formatter gives an empty string', () => {
  assert.deepEqual(boardLines(slate('2026-12-18', 1), 8, { fmtTime: () => '', today: '2026-12-18' }).lines, ['OKC 62% · OKC at CHA']);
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

// ---- picking a spot by where its glow is drawn
const G = (spot, x, y, r = 20, front = true) => ({ spot, x, y, r, front });

test('pickSpot: a click on a glow picks it, even where the old hit box was not', () => {
  const pts = [G('jumbotron', 450, 400), G('floor', 330, 535)];
  assert.equal(pickSpot(pts, 452, 404), 'jumbotron');
  assert.equal(pickSpot(pts, 333, 530), 'floor');
});

test('pickSpot: small glows still get a finger-sized target (min radius)', () => {
  const pts = [G('rafters', 100, 100, 6)];
  assert.equal(pickSpot(pts, 125, 100), 'rafters');      // 25 px off, inside the 28 px minimum
  assert.equal(pickSpot(pts, 131, 100), null);           // 31 px off: outside
  assert.equal(pickSpot(pts, 131, 100, 32), 'rafters');  // a larger minimum (touch) reaches it
});

test('pickSpot: big close-up glows use their drawn radius', () => {
  assert.equal(pickSpot([G('floor', 400, 400, 80)], 470, 400), 'floor');
});

test('pickSpot: the nearest glow wins when two overlap, and glows behind the camera never count', () => {
  const pts = [G('jumbotron', 100, 100, 40), G('rafters', 130, 100, 40)];
  assert.equal(pickSpot(pts, 112, 100), 'jumbotron');
  assert.equal(pickSpot(pts, 120, 100), 'rafters');
  assert.equal(pickSpot([G('tunnel', 50, 50, 40, false)], 50, 50), null);
});

test('pickSpot: empty or missing input is no pick', () => {
  assert.equal(pickSpot([], 0, 0), null);
  assert.equal(pickSpot(null, 0, 0), null);
});

test('isTap: short, still presses are taps; drags and long presses are not', () => {
  const d = (x, y, t, type = 'mouse') => ({ x, y, t, type });
  assert.equal(isTap(d(0, 0, 0), { x: 5, y: 5, t: 200 }), true);
  assert.equal(isTap(d(0, 0, 0), { x: 12, y: 0, t: 200 }), false);            // a mouse moving 12 px is a drag
  assert.equal(isTap(d(0, 0, 0, 'touch'), { x: 12, y: 0, t: 200 }), true);   // a finger wobbling 12 px is a tap
  assert.equal(isTap(d(0, 0, 0, 'touch'), { x: 20, y: 0, t: 200 }), false);
  assert.equal(isTap(d(0, 0, 0), { x: 0, y: 0, t: 900 }), false);             // long press
  assert.equal(isTap(null, { x: 0, y: 0, t: 0 }), false);
});

test('pressPoint times a press by when it happened (the event\'s timeStamp), not when a busy page got to it', () => {
  assert.deepEqual(pressPoint({ clientX: 10, clientY: 20, timeStamp: 1234.5, pointerType: 'touch' }, () => 5000),
    { x: 10, y: 20, t: 1234.5, type: 'touch' });
  // a 60 ms tap whose two ends the page handled 900 ms apart (its main thread was busy) is still a tap
  const down = pressPoint({ clientX: 0, clientY: 0, timeStamp: 100, pointerType: 'touch' }, () => 105);
  const up = pressPoint({ clientX: 0, clientY: 0, timeStamp: 160, pointerType: 'touch' }, () => 1005);
  assert.equal(isTap(down, up), true);
});

test('pressPoint falls back to the clock when the event has no usable timeStamp', () => {
  assert.equal(pressPoint({ clientX: 1, clientY: 2, pointerType: 'mouse' }, () => 42).t, 42);
  assert.equal(pressPoint({ clientX: 1, clientY: 2, timeStamp: 0, pointerType: 'mouse' }, () => 42).t, 42);
});
