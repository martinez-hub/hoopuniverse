// Arena home: pure helpers (no DOM, no THREE), so Node can test them.
// Spots are the places in the arena a project can claim with "arena": {"spot": ...} in projects.json.

// New spots go at the end: tourStops() takes the first four present, so the order sets the first-visit tour.
export const SPOT_IDS = ['jumbotron', 'floor', 'rafters', 'scorers-table', 'wnba-banner', 'center-court', 'tunnel', 'jerseys'];

// How each spot is named in the keyboard list ("Predictions, on the scoreboard").
export const SPOT_PLACES = {
  jumbotron: 'the scoreboard', floor: 'the floor', rafters: 'the rafters', 'scorers-table': "the scorer's table",
  'wnba-banner': 'the WNBA banner', 'center-court': 'centre court', tunnel: 'the tunnel', jerseys: 'the retired jerseys',
};

// One entry per placed project, in SPOT_IDS order. Projects without a spot, and unknown spots, are left out;
// if two projects claim a spot (validateProjects reports that), the first one keeps it.
export function spotsFrom(projects) {
  const list = Array.isArray(projects) ? projects : [];
  const out = [];
  for (const spot of SPOT_IDS) {
    const p = list.find(q => q && q.arena && q.arena.spot === spot);
    if (p) out.push({ spot, slug: p.slug, title: p.title, blurb: p.blurb, href: p.href, status: p.status });
  }
  return out;
}

// The first-visit tour: up to 4 stops, jumbotron, floor, rafters, then the next present spot.
export function tourStops(spots) {
  const rank = s => SPOT_IDS.indexOf(s.spot);
  return (spots || []).filter(s => rank(s) >= 0).sort((a, b) => rank(a) - rank(b)).slice(0, 4);
}

const NAME_MAX = 26;
function truncate(s, n = NAME_MAX) {
  const t = String(s);
  return t.length <= n ? t : t.slice(0, n - 1) + '…';
}

const WEEKDAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

// The jumbotron's text from lib.nextSlate()'s output: a title ("TONIGHT" when the slate is today's, else its
// weekday) and one line per game, "OKC 62% · OKC at CHA 7:00 PM" ("no pick yet · ..." for a game without a win
// chance), at most maxGames lines. Canvas text, so no escaping; each team name is cut to 26 characters.
// opts.fmtTime(isoStart) formats the tip time (left off when absent or when it gives ''); opts.today is today's
// US Eastern date, YYYY-MM-DD.
export function boardLines(slate, maxGames, opts = {}) {
  const games = (slate && slate.games) || [];
  if (!games.length) return { title: 'NO GAMES', lines: [] };
  const n = Number.isFinite(maxGames) ? Math.max(0, Math.floor(maxGames)) : games.length;
  const title = slate.date === opts.today ? 'TONIGHT' : WEEKDAYS[new Date(slate.date + 'T12:00:00Z').getUTCDay()];
  const lines = games.slice(0, n).map(g => {
    const tip = opts.fmtTime ? opts.fmtTime(g.start) : '';
    const time = tip ? ' ' + tip : '';
    const pick = g.prob == null ? 'no pick yet' : `${truncate(g.fav)} ${Math.round(g.prob * 100)}%`;
    return `${pick} · ${truncate(g.away)} at ${truncate(g.home)}${time}`;
  });
  return { title, lines };
}

// List or arena at startup. No WebGL always means the list, with no offer; ?list=1 and prefers-reduced-motion
// mean the list plus a "Show the arena anyway" button (arena-home.js starts the arena from that button).
export function startMode({ listParam = false, webgl = false, reducedMotion = false } = {}) {
  if (!webgl) return { mode: 'list', reason: 'no-webgl', offerArena: false };
  if (listParam) return { mode: 'list', reason: 'param', offerArena: true };
  if (reducedMotion) return { mode: 'list', reason: 'reduced-motion', offerArena: true };
  return { mode: 'arena', reason: null, offerArena: false };
}

// Frame-rate watchdog: feed it each frame's duration in seconds; tick() returns true once, when the frame rate
// has stayed under minFps for `seconds` in a row (measured over half-second windows). A gap longer than maxGap
// (a hidden tab, a stall) resets it rather than counting as slow.
export function fpsWatch({ minFps = 20, seconds = 3, windowS = 0.5, maxGap = 1 } = {}) {
  let frames = 0, time = 0, slow = 0, tripped = false;
  return {
    tick(dt) {
      if (tripped) return false;
      if (!(dt > 0) || dt > maxGap) { frames = 0; time = 0; slow = 0; return false; }
      frames += 1; time += dt;
      if (time < windowS) return false;
      slow = frames / time < minFps ? slow + time : 0;
      frames = 0; time = 0;
      if (slow >= seconds - 1e-9) { tripped = true; return true; }
      return false;
    },
    get tripped() { return tripped; },
  };
}

// Which spot a click or tap at (x, y) means, by where the glows are drawn (CSS px). points: one per spot,
// {spot, x, y, r, front}: the glow's projected centre, its on-screen radius, and whether it is in front of the
// camera. A glow counts within max(r, minR) of its centre, so small far-away glows still get a finger-sized
// target; when two overlap, the nearest centre wins. Returns the spot id or null.
export function pickSpot(points, x, y, minR = 28) {
  let best = null, bestD = Infinity;
  for (const p of points || []) {
    if (!p || !p.front) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= Math.max(p.r || 0, minR) && d < bestD) { best = p.spot; bestD = d; }
  }
  return best;
}

// One end of a press, {x, y, t, type}, for isTap. t is when it happened (the event's timeStamp), not when the
// handler ran: on a busy main thread a 60 ms tap's two ends can be handled 900 ms apart, which is not a long press.
export function pressPoint(e, now = () => performance.now()) {
  const t = Number.isFinite(e.timeStamp) && e.timeStamp > 0 ? e.timeStamp : now();
  return { x: e.clientX, y: e.clientY, t, type: e.pointerType };
}

// Was a press a tap rather than a drag or a long press? down {x, y, t, type} from pointerdown (type is the
// pointerType), up {x, y, t} from pointerup. Fingers and pens wobble, so they get more slack than a mouse.
export function isTap(down, up, { mouseSlop = 8, touchSlop = 16, maxMs = 700 } = {}) {
  if (!down || !up) return false;
  const slop = down.type === 'mouse' ? mouseSlop : touchSlop;
  return Math.hypot(up.x - down.x, up.y - down.y) <= slop && up.t - down.t <= maxMs;
}
