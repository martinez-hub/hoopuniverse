// Game Previews index: pure helpers (Node-tested) plus the page's start-up when loaded in a browser.
// The list comes from previews/manifest.json, written by the deploy; it never carries an outcome or a probability.
import { escapeHTML, fmtTip, fmtDay } from './lib.js';

export { fmtTip, fmtDay };

export const UNAVAILABLE = 'Game Previews are unavailable for now.';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^\d{1,12}$/;
const ABBR = /^[A-Z]{2,4}$/;
const TIP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const name = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 40;

// [{ date, label, games: [{ id, title, teams, tip, href }] }], newest date first, games by tip then id.
// Anything malformed is left out; a bad manifest gives [].
export function groupPreviews(manifest) {
  if (!manifest || typeof manifest !== 'object' || manifest.schema !== 1 || !Array.isArray(manifest.games)) return [];
  const ok = manifest.games.filter(g => g && typeof g === 'object' && DATE.test(g.date) && ID.test(g.id) && TIP.test(g.tip_utc)
    && ABBR.test(g.away) && ABBR.test(g.home) && name(g.away_name) && name(g.home_name));
  const byDate = new Map();
  for (const g of ok) {
    if (!byDate.has(g.date)) byDate.set(g.date, []);
    byDate.get(g.date).push(g);
  }
  return [...byDate.keys()].sort().reverse().map(date => ({
    date,
    label: fmtDay(date),
    games: byDate.get(date)
      .sort((a, b) => (a.tip_utc === b.tip_utc ? Number(a.id) - Number(b.id) : (a.tip_utc < b.tip_utc ? -1 : 1)))
      .map(g => ({
        id: g.id,
        title: `Simulated preview: ${g.away} at ${g.home}`,
        teams: `${g.away_name} at ${g.home_name}`,
        tip: fmtTip(g.tip_utc),
        href: `${g.date}/${g.id}/?style=3d`,
      })),
  }));
}

export function previewsHTML(groups) {
  if (!Array.isArray(groups) || !groups.length) return `<p class="empty">${escapeHTML(UNAVAILABLE)}</p>`;
  return groups.map(day =>
    `<section class="pv-day" aria-label="${escapeHTML(day.label)}"><h2 class="section-title">${escapeHTML(day.label)}</h2><div class="cards">` +
    day.games.map(g =>
      `<a class="card pv-card" href="${escapeHTML(g.href)}"><span class="card-title">${escapeHTML(g.title)}</span>` +
      `<span class="card-blurb">${escapeHTML(g.teams)}</span><span class="pv-tip">${escapeHTML(g.tip)}</span></a>`).join('') +
    '</div></section>').join('');
}

// Why a manifest that loaded gives no previews, or '' when it is just empty (a day with no games).
function rejection(manifest) {
  if (!manifest || typeof manifest !== 'object' || manifest.schema !== 1 || !Array.isArray(manifest.games)) return 'not a schema 1 manifest';
  return manifest.games.length ? `0 of ${manifest.games.length} games kept` : '';
}

// The page's HTML for whatever manifest.json holds. Never throws; warns only when a manifest exists but is
// rejected (not JSON, the wrong schema, or no usable game). A missing or unreachable manifest is the normal
// "no previews today" state and stays quiet.
export async function loadPreviews(fetchFn) {
  try {
    const r = await fetchFn('manifest.json', { cache: 'no-cache' });
    if (!r || !r.ok) return previewsHTML([]);
    const manifest = await r.json();
    const groups = groupPreviews(manifest);
    const why = groups.length ? '' : rejection(manifest);
    if (why) console.warn('previews: manifest rejected:', why);
    return previewsHTML(groups);
  } catch (e) {
    // Response.json() rejects with a SyntaxError when the body is not JSON; other errors are network failures.
    if (e instanceof SyntaxError) console.warn('previews: manifest rejected: not JSON:', e.message);
    return previewsHTML([]);
  }
}

if (typeof document !== 'undefined') {
  const box = document.getElementById('previews');
  if (box) loadPreviews((url, opts) => fetch(url, opts)).then(html => { box.innerHTML = html; box.setAttribute('aria-busy', 'false'); });
}
