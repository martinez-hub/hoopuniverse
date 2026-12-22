// hu.js (the theme toggle, the mobile menu and the nav height) run in a vm context against a small fake DOM (no browser).
// HU_SITE points the tests at another site folder (default: this repo's site/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const SITE = process.env.HU_SITE ? pathToFileURL(process.env.HU_SITE.replace(/\/?$/, '/')) : new URL('../site/', import.meta.url);
const SRC = readFileSync(new URL('assets/hu.js', SITE), 'utf8');

// A page with the shared nav: a burger, the menu (one link and the theme toggle inside it) and a <main> with a link.
// Events bubble from the target through its parents to the document. Options: navHeight (the nav's offsetHeight);
// mq: 'modern' (matchMedia lists with addEventListener), 'legacy' (addListener only) or null (no matchMedia), with
// `narrow` its starting match; ro: whether ResizeObserver exists.
function page({ theme = 'light', stored = null, navHeight = 62, mq = 'modern', narrow = true, ro = true } = {}) {
  const doc = { listeners: {}, activeElement: null };
  const node = (id, parent = null) => {
    const cls = new Set();
    const n = {
      id, parent, attrs: {}, listeners: {}, textContent: '',
      classList: {
        toggle(c, force) { const on = force === undefined ? !cls.has(c) : !!force; if (on) cls.add(c); else cls.delete(c); return on; },
        add(c) { cls.add(c); }, remove(c) { cls.delete(c); }, contains(c) { return cls.has(c); },
      },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      addEventListener(type, f) { (this.listeners[type] = this.listeners[type] || []).push(f); },
      contains(o) { for (let x = o; x; x = x.parent) if (x === this) return true; return false; },
      focus() { doc.activeElement = this; },
    };
    return n;
  };
  const root = node('html');
  root.setAttribute('data-theme', theme);
  const props = {};
  root.style = { setProperty(k, v) { props[k] = String(v); }, getPropertyValue(k) { return props[k] || ''; } };
  const body = node('body', root);
  const nav = node('nav', body);
  nav.offsetHeight = navHeight;
  const burger = node('navBurger', nav);
  burger.setAttribute('aria-expanded', 'false');
  burger.setAttribute('aria-label', 'Open menu');   // as in the pages' markup
  const menu = node('navMenu', nav);
  const link = node('menuLink', menu);
  const toggle = node('themeToggle', menu);
  toggle.textContent = 'Dark';
  toggle.setAttribute('aria-label', 'Toggle theme');   // a name that hides the label, so the test sees hu.js replace it
  const main = node('main', body);
  const mainLink = node('mainLink', main);
  const byId = { navBurger: burger, navMenu: menu, themeToggle: toggle };
  doc.documentElement = root;
  doc.body = body;
  doc.activeElement = body;
  doc.getElementById = id => byId[id] || null;
  doc.querySelector = sel => ({ '.nav': nav, main })[sel] || null;
  doc.addEventListener = (type, f) => { (doc.listeners[type] = doc.listeners[type] || []).push(f); };
  const saved = [];
  const storage = { getItem: () => stored, setItem: (k, v) => saved.push([k, v]) };
  const fire = (target, type, extra = {}) => {
    const e = { type, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
    for (let x = target; x; x = x.parent) for (const f of x.listeners[type] || []) f.call(x, e);
    for (const f of doc.listeners[type] || []) f.call(doc, e);
    return e;
  };
  // A tap or click: what a browser sends for a press and release on the same element, at (x, y). `to` moves the
  // release; a press that moved is not a click, so no click is sent.
  const tap = (target, { x = 100, y = 100, to = null } = {}) => {
    const at = { clientX: x, clientY: y }, end = to || at;
    fire(target, 'pointerdown', at); fire(target, 'mousedown', at);
    fire(target, 'pointerup', end); fire(target, 'mouseup', end);
    if (!to) fire(target, 'click', at);
  };
  // A touch that starts a scroll: the browser takes the gesture over and sends pointercancel, never pointerup.
  const scroll = target => { fire(target, 'pointerdown', { clientX: 100, clientY: 100 }); fire(target, 'pointercancel', {}); };
  const win = { listeners: {} };
  const media = { matches: narrow, listeners: [] };
  if (mq === 'modern') media.addEventListener = (type, f) => { if (type === 'change') media.listeners.push(f); };
  if (mq === 'legacy') media.addListener = f => media.listeners.push(f);
  const queries = [];
  const observed = [];
  const ctx = {
    document: doc, localStorage: storage, console,
    addEventListener: (type, f) => { (win.listeners[type] = win.listeners[type] || []).push(f); },
  };
  if (mq) ctx.matchMedia = q => { queries.push(q); return media; };
  if (ro) ctx.ResizeObserver = class { constructor(f) { this.f = f; } observe(el) { observed.push([el, this.f]); } };
  vm.runInContext(SRC, vm.createContext(ctx), { filename: 'hu.js' });
  // The viewport crosses the collapse width: wide (true) or narrow (false).
  const widen = wide => { media.matches = !wide; for (const f of media.listeners) f({ matches: media.matches, media: queries[0] }); };
  // The nav changes height: the observer (or, without one, a window resize) reports it.
  const resizeNav = h => {
    nav.offsetHeight = h;
    for (const [el, f] of observed) if (el === nav) f([{ target: nav }]);
    for (const f of win.listeners.resize || []) f({ type: 'resize' });
  };
  return { doc, root, body, nav, burger, menu, link, toggle, main, mainLink, saved, fire, tap, scroll, widen, resizeNav, queries, observed,
    navH: () => props['--nav-h'], isOpen: () => menu.classList.contains('open'), expanded: () => burger.getAttribute('aria-expanded') };
}

test('the theme toggle shows the theme it switches to, and its accessible name contains that word', () => {
  for (const [theme, text] of [['light', 'Dark'], ['dark', 'Light']]) {
    const p = page({ theme });
    assert.equal(p.toggle.textContent, text);
    const name = p.toggle.getAttribute('aria-label') || '';
    assert.ok(name.toLowerCase().includes(text.toLowerCase()), `"${name}" lacks "${text}"`);
  }
});

test('clicking the theme toggle switches the theme, remembers it, and relabels the button', () => {
  const p = page({ theme: 'light' });
  p.tap(p.toggle);
  assert.equal(p.root.getAttribute('data-theme'), 'dark');
  assert.deepEqual(p.saved, [['hu-theme', 'dark']]);
  assert.equal(p.toggle.textContent, 'Light');
  assert.match(p.toggle.getAttribute('aria-label') || '', /light/i);
  p.tap(p.toggle);
  assert.equal(p.root.getAttribute('data-theme'), 'light');
  assert.equal(p.toggle.textContent, 'Dark');
  assert.match(p.toggle.getAttribute('aria-label') || '', /dark/i);
});

test('the burger names the menu it controls and opens and closes it', () => {
  const p = page();
  assert.equal(p.burger.getAttribute('aria-controls'), 'navMenu');
  p.tap(p.burger);
  assert.equal(p.isOpen(), true);
  assert.equal(p.expanded(), 'true');
  p.tap(p.burger);
  assert.equal(p.isOpen(), false);
  assert.equal(p.expanded(), 'false');
});

test('the burger\'s name says what a press does: Open menu while closed, Close menu while open', () => {
  const p = page();
  const name = () => p.burger.getAttribute('aria-label');
  assert.equal(name(), 'Open menu');
  p.tap(p.burger);
  assert.equal(name(), 'Close menu');
  p.tap(p.burger);
  assert.equal(name(), 'Open menu');
  p.tap(p.burger);
  p.fire(p.burger, 'keydown', { key: 'Escape' });
  assert.equal(name(), 'Open menu');
  p.tap(p.burger);
  p.tap(p.main);
  assert.equal(name(), 'Open menu');
});

test('Escape closes the open menu and puts focus back on the burger', () => {
  const p = page();
  p.tap(p.burger);
  p.link.focus();
  p.fire(p.link, 'keydown', { key: 'Escape' });
  assert.equal(p.isOpen(), false);
  assert.equal(p.expanded(), 'false');
  assert.equal(p.doc.activeElement, p.burger);
});

test('Escape with the menu closed does nothing: focus stays where it was', () => {
  const p = page();
  for (const where of ['mainLink', 'body', 'main']) {
    p[where].focus();
    const e = p.fire(p[where], 'keydown', { key: 'Escape' });
    assert.equal(p.doc.activeElement, p[where], where);
    assert.equal(p.isOpen(), false, where);
    assert.equal(p.expanded(), 'false', where);
    assert.equal(e.defaultPrevented, false, where);
  }
  p.tap(p.burger);
  p.fire(p.burger, 'keydown', { key: 'Enter' });   // other keys leave the open menu alone
  assert.equal(p.isOpen(), true);
});

test('Escape with the menu open closes it from the menu, the burger, the page or <main>, and focuses the burger', () => {
  for (const where of ['link', 'burger', 'body', 'main', 'nowhere']) {
    const p = page();
    p.tap(p.burger);
    if (where === 'nowhere') p.doc.activeElement = null;
    else p[where].focus();
    p.fire(where === 'nowhere' ? p.body : p[where], 'keydown', { key: 'Escape' });
    assert.equal(p.isOpen(), false, where);
    assert.equal(p.doc.activeElement, p.burger, where);
  }
});

test('Escape with the menu open but focus in the content (the arena, the list) is left to the page', () => {
  const p = page();
  p.tap(p.burger);
  p.mainLink.focus();
  const e = p.fire(p.mainLink, 'keydown', { key: 'Escape' });
  assert.equal(p.isOpen(), true);
  assert.equal(p.expanded(), 'true');
  assert.equal(p.doc.activeElement, p.mainLink);
  assert.equal(e.defaultPrevented, false);
});

test('a tap outside the open menu closes it without moving focus; taps inside it leave it open', () => {
  const p = page();
  p.tap(p.burger);
  p.tap(p.toggle);   // the theme toggle lives in the menu
  p.tap(p.link);
  p.tap(p.menu);
  assert.equal(p.isOpen(), true);
  p.mainLink.focus();
  p.tap(p.main);
  assert.equal(p.isOpen(), false);
  assert.equal(p.expanded(), 'false');
  assert.equal(p.doc.activeElement, p.mainLink);
  p.tap(p.main);   // and with the menu closed, a tap outside changes nothing
  assert.equal(p.isOpen(), false);
});

test('a press outside that moves before it lets go (a drag), or a touch that becomes a scroll, leaves the menu open', () => {
  const p = page();
  p.tap(p.burger);
  p.tap(p.main, { x: 100, y: 100, to: { clientX: 100, clientY: 160 } });
  assert.equal(p.isOpen(), true, 'drag');
  p.scroll(p.main);
  assert.equal(p.isOpen(), true, 'scroll');
  p.fire(p.main, 'pointerup', { clientX: 100, clientY: 100 });   // a release with no press of its own
  assert.equal(p.isOpen(), true, 'stray release');
  p.tap(p.main, { x: 100, y: 100, to: { clientX: 106, clientY: 96 } });   // a few pixels of wobble is still a tap
  assert.equal(p.isOpen(), false, 'wobbly tap');
});

test('a press that starts in the menu and ends outside it leaves the menu open', () => {
  const p = page();
  p.tap(p.burger);
  p.fire(p.link, 'pointerdown', { clientX: 100, clientY: 100 });
  p.fire(p.main, 'pointerup', { clientX: 102, clientY: 101 });
  assert.equal(p.isOpen(), true);
});

test('widening the viewport past the collapse width closes the open menu and leaves focus alone', () => {
  for (const mq of ['modern', 'legacy']) {
    const p = page({ mq });
    assert.deepEqual(p.queries, ['(max-width:880px)'], mq);
    p.tap(p.burger);
    p.burger.focus();
    p.widen(false);   // still narrow: nothing changes
    assert.equal(p.isOpen(), true, mq);
    p.widen(true);
    assert.equal(p.isOpen(), false, mq);
    assert.equal(p.expanded(), 'false', mq);
    assert.equal(p.burger.getAttribute('aria-label'), 'Open menu', mq);
    assert.equal(p.doc.activeElement, p.burger, mq);
  }
  assert.doesNotThrow(() => page({ mq: null }));
});

test('hu.js sets --nav-h to the nav\'s real height at load and whenever the nav changes size', () => {
  for (const ro of [true, false]) {
    const p = page({ navHeight: 74, ro });
    assert.equal(p.navH(), '74px', `ResizeObserver ${ro}`);
    p.resizeNav(118);   // e.g. the collapsed home nav wrapping at 320 px
    assert.equal(p.navH(), '118px', `ResizeObserver ${ro}`);
  }
  const hidden = page({ navHeight: 0 });
  assert.equal(hidden.navH(), undefined, 'a nav with no height leaves the CSS value');
});

test('without a burger, a toggle or a nav (a page that leaves them out) hu.js loads quietly', () => {
  const doc = { documentElement: { getAttribute: () => 'light', setAttribute() {}, style: { setProperty() {} } },
    getElementById: () => null, querySelector: () => null, addEventListener() {} };
  assert.doesNotThrow(() => vm.runInContext(SRC, vm.createContext({ document: doc, localStorage: null }), { filename: 'hu.js' }));
});
