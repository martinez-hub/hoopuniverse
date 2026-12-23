// Home page arena: the 3D arena above the plain list, each project a spot in it.
// Startup: ?list=1, no WebGL2 or prefers-reduced-motion keep the plain list (body data-arena="list"); otherwise,
// after the page has loaded, three-r170.js and arena-core.js are added as classic scripts, the arena is built
// from arena-data.json and projects.json, and body data-arena goes "loading" -> "ready" after the first frame.
// Any error puts the list back (data-arena="list") with one console.warn. home.js renders the list either way.
import { etDate, nextSlate, validateProjects, fmtTip, getJSON, loadLatest, loadProjects } from '../lib.js';
import { SPOT_PLACES, spotsFrom, tourStops, boardLines, startMode, fpsWatch, pickSpot, isTap, pressPoint } from './spots.js';
import { createWarmup } from './warmup.js';
import { crowdFigures, loadPeople } from './people.js';

const HERE = new URL('./', import.meta.url);        // assets/arena/
const HU = { orange: '#c2410c', ink: '#1b1712', cream: '#f2ece1', ball: '#e8590c' };
const FONT = 'system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const TOUR_KEY = 'hu-tour-seen';
const GLIDE_MS = 1200, IDLE_MS = 20000, LOAD_TIMEOUT_MS = 30000, PEOPLE_TIMEOUT_MS = 12000, WATCH_GRACE_MS = 2000, BOARD_GAMES = 7;
// The arena's printed text in place of the game-preview words (arena-core's `words` option).
const WORDS = {
  apron: 'HOOP UNIVERSE',
  led: ['HOOP UNIVERSE   •   ', 'HOOP UNIVERSE  •  BASKETBALL, MODELED  •  ',
    'MAKE SOME NOISE  •  {ab}  •  DE-FENSE  •  {ab}  •  GET LOUD  •  {ab}  •  '],
  banners: [['HOOP', 'UNIVERSE', 'EST. 2026'], ['LOUD', 'HOUSE', 'SECTION 1'], ['DEFEND', 'THE', 'FLOOR'], ['{ab}', 'FOREVER', '•'],
    ['SIXTH', 'FAN', 'NO. 00'], ['PUBLIC', 'DATA', 'ONLY'], ['EVERY', 'POSSESSION', 'COUNTS'], ['BASKETBALL', 'MODELED', 'HU']],
};

// World units are feet (arena-core: X = court x - 47, Y up, Z = court y - 25; the scorer's table is on +Z).
// Per spot: camera preset (pos, target, fov), glow sprite (glow, size), invisible pick box (pick: centre, size).
// The overview is wide, so the court and the high spots (board, banners) share the frame; spots are framed tighter.
// The overview camera's eye (44 ft) is level with the scoreboard, hung at BOARD_Y (arena-core's boardHeight; the
// game-preview arena hangs it at 70), so its screens, the whole court and the champion banners above it share the frame.
const OVERVIEW = { pos: [0, 44, 74], target: [0, 25, 0], fov: 61, maxFov: 72 };   // maxFov: portrait cap
const BOARD_Y = 46;     // screen centre: bottom of the board about 37 ft above the floor, top about 53 ft
const ROOF_Y = 104;     // arena-core's roof, where the hangers of the banners and jerseys end
const RAFTERS_Y = 70;   // centre of the champion banners (8 x 14 ft): above the board's top edge as seen from the overview
const WNBA_Y = 52;      // centre of the WNBA banner (12 x 18 ft) over the right end
// The retired jerseys (two, 6 x 8.25 ft) hang over the far right of the court: right of the scoreboard and below the
// champion banners as seen from the overview. At 390 px their glow is in frame, and the 24 runs off the right edge, as
// the champion banners do. Turned 15 degrees towards the overview.
const JERSEYS = { c: [28, 51.5, -30], rotY: -0.26, w: 6, h: 8.25, gap: 1.4 };
const SPOTS3D = {
  jumbotron: { pos: [0, 41, 50], target: [0, BOARD_Y - 2, 0], fov: 38, glow: [0, BOARD_Y - 14, 0], size: 8, pick: [[0, BOARD_Y - 1, 0], [25, 18, 25]] },
  // floor: from over the left half, so the scoreboard stays out of frame
  floor: { pos: [-30, 62, 33], target: [-30, 0, 5], fov: 38, glow: [-24, 5, -27], size: 7, pick: [[-26, 1, 0], [40, 2, 50]] },
  // rafters: seen from the side, because the jumbotron hangs on the straight line from the near side
  rafters: { pos: [27, 52, 32], target: [1, RAFTERS_Y - 5, -48], fov: 44, glow: [-30, RAFTERS_Y - 10, -48], size: 8, pick: [[0, RAFTERS_Y, -48], [98, 16, 4]] },
  'scorers-table': { pos: [0, 10, 6], target: [0, 5, 32], fov: 38, glow: [0, 9.5, 32], size: 6, pick: [[0, 4.5, 32.2], [14, 9, 4]] },
  'wnba-banner': { pos: [20, 46, 14], target: [56, WNBA_Y, 0], fov: 38, glow: [56, WNBA_Y - 11.5, 0], size: 7, pick: [[56, WNBA_Y, 0], [3, 20, 14]] },
  'center-court': { pos: [0, 30, 36], target: [0, 0, 0], fov: 38, glow: [0, 3, 0], size: 7, pick: [[0, 1, 0], [13, 2, 13]] },
  tunnel: { pos: [-23, 16, -8], target: [-23, 6, -46], fov: 38, glow: [-23, 6, -46], size: 6, pick: [[-23, 5, -45], [10, 10, 6]] },
  // jerseys: from in front of them, right of the scoreboard so it stays out of the way
  jerseys: { pos: [21.4, 49, -4], target: [26.4, 51, -30], fov: 38, glow: [28, 44.9, -30], size: 6, pick: [JERSEYS.c, [15, 9, 5]] },
};
// The 24 made-up banners round the back walls, thinned to 6 (ends and near side; the far side has the champions).
const BANNER_SLOTS = { left: [1, 2], right: [1, 2], near: [2, 5], far: [] };

const $ = id => document.getElementById(id);
const body = document.body;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let phase = 'off';        // off | loading | ready | failed
let wantArena = false;    // false once the visitor asks for the list
let warned = false;
let A = null;             // the built arena (see build())

// ------------------------------------------------------------------ startup and modes
let slowGL = false;   // WebGL drawn on the processor (no usable graphics chip): the arena leaves out its costly parts
function hasWebGL2() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    if (gl.getParameter) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      slowGL = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    }
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();   // free the probe context
    return true;
  } catch (e) { return false; }
}
const webgl = hasWebGL2();

