// Home page: the next slate's picks and the project cards.
import { etDate, nextSlate, validateProjects, projectCardHTML, escapeHTML, fmtTip, fmtDay, loadLatest, loadProjects } from './lib.js';

async function renderSlate() {
  const box = document.getElementById('slate');
  let latest;
  try {
    latest = await loadLatest();
  } catch (err) {
    box.innerHTML = '<p class="empty">The picks could not be loaded right now. <a href="predictions/">Try the predictions page</a>.</p>';
    return;
  }
  const now = new Date();
  const slate = nextSlate(latest, etDate(now), now.getTime());
  if (!slate.games.length) {
    box.innerHTML = '<p class="empty">No games in the next three days. New picks appear after the morning update.</p>';
    return;
  }
  const rows = slate.games.map(g =>
    `<li class="pick"><span class="pick-teams">${escapeHTML(g.away)} <span class="at">at</span> ${escapeHTML(g.home)}</span>` +
    `<span class="pick-time">${escapeHTML(fmtTip(g.start))}</span>` +
    `<span class="pick-fav">${g.prob == null ? 'no pick yet' : `${escapeHTML(g.fav)} ${Math.round(g.prob * 100)}%`}</span></li>`).join('');
  box.innerHTML = `<h3 class="slate-day">${escapeHTML(fmtDay(slate.date))}</h3><ul class="picks">${rows}</ul>` +
    '<p class="more"><a href="predictions/">Every pick, projected scores and player lines &rarr;</a></p>';
}

async function renderProjects() {
  const box = document.getElementById('projects');
  box.innerHTML = '<p class="empty">Loading the projects.</p>';   // index.html leaves this box empty
  let list;
  try {
    list = await loadProjects();
  } catch (err) {
    console.error('projects.json:', err);
    box.innerHTML = '<p class="empty">The project list could not be loaded right now. Reload to try again.</p>';
    return;
  }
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
