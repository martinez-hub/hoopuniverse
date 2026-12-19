/* Kobe Bryant: the Black Mamba. Page script: shot maps that build season by season, and the replays of the 81 and the 60
   (in the site's 3D arena when it can, on a flat SVG court otherwise). Pure helpers come first; node tests load them.
   URL flags: ?flat=1 forces the flat court; ?gl=1 keeps the 3D arena even when it draws slowly (for automated checks);
   ?k5=1 plays both replays to the end at once and writes a report into the page (for the headless check). */
(function (root) {
  'use strict';

  // ------------------------------------------------------------------ pure helpers
  var L = {};
  L.wilson = function (k, n) {
    if (!(n > 0)) return null;
    var z = 1.959964, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d;
    var h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [c - h, c + h];
  };
  L.fmt = function (n) { return Math.round(n).toLocaleString('en-US'); };
  // game seconds since tip-off -> period and seconds left in it (12-minute quarters, 5-minute overtimes)
  L.periodAt = function (t, periods) {
    var last = Math.max(4, periods || 4), q, left;
    if (t < 2880) { q = Math.min(4, Math.floor(t / 720) + 1); left = q * 720 - t; }
    else { q = Math.min(last, 5 + Math.floor((t - 2880) / 300)); left = 2880 + (q - 4) * 300 - t; }
    if (q > last) q = last;
    if (left < 0) left = 0;
    return { q: q, left: left };
  };
  L.clockText = function (q, left) {
    var s = Math.max(0, Math.ceil(left - 1e-6)), m = Math.floor(s / 60), r = s - 60 * m;
    var name = q <= 4 ? q + ['st', 'nd', 'rd', 'th'][q - 1] + ' quarter' : (q === 5 ? 'Overtime' : 'Overtime ' + (q - 4));
    return name + ' ' + m + ':' + (r < 10 ? '0' : '') + r;
  };
  // his line and the team score at game time t (events with time <= t have happened)
  L.stateAt = function (game, t) {
    var ev = game.events, s = { n: 0, pts: 0, fga: 0, fgm: 0, fg3a: 0, fg3m: 0, fta: 0, ftm: 0 };
    for (var i = 0; i < ev.length && ev[i].t <= t + 1e-9; i++) {
      var e = ev[i];
      s.n = i + 1; s.pts = e.pts;
      if (e.k === 'fg') { s.fga++; s.fgm += e.m; if (e.v === 3) { s.fg3a++; s.fg3m += e.m; } }
      else { s.fta++; s.ftm += e.m; }
    }
    var sc = L.scoreAt(game.score_track, t);
    s.lal = sc[0]; s.opp = sc[1];
    return s;
  };
  L.scoreAt = function (track, t) {
    var lo = 0, hi = track.length - 1, at = -1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (track[mid][0] <= t + 1e-9) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    return at < 0 ? [0, 0] : [track[at][1], track[at][2]];
  };
  // cumulative hexes through a list of seasons: hex -> [attempts, makes, league-expected makes]
  L.cumHex = function (hexSeasons, seasons, st) {
    var out = {};
    for (var i = 0; i < seasons.length; i++) {
      var rows = (hexSeasons[String(seasons[i])] || {})[st] || [];
      for (var j = 0; j < rows.length; j++) {
        var r = rows[j], o = out[r[0]] || (out[r[0]] = [0, 0, 0]);
        o[0] += r[1]; o[1] += r[2]; o[2] += r[1] * r[3] / 1000;
      }
    }
    return out;
  };
  var VIOLET = [164, 139, 224], GREY = [77, 72, 88], GOLD = [253, 185, 39];
  L.colorFor = function (att, made, exp) {
    if (!(att >= 5)) return 'rgb(77,72,88)';
    var d = Math.max(-1, Math.min(1, ((made - exp) / att) / 0.15)), a = GREY, b = d >= 0 ? GOLD : VIOLET, k = Math.abs(d);
    return 'rgb(' + [0, 1, 2].map(function (i) { return Math.round(a[i] + (b[i] - a[i]) * k); }).join(',') + ')';
  };
  // hex size: full size at the chapter's 90th-percentile spot (scaling to the rim's thousands of attempts left every other
  // spot a dot), area in proportion to attempts below that, never under 0.18
  L.hexScale = function (att, ref) { return att > 0 && ref > 0 ? Math.max(0.18, Math.min(1, Math.sqrt(att / ref))) : 0; };
  L.sizeRef = function (counts) {
    var c = counts.filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
    return c.length ? c[Math.min(c.length - 1, Math.floor(0.9 * c.length))] : 0;
  };
  L.hexPath = function (cx, cy, r) {
    var p = '';
    for (var k = 0; k < 6; k++) { var a = (k * 60 - 90) * Math.PI / 180; p += (k ? 'L' : 'M') + (cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1); }
    return p + 'Z';
  };
  // court feet (hoop at 5.25, 25 on the left end) -> the flat map's tenths of feet (hoop at 0,0 at the top)
  L.toMap = function (x, y) { return [(25 - y) * 10, (x - 5.25) * 10]; };

  if (typeof module === 'object' && module.exports) { module.exports = L; return; }

  // ------------------------------------------------------------------ page
  var D = root.KOBE_DATA, doc = document;
  if (!D) return;
  var Q = new URLSearchParams(location.search);
  var reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var K5 = Q.get('k5') === '1', FLAT = Q.get('flat') === '1', FORCE_GL = Q.get('gl') === '1';
  var errors = [];
  root.addEventListener('error', function (e) { errors.push(String(e.message || e)); });
  root.addEventListener('unhandledrejection', function (e) { errors.push('promise: ' + String(e.reason && e.reason.stack || e.reason)); });
  // entrance animations and reveals only for visitors (K5 screenshots need the settled page: headless Chrome gives few frames)
  if (!reduce && !K5) doc.documentElement.classList.add('motion');
  var $ = function (sel, el) { return (el || doc).querySelector(sel); };
  var $$ = function (sel, el) { return Array.prototype.slice.call((el || doc).querySelectorAll(sel)); };
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, parent) {
    var e = doc.createElementNS(SVGNS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  var COURT = '<g class="court-lines"><path d="M-250,-52.5H250"/><path d="M-80,-52.5V137.5H80V-52.5"/>' +
    '<path d="M-60,137.5A60,60 0 0,0 60,137.5"/><path class="dash" d="M-60,137.5A60,60 0 0,1 60,137.5"/>' +
    '<path d="M-40,-12.5V0A40,40 0 0,0 40,0V-12.5"/><path d="M-30,-12.5H30"/><circle cx="0" cy="0" r="7.5"/>' +
    '<path d="M-220,-52.5V89.47A237.5,237.5 0 0,0 220,89.47V-52.5"/><path d="M-250,-52.5V336M250,-52.5V336"/></g>';

  // reveal on scroll
  function reveals() {
    var els = $$('.rv');
    if (reduce || K5 || !('IntersectionObserver' in root)) { els.forEach(function (e) { e.classList.add('in'); }); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    els.forEach(function (e) { io.observe(e); });
  }

  // opening counters roll up to the numbers already in the page
  function counters() {
    if (reduce || K5) return;
    var els = $$('#counters .num[data-count]'), t0 = null;
    var to = els.map(function (e) { return +e.getAttribute('data-count'); });
    els.forEach(function (e) { e.textContent = '0'; });
    function tick(now) {
      if (t0 === null) t0 = now + 500;
      var k = Math.max(0, Math.min(1, (now - t0) / 2200)), ease = 1 - Math.pow(1 - k, 3);
      els.forEach(function (e, i) { e.textContent = L.fmt(to[i] * ease); });
      if (k < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // season-type switches in the work section (Regular season / Playoffs)
  function switches() {
    $$('.seg[data-switch]').forEach(function (seg) {
      var view = seg.closest('.view'), cls = seg.getAttribute('data-switch');
      function show(st) {
        $$('button', seg).forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-st') === st)); });
        $$('.' + cls, view).forEach(function (b) { b.hidden = b.getAttribute('data-st') !== st; });
      }
      $$('button', seg).forEach(function (b) { b.addEventListener('click', function () { show(b.getAttribute('data-st')); }); });
      show('rs');
    });
  }

  // ------------------------------------------------------------------ shot maps
  function ShotMap(card) {
    var n = card.getAttribute('data-map'), seasons = D.chapters[n].map(function (s) { return s.season; });
    var labels = {}; D.chapters[n].forEach(function (s) { labels[s.season] = s.label; });
    var svg = $('.shotmap', card), sub = $('.map-sub', card), self = this;
    svg.innerHTML = COURT;
    var g = svgEl('g', {}, svg), R = D.hex.w / Math.sqrt(3) * 0.96, paths = {}, maxAtt = {};
    ['rs', 'po'].forEach(function (st) {
      var all = L.cumHex(D.hex.seasons, seasons, st), counts = [];
      for (var h in all) { counts.push(all[h][0]); if (!paths[h]) paths[h] = null; }
      maxAtt[st] = L.sizeRef(counts);
    });
    Object.keys(paths).forEach(function (h) {
      var c = D.hex.centres[h];
      if (!c || c[1] > 336) return;
      var p = svgEl('path', { 'class': 'hx', d: L.hexPath(c[0], c[1], R) }, g);
      p.style.transform = 'scale(0)';
      paths[h] = p;
    });
    this.st = 'rs'; this.k = seasons.length - 1;
    this.show = function (k) {
      self.k = k;
      var through = seasons.slice(0, k + 1), cum = L.cumHex(D.hex.seasons, through, self.st), att = 0, made = 0;
      for (var h in paths) {
        var p = paths[h]; if (!p) continue;
        var c = cum[h];
        if (c) { att += c[0]; made += c[1]; }
        p.style.transform = 'scale(' + (c ? L.hexScale(c[0], maxAtt[self.st]) : 0).toFixed(3) + ')';
        if (c) p.style.fill = L.colorFor(c[0], c[1], c[2]);
      }
      var stName = self.st === 'rs' ? 'regular season' : 'playoffs';
      var ci = L.wilson(made, att);
      sub.textContent = att ? 'Through ' + labels[seasons[k]] + ': ' + L.fmt(att) + ' attempts, ' + (100 * made / att).toFixed(1) + '% made (95% CI ' +
          (100 * ci[0]).toFixed(1) + '–' + (100 * ci[1]).toFixed(1) + '), ' + stName
        : 'Through ' + labels[seasons[k]] + ': no ' + stName + ' attempts yet';
    };
    $$('.seg button', card).forEach(function (b) {
      b.addEventListener('click', function () {
        self.st = b.getAttribute('data-st');
        $$('.seg button', card).forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        self.show(self.k);
      });
    });
    // seasons step the map as they cross the middle of the screen; reduced motion shows the whole chapter at once
    var story = card.closest('.story'), cards = $$('.season', story);
    function activate(i) { cards.forEach(function (c, j) { c.classList.toggle('on', j === i); }); self.show(i); }
    cards.forEach(function (c, i) {
      c.addEventListener('click', function () { activate(i); });
      c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(i); } });
    });
    if (reduce || K5 || !('IntersectionObserver' in root)) {
      story.classList.add('no-steps');
      self.show(seasons.length - 1);
    } else {
      self.show(0);
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) activate(cards.indexOf(e.target)); });
      // a band a fifth of the screen tall (wider than the gap between cards); on phones it sits below the sticky map
      }, { rootMargin: root.innerWidth <= 900 ? '-66% 0px -14% 0px' : '-40% 0px -40% 0px', threshold: 0 });
      cards.forEach(function (c) { io.observe(c); });
    }
  }

  // ------------------------------------------------------------------ the 3D arena (one renderer, shared by both replays)
  function hasWebGL2() {
    try {
      var gl = doc.createElement('canvas').getContext('webgl2');
      if (!gl) return false;
      var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
      return true;
    } catch (e) { return false; }
  }
  var Arena = { st: 'off', owner: null, groups: {}, waiting: [], fps: null };
  Arena.wanted = function () { return !FLAT && !reduce && root.innerWidth > 480 && hasWebGL2(); };
  Arena.why2d = function () {
    if (FLAT) return 'Flat court (asked for in the address).';
    if (reduce) return 'Flat court: your device asks for reduced motion.';
    if (root.innerWidth <= 480) return '';
    return 'Flat court: 3D is not available here.';
  };
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = doc.createElement('script'); s.src = src; s.async = false;
      s.onload = res; s.onerror = function () { rej(new Error('could not load ' + src)); };
      doc.body.appendChild(s);
    });
  }
  // build in an idle moment, so scrolling toward a replay does not stutter while the arena is made
  var idle = function () { return new Promise(function (res) { if (root.requestIdleCallback && !K5) root.requestIdleCallback(function () { res(); }, { timeout: 1500 }); else res(); }); };
  Arena.start = function () {
    if (Arena.st !== 'off') return Arena.promise;
    Arena.st = 'loading';
    Arena.promise = loadScript('../../assets/arena/three-r170.js').then(function () { return loadScript('../../assets/arena/arena-core.js'); })
      .then(idle).then(function () {
        if (typeof THREE === 'undefined' || typeof R3A === 'undefined') throw new Error('arena scripts missing');
        Arena.build();
        Arena.st = 'ready';
      })
      .catch(function (err) { Arena.st = 'failed'; Arena.err = String(err && err.message || err); if (root.console) console.warn('Flat court:', Arena.err); throw err; });
    return Arena.promise;
  };
  Arena.build = function () {
    var T = THREE;
    root.R3X = { LOGOS: false, logo: function () { return null; }, nickname: function () { return 'LOS ANGELES'; } };
    var words = { apron: 'LOS ANGELES', led: ['LOS ANGELES   •   ', 'EIGHT   •   TWENTY-FOUR   •   ', 'LOS ANGELES   •   8   •   24   •   '],
      banners: [['8'], ['24'], ['8'], ['24'], ['8'], ['24'], ['8'], ['24']] };
    var info = R3A.init({ w: 960, h: 600, home: { color: '#552583', abbr: 'LAL' }, away: { color: '#fdb927', abbr: 'LAL' },
      words: words, bannerKeep: function () { return false; }, boardHeight: 64 });
    R3A.updateNets(function () { return {}; });
    var scene = R3A.scene;
    // an empty arena: the seated crowd and the courtside figures are hidden (their materials carry the crowd uniforms)
    scene.traverse(function (o) {
      var m = o.material;
      if (m && m.uniforms && m.uniforms.uExcite) m.visible = false;
      if (o.isLight) o.intensity *= 0.16;   // house lights down: a dark court, so the lights of his shots carry
    });
    scene.environmentIntensity = 0.05;
    // one warm spot on the half court where the shots are
    var spot = new T.SpotLight(0xffeedd, 1.05, 0, Math.atan2(27, 70), 0.85, 0);
    spot.position.copy(R3A.W3(16, 25, 70)); spot.target.position.copy(R3A.W3(14, 25, 0));
    scene.add(spot); scene.add(spot.target);
    var board = doc.createElement('canvas'); board.width = 512; board.height = 256;
    var bg = board.getContext('2d'); bg.fillStyle = '#0a0810'; bg.fillRect(0, 0, 512, 256);
    bg.fillStyle = '#fdb927'; bg.font = '700 120px system-ui, sans-serif'; bg.textAlign = 'center'; bg.textBaseline = 'middle';
    bg.fillText('8 · 24', 256, 132);
    R3A.setBoardCanvas(board).needsUpdate = true;
    // light textures for the floor glows and the beam over a make
    function radial(stops) {
      var c = doc.createElement('canvas'); c.width = c.height = 128;
      var g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      stops.forEach(function (s) { gr.addColorStop(s[0], s[1]); });
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      var t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
    }
    var beamCv = doc.createElement('canvas'); beamCv.width = 4; beamCv.height = 128;
    var bgc = beamCv.getContext('2d'), lg = bgc.createLinearGradient(0, 0, 0, 128);
    lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(1, 'rgba(255,255,255,1)');
    bgc.fillStyle = lg; bgc.fillRect(0, 0, 4, 128);
    var beamTex = new T.CanvasTexture(beamCv);
    Arena.tex = {
      make: radial([[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,255,255,.9)'], [0.45, 'rgba(255,255,255,.22)'], [1, 'rgba(255,255,255,0)']]),
      miss: radial([[0, 'rgba(255,255,255,.75)'], [0.3, 'rgba(255,255,255,.25)'], [1, 'rgba(255,255,255,0)']]),
      beam: beamTex
    };
    Arena.canvas = R3A.canvas;
    Arena.canvas.setAttribute('aria-hidden', 'true');
    Arena.canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); Arena.fail('the 3D view stopped (WebGL context lost)'); });
    return info;
  };
  Arena.group = function (key, game) {
    if (Arena.groups[key]) return Arena.groups[key];
    var T = THREE, W3 = R3A.W3, grp = new T.Group(), marks = [], ftN = 0;
    var nFt = game.events.filter(function (e) { return e.k === 'ft'; }).length;
    var add = function (o) { o.layers.set(1); grp.add(o); return o; };   // layer 1: main camera only (not mirrored)
    game.events.forEach(function (e) {
      var mat, size, pos;
      if (e.k === 'fg') {
        mat = new T.MeshBasicMaterial({ map: e.m ? Arena.tex.make : Arena.tex.miss, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
          color: e.m ? new T.Color(1.25, 0.72, 0.08) : new T.Color(0.2, 0.2, 0.3), toneMapped: false });
        size = e.m ? (e.v === 3 ? 4.6 : 4.0) : 2.4; pos = W3(e.x, e.y, 0.06);
      } else {
        mat = new T.MeshBasicMaterial({ map: e.m ? Arena.tex.make : Arena.tex.miss, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
          color: e.m ? new T.Color(1.2, 0.7, 0.08) : new T.Color(0.2, 0.2, 0.3), toneMapped: false });
        size = 1.5; pos = W3(20.2, 25 - 6.5 + (nFt > 1 ? 13 * ftN / (nFt - 1) : 6.5), 0.07); ftN++;
      }
      var m = add(new T.Mesh(new T.PlaneGeometry(size, size), mat));
      m.rotation.x = -Math.PI / 2; m.position.copy(pos); m.visible = false; m.renderOrder = 5;
      marks.push(m);
    });
    var beam = add(new T.Mesh(new T.CylinderGeometry(0.9, 0.9, 16, 32, 1, true),
      new T.MeshBasicMaterial({ map: Arena.tex.beam, color: new T.Color(1.6, 1.1, 0.3), transparent: true, depthWrite: false, side: T.DoubleSide,
        blending: T.AdditiveBlending, opacity: 0, toneMapped: false })));
    beam.visible = false;
    var arcGeo = new T.BufferGeometry(); arcGeo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(41 * 3), 3));
    var arc = add(new T.Line(arcGeo, new T.LineBasicMaterial({ color: 0xffd877, transparent: true, opacity: 0, depthWrite: false })));
    arc.visible = false;
    R3A.scene.add(grp);
    grp.visible = false;
    return (Arena.groups[key] = { grp: grp, marks: marks, beam: beam, arc: arc, arcFor: -1 });
  };
  Arena.attach = function (sc) {
    if (Arena.st !== 'ready') return false;
    if (Arena.owner && Arena.owner !== sc) Arena.owner.detached();
    Arena.owner = sc;
    for (var k in Arena.groups) Arena.groups[k].grp.visible = false;
    Arena.group(sc.key, sc.game).grp.visible = true;
    sc.box.appendChild(Arena.canvas);
    Arena.size(sc.box);
    var cam = R3A.camera, W3 = R3A.W3;
    cam.fov = 37; cam.position.copy(W3(54, 25, 38)); cam.lookAt(W3(14, 25, 3)); cam.updateProjectionMatrix();
    return true;
  };
  Arena.size = function (box) {
    var pr = Math.min(root.devicePixelRatio || 1, 1.5), w = Math.max(320, box.clientWidth), h = Math.max(200, box.clientHeight);
    R3A.resize(w * pr, h * pr);
  };
  Arena.draw = function (sc, n, t) {
    var G = Arena.group(sc.key, sc.game), ev = sc.game.events, speed = sc.speed;
    for (var i = 0; i < G.marks.length; i++) G.marks[i].visible = i < n;
    var latest = -1;
    for (var j = n - 1; j >= 0; j--) if (ev[j].k === 'fg') { latest = j; break; }
    var age = latest >= 0 ? (t - ev[latest].t) / speed : 99, done = t >= sc.game.end_t;
    if (latest >= 0 && age < 1.8 && !done) {
      var e = ev[latest], W3 = R3A.W3, fade = Math.max(0, 1 - age / 1.8);
      G.beam.visible = !!e.m; G.beam.position.copy(W3(e.x, e.y, 8)); G.beam.material.opacity = 0.55 * fade;
      if (G.arcFor !== latest) {   // an illustrative arc from the spot to the rim (the spot is real, the flight is not)
        var a = G.arc.geometry.attributes.position, p0 = W3(e.x, e.y, 7), p1 = W3(5.25, 25, 10), d = Math.hypot(e.x - 5.25, e.y - 25);
        for (var k = 0; k <= 40; k++) {
          var u = k / 40, hgt = 7 + (10 - 7) * u + 4 * (3 + d * 0.32) * u * (1 - u);
          a.setXYZ(k, p0.x + (p1.x - p0.x) * u, hgt, p0.z + (p1.z - p0.z) * u);
        }
        a.needsUpdate = true; G.arcFor = latest;
      }
      G.arc.visible = true; G.arc.material.opacity = 0.7 * fade;
    } else { G.beam.visible = false; G.arc.visible = false; }
    R3A.frame(t / 8, 0);
    R3A.render();
    Arena.frames = (Arena.frames || 0) + 1;
  };
  Arena.fail = function (why) {
    if (Arena.st === 'failed') return;
    Arena.st = 'failed'; Arena.err = why;
    if (Arena.canvas && Arena.canvas.parentNode) Arena.canvas.parentNode.removeChild(Arena.canvas);
    var o = Arena.owner; Arena.owner = null;
    scenes.forEach(function (s) { s.flat('Flat court: ' + why + '.'); });
    if (o) o.draw(true);
  };
  // fewer than 20 frames a second over 2 s of playing (after a short warm-up) switches to the flat court
  Arena.watch = function (now, playing) {
    if (FORCE_GL || !playing) { Arena.fps = null; return; }
    var w = Arena.fps || (Arena.fps = { t0: now, n: 0, start: null });
    if (now - w.t0 < 400) return;
    if (w.start === null) { w.start = now; w.n = 0; return; }
    w.n++;
    if (now - w.start >= 2000) {
      var fps = 1000 * w.n / (now - w.start);
      if (fps < 20) Arena.fail('3D drew ' + fps.toFixed(0) + ' frames a second here, so the flat court is shown');
      else Arena.fps = { t0: now, n: 0, start: null, ok: true, last: fps };
    }
  };

  // ------------------------------------------------------------------ replays
  var scenes = [];
  function Scene(el) {
    var self = this;
    this.el = el; this.key = el.getAttribute('data-game'); this.game = D.games[this.key];
    this.box = $('.court-box', el); this.note = $('.path-note', el);
    this.b = { pts: $('.b-pts .num', el), lal: $('.s-lal', el), opp: $('.s-opp', el), clock: $('.b-clock', el),
      fg: $('.t-fg', el), p3: $('.t-3p', el), ft: $('.t-ft', el) };
    this.play_ = $('.play', el); this.scrub = $('.scrub', el); this.endBtn = $('.end', el);
    this.t = 0; this.playing = false; this.speed = this.game.end_t / (K5 ? 1.5 : 46); this.last = null; this.drawn = 0;
    this.mode = '2d'; this.shown = '';
    this.build2d();
    this.play_.addEventListener('click', function () { self.playing ? self.pause() : self.play(); });
    this.endBtn.addEventListener('click', function () { self.pause(); self.seek(self.game.end_t); });
    this.scrub.addEventListener('input', function () { self.pause(); self.seek(self.game.end_t * (+self.scrub.value) / 1000); });
    el.setAttribute('data-path', 'svg');
    if (!Arena.wanted()) this.note.textContent = Arena.why2d();
    this.draw(true);
  }
  Scene.prototype.build2d = function () {
    var svg = svgEl('svg', { 'class': 'court2d', viewBox: '-256 -58 512 394', 'aria-hidden': 'true' }, this.box);
    svg.innerHTML = '<defs><radialGradient id="glow-' + this.key + '"><stop offset="0" stop-color="#fdb927" stop-opacity=".55"/>' +
      '<stop offset="1" stop-color="#fdb927" stop-opacity="0"/></radialGradient></defs>' + COURT;
    this.svg = svg;
    this.gMarks = svgEl('g', {}, svg);
    this.ring = svgEl('circle', { r: 15, fill: 'none', stroke: '#ffd877', 'stroke-width': 1.5, opacity: 0 }, svg);
    this.marks = [];
    var fts = 0; this.game.events.forEach(function (e) { if (e.k === 'ft') fts++; }); this.nFt = fts;
  };
  Scene.prototype.mark2d = function (i, pop) {
    var e = this.game.events[i], g = svgEl('g', { 'class': 'mk' + (pop ? ' pop' : '') }, this.gMarks), p;
    if (e.k === 'fg') {
      p = L.toMap(e.x, e.y);
      if (e.m) {
        svgEl('circle', { cx: p[0], cy: p[1], r: 17, fill: 'url(#glow-' + this.key + ')' }, g);
        svgEl('circle', { cx: p[0], cy: p[1], r: e.v === 3 ? 7 : 6, fill: '#fdb927' }, g);
      } else svgEl('circle', { cx: p[0], cy: p[1], r: 5, fill: 'none', stroke: '#8a8299', 'stroke-width': 1.6, opacity: 0.8 }, g);
    } else {
      var k = 0; for (var j = 0; j < i; j++) if (this.game.events[j].k === 'ft') k++;
      var x = this.nFt > 1 ? -66 + 132 * k / (this.nFt - 1) : 0; p = [x, 150];
      svgEl('circle', e.m ? { cx: x, cy: 150, r: 3.4, fill: '#fdb927' } : { cx: x, cy: 150, r: 3, fill: 'none', stroke: '#8a8299', 'stroke-width': 1.2 }, g);
    }
    g.setAttribute('data-x', p[0]); g.setAttribute('data-y', p[1]);
    return g;
  };
  Scene.prototype.draw = function (force) {
    var s = L.stateAt(this.game, this.t), b = this.b, done = this.t >= this.game.end_t - 1e-9;
    var pa = L.periodAt(this.t, this.game.periods);
    if (force || !this.last || this.last.n !== s.n || this.last.lal !== s.lal || this.last.opp !== s.opp) {
      b.pts.textContent = s.pts; b.lal.textContent = s.lal; b.opp.textContent = s.opp;
      b.fg.textContent = s.fgm + '/' + s.fga; b.p3.textContent = s.fg3m + '/' + s.fg3a; b.ft.textContent = s.ftm + '/' + s.fta;
    }
    b.clock.textContent = done ? 'Final' : L.clockText(pa.q, pa.left);
    // flat court: add or remove marks to match
    var pop = this.playing && !reduce;
    while (this.marks.length < s.n) this.marks.push(this.mark2d(this.marks.length, pop));
    while (this.marks.length > s.n) { var m = this.marks.pop(); m.parentNode.removeChild(m); }
    var lm = this.marks[s.n - 1];
    if (lm && !done) { this.ring.setAttribute('cx', lm.getAttribute('data-x')); this.ring.setAttribute('cy', lm.getAttribute('data-y')); this.ring.setAttribute('opacity', 0.9); }
    else this.ring.setAttribute('opacity', 0);
    if (this.mode === '3d' && Arena.owner === this && Arena.st === 'ready') Arena.draw(this, s.n, this.t);
    this.scrub.value = String(Math.round(1000 * this.t / this.game.end_t));
    this.last = s;
    this.el.setAttribute('data-end', done ? '1' : '0');
    this.el.setAttribute('data-t', String(Math.round(this.t)));   // replay clock in game seconds (read by the automated check)
    if (done && !this.ended) {
      this.ended = true;
      var mo = $('.mamba-out', this.el); if (mo) mo.classList.add('glow');
    }
    if (!done) this.ended = false;
  };
  Scene.prototype.seek = function (t) { this.t = Math.max(0, Math.min(this.game.end_t, t)); this.draw(); if (this.t >= this.game.end_t) this.stop(); };
  Scene.prototype.play = function () {
    var self = this;
    if (this.t >= this.game.end_t) { this.t = 0; this.draw(true); }
    this.playing = true; this.started = true; this.play_.textContent = 'Pause'; this.play_.setAttribute('aria-label', 'Pause the replay');
    this.el.setAttribute('data-started', '1');
    var prev = null;
    function frame(now) {
      if (!self.playing) return;
      // K5: a fixed 1/20 of the game per step, so the automated run draws 20 frames per replay whatever the renderer's speed
      if (K5) self.t = Math.min(self.game.end_t, self.t + self.game.end_t / 20);
      else if (prev !== null) self.t = Math.min(self.game.end_t, self.t + self.speed * Math.min(0.1, (now - prev) / 1000));
      prev = now;
      self.draw();
      if (self.mode === '3d') Arena.watch(now, true);
      if (self.t >= self.game.end_t) { self.stop(); return; }
      nextFrame(frame);
    }
    nextFrame(frame);
  };
  // K5 steps on timers: headless Chrome under a virtual-time budget hands out only a few animation frames, timers it honours
  var nextFrame = K5 ? function (f) { return setTimeout(function () { f(root.performance ? performance.now() : Date.now()); }, 16); }
    : function (f) { return requestAnimationFrame(f); };
  Scene.prototype.pause = function () {
    this.playing = false; Arena.fps = null;
    this.play_.textContent = this.t >= this.game.end_t ? 'Replay' : 'Play';
    this.play_.setAttribute('aria-label', this.t >= this.game.end_t ? 'Play the replay again' : 'Play the replay');
  };
  Scene.prototype.stop = function () { this.pause(); if (this.onEnd) { var f = this.onEnd; this.onEnd = null; f(); } };
  Scene.prototype.flat = function (why) {
    this.mode = '2d'; this.el.setAttribute('data-path', 'svg'); this.note.textContent = why || '';
  };
  Scene.prototype.detached = function () { this.flat(''); };
  Scene.prototype.use3d = function () {
    if (!Arena.attach(this)) return false;
    this.mode = '3d'; this.el.setAttribute('data-path', 'webgl'); this.note.textContent = '';
    Arena.canvas.classList.add('shown');
    this.draw(true);
    return true;
  };

  function initScenes() {
    $$('.scene[data-game]').forEach(function (el) { if (D.games[el.getAttribute('data-game')]) scenes.push(new Scene(el)); });
    if (reduce) { scenes.forEach(function (s) { s.seek(s.game.end_t); }); return; }
    if (K5) return;
    if (!('IntersectionObserver' in root)) return;
    var want = Arena.wanted();
    // start loading the arena when a replay is a screen or two away; attach it to whichever replay is on screen
    var near = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting || !want) return;
        Arena.start().then(function () { var s = scenes.filter(function (x) { return x.el === e.target; })[0]; if (s && s.visible) s.use3d(); })
          .catch(function () { scenes.forEach(function (s) { s.flat('Flat court: 3D could not start here.'); }); });
      });
    }, { rootMargin: '150% 0px 150% 0px' });
    var seen = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var s = scenes.filter(function (x) { return x.box === e.target; })[0]; if (!s) return;
        s.visible = e.isIntersecting;
        if (e.isIntersecting) {
          if (want && Arena.st === 'ready' && Arena.owner !== s) s.use3d();
          if (!s.started) s.play();
        } else if (s.playing) s.pause();
      });
    }, { threshold: 0.55 });
    scenes.forEach(function (s) { near.observe(s.el); seen.observe(s.box); });
    root.addEventListener('resize', function () { if (Arena.owner && Arena.st === 'ready') { Arena.size(Arena.owner.box); Arena.owner.draw(true); } });
  }

  // ------------------------------------------------------------------ automated check (?k5=1): play both replays to the end
  function k5run() {
    var rep = { reduce: !!reduce, flat: FLAT, gl_wanted: Arena.wanted(), scenes: {} };
    var step = function (v) { doc.documentElement.setAttribute('data-k5-step', v); };   // where the run is, in the dumped DOM
    var go = function (i) {
      if (i >= scenes.length) return Promise.resolve();
      var s = scenes[i];
      step(s.key + '-start');
      var ready = (!reduce && Arena.wanted()) ? Arena.start().then(function () { return s.use3d(); }, function () { return false; }) : Promise.resolve(false);
      return ready.then(function () {
        step(s.key + '-playing');
        return new Promise(function (res) {
          var f0 = Arena.frames || 0;
          var finish = function () {
            rep.scenes[s.key] = { path: s.el.getAttribute('data-path'), end: s.el.getAttribute('data-end'), pts: +s.b.pts.textContent,
              score: [+s.b.lal.textContent, +s.b.opp.textContent], marks2d: s.marks.length, gl_frames: (Arena.frames || 0) - f0 };
            res();
          };
          if (s.t >= s.game.end_t) return finish();
          s.onEnd = finish; s.play();
        });
      }).then(function () { return go(i + 1); });
    };
    go(0).catch(function (err) { errors.push('k5 run: ' + String(err && err.stack || err)); }).then(function () {
      step('report');
      rep.arena = Arena.st; rep.arena_err = Arena.err || null; rep.errors = errors;
      // final states and what the page loaded (for the reduced-motion and self-contained checks)
      rep.counters_final = $$('#counters .num[data-count]').every(function (e) { return e.textContent === L.fmt(+e.getAttribute('data-count')); });
      rep.maps_final = $$('.map-card[data-map]').every(function (c) { return /^Through /.test($('.map-sub', c).textContent); }) &&
        $$('.story').every(function (st) { return st.classList.contains('no-steps'); });
      rep.revealed = $$('.rv').every(function (e) { return e.classList.contains('in'); });
      rep.sw = doc.documentElement.scrollWidth; rep.cw = doc.documentElement.clientWidth;
      // elements that stick out past the viewport (main clips overflow, so scrollWidth alone would not see them);
      // skipped: SVG internals, decorative aria-hidden elements, and the contents of the two sideways-scrolling tables
      rep.overflow = [];
      $$('body *').forEach(function (e) {
        if (rep.overflow.length >= 12 || e.closest('svg') && e.tagName.toLowerCase() !== 'svg' || e.closest('[aria-hidden="true"]') ||
            e.closest('.tscroll') && !e.classList.contains('tscroll') || e.closest('.career') && !e.classList.contains('career') ||
            e.tagName === 'SCRIPT' || e.tagName === 'PRE') return;
        var r = e.getBoundingClientRect();
        if (r.width > 0 && (r.right > rep.cw + 0.5 || r.left < -0.5))
          rep.overflow.push(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && e.className.baseVal === undefined ? '.' + String(e.className).split(' ').join('.') : '') +
            ' ' + Math.round(r.left) + '..' + Math.round(r.right));
      });
      rep.res = (root.performance && performance.getEntriesByType) ? performance.getEntriesByType('resource').map(function (e) { return e.name; }) : [];
      var pre = doc.createElement('pre'); pre.id = 'k5-report'; pre.hidden = true; pre.textContent = JSON.stringify(rep);
      doc.body.appendChild(pre);
      doc.documentElement.setAttribute('data-k5', 'done');
      var shot = Q.get('shot');
      if (shot && doc.getElementById(shot)) {
        // the one 3D canvas ends on the last replay played; give it back to the replay being photographed
        var sc = scenes.filter(function (x) { return x.el.id === shot; })[0];
        if (sc && Arena.st === 'ready') sc.use3d();
        if (!location.hash) doc.getElementById(shot).scrollIntoView();   // screenshots scroll by #anchor at load instead
      }
    });
  }

  reveals();
  counters();
  switches();
  $$('.map-card[data-map]').forEach(function (c) { if (D.chapters[c.getAttribute('data-map')]) new ShotMap(c); });
  initScenes();
  $('#kobe').setAttribute('data-ready', '1');
  if (K5) k5run();
})(typeof window !== 'undefined' ? window : this);