function showList(offerArena, label) {
  wantArena = false;
  stopLoop();
  if (A) {   // the arena comes back at the whole arena, with no card, tour or glide left over
    closeCard();
    endTour(false);
    $('arena-slow').hidden = true;
    A.focus = null;
    // the camera only once the arena is built: a build that failed part-way has set A but not its controls
    if (phase === 'ready') glideTo(null, () => { if (A.motion) startIdle(false); }, true);
  }
  body.dataset.arena = 'list';
  const offer = $('arena-offer');
  if (offer) {
    offer.hidden = !offerArena;
    $('arena-offer-btn').textContent = label || 'Show the arena anyway';
  }
}

function warnOnce(err) {
  if (warned) return;
  warned = true;
  console.warn('Hoop Universe: the 3D arena could not start, showing the plain list.', String((err && err.message) || err));
}

function fail(err) {
  if (phase === 'failed') return;
  phase = 'failed';
  warnOnce(err);
  showList(false);
}

async function startArena() {   // under reduced motion (after "Show the arena anyway"): no orbit, instant camera moves
  if (!webgl) return;
  wantArena = true;
  const offer = $('arena-offer');
  if (offer) offer.hidden = true;
  if (phase === 'ready') { body.dataset.arena = 'ready'; startLoop(); return; }
  if (phase === 'failed') { showList(false); return; }
  body.dataset.arena = 'loading';
  if (phase === 'loading') return;
  phase = 'loading';
  const timer = setTimeout(() => fail(new Error('timed out loading the arena')), LOAD_TIMEOUT_MS);
  try {
    await pageLoaded();
    const [projects, data, people] = await Promise.all([
      loadProjects(),
      getJSON(new URL('arena-data.json', HERE), 'default'),
      loadPeople(new URL('people.bin', HERE), PEOPLE_TIMEOUT_MS).catch(err => { console.info('Hoop Universe: the arena opens without its people.', String((err && err.message) || err)); return null; }),
      loadScript('three-r170.js').then(() => loadScript('arena-core.js')),
    ]);
    if (phase !== 'loading') return;
    build(projects, data, people, !reduceMotion.matches);
    clearTimeout(timer);
    phase = 'ready';
    if (wantArena) startLoop();
    loadPicks();
  } catch (err) {
    clearTimeout(timer);
    fail(err);
  }
}

function pageLoaded() {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise(resolve => addEventListener('load', resolve, { once: true }));
}

const scripts = new Map();
function loadScript(name) {   // each classic script once: they declare top-level consts (THREE, R3A)
  if (!scripts.has(name)) {
    scripts.set(name, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL(name, HERE).href;
      s.async = false;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`${name} did not load`));
      document.head.appendChild(s);
    }));
  }
  return scripts.get(name);
}

// ------------------------------------------------------------------ canvases drawn for the scene
let ballCv = null;
function ballCanvas() {   // the Hoop Universe ball, from the favicon's shapes (64-unit viewBox), 8x
  if (ballCv) return ballCv;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const g = cv.getContext('2d');
  g.scale(8, 8);
  g.fillStyle = HU.ball;
  g.beginPath(); g.arc(32, 32, 29, 0, Math.PI * 2); g.fill();
  g.strokeStyle = HU.ink; g.lineWidth = 3;
  g.beginPath(); g.arc(32, 32, 29, 0, Math.PI * 2); g.stroke();
  g.stroke(new Path2D('M3 32h58M32 3v58M12 11c9 8 9 34 0 42M52 11c-9 8-9 34 0 42'));
  ballCv = cv;
  return cv;
}

function fitFont(g, text, weight, px, family, maxW) {
  g.font = `${weight} ${px}px ${family}`;
  const w = g.measureText(text).width;
  if (w > maxW) g.font = `${weight} ${Math.floor(px * maxW / w)}px ${family}`;
}

// FG% colour ramp for the floor: blue (cold) through pale yellow to red (hot), over 30% to 65%.
function heatColour(fg, alpha) {
  const stops = [[0.30, [40, 110, 200]], [0.47, [255, 226, 130]], [0.65, [230, 30, 20]]];
  const v = Math.min(0.65, Math.max(0.30, fg));
  const k = v <= stops[1][0] ? 0 : 1, a = stops[k], b = stops[k + 1], t = (v - a[0]) / (b[0] - a[0]);
  const c = a[1].map((x, i) => Math.round(x + (b[1][i] - x) * t));
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha.toFixed(3)})`;
}

// arena-core floorPaint: the league shot map on the left half-court, under the court lines.
function heatPainter(floor, through) {
  const hexes = (floor && floor.hexes) || [];
  return (g, X, Y, PXF) => {
    if (!hexes.length) return;
    const shares = hexes.map(h => h[2]).sort((a, b) => a - b);
    const ref = shares[Math.floor(0.9 * (shares.length - 1))] || shares[shares.length - 1];   // 90th percentile: one rim hex holds ~6%
    const r = (floor.hex_ft || 1.5) / Math.sqrt(3) * 0.93;   // circumradius, with a hairline gap
    g.save();
    const half = new Path2D();   // the left half-court, less the centre circle (the ball logo stays clean)
    half.rect(X(0), Y(0), X(47) - X(0), Y(50) - Y(0));
    half.arc(X(47), Y(25), 6 * PXF, 0, Math.PI * 2);
    g.clip(half, 'evenodd');
    g.fillStyle = 'rgba(28,20,14,.5)'; g.fill(half, 'evenodd');   // a dark wash, so the map reads over the lane paint
    for (const [x, y, share, fg] of hexes) {
      g.fillStyle = heatColour(fg, 0.4 + 0.55 * Math.sqrt(Math.min(1, share / ref)));
      g.beginPath();
      for (let k = 0; k < 6; k++) {   // pointy along the court's length, as on the shots page
        const a = k * Math.PI / 3, px = X(x + r * Math.cos(a)), py = Y(y + r * Math.sin(a));
        if (k) g.lineTo(px, py); else g.moveTo(px, py);
      }
      g.closePath(); g.fill();
    }
    g.restore();
    // label on the near apron, upright for the default view
    g.fillStyle = 'rgba(255,255,255,.8)'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${0.85 * PXF}px ${MONO}`;
    g.fillText(`LEAGUE SHOTS ${floor.season || ''}${through ? ', THROUGH ' + through : ''}`.toUpperCase(), X(31), Y(52.4));
  };
}

function boardCanvas() { const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 600; return cv; }

