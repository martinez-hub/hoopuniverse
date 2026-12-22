// Static checks on the five main pages and hu.css (no browser): the pages share one nav, one theme bootstrap line
// and a skip link; hu.css keeps the accessibility rules a screenshot can't show (contrast, reduced motion,
// color-scheme, tap-target minimums). HU_SITE points the tests at another site folder (default: this repo's site/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SITE = process.env.HU_SITE ? pathToFileURL(process.env.HU_SITE.replace(/\/?$/, '/')) : new URL('../site/', import.meta.url);
const read = rel => readFileSync(new URL(rel, SITE), 'utf8');
const BASE = 'https://martinez-hub.github.io/hoopuniverse/';
// Each page and the URL it is served at. GitHub Pages serves 404.html at whatever path was missing.
const PAGES = {
  'index.html': BASE,
  'predictions/index.html': BASE + 'predictions/',
  'previews/index.html': BASE + 'previews/',
  'about/index.html': BASE + 'about/',
  '404.html': BASE + 'no/such/page/',
};
const NAV = [['Home', '/hoopuniverse/'], ['Predictions', '/hoopuniverse/predictions/'],
  ['Game Previews', '/hoopuniverse/previews/'], ['About', '/hoopuniverse/about/']];
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? m[1] : null; };

function navLinks(html) {
  const menu = html.match(/<ul class="nav-menu" id="navMenu">([\s\S]*?)<\/ul>/);
  assert.ok(menu, 'no #navMenu list');
  return [...menu[1].matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].map(m => ({ label: m[2].trim(), href: attr(m[0], 'href'), active: /\bactive\b/.test(attr(m[0], 'class') || '') }));
}

test('every main page has the same nav: Home, Predictions, Game Previews, About, each linking to its index page', () => {
  for (const [rel, url] of Object.entries(PAGES)) {
    const links = navLinks(read(rel));
    assert.deepEqual(links.map(l => [l.label, new URL(l.href, url).pathname]), NAV, rel);
    const active = links.filter(l => l.active).map(l => new URL(l.href, url).pathname);
    assert.deepEqual(active, rel === '404.html' ? [] : [new URL(url).pathname], `${rel}: the active link is the page itself`);
  }
});

test('the Game Previews nav link is index to index: a plain relative path, or the site root on 404', () => {
  const want = { 'index.html': 'previews/', 'predictions/index.html': '../previews/', 'previews/index.html': './',
    'about/index.html': '../previews/', '404.html': '/hoopuniverse/previews/' };
  for (const rel of Object.keys(PAGES)) assert.equal(navLinks(read(rel)).find(l => l.label === 'Game Previews').href, want[rel], rel);
});

