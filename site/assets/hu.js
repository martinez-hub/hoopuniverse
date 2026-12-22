// Theme toggle, mobile menu and nav height, shared by every page (classic script).
(function () {
  var root = document.documentElement;
  var btn = document.getElementById('themeToggle');
  // The button shows the theme it switches to; its accessible name contains that word, so "click Dark" works by voice.
  function label() {
    if (!btn) return;
    var to = root.getAttribute('data-theme') === 'dark' ? 'Light' : 'Dark';
    btn.textContent = to;
    btn.setAttribute('aria-label', 'Switch to ' + to.toLowerCase() + ' theme');
  }
  label();
  if (btn) btn.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('hu-theme', next); } catch (e) { /* private mode: theme just isn't remembered */ }
    label();
  });

  // --nav-h (hu.css) is the sticky nav's height, which scroll-margin-top keeps a jump to <main> below. hu.css gives
  // fixed values; the real height also counts a wrapped row and the web fonts, so measure it whenever the nav resizes.
  var nav = document.querySelector('.nav');
  function navHeight() {
    if (nav.offsetHeight > 0) root.style.setProperty('--nav-h', nav.offsetHeight + 'px');
  }
  if (nav) {
    navHeight();
    if (typeof ResizeObserver === 'function') new ResizeObserver(navHeight).observe(nav);
    else addEventListener('resize', navHeight);
  }

  var burger = document.getElementById('navBurger');
  var menu = document.getElementById('navMenu');
  if (!burger || !menu) return;
  var main = document.querySelector('main');
  function setOpen(open) {
    menu.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }
  burger.setAttribute('aria-controls', menu.id);
  burger.addEventListener('click', function () { setOpen(!menu.classList.contains('open')); });
  // Escape closes the open menu and gives focus back to the burger when focus is in the menu, on the burger, or
  // nowhere in particular (the page, or <main> after the skip link or a click in it). From anywhere else, such as
  // the arena, the key is left to that part of the page. With the menu closed it does nothing.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !menu.classList.contains('open')) return;
    var at = document.activeElement;
    if (at && at !== document.body && at !== root && at !== main && !menu.contains(at) && !burger.contains(at)) return;
    setOpen(false);
    burger.focus();
  });
  // A tap outside the menu and the burger closes the menu and leaves focus where it is. Only a press that ends
  // within 10px of where it started counts: a mouse drag does not, and a touch that turns into a scroll ends in
  // pointercancel, not pointerup.
  var press = null;
  document.addEventListener('pointerdown', function (e) {
    var outside = menu.classList.contains('open') && !menu.contains(e.target) && !burger.contains(e.target);
    press = outside ? { x: e.clientX, y: e.clientY } : null;
  });
  document.addEventListener('pointerup', function (e) {
    var p = press;
    press = null;
    if (p && Math.abs(e.clientX - p.x) <= 10 && Math.abs(e.clientY - p.y) <= 10) setOpen(false);
  });
  document.addEventListener('pointercancel', function () { press = null; });
  // Above the collapse width in hu.css the menu is inline and the burger hidden. Closing the menu there means
  // Escape can't later send focus to a hidden burger.
  if (typeof matchMedia === 'function') {
    var narrow = matchMedia('(max-width:880px)');
    var onChange = function () { if (!narrow.matches) setOpen(false); };
    if (narrow.addEventListener) narrow.addEventListener('change', onChange);
    else if (narrow.addListener) narrow.addListener(onChange);   // Safari before 14 has only addListener
  }
})();