// The jumbotron: the next slate's picks from boardLines(), or a short message. Up to four games get a tall row each, with the
// favourite's chance as a bar in its colours; more games share the screen as plain lines.
function drawBoard(info, note, more) {
  const cv = A.board, g = cv.getContext('2d'), W = cv.width, H = cv.height, top = 92, foot = 62, n = info.lines.length;
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#10131b'); bg.addColorStop(1, '#05060a');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.fillStyle = HU.orange; g.fillRect(0, 0, W, top);
  g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(0, top - 6, W, 6);
  g.textBaseline = 'middle'; g.textAlign = 'left';
  g.fillStyle = '#fff'; fitFont(g, info.title, 800, 58, FONT, W * 0.6); g.fillText(info.title, 44, 46);
  g.textAlign = 'right'; g.font = `700 26px ${FONT}`; g.fillStyle = 'rgba(255,255,255,.9)'; g.fillText("FAVOURITE'S WIN CHANCE", W - 44, 46);
  g.textAlign = 'left';
  if (n && n <= 4 && info.games) {
    const step = (H - top - foot) / n, big = Math.min(74, step * 0.4);
    info.games.forEach((b, i) => {
      const y = top + step * i, x = 44, w = W - 88, bar = Math.min(22, step * 0.14), yb = y + step * 0.76;
      if (i) { g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(x, y, w, 2); }
      g.fillStyle = '#fff'; fitFont(g, info.lines[i].split(' · ')[0], 800, big, FONT, w * 0.52); g.textAlign = 'left'; g.fillText(info.lines[i].split(' · ')[0], x, y + step * 0.42);
      g.fillStyle = '#c9ced8'; fitFont(g, info.lines[i].split(' · ')[1], 700, Math.min(40, big * 0.62), FONT, w * 0.46); g.textAlign = 'right'; g.fillText(info.lines[i].split(' · ')[1], x + w, y + step * 0.42);
      if (b.prob == null) return;
      g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(x, yb - bar / 2, w, bar);
      g.fillStyle = b.color; g.fillRect(x, yb - bar / 2, w * b.prob, bar);
      g.fillStyle = '#fff'; g.fillRect(x + w * b.prob - 3, yb - bar / 2 - 5, 6, bar + 10);
    });
  } else if (n) {   // large, so the lines read as text from the overview too
    const step = Math.min(62, (H - top - foot) / n);
    info.lines.forEach((ln, i) => {
      if (i % 2) { g.fillStyle = 'rgba(255,255,255,.055)'; g.fillRect(0, top + step * i, W, step); }
      g.fillStyle = '#ffffff';
      fitFont(g, ln, 700, Math.min(48, step * 0.8), MONO, W - 88);
      g.fillText(ln, 44, top + step * (i + 0.54));
    });
  } else {
    g.textAlign = 'center'; g.fillStyle = '#ffb432';
    fitFont(g, note, 700, 44, FONT, W - 96); g.fillText(note, W / 2, H / 2);
  }
  g.fillStyle = '#aab0ba'; g.textAlign = 'center'; g.font = `600 24px ${FONT}`;
  g.fillText(`TIMES ET${more ? ` · +${more} MORE ON THE PREDICTIONS PAGE` : ''} · FOR FUN, NOT BETTING ADVICE`, W / 2, H - 28, W - 60);
  A.boardTex.needsUpdate = true;
}

// A team colour bright enough to read as a bar on the dark screen.
function onScreen(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return HU.ball;
  const c = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)), light = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], k = light < 120 ? (120 - light) / (255 - light) : 0;
  return `rgb(${c.map(v => Math.round(v + (255 - v) * k)).join(',')})`;
}

async function loadPicks() {
  const fmtTime = iso => fmtTip(iso).replace(' ET', '');   // "TIMES ET" is in the footer
  try {
    const latest = await loadLatest();
    const now = new Date(), today = etDate(now);
    const slate = nextSlate(latest, today, now.getTime());
    const info = boardLines(slate, BOARD_GAMES, { fmtTime, today });
    const teams = Object.values((latest && latest.teams) || {}), colour = ab => onScreen((teams.find(t => t && t.abbr === ab) || {}).color);
    info.games = slate.games.slice(0, info.lines.length).map(g => ({ prob: g.prob, color: colour(g.fav) }));
    if (A) drawBoard(info, 'NEW PICKS AFTER THE MORNING UPDATE', Math.max(0, slate.games.length - info.lines.length));
  } catch (e) {
    if (A) drawBoard({ title: 'PICKS', lines: [] }, 'SEE THE PREDICTIONS PAGE', 0);   // the list below says what failed
  }
}

// A hanging banner canvas: lines of [text, weight, px, colour], with a swallow-tail cut at the bottom.
function bannerCanvas(w, h, bg, trim, lines) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = trim; g.fillRect(14, 14, w - 28, 8); g.fillRect(14, h - 70, w - 28, 8);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [text, weight, px, colour, y] of lines) {
    g.fillStyle = colour; fitFont(g, text, weight, px, FONT, w - 36); g.fillText(text, w / 2, y);
  }
  g.globalCompositeOperation = 'source-atop';   // soft folds, so it reads as cloth under the lights
  const fold = g.createLinearGradient(0, 0, w, 0);
  [.16, 0, .1, 0, .13, 0, .18].forEach((a, i) => fold.addColorStop(i / 6, `rgba(0,0,0,${a})`));
  g.fillStyle = fold; g.fillRect(0, 0, w, h);
  const drop = g.createLinearGradient(0, 0, 0, h); drop.addColorStop(0, 'rgba(255,240,215,.13)'); drop.addColorStop(0.35, 'rgba(255,240,215,0)'); drop.addColorStop(1, 'rgba(0,0,0,.2)');
  g.fillStyle = drop; g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000';
  g.beginPath(); g.moveTo(0, h); g.lineTo(w / 2, h - 40); g.lineTo(w, h); g.closePath(); g.fill();
  return cv;
}

// A hung jersey, 256 x 352 (the 6 x 8.25 ft plane), drawn like the Lakers' retired jerseys in their rafters: the gold
// home top seen from the back, purple neck and armhole trim with a white stripe, the name arched over a purple number
// outlined in white. Team colours and lettering only, no logos.
const LAKERS = { gold: '#fdb927', purple: '#552583', white: '#f4f1ea' };
const BLOCK = '"Arial Black", "Helvetica Neue", Arial, sans-serif';
function jerseyCanvas(name, num) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 352;
  const g = cv.getContext('2d');
  const shape = () => {   // back view: a shallow neck, straps, deep armholes
    g.beginPath(); g.moveTo(66, 8); g.lineTo(98, 8); g.quadraticCurveTo(128, 30, 158, 8); g.lineTo(190, 8);
    g.quadraticCurveTo(196, 96, 242, 118); g.lineTo(242, 346); g.lineTo(14, 346); g.lineTo(14, 118);
    g.quadraticCurveTo(60, 96, 66, 8); g.closePath();
  };
  shape(); g.fillStyle = LAKERS.gold; g.fill();
  // trim: purple bands on the neck and armholes with a thin white stripe inside them (clipped to the jersey)
  g.save(); shape(); g.clip();
  const trim = (draw) => {
    g.lineCap = 'round'; g.strokeStyle = LAKERS.purple; g.lineWidth = 22; draw(); g.stroke();
    g.strokeStyle = LAKERS.white; g.lineWidth = 4; draw(); g.stroke();
  };
  trim(() => { g.beginPath(); g.moveTo(98, 8); g.quadraticCurveTo(128, 30, 158, 8); });
  trim(() => { g.beginPath(); g.moveTo(66, 8); g.quadraticCurveTo(60, 96, 14, 118); });
  trim(() => { g.beginPath(); g.moveTo(190, 8); g.quadraticCurveTo(196, 96, 242, 118); });
  g.restore();
  // a soft fold shadow down the sides, so it reads as cloth under the lights
  const fold = g.createLinearGradient(14, 0, 242, 0);
  fold.addColorStop(0, 'rgba(0,0,0,.18)'); fold.addColorStop(0.2, 'rgba(0,0,0,0)'); fold.addColorStop(0.8, 'rgba(0,0,0,0)');
  fold.addColorStop(1, 'rgba(0,0,0,.18)');
  g.save(); shape(); g.clip(); g.fillStyle = fold; g.fillRect(0, 0, 256, 352); g.restore();
  // the name, arched letter by letter over the number
  g.fillStyle = LAKERS.purple; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `900 27px ${BLOCK}`;
  const letters = [...name], R = 280, span = 0.5, cx = 128, cy = 128 + R;
  letters.forEach((ch, k) => {
    const a = -span / 2 + span * (letters.length === 1 ? 0.5 : k / (letters.length - 1));
    g.save(); g.translate(cx + R * Math.sin(a), cy - R * Math.cos(a)); g.rotate(a); g.fillText(ch, 0, 0); g.restore();
  });
  // the number: tall block figures, purple with a white outline
  g.save(); g.translate(128, 236); g.scale(0.78, 1.1);
  g.font = `900 128px ${BLOCK}`; g.lineJoin = 'round';
  g.strokeStyle = LAKERS.white; g.lineWidth = 14; g.strokeText(num, 0, 0);
  g.fillStyle = LAKERS.purple; g.fillText(num, 0, 0);
  g.restore();
  return cv;
}