test('every main page has the same theme bootstrap line in its head', () => {
  const lines = Object.keys(PAGES).map(rel => {
    const head = read(rel).split('</head>')[0];
    const hits = head.split('\n').filter(l => l.includes('hu-theme'));
    assert.equal(hits.length, 1, rel);
    return hits[0];
  });
  for (const l of lines) assert.equal(l, lines[0]);
  assert.match(lines[0], /^<script>\(function\(\)\{.*localStorage\.getItem\('hu-theme'\).*prefers-color-scheme: dark.*<\/script>$/);
});

test('every main page starts with a skip link to its <main>', () => {
  for (const rel of Object.keys(PAGES)) {
    const html = read(rel);
    const first = html.match(/<body>\s*(<a\b[^>]*>)([^<]*)<\/a>/);
    assert.ok(first, `${rel}: the first thing in <body> is not a link`);
    assert.equal(attr(first[1], 'class'), 'skip', rel);
    assert.equal(first[2], 'Skip to content', rel);
    const mains = [...html.matchAll(/<main\b[^>]*>/g)];
    assert.equal(mains.length, 1, rel);
    const id = attr(mains[0][0], 'id');
    assert.ok(id, `${rel}: <main> has no id`);
    assert.equal(attr(first[1], 'href'), '#' + id, rel);
    // tabindex="-1" makes <main> focusable, so the skip link moves keyboard focus there (older Safari needs it)
    assert.equal(attr(mains[0][0], 'tabindex'), '-1', rel);
    // the skip link passes the nav and nothing else: <main> starts right after it
    assert.match(html, /<\/nav>\s*<main\b/, `${rel}: something sits between the nav and <main>`);
  }
});

test('on home the skip link lands on the arena: <main> holds the arena and the list below it', () => {
  const html = read('index.html');
  const open = html.indexOf('<main'), arena = html.indexOf('id="arena-wrap"'), list = html.indexOf('id="slate"'), close = html.indexOf('</main>');
  assert.ok(open !== -1 && open < arena && arena < list && list < close, JSON.stringify({ open, arena, list, close }));
  assert.equal(own('main').flex, '1', 'with the list inside it, <main> is what grows to push the footer down');
});

test('the theme toggle\'s accessible name contains its visible label', () => {
  for (const rel of Object.keys(PAGES)) {
    const m = read(rel).match(/<button\b[^>]*id="themeToggle"[^>]*>([^<]*)<\/button>/);
    assert.ok(m, rel);
    const name = attr(m[0], 'aria-label');
    if (name !== null) assert.ok(name.toLowerCase().includes(m[1].trim().toLowerCase()), `${rel}: "${name}" lacks "${m[1]}"`);
  }
});

test('the main pages keep their CSS in stylesheets, not in <style> blocks', () => {
  for (const rel of Object.keys(PAGES)) assert.doesNotMatch(read(rel), /<style\b/i, rel);
});

test('about, predictions and the project list make no "every morning" claim: the models update several times a day', () => {
  for (const rel of ['about/index.html', 'predictions/index.html', 'projects.json']) assert.doesNotMatch(read(rel), /\b(every|each) morning\b/i, rel);
});

test('the about page\'s lead names every live project in projects.json', () => {
  const lead = read('about/index.html').match(/<p class="lead">([^<]*)<\/p>/);
  assert.ok(lead);
  const live = JSON.parse(read('projects.json')).filter(p => p.status === 'live');
  assert.ok(live.length >= 6);
  for (const p of live) assert.match(lead[1], new RegExp(`\\b${p.slug}\\b`, 'i'), p.slug);
});

// ------------------------------------------------------------------ hu.css
// Rules as { media, selectors, decls }: comments dropped, one level of @media, declarations split on ';' (hu.css
// has no ';' inside a value).
function parseCSS(src) {
  src = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let i = 0;
  const block = media => {
    for (;;) {
      const open = src.indexOf('{', i), close = src.indexOf('}', i);
      if (close !== -1 && (open === -1 || close < open)) { i = close + 1; return; }
      if (open === -1) { i = src.length; return; }
      const head = src.slice(i, open).trim().replace(/\s+/g, ' ');
      i = open + 1;
      if (head.startsWith('@media')) { block(head.slice(6).trim()); continue; }
      const end = src.indexOf('}', i);
      const decls = {};
      for (const d of src.slice(i, end).split(';')) {
        const k = d.indexOf(':');
        if (k > 0) decls[d.slice(0, k).trim()] = d.slice(k + 1).trim().replace(/\s+/g, ' ');
      }
      i = end + 1;
      rules.push({ media, selectors: head.split(',').map(s => s.trim()), decls });
    }
  };
  block(null);
  return rules;
}
const CSS = parseCSS(read('assets/hu.css'));
// The declarations the rules in `media` (default: outside any @media) give `selector`, later rules winning.
const own = (selector, media = null) => Object.assign({}, ...CSS.filter(r => r.media === media && r.selectors.includes(selector)).map(r => r.decls));
const px = v => (v && v.endsWith('rem') ? parseFloat(v) * 16 : parseFloat(v));

function luminance(hex) {
  const c = hex.replace('#', '').match(/../g).map(h => parseInt(h, 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('hu.css: the pick percentage on the home cards meets AA (4.5:1) on the card in both themes', () => {
  const fg = own('.pick-fav').color, bg = own('.pick').background;
  for (const theme of ['light', 'dark']) {
    const tokens = own(`:root[data-theme="${theme}"]`);
    const v = s => tokens[s.match(/^var\((--[\w-]+)\)$/)[1]];
    const ratio = contrast(v(fg), v(bg));
    assert.ok(ratio >= 4.5, `${theme}: ${fg} on ${bg} is ${ratio.toFixed(2)}`);
  }
});

test('hu.css: smooth scrolling only when the visitor has not asked for reduced motion', () => {
  const smooth = CSS.filter(r => 'scroll-behavior' in r.decls);
  assert.ok(smooth.length > 0);
  for (const r of smooth) {
    assert.match(r.media || '', /^\(prefers-reduced-motion: ?no-preference\)$/, r.selectors.join());
    assert.equal(r.decls['scroll-behavior'], 'smooth');
  }
});

test('hu.css: each theme sets color-scheme, so native controls and scrollbars follow it', () => {
  assert.equal(own(':root[data-theme="light"]')['color-scheme'], 'light');
  assert.equal(own(':root[data-theme="dark"]')['color-scheme'], 'dark');
});

test('hu.css: header tap targets (burger 44 px square, theme toggle and Plain list at least 32 px tall)', () => {
  const burger = own('.nav-burger');
  assert.ok(px(burger['min-width']) >= 44 && px(burger['min-height']) >= 44, JSON.stringify(burger));
  assert.equal(burger['align-items'], 'center');
  assert.equal(burger['justify-content'], 'center');
  for (const sel of ['.toggle', '.arena-btn']) assert.ok(px(own(sel)['min-height']) >= 32, sel);
  // Plain list is hidden from JS with the hidden attribute, which a display value on .arena-btn would override
  if ('display' in own('.arena-btn')) assert.equal(own('.arena-btn[hidden]').display, 'none');
});

test('hu.css: the skip link sits off screen until it has focus, then shows above the sticky nav', () => {
  const skip = own('.skip'), focused = { ...skip, ...own('.skip:focus') };
  assert.equal(skip.position, 'absolute');
  assert.ok(px(skip.left) <= -100, skip.left);
  assert.ok(px(focused.left) >= 0, focused.left);
  assert.ok(Number(focused['z-index']) > Number(own('.nav')['z-index']));
  assert.equal(focused.background, 'var(--bg)');
  // the skip target is a container, not a control: focus on it is not outlined (on home it holds the whole arena)
  assert.equal(own('main:focus').outline, 'none');
});

test('hu.css: the tour chip and Whole arena share one rule, with the same look as before, and both have a hover', () => {
  const look = { position: 'absolute', top: '1rem', left: '1rem', 'z-index': '3', font: '600 .85rem var(--font-body)', color: '#1b1712',
    background: '#f2ece1', border: '0', 'border-radius': '999px', padding: '.45rem .95rem', cursor: 'pointer', 'box-shadow': '0 4px 18px rgba(0,0,0,.35)' };
  const both = CSS.filter(r => r.media === null && r.selectors.includes('.arena-tour-chip') && r.selectors.includes('.arena-home-btn'));
  assert.equal(both.length, 1);
  assert.deepEqual(both[0].decls, look);
  assert.deepEqual(own('.arena-tour-chip'), look);
  assert.deepEqual(own('.arena-home-btn'), look);
  for (const sel of ['.arena-tour-chip', '.arena-home-btn']) {
    for (const st of [':hover', ':focus-visible']) assert.equal(own(sel + st).background, '#fff', sel + st);
  }
});

test('hu.css: the Game Previews list rules are in the shared stylesheet, unchanged', () => {
  assert.deepEqual(own('.pv-day'), { 'margin-bottom': '2.5rem' });
  assert.deepEqual(own('.pv-day .section-title'), { 'font-size': '1.2rem' });
  assert.deepEqual(own('.pv-tip'), { 'font-family': 'var(--font-mono)', 'font-size': '.8rem', color: 'var(--faint)', 'font-variant-numeric': 'tabular-nums' });
});

// The @media in which the nav collapses into the burger, and its max-width in px.
function collapse() {
  const rules = CSS.filter(r => r.decls.display === 'flex' && r.selectors.some(s => /\.nav-burger$/.test(s)));
  assert.equal(rules.length, 1, 'one place where the burger shows');
  assert.deepEqual(rules[0].selectors, ['.nav-burger'], 'the same rule for every page');
  const m = rules[0].media.match(/^\(max-width: ?(\d+)px\)$/);
  assert.ok(m, rules[0].media);
  return { media: rules[0].media, width: Number(m[1]) };
}

test('hu.css: every page\'s nav collapses into the burger at one width, wide enough for the home nav with Plain list', () => {
  const { media, width } = collapse();
  // Home's inline row (brand, Plain list, four links, toggle) is estimated at about 730 px of content plus 80 px of
  // side padding; a classic scrollbar takes about 15 px more. Below this width every page uses the burger.
  assert.ok(width >= 860, `collapses only below ${width}px`);
  const menu = own('.nav-menu', media);
  assert.equal(menu.position, 'absolute');
  assert.equal(menu.display, 'none');
  assert.equal(own('.nav-menu.open', media).display, 'flex');
});

test('hu.js closes the menu at the same width hu.css collapses the nav', () => {
  const m = read('assets/hu.js').match(/matchMedia\('\(max-width: ?(\d+)px\)'\)/);
  assert.ok(m, 'hu.js watches no max-width query');
  assert.equal(Number(m[1]), collapse().width);
});

test('hu.css: a jump to <main> (the skip link, Plain list) lands below the sticky nav, at both nav heights', () => {
  const { media } = collapse();
  const padY = px(own('.nav-inner').padding.split(' ')[0]);
  const border = px(own('.nav')['border-bottom'].split(' ')[0]);
  const brand = px(own('.brand')['font-size']) * parseFloat(own('body')['line-height']);
  const row = px(own('.arena-btn')['min-height']);
  const heights = {
    wide: 2 * padY + border + Math.max(brand, row, px(own('.toggle')['min-height'])),
    collapsed: 2 * padY + border + Math.max(brand, row, px(own('.nav-burger')['min-height'])),
  };
  assert.equal(own('main')['scroll-margin-top'], 'var(--nav-h)');
  const navH = { wide: px(own(':root')['--nav-h']), collapsed: px(own(':root', media)['--nav-h']) };
  for (const k of ['wide', 'collapsed']) {
    assert.ok(navH[k] >= heights[k] && navH[k] <= heights[k] + 16, `${k}: --nav-h ${navH[k]}px for a ${heights[k].toFixed(1)}px nav`);
  }
});

test('hu.css: an item reached with Shift+Tab stops below the sticky nav', () => {
  assert.equal(own('html')['scroll-padding-top'], 'calc(var(--nav-h) + .5rem)');
  // a jump to a section adds its own scroll margin to that, so it must not count the nav again
  assert.match(read('assets/predictions.css'), /#nba \.section-title\{ scroll-margin-top:\.5rem; \}/);
});

test('links in the nav, the footers and the project bar are at least 24px tall', () => {
  const lh = parseFloat(own('body')['line-height']);
  // an inline link's box is only as tall as its font's glyphs; as a block it takes the whole line
  assert.equal(own('.nav-menu a').display, 'inline-block');
  assert.ok(16 * lh >= 24);
  const pad = px(own('.footer-inner a').padding.split(' ')[0]);   // the links are flex items, so blocks
  assert.ok(px(own('.footer-inner')['font-size']) * lh + 2 * pad >= 24);
  assert.equal(own('.footer-inner a').margin, `-${own('.footer-inner a').padding}`, 'the footer keeps its height');

  const shell = read('assets/project-shell.css');
  const decls = sel => Object.fromEntries(shell.split('\n').find(l => l.startsWith(sel + '{')).slice(sel.length + 1, -1).split(';').map(d => [d.slice(0, d.indexOf(':')), d.slice(d.indexOf(':') + 1)]));
  const bar = decls('.hu-bar a'), foot = decls('.hu-foot a');
  assert.equal(bar.display, 'inline-flex');
  assert.ok(parseFloat(bar['min-height']) >= 24);
  assert.ok(parseFloat(bar['min-height']) + 1 <= parseFloat(decls('.hu-bar').height), 'the bar keeps its height');
  assert.equal(foot.display, 'inline-block');
  assert.ok(parseFloat(foot['font-size']) * parseFloat(foot['line-height']) + 2 * parseFloat(foot.padding) >= 24);
  assert.equal(foot.margin, `-${foot.padding}`);
});
