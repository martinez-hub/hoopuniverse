// Pure helpers for the Hoop Universe pages. No DOM access, so Node can test them.

export const DATA_URL = 'https://martinez-hub.github.io/nbaPredicts/data/';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, c => ENTITIES[c]);
}

// US Eastern calendar date of a Date, as YYYY-MM-DD.
export function etDate(d) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

// The next slate: the games on the first ET date on or after `today` that has any,
// in tip order (ties by game id), with each game's favourite and its win chance.
export function nextSlate(latest, today) {
  const upcoming = ((latest && latest.games) || []).filter(g => g.date >= today);
  if (!upcoming.length) return { date: null, games: [] };
  const date = upcoming.map(g => g.date).sort()[0];
  const teams = latest.teams || {};
  const games = upcoming
    .filter(g => g.date === date)
    .sort((a, b) => (a.start === b.start ? (a.game_id < b.game_id ? -1 : 1) : (a.start < b.start ? -1 : 1)))
    .map(g => {
      const home = (teams[g.home] || { abbr: String(g.home) }).abbr;
      const away = (teams[g.away] || { abbr: String(g.away) }).abbr;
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
  });
  return errors;
}

export function projectCardHTML(p) {
  const badge = p.status === 'experimental' ? '<span class="badge">Experimental</span>' : '';
  return `<a class="card" href="${escapeHTML(p.href)}"><span class="card-title">${escapeHTML(p.title)}</span>` +
    `${badge}<span class="card-blurb">${escapeHTML(p.blurb)}</span></a>`;
}