// ------------------------------------------------------------------ building the scene
function build(projects, data, people, motion) {
  const errors = validateProjects(projects);
  if (errors.length) throw new Error('projects.json: ' + errors[0]);
  if (typeof THREE === 'undefined' || typeof R3A === 'undefined') throw new Error('arena scripts missing');
  const T3 = THREE;
  const spots = spotsFrom(projects);
  const has = id => spots.some(s => s.spot === id);
  const wrap = $('arena-wrap');
  const size = viewSize(wrap);
  // arena-core reads R3X when it draws the floor and the screens: no logos except our ball at centre court
  window.R3X = { LOGOS: false, logo: ab => (ab ? ballCanvas() : null), nickname: () => 'HOOP UNIVERSE' };
  const through = data.generated || {};
  R3A.init({
    w: size.w * size.pr, h: size.h * size.pr,
    home: { color: HU.orange, abbr: 'HU' }, away: { color: HU.ink, abbr: 'HU' },
    words: WORDS, floorPaint: has('floor') ? heatPainter(data.floor, through.shots_through) : null,
    bannerKeep: (side, k) => (BANNER_SLOTS[side] || []).includes(k), boardHeight: BOARD_Y, show: !slowGL, lightCrowd: slowGL || innerWidth < 600, crowd: people && crowdFigures(people),
  });
  R3A.updateNets(() => ({}));   // the nets are shaped only by updateNets: give them their rest shape once
  const camera = R3A.camera, scene = R3A.scene, canvas = R3A.canvas;
  canvas.className = 'arena-canvas';
  $('arena').appendChild(canvas);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail(new Error('WebGL context lost')); });
  A = { spots, camera, scene, canvas, motion, glows: [], picks: [], board: boardCanvas(), stops: tourStops(spots),
    card: null, tour: -1, glide: null, hover: null, focus: null, lastInput: 0, readyAt: 0, watch: fpsWatch(), size };
  A.boardTex = R3A.setBoardCanvas(A.board);
  drawBoard({ title: 'PICKS', lines: [] }, 'LOADING THE NEXT GAMES', 0);
  const MAIN_ONLY = 1;   // arena-core layer: drawn by the main camera, not by the floor mirror
  const addFlat = (cv, w, h, pos, rotY, gain = 0.8) => {
    const tex = new T3.CanvasTexture(cv); tex.colorSpace = T3.SRGBColorSpace; tex.anisotropy = 4;
    const m = new T3.Mesh(new T3.PlaneGeometry(w, h), new T3.MeshBasicMaterial({ map: tex, side: T3.DoubleSide, alphaTest: 0.5, color: new T3.Color(gain, gain, gain) }));
    m.position.set(...pos); m.rotation.y = rotY; m.layers.set(MAIN_ONLY); scene.add(m);
    return m;
  };
  const dark = new T3.MeshBasicMaterial({ color: 0x15161a });
  const addBox = (sx, sy, sz, pos) => { const m = new T3.Mesh(new T3.BoxGeometry(sx, sy, sz), dark); m.position.set(...pos); m.layers.set(MAIN_ONLY); scene.add(m); return m; };
  // rafters: the recent champions, newest at the left as seen from the court
  if (has('rafters') && data.banners && data.banners.length) {
    const n = data.banners.length, pitch = 9.4, half = Math.ceil(n / 2), gap = 11;   // half on each side of the scoreboard's cables
    const x = k => (k < half ? -gap - (half - 1 - k) * pitch - 4 : gap + (k - half) * pitch + 4);
    data.banners.forEach((b, k) => {
      const cv = bannerCanvas(256, 448, '#1d1813', HU.orange, [['NBA CHAMPIONS', 700, 24, '#ff8a4c', 70], [b.season, 800, 58, '#fff6e6', 170],
        [String(b.team).toUpperCase(), 800, 46, '#fff6e6', 250]]);
      addFlat(cv, 8, 14, [x(k), RAFTERS_Y, -48], 0, 0.95);
    });
    const bar = RAFTERS_Y + 7.2;
    for (const [a, b] of [[x(0) - 5, x(half - 1) + 5], [x(half) - 5, x(n - 1) + 5]]) {
      addBox(b - a, 0.3, 0.3, [(a + b) / 2, bar, -48]);
      for (const at of [a + 0.5, b - 0.5]) addBox(0.1, ROOF_Y - bar, 0.1, [at, (ROOF_Y + bar) / 2, -48]);
    }
  }
  // scorer's table: a draft board facing the court
  if (has('scorers-table')) {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 384;
    const g = cv.getContext('2d');
    g.fillStyle = '#08090b'; g.fillRect(0, 0, 1024, 384);
    g.fillStyle = HU.orange; g.fillRect(0, 0, 1024, 84);
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.font = `800 52px ${FONT}`; g.fillText('DRAFT BOARD', 32, 44);
    g.textAlign = 'right'; g.font = `700 26px ${FONT}`; g.fillText('PICKS AND THE COMBINE', 992, 44);
    g.textAlign = 'center'; g.font = `700 30px ${MONO}`;
    for (let i = 0; i < 30; i++) {
      const col = i % 15, row = Math.floor(i / 15), x = 24 + col * 65.3, y = 112 + row * 134;
      g.fillStyle = '#1c1e24'; g.fillRect(x, y, 58, 112);
      g.fillStyle = i < 14 ? '#ffb432' : '#c9ccd3'; g.fillText(String(i + 1), x + 29, y + 30);
      g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(x + 10, y + 62, 38, 6); g.fillRect(x + 10, y + 80, 28, 6);
    }
    // two faces back to back, so it reads from the court and from the near-side stands; a thin frame between them
    addFlat(cv, 12, 4.5, [0, 4.95, 31.9], Math.PI, 0.9);
    addFlat(cv, 12, 4.5, [0, 4.95, 32.1], 0, 0.9);
    addBox(12.3, 4.8, 0.14, [0, 4.95, 32]);
  }
  // a WNBA banner hung over the right end of the court
  if (has('wnba-banner')) {
    const sp = spots.find(s => s.spot === 'wnba-banner');
    const cv = bannerCanvas(384, 576, HU.cream, HU.orange, [['WNBA', 800, 120, HU.orange, 150], ['GAME', 800, 54, HU.ink, 270],
      ['PREDICTOR', 800, 54, HU.ink, 335], [sp.status === 'experimental' ? 'EXPERIMENTAL' : '', 700, 30, HU.orange, 425]]);
    addFlat(cv, 12, 18, [56, WNBA_Y, 0], -Math.PI / 2, 0.75);
    addBox(0.15, ROOF_Y - (WNBA_Y + 9), 0.15, [56, (ROOF_Y + WNBA_Y + 9) / 2, 0]);
  }
  // the tunnel: a "Training room" sign over the far-side tunnel mouth
  if (has('tunnel')) {
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128;
    const g = cv.getContext('2d');
    g.fillStyle = HU.ink; g.fillRect(0, 0, 512, 128); g.fillStyle = HU.cream; g.textAlign = 'center'; g.textBaseline = 'middle';
    fitFont(g, 'TRAINING ROOM', 800, 64, FONT, 470); g.fillText('TRAINING ROOM', 256, 66);
    addFlat(cv, 8, 2, [-23, 10.4, -54.4], 0, 0.9);
  }
  // the retired jerseys: 8 and 24, hung from a dark bar like the jerseys in the Lakers' rafters
  if (has('jerseys')) {
    const J = JERSEYS, ax = [Math.cos(J.rotY), 0, -Math.sin(J.rotY)], off = (J.w + J.gap) / 2, top = J.c[1] + J.h / 2;
    ['8', '24'].forEach((num, k) => {
      const s = k ? off : -off, pos = [J.c[0] + ax[0] * s, J.c[1], J.c[2] + ax[2] * s];
      addFlat(jerseyCanvas('BRYANT', num), J.w, J.h, pos, J.rotY, 0.85);
    });
    const bar = addBox(2 * J.w + J.gap + 1.2, 0.35, 0.35, [J.c[0], top + 0.25, J.c[2]]);
    bar.rotation.y = J.rotY;
    for (const s of [-1, 1]) {   // two thin hangers from the bar's ends up to the roof
      const x = J.c[0] + ax[0] * s * (J.w + J.gap / 2), z = J.c[2] + ax[2] * s * (J.w + J.gap / 2);
      addBox(0.06, ROOF_Y - top, 0.06, [x, (ROOF_Y + top) / 2, z]);
    }
  }
  // spots: a pulsing ring marker (main camera only) and an invisible pick box (layer 0, which the raycaster tests)
  const glowTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d');   // a bright ring and dot on a soft dark disc, so it reads on the pale floor and on the dark seats
    const shade = g.createRadialGradient(64, 64, 0, 64, 64, 60); shade.addColorStop(0, 'rgba(24,12,4,.5)'); shade.addColorStop(0.62, 'rgba(24,12,4,.42)'); shade.addColorStop(1, 'rgba(24,12,4,0)');
    g.fillStyle = shade; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = 'rgba(255,170,86,.55)'; g.lineWidth = 11; g.beginPath(); g.arc(64, 64, 36, 0, 2 * Math.PI); g.stroke();
    g.strokeStyle = '#ffe9cf'; g.lineWidth = 5.5; g.beginPath(); g.arc(64, 64, 36, 0, 2 * Math.PI); g.stroke();
    g.fillStyle = 'rgba(255,170,86,.6)'; g.beginPath(); g.arc(64, 64, 13, 0, 2 * Math.PI); g.fill();
    g.fillStyle = '#ffe9cf'; g.beginPath(); g.arc(64, 64, 9.5, 0, 2 * Math.PI); g.fill();
    return new T3.CanvasTexture(cv);
  })();
  const pickMat = new T3.MeshBasicMaterial();
  spots.forEach((s, i) => {
    const d = SPOTS3D[s.spot];
    const glow = new T3.Sprite(new T3.SpriteMaterial({ map: glowTex, color: new T3.Color(1.25, 1.18, 1.1), depthWrite: false, transparent: true }));
    glow.position.set(...d.glow); glow.scale.setScalar(d.size); glow.layers.set(MAIN_ONLY); glow.userData = { spot: s.spot, base: d.size, phase: i * 0.9 };
    scene.add(glow); A.glows.push(glow);
    const pick = new T3.Mesh(new T3.BoxGeometry(...d.pick[1]), pickMat);
    pick.position.set(...d.pick[0]); pick.visible = false; pick.userData.spot = s.spot;
    scene.add(pick); A.picks.push(pick);
  });
  if (people) A.warmup = createWarmup({ T3, scene, asset: people, light: slowGL || innerWidth < 600, make: (w, h) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv; } });
  // camera and controls. Zoom is off so the mouse wheel and vertical swipes still scroll the page down to the list;
  // a tap on a spot is the way in.
  const start = presetFor(null);
  A.view = OVERVIEW;
  camera.position.copy(start.pos);
  camera.fov = start.fov; camera.near = 1; camera.far = 700; camera.updateProjectionMatrix();
  const controls = new THREE_ADDONS.OrbitControls(camera, canvas);
  controls.target.copy(start.target);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, enableZoom: false, rotateSpeed: 0.55,
    minDistance: 10, maxDistance: 105, minPolarAngle: 0.08 * Math.PI, maxPolarAngle: 0.47 * Math.PI, autoRotate: false });
  canvas.style.touchAction = 'pan-y pinch-zoom';   // OrbitControls sets "none"; sideways drags orbit, vertical ones scroll
  controls.update();
  controls.addEventListener('start', () => { A.lastInput = performance.now(); A.idle = null; });
  A.controls = controls;
  A.up = new T3.Vector3(0, 1, 0);
  A.idle = null;
  if (motion) startIdle(false);
  A.raycaster = new T3.Raycaster();
  wireScene();
  buildSpotList();
  observeView(wrap);
}

