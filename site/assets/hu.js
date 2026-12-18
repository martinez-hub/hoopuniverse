// Theme toggle and mobile menu, shared by every page (classic script).
(function () {
  var root = document.documentElement;
  var btn = document.getElementById('themeToggle');
  function label() { if (btn) btn.textContent = root.getAttribute('data-theme') === 'dark' ? 'Light' : 'Dark'; }
  label();
  if (btn) btn.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('hu-theme', next); } catch (e) { /* private mode: theme just isn't remembered */ }
    label();
  });
  var burger = document.getElementById('navBurger');
  var menu = document.getElementById('navMenu');
  if (burger && menu) burger.addEventListener('click', function () {
    var open = menu.classList.toggle('open');
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
})();
