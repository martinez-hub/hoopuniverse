// Helpers for the Hoop Universe pages: pure functions and the shared JSON loader. No DOM access, so Node can test them.
import { SPOT_IDS } from './arena/spots.js';

export const DATA_URL = 'https://martinez-hub.github.io/nbaPredicts/data/';
const SITE_URL = new URL('../', import.meta.url);   // the site root: lib.js sits in assets/

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, c => ENTITIES[c]);
}

// US Eastern calendar date of a Date, as YYYY-MM-DD. Built from the formatter's parts, so it does not depend on
// any locale's date pattern (ICU updates have changed those).
export function etDate(d) {
  const p = {};
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  for (const { type, value } of parts) p[type] = value;
  return `${p.year}-${p.month}-${p.day}`;
}

// "7:00 PM ET" from a UTC ISO time; '' when it is not a valid timestamp string (new Date(null) would be 1970).
export function fmtTip(iso) {
  const d = typeof iso === 'string' && iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET' : '';
}

// "Friday, December 18" from YYYY-MM-DD (the ET date the games are played on).
export function fmtDay(date) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

// GET a JSON file. cache is the fetch cache mode; 'no-cache' revalidates with the server.
export async function getJSON(url, cache = 'no-cache') {
  const r = await fetch(url, { cache });
  if (!r.ok) throw new Error(`${url.pathname || url}: HTTP ${r.status}`);
  return r.json();
}

// One fetch per file per page, shared by home.js and the arena, so the list and the scoreboard show the same data.
// The cache is kept per document (one per page load). A failed fetch is not kept, so the next caller tries again.
const pageCaches = new WeakMap();
function loadOnce(url) {
  const page = globalThis.document || globalThis;
  if (!pageCaches.has(page)) pageCaches.set(page, new Map());
  const cache = pageCaches.get(page), key = String(url);
  if (!cache.has(key)) cache.set(key, getJSON(url).catch(err => { cache.delete(key); throw err; }));
  return cache.get(key);
}
export const loadLatest = () => loadOnce(new URL('latest.json', DATA_URL));
export const loadProjects = () => loadOnce(new URL('projects.json', SITE_URL));

// latest.json keeps a day's games until the next morning's update; a game that tipped off this long ago is over.
const OVER_MS = 3 * 3600e3;

// The next slate: the games on the first ET date on or after `today` that has any, in tip order (ties by game id),
// with each game's favourite and its win chance (both null when the game has no finite p_home). With `now` (ms),
// games that tipped off more than 3 hours before it are left out; a start that does not parse is kept.
export function nextSlate(latest, today, now) {
  const over = now == null ? -Infinity : now - OVER_MS;
  const upcoming = ((latest && latest.games) || []).filter(g => g.date >= today && !(Date.parse(g.start) < over));
  if (!upcoming.length) return { date: null, games: [] };
  const date = upcoming.map(g => g.date).sort()[0];
  const teams = latest.teams || {};
  const games = upcoming
    .filter(g => g.date === date)
    .sort((a, b) => (a.start === b.start ? (a.game_id < b.game_id ? -1 : 1) : (a.start < b.start ? -1 : 1)))
    .map(g => {
      const home = (teams[g.home] || { abbr: String(g.home) }).abbr;
      const away = (teams[g.away] || { abbr: String(g.away) }).abbr;
      if (!Number.isFinite(g.p_home)) return { id: g.game_id, start: g.start, away, home, fav: null, prob: null };
      const homeFav = g.p_home >= 0.5;
      return { id: g.game_id, start: g.start, away, home, fav: homeFav ? home : away, prob: homeFav ? g.p_home : 1 - g.p_home };
    });
  return { date, games };
}

const REQUIRED = ['slug', 'title', 'blurb', 'href', 'status', 'added'];
const STATUSES = ['live', 'experimental'];

// Problems with a projects.json list; an empty array means it is valid.
export function validateProjects(list) {
  if (!Array.isArray(list)) return ['projects.json must be a list'];
  const errors = [];
  const seen = new Set();
  const spotOwner = new Map();
  list.forEach((p, i) => {
    const item = p || {};
    REQUIRED.forEach(k => {
      if (typeof item[k] !== 'string' || !item[k].trim()) errors.push(`project ${i}: missing ${k}`);
    });
    if (!STATUSES.includes(item.status)) errors.push(`project ${i}: status must be live or experimental`);
    if (typeof item.href === 'string' && (/^[a-z]+:/i.test(item.href) || item.href.startsWith('/'))) {
      errors.push(`project ${i}: href must be relative`);
    }
    if (seen.has(item.slug)) errors.push(`project ${i}: duplicate slug ${item.slug}`);
    seen.add(item.slug);
    // optional place in the home arena: {"spot": one of SPOT_IDS}, at most one project per spot
    if (typeof item === 'object' && 'arena' in item) {
      const spot = item.arena && typeof item.arena === 'object' ? item.arena.spot : undefined;
      if (!SPOT_IDS.includes(spot)) errors.push(`project ${i}: arena.spot must be one of ${SPOT_IDS.join(', ')}`);
      else if (spotOwner.has(spot)) errors.push(`project ${i}: arena spot ${spot} is already used by project ${spotOwner.get(spot)}`);
      else spotOwner.set(spot, i);
    }
  });
  return errors;
}

export function projectCardHTML(p) {
  const badge = p.status === 'experimental' ? '<span class="badge">Experimental</span>' : '';
  return `<a class="card" href="${escapeHTML(p.href)}"><span class="card-title">${escapeHTML(p.title)}</span>` +
    `${badge}<span class="card-blurb">${escapeHTML(p.blurb)}</span></a>`;
}