function viewSize(wrap) {
  const w = Math.max(1, wrap.clientWidth), h = Math.max(1, wrap.clientHeight);
  const pr = innerWidth < 600 ? 1 : Math.min(devicePixelRatio || 1, 1.5);
  return { w, h, pr };
}

// vertical field of view for a view (base fov, optional cap): wider on narrow and portrait screens, so the width still fits
function fovFor(aspect, view) {
  const base = view.fov, cap = view.maxFov || base * 1.4;
  return aspect >= 1.3 ? base : Math.min(cap, base * Math.pow(1.3 / aspect, 0.5));
}

// ------------------------------------------------------------------ camera moves
function bowlD(x, z) {   // signed distance (ft) outside the lower bowl's inner edge (64 x 38 ft half-sizes, 18 ft corners)
  const qx = Math.abs(x) - 46, qz = Math.abs(z) - 20;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - 18;
}
function clampInside(p) {   // keep the camera in the bowl: in front of the upper deck, above the seats, below the roof
  for (let i = 0; i < 40 && bowlD(p.x, p.z) > 36; i++) { p.x *= 0.97; p.z *= 0.97; }
  const d = bowlD(p.x, p.z);
  p.y = Math.min(96, Math.max(p.y, d > 0 ? 9 + d * 0.48 : 4));
}

