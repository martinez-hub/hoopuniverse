// Home page: the next slate's picks and the project cards.
import { DATA_URL, etDate, nextSlate, validateProjects, projectCardHTML, escapeHTML } from './lib.js';

const fmtTime = iso => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET';
const fmtDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

async function renderSlate() {
  const box = document.getElementById('slate');
  let latest;
  try {
    latest = await getJSON(DATA_URL + 'latest.json');
  } catch (err) {
    box.innerHTML = '<p class="empty">The picks could not be loaded right now. <a href="predictions/">Try the predictions page</a>.</p>';
    return;
  }
  const slate = nextSlate(latest, etDate(new Date()));
  if (!slate.games.length) {
    box.innerHTML = '<p class="empty">No games in the next few days. New picks appear after the morning update.</p>';
    return;
  }
  const rows = slate.games.map(g =>
    `<li class="pick"><span class="pick-teams">${escapeHTML(g.away)} <span class="at">at</span> ${escapeHTML(g.home)}</span>` +
    `<span class="pick-time">${escapeHTML(fmtTime(g.start))}</span>` +
    `<span class="pick-fav">${escapeHTML(g.fav)} ${Math.round(g.prob * 100)}%</span></li>`).join('');
  box.innerHTML = `<h3 class="slate-day">${escapeHTML(fmtDay(slate.date))}</h3><ul class="picks">${rows}</ul>` +
    '<p class="more"><a href="predictions/">Every pick, projected scores and player lines &rarr;</a></p>';
}

async function renderProjects() {
  const box = document.getElementById('projects');
  const list = await getJSON('projects.json');
  const errors = validateProjects(list);
  if (errors.length) {
    console.error('projects.json:', errors);
    box.innerHTML = '<p class="empty">The project list is being updated.</p>';
    return;
  }
  box.innerHTML = list.map(projectCardHTML).join('');
}

renderSlate();
renderProjects();
