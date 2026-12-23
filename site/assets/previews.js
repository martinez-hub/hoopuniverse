// Game Previews index: pure helpers (Node-tested) plus the page's start-up when loaded in a browser.
// The list comes from previews/manifest.json, written by the deploy; it never carries an outcome or a probability.
import { escapeHTML, etDate, fmtTip, fmtDay } from './lib.js';

export const UNAVAILABLE = 'Game Previews are unavailable for now.';
export const SIMULATED = 'Simulated, not real';   // on every card

// Each team's color, for the two abbreviation marks that tell the cards apart. A team not listed gets a plain mark.
export const TEAM_COLORS = {
  ATL: '#c8102e', BKN: '#000000', BOS: '#008348', CHA: '#008ca8', CHI: '#ce1141', CLE: '#860038', DAL: '#0064b1', DEN: '#0e2240',
  DET: '#1d428a', GS: '#fdb927', HOU: '#ce0e2d', IND: '#0c2340', LAC: '#12173f', LAL: '#552583', MEM: '#5d76a9', MIA: '#98002e',
  MIL: '#00471b', MIN: '#266092', NO: '#0a2240', NY: '#1d428a', OKC: '#007ac1', ORL: '#0150b5', PHI: '#1d428a', PHX: '#29127a',
  POR: '#e03a3e', SA: '#000000', SAC: '#5a2d81', TOR: '#d91244', UTAH: '#4e008e', WSH: '#e31837',
};

// Black or white, whichever has the higher contrast on a #rrggbb color (always 4.5:1 or more).
export function inkOn(color) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? '#fff' : '#000';
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^\d{1,12}$/;
const ABBR = /^[A-Z]{2,4}$/;
const TIP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const name = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 40;

// The ET date `n` days after a YYYY-MM-DD date.
const shift = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

// [{ date, label, when, games: [{ id, title, away, home, tip, href }] }]. `today` is the ET date: its games come first,
// then any later day (nearest first), then the past days, newest first; games go by tip then id. `when` is 'Today',
// 'Tomorrow', 'Yesterday' or ''.
// Anything malformed is left out; a bad manifest gives []. `report` (optional) gets { kept, total, reason }: the
// games kept, the games listed, and why the manifest gave nothing ('' when it is well formed, even with no games).
export function groupPreviews(manifest, report = {}, today = etDate(new Date())) {
  if (!manifest || typeof manifest !== 'object' || manifest.schema !== 1 || !Array.isArray(manifest.games)) {
    Object.assign(report, { kept: 0, total: 0, reason: 'not a schema 1 manifest' });
    return [];
  }
  const ok = manifest.games.filter(g => g && typeof g === 'object' && DATE.test(g.date) && ID.test(g.id) && TIP.test(g.tip_utc)
    && ABBR.test(g.away) && ABBR.test(g.home) && name(g.away_name) && name(g.home_name));
  const total = manifest.games.length;
  Object.assign(report, { kept: ok.length, total, reason: total && !ok.length ? `0 of ${total} games kept` : '' });
  const byDate = new Map();
  for (const g of ok) {
    if (!byDate.has(g.date)) byDate.set(g.date, []);
    byDate.get(g.date).push(g);
  }
  const days = [...byDate.keys()].sort();
  const near = { [today]: 'Today', [shift(today, 1)]: 'Tomorrow', [shift(today, -1)]: 'Yesterday' };
  return [...days.filter(d => d >= today), ...days.filter(d => d < today).reverse()].map(date => ({
    date,
    label: fmtDay(date),
    when: near[date] || '',
    games: byDate.get(date)
      .sort((a, b) => (a.tip_utc === b.tip_utc ? Number(a.id) - Number(b.id) : (a.tip_utc < b.tip_utc ? -1 : 1)))
      .map(g => ({
        id: g.id,
        title: `${g.away_name} at ${g.home_name}`,
        away: g.away,
        home: g.home,
        tip: fmtTip(g.tip_utc),
        href: `${g.date}/${g.id}/?style=3d`,
      })),
  }));
}

function mark(abbr) {
  const color = TEAM_COLORS[abbr];
  return `<b${color ? ` style="background:${color};color:${inkOn(color)}"` : ''}>${escapeHTML(abbr)}</b>`;
}

function cardHTML(g) {
  return `<a class="card pv-card" href="${escapeHTML(g.href)}"><span class="pv-marks" aria-hidden="true">${mark(g.away)}${mark(g.home)}</span>` +
    `<span class="card-title">${escapeHTML(g.title)}</span><span class="pv-tip">${escapeHTML(g.tip)}</span><span class="pv-sim">${SIMULATED}</span></a>`;
}

export function previewsHTML(groups) {
  if (!Array.isArray(groups) || !groups.length) return `<p class="empty">${escapeHTML(UNAVAILABLE)}</p>`;
  const note = groups.some(day => day.when === 'Today') ? '' : '<p class="pv-none">No previews posted for today. The newest are below.</p>';
  return note + groups.map(day =>
    `<section class="pv-day" aria-label="${escapeHTML(day.when ? `${day.when}, ${day.label}` : day.label)}"><h2 class="section-title">` +
    `${day.when ? `${day.when} <span class="pv-date">${escapeHTML(day.label)}</span>` : escapeHTML(day.label)}</h2>` +
    `<div class="cards">${day.games.map(cardHTML).join('')}</div></section>`).join('');
}

// The page's HTML for whatever manifest.json holds. Never throws. A missing or unreachable manifest is the normal
// "no previews today" state and stays quiet; a manifest that loads but is rejected (not JSON, the wrong schema, or
// no usable game) warns; an error while reading a loaded manifest is a bug and is logged as one.
export async function loadPreviews(fetchFn, today) {
  let manifest;
  try {
    const r = await fetchFn('manifest.json', { cache: 'no-cache' });
    if (!r || !r.ok) return previewsHTML([]);
    manifest = await r.json();
  } catch (e) {
    // Response.json() rejects with a SyntaxError when the body is not JSON; other errors here are network failures.
    if (e instanceof SyntaxError) console.warn('previews: manifest rejected: not JSON:', e.message);
    return previewsHTML([]);
  }
  try {
    const report = {};
    const groups = groupPreviews(manifest, report, today);
    if (report.reason) console.warn('previews: manifest rejected:', report.reason);
    return previewsHTML(groups);
  } catch (e) {
    console.error('previews: could not show the manifest:', e);
    return previewsHTML([]);
  }
}

if (typeof document !== 'undefined') {
  const box = document.getElementById('previews');
  if (box) loadPreviews((url, opts) => fetch(url, opts)).then(html => { box.innerHTML = html; box.setAttribute('aria-busy', 'false'); });
}