function presetFor(id) {
  const T3 = THREE, d = id ? SPOTS3D[id] : OVERVIEW;
  const target = new T3.Vector3(...d.target), pos = new T3.Vector3(...d.pos);
  const aspect = A.size.w / A.size.h;
  if (aspect < 1) pos.sub(target).multiplyScalar(1 + (1 - aspect) * 0.6).add(target);   // portrait: step back
  clampInside(pos);
  const fov = fovFor(aspect, d);
  if (aspect < 1 && id) {   // phones: the card covers the bottom third, so aim a little below the spot to lift it in the frame
    const dir = target.clone().sub(pos), right = new T3.Vector3().crossVectors(dir, new T3.Vector3(0, 1, 0)).normalize();
    dir.applyAxisAngle(right, -fov * 0.16 * Math.PI / 180);
    target.copy(pos).add(dir);
  }
  return { pos, target, high: target.y > 30, view: d, fov };
}

// instant: jump there with no glide (as under reduced motion).
function glideTo(id, done, instant) {
  const to = presetFor(id), c = A.controls;
  c.enabled = false; A.idle = null;
  c.maxPolarAngle = Math.PI * (to.high ? 0.64 : 0.47);
  c.maxDistance = Math.max(105, to.pos.distanceTo(to.target) + 5);
  A.view = to.view;
  if (!id) A.dragged = false;   // heading home: the visitor's own look-around is over
  const finish = () => { A.glide = null; c.enabled = true; c.update(); if (done) done(); };
  const there = A.camera.position.distanceTo(to.pos) < 0.5 && c.target.distanceTo(to.target) < 0.5;
  if (instant || !A.motion || there) {
    A.camera.position.copy(to.pos); c.target.copy(to.target); A.camera.lookAt(c.target);
    A.camera.fov = to.fov; A.camera.updateProjectionMatrix();
    finish();
    return;
  }
  A.glide = { t0: performance.now(), from: { pos: A.camera.position.clone(), target: c.target.clone(), fov: A.camera.fov }, to, finish };
}

function tickGlide(now) {
  const gl = A.glide;
  if (!gl) return false;
  const t = Math.min(1, (now - gl.t0) / GLIDE_MS), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  A.camera.position.lerpVectors(gl.from.pos, gl.to.pos, e);
  A.controls.target.lerpVectors(gl.from.target, gl.to.target, e);
  A.camera.lookAt(A.controls.target);
  A.camera.fov = gl.from.fov + (gl.to.fov - gl.from.fov) * e; A.camera.updateProjectionMatrix();
  if (t >= 1) gl.finish();
  return true;
}

// ------------------------------------------------------------------ card, spot list, tour
function spotById(id) { return A.spots.find(s => s.spot === id); }

function openCard(id, opts = {}) {
  const s = spotById(id);
  if (!s) return;
  A.card = id;
  const card = $('arena-card');
  const inTour = A.tour >= 0;
  $('arena-card-kicker').textContent = inTour ? `Tour · ${A.tour + 1} of ${A.stops.length}` : `On ${SPOT_PLACES[id]}`;
  $('arena-card-title').textContent = s.title;
  $('arena-card-blurb').textContent = s.blurb;
  $('arena-card-badge').hidden = s.status !== 'experimental';
  const enter = $('arena-card-enter');
  enter.href = s.href;
  enter.setAttribute('aria-label', `Enter: ${s.title}`);
  const next = $('arena-card-next');
  next.hidden = !inTour;
  next.textContent = inTour && A.tour === A.stops.length - 1 ? 'Done' : 'Next';
  card.hidden = false;
  $('arena-wrap').dataset.card = '1';
  if (A.size.w >= 600) R3A.setDof(A.camera.position.distanceTo(A.controls.target));
  if (opts.focus) (inTour ? next : enter).focus({ preventScroll: true });
}

// Hides the card and resets what an open card sets (data-card, which hides the chips, and the depth of field) even
// when no card is open, so every way out of a card or the tour ends in the same state. With restoreFocus, a card
// that was opened from its chip by keyboard gives focus back to that chip; returns whether it did.
function closeCard(restoreFocus) {
  if (!A) return false;
  const id = A.card, opener = A.opener;
  A.card = null;
  A.opener = null;
  $('arena-card').hidden = true;
  $('arena-wrap').dataset.card = '';
  R3A.setDof(0);
  if (!id) return false;
  A.lastInput = performance.now();
  const btn = restoreFocus && opener === id && document.querySelector(`#arena-spots [data-spot="${id}"]`);
  if (!btn) return false;
  btn.focus({ preventScroll: true });
  return true;
}

// push: a visitor's own pick (a tap or a chip) gets one history entry, ?spot=<id>, so Back (the browser button or
// the phone's back gesture) returns to the whole arena instead of leaving the site. Later picks replace that entry.
// chipKey: opened from its chip by keyboard (closing it by keyboard then focuses that chip again).
function showSpot(id, focus, push, chipKey) {
  if (A.tour >= 0) endTour(true);
  closeCard(false);
  A.opener = chipKey ? id : null;
  A.lastInput = performance.now();
  if (push) {
    const url = `${location.pathname}?spot=${encodeURIComponent(id)}`;
    try {
      if (history.state && history.state.huSpot) history.replaceState({ huSpot: id }, '', url);
      else history.pushState({ huSpot: id }, '', url);
    } catch (e) { /* history unavailable (sandboxed frame): the Whole arena button still works */ }
  }
  glideTo(id, () => openCard(id, { focus }));
}

