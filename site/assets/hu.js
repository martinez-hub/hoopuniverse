// Theme toggle and mobile menu, shared by every page (classic script).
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
  var burger = document.getElementById('navBurger');
  var menu = document.getElementById('navMenu');
  if (!burger || !menu) return;
  function setOpen(open) {
    menu.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }
  burger.setAttribute('aria-controls', menu.id);
  burger.addEventListener('click', function () { setOpen(!menu.classList.contains('open')); });
  // Escape closes the open menu and gives focus back to the burger; with the menu closed it does nothing.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !menu.classList.contains('open')) return;
    setOpen(false);
    burger.focus();
  });
  // A press anywhere outside the menu and the burger closes the menu and leaves focus where it is. pointerdown, so
  // a press on any element counts, clickable or not.
  document.addEventListener('pointerdown', function (e) {
    if (menu.classList.contains('open') && !menu.contains(e.target) && !burger.contains(e.target)) setOpen(false);
  });
})();
