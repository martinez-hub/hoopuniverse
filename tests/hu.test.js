// hu.js (the theme toggle and the mobile menu) run in a vm context against a small fake DOM (no browser).
// HU_SITE points the tests at another site folder (default: this repo's site/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const SITE = process.env.HU_SITE ? pathToFileURL(process.env.HU_SITE.replace(/\/?$/, '/')) : new URL('../site/', import.meta.url);
const SRC = readFileSync(new URL('assets/hu.js', SITE), 'utf8');

// A page with the shared nav: a burger, the menu (one link and the theme toggle inside it) and a <main> with a link.
// Events bubble from the target through its parents to the document.
function page({ theme = 'light', stored = null } = {}) {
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
  const body = node('body', root);
  const nav = node('nav', body);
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
  doc.addEventListener = (type, f) => { (doc.listeners[type] = doc.listeners[type] || []).push(f); };
  const saved = [];
  const storage = { getItem: () => stored, setItem: (k, v) => saved.push([k, v]) };
  const fire = (target, type, extra = {}) => {
    const e = { type, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
    for (let x = target; x; x = x.parent) for (const f of x.listeners[type] || []) f.call(x, e);
    for (const f of doc.listeners[type] || []) f.call(doc, e);
    return e;
  };
  // A tap or click: what a browser sends for a press and release on the same element.
  const tap = target => { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) fire(target, t); };
  vm.runInContext(SRC, vm.createContext({ document: doc, localStorage: storage, console }), { filename: 'hu.js' });
  return { doc, root, burger, menu, link, toggle, main, mainLink, saved, fire, tap,
    isOpen: () => menu.classList.contains('open'), expanded: () => burger.getAttribute('aria-expanded') };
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
  p.mainLink.focus();
  const e = p.fire(p.mainLink, 'keydown', { key: 'Escape' });
  assert.equal(p.doc.activeElement, p.mainLink);
  assert.equal(p.isOpen(), false);
  assert.equal(p.expanded(), 'false');
  assert.equal(e.defaultPrevented, false);
  p.tap(p.burger);
  p.fire(p.burger, 'keydown', { key: 'Enter' });   // other keys leave the open menu alone
  assert.equal(p.isOpen(), true);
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

test('without a burger or a toggle (a page that leaves them out) hu.js loads quietly', () => {
  const doc = { documentElement: { getAttribute: () => 'light', setAttribute() {} }, getElementById: () => null, addEventListener() {} };
  assert.doesNotThrow(() => vm.runInContext(SRC, vm.createContext({ document: doc, localStorage: null }), { filename: 'hu.js' }));
});