// Back to the whole arena (the overview and its sway): the Whole arena button, the card's close button, Escape,
// a tap on empty space while zoomed in, and Back. With a spot entry in history, step back and let popstate do it.
function goHome(viaKeyboard) {
  if (!A) return;
  let state = null;
  try { state = history.state; } catch (e) { /* no history */ }
  if (state && state.huSpot) { A.homeFocus = viaKeyboard; history.back(); return; }
  homeNow(viaKeyboard);
  try { if (new URLSearchParams(location.search).has('spot')) history.replaceState(null, '', location.pathname); } catch (e) { /* no history */ }
}
function homeNow(viaKeyboard) {
  if (A.tour >= 0) endTour(false);
  // Before the glide home: focusing a chip runs its focus listener, which starts a glide to that chip's spot, and
  // the glide home below replaces it.
  const onChip = closeCard(viaKeyboard);
  A.focus = null;
  A.lastInput = performance.now();
  glideTo(null, () => { if (A.motion) startIdle(false); });
  if (viaKeyboard && !onChip) $('arena-wrap').focus({ preventScroll: true });
}

function buildSpotList() {
  const ul = $('arena-spots');
  ul.textContent = '';
  for (const s of A.spots) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'arena-spot-btn'; b.dataset.spot = s.spot;
    b.textContent = s.title;
    b.setAttribute('aria-label', `${s.title}, on ${SPOT_PLACES[s.spot]}`);
    b.addEventListener('focus', () => {   // Tab (not a click): fly to the spot, highlight it
      if (!b.matches(':focus-visible')) return;
      A.focus = s.spot;
      if (A.card !== s.spot && A.tour < 0) { closeCard(false); A.lastInput = performance.now(); glideTo(s.spot); }
    });
    b.addEventListener('blur', () => { if (A.focus === s.spot) A.focus = null; });
    b.addEventListener('click', e => showSpot(s.spot, e.detail === 0, true, e.detail === 0));   // Enter or Space: detail 0, focus the card
    li.appendChild(b); ul.appendChild(li);
  }
}

function tourSeen() { try { return localStorage.getItem(TOUR_KEY) === '1'; } catch (e) { return true; } }
function markTourSeen() { try { localStorage.setItem(TOUR_KEY, '1'); } catch (e) { /* private mode: the chip just comes back */ } }

function startTour(viaKeyboard) {
  markTourSeen();
  $('arena-tour-chip').hidden = true;
  if (!A.stops.length) return;
  closeCard(false);
  A.tour = 0;
  tourStep(viaKeyboard);
}
function tourStep(viaKeyboard) {
  const stop = A.stops[A.tour];
  $('arena-card').hidden = true;
  glideTo(stop.spot, () => { if (A.tour >= 0) openCard(stop.spot, { focus: viaKeyboard }); });
}
function tourNext(viaKeyboard) {
  if (A.tour < 0) return;
  if (A.tour >= A.stops.length - 1) { endTour(false); goHome(viaKeyboard); return; }   // Done: back to the whole arena
  A.tour += 1;
  A.card = null;   // data-card stays set, so the chips stay hidden between stops; closeCard resets it on any exit
  tourStep(viaKeyboard);
}
function endTour(keepCard) {
  if (!A || A.tour < 0) return;
  A.tour = -1;
  A.lastInput = performance.now();
  if (!keepCard) closeCard(false);
  else $('arena-card-next').hidden = true;
}

// ------------------------------------------------------------------ input
// Each glow's centre and drawn radius on screen (client px), for pickSpot. The bright ring sits at about 30% of
// the sprite's size from its centre.
function glowPoints() {
  const r = A.canvas.getBoundingClientRect(), v = new THREE.Vector3();
  const tanHalf = Math.tan(A.camera.fov * Math.PI / 360);
  return A.glows.map(gs => {
    v.copy(gs.position).project(A.camera);
    const dist = Math.max(0.1, A.camera.position.distanceTo(gs.position));
    return { spot: gs.userData.spot, x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height,
      r: (gs.scale.x * 0.3) / (dist * tanHalf) * (r.height / 2), front: v.z > -1 && v.z < 1 };
  });
}

function wireScene() {
  const { canvas } = A;
  let down = null;
  const ndc = e => {
    const r = canvas.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  // A click means the glow it lands on (what the visitor aims at), else whatever the spot's hit box covers
  // (the scoreboard's screens, a banner). Fingers get a bigger minimum target than a mouse.
  const pickAt = e => {
    const glow = pickSpot(glowPoints(), e.clientX, e.clientY, e.pointerType === 'mouse' ? 22 : 30);
    if (glow) return glow;
    A.raycaster.setFromCamera(ndc(e), A.camera);
    const hit = A.raycaster.intersectObjects(A.picks, false)[0];
    return hit ? hit.object.userData.spot : null;
  };
  canvas.addEventListener('pointerdown', e => {
    down = pressPoint(e);
    A.lastInput = performance.now();
  });
  canvas.addEventListener('pointercancel', () => { down = null; });
  canvas.addEventListener('pointerup', e => {
    const up = pressPoint(e);
    const tap = isTap(down, up), moved = !!down && Math.hypot(up.x - down.x, up.y - down.y) > 8;
    down = null;
    if (!tap) { if (moved) A.dragged = true; return; }   // a drag (looking around: offer the way home) or a long press
    const id = pickAt(e);
    if (id) showSpot(id, false, true);
    else if (A.tour < 0 && (A.card || A.view !== OVERVIEW)) goHome(false);
  });
  let pending = null;
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || down) return;
    if (!pending) requestAnimationFrame(() => { const id = pickAt(pending); A.hover = id; canvas.style.cursor = id ? 'pointer' : ''; pending = null; });
    pending = e;
  });
  canvas.addEventListener('pointerleave', () => { A.hover = null; canvas.style.cursor = ''; });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !A || phase !== 'ready' || body.dataset.arena !== 'ready') return;
    // Only from the arena or the page itself, not from the nav or a control in the list below. <main> counts as the
    // page: it takes focus after the skip link or a click on its text (tabindex="-1").
    const at = document.activeElement;
    if (at && at !== body && at !== document.querySelector('main') && !$('arena-wrap').contains(at)) return;
    if (A.tour >= 0 || A.card || A.view !== OVERVIEW || A.dragged) goHome(true);
  });
  $('arena-card-close').addEventListener('click', e => goHome(e.detail === 0));
  $('arena-home-btn').addEventListener('click', e => goHome(e.detail === 0));
  addEventListener('popstate', e => {   // Back or Forward between the whole arena and a spot
    // not while the plain list is shown: the arena comes back at the whole arena, as showList left it
    if (!A || phase !== 'ready' || body.dataset.arena === 'list') return;
    const id = e.state && e.state.huSpot;
    if (id && spotById(id)) showSpot(id, false, false);
    else homeNow(A.homeFocus);
    A.homeFocus = false;
  });
  $('arena-card-next').addEventListener('click', e => tourNext(e.detail === 0));
  $('arena-tour-chip').addEventListener('click', e => startTour(e.detail === 0));
  $('arena-slow-yes').addEventListener('click', () => showList(true, 'Back to the arena'));
  $('arena-slow-no').addEventListener('click', () => { $('arena-slow').hidden = true; });
}

// ------------------------------------------------------------------ the frame loop
let raf = 0, last = 0, inView = true;

function startLoop() {
  if (raf || !A || phase !== 'ready' || !wantArena || document.hidden || !inView) return;
  last = 0;
  raf = requestAnimationFrame(loop);
}
function stopLoop() { if (raf) cancelAnimationFrame(raf); raf = 0; }

// The idle motion: a slow sway round the overview (10 degrees each way, 48 s a cycle), not a full orbit, so the
// court, the scoreboard and the banners stay framed. Any input stops it; 20 s without input brings it back.
const SWAY_RAD = 10 * Math.PI / 180, SWAY_S = 48;
function startIdle(keepClock) {
  const p = presetFor(null);
  A.idle = { offset: p.pos.clone().sub(p.target), target: p.target, t0: keepClock && A.idle ? A.idle.t0 : performance.now() };
}
function tickIdle(now) {
  const a = SWAY_RAD * Math.sin(2 * Math.PI * ((now - A.idle.t0) / 1000) / SWAY_S);
  A.camera.position.copy(A.idle.offset).applyAxisAngle(A.up, a).add(A.idle.target);
  A.controls.target.copy(A.idle.target);
}

function loop(now) {
  raf = requestAnimationFrame(loop);
  const dt = last ? (now - last) / 1000 : 0;
  last = now;
  const c = A.controls;
  if (!tickGlide(now)) {
    if (A.idle) tickIdle(now);
    c.update(dt);
    clampInside(A.camera.position);
  }
  // idle: back to the overview and the sway after 20 s without input (not while a card or the tour is up)
  if (A.motion && !A.idle && !A.glide && !A.card && A.tour < 0 && !A.focus && now - A.lastInput > IDLE_MS) {
    glideTo(null, () => startIdle(false));
  }
  const away = A.view !== OVERVIEW || !!A.dragged;
  if (away !== A.away) {
    A.away = away;
    $('arena-home-btn').hidden = !away;
    if (away) $('arena-tour-chip').hidden = true;
    else if (A.readyAt && !tourSeen() && A.stops.length) $('arena-tour-chip').hidden = false;
  }
  const t = now / 1000;
  for (const gs of A.glows) {
    // hovered or keyboard-focused: larger and steady; the spot whose card is open: smaller and dim (it is in view)
    const lit = gs.userData.spot === A.hover || gs.userData.spot === A.focus, open = gs.userData.spot === A.card;
    const pulse = A.motion ? 0.5 + 0.5 * Math.sin(t * 2.4 + gs.userData.phase) : 0.6;
    const size = Math.min(gs.userData.base, A.camera.position.distanceTo(gs.position) * 0.12);   // no big blobs up close
    gs.scale.setScalar(size * (lit ? 1.15 : open ? 0.7 : 1) * (0.88 + 0.18 * pulse));
    gs.material.opacity = lit ? 1 : open ? 0.35 : 0.72 + 0.28 * pulse;
  }
  // the ribbons, the crowd and the warm-up move with the time: still under reduced motion
  const show = A.motion ? t : 0, hoop = A.warmup ? A.warmup.update(show, R3A.pixelsPerFoot) : {};
  R3A.updateNets(right => (right ? hoop : {}));
  R3A.frame(show, hoop.swish != null ? 0.17 * Math.min(1, hoop.swish / 0.4) * Math.exp(-hoop.swish / 0.9) : 0, { look: hoop.watch || [41.75, 10, 0] });   // a make draws some applause
  R3A.render();
  if (!A.readyAt) {
    A.readyAt = now;
    body.dataset.arena = 'ready';
    // ?spot=<id> opens that spot's card on load (for sharing); ?tour=1 starts the tour
    const q = new URLSearchParams(location.search), spot = q.get('spot');
    if (spot && spotById(spot)) showSpot(spot, false);
    else if (q.get('tour') === '1' && A.stops.length) startTour(false);
    else if (!tourSeen() && A.stops.length) $('arena-tour-chip').hidden = false;
  } else if (now - A.readyAt > WATCH_GRACE_MS && A.watch.tick(dt)) {
    $('arena-slow').hidden = false;
  }
}

function observeView(wrap) {
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopLoop(); else startLoop(); });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      inView = entries[entries.length - 1].isIntersecting;
      if (inView) startLoop(); else stopLoop();
    }).observe(wrap);
  }
  let queued = false;
  const apply = () => {
    queued = false;
    const s = viewSize(wrap);
    if (s.w === A.size.w && s.h === A.size.h && s.pr === A.size.pr) return;
    A.size = s;
    R3A.resize(s.w * s.pr, s.h * s.pr);
    A.camera.fov = fovFor(s.w / s.h, A.view); A.camera.updateProjectionMatrix();
    if (A.idle) startIdle(true);   // the overview depends on the aspect (portrait steps back)
    if (!raf && phase === 'ready' && wantArena) R3A.render();
  };
  if ('ResizeObserver' in window) new ResizeObserver(() => { if (!queued) { queued = true; requestAnimationFrame(apply); } }).observe(wrap);
  else addEventListener('resize', () => { if (!queued) { queued = true; requestAnimationFrame(apply); } });
}

// ------------------------------------------------------------------ page chrome: the Plain list button and the offer
function setNavHeight() {
  const nav = document.querySelector('.nav'), wrap = $('arena-wrap');
  if (nav && wrap) wrap.style.setProperty('--arena-nav', nav.offsetHeight + 'px');
}

function wireChrome() {
  setNavHeight();
  addEventListener('resize', setNavHeight);
  const btn = $('arena-list-btn');
  if (btn && !webgl) btn.hidden = true;   // with no WebGL the page is always the list, so there is nothing to switch
  if (btn) btn.addEventListener('click', e => {
    e.preventDefault();
    if (body.dataset.arena === 'list') { document.querySelector('main').scrollIntoView(); return; }
    showList(webgl, 'Back to the arena');
  });
  const offer = $('arena-offer-btn');
  if (offer) offer.addEventListener('click', () => { startArena(); scrollTo(0, 0); });   // the arena reappears above
}

// ------------------------------------------------------------------ ?debug=1: a read-only view for tools/click_check.mjs
// window.__huArena.glows(): where each glow is drawn (glowPoints(), client px); .state(): which view is up. The click
// check aims real mouse clicks and taps with these; they only read, never act. Decided once at load, because a spot's
// history entry (?spot=<id>) drops debug=1 from the URL. Without debug=1 nothing is exposed.
if (new URLSearchParams(location.search).get('debug') === '1') {
  const viewName = () => (A.view === OVERVIEW ? 'overview' : Object.keys(SPOTS3D).find(k => SPOTS3D[k] === A.view) || null);
  globalThis.__huArena = Object.freeze({
    glows: () => (A ? glowPoints() : []),
    state: () => (A ? { view: viewName(), card: A.card, away: !!A.away, tour: A.tour, glide: !!A.glide } : null),
  });
}

wireChrome();
const decision = startMode({ listParam: new URLSearchParams(location.search).get('list') === '1', webgl, reducedMotion: reduceMotion.matches });
if (decision.mode === 'list') showList(decision.offerArena);
else startArena();
