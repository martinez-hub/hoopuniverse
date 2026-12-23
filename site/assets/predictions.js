// Predictions page: renders the JSON the nbaPredicts pipeline publishes several times a day to https://martinez-hub.github.io/nbaPredicts/data/.
(function () {
  var root = document.getElementById('nba');
  if (!root) return;

  // A same-origin path override (?data=/some/dir/) for local previews. It is resolved against the page and kept only
  // when it stays on this origin: URL parsing reads "/\host/" as "//host/", another site. The base stays absolute
  // because a resolved path can itself start with "//" (from "/.//host/"), which fetch would read as another host.
  var DATA = 'https://martinez-hub.github.io/nbaPredicts/data/';
  try {
    var q = new URLSearchParams(location.search).get('data');
    if (q) {
      var u = new URL(q, location.href);
      if (u.origin === location.origin && u.origin !== 'null') DATA = u.origin + u.pathname.replace(/\/?$/, '/');
    }
  } catch (e) {}
  var REPO = 'https://github.com/martinez-hub/nbaPredicts';

  // ---------------------------------------------------------------- helpers
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (attrs[k] == null) continue;
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'style') node.setAttribute('style', attrs[k]);
        else node.setAttribute(k, attrs[k]);
      }
    }
    (function add(children) {
      for (var i = 0; i < children.length; i++) {
        var c = children[i];
        if (c == null || c === false) continue;
        if (Array.isArray(c)) add(c);
        else node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      }
    })(Array.prototype.slice.call(arguments, 2));
    return node;
  }
  function svg(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }
  function pct(x, digits) { return (x * 100).toFixed(digits == null ? 0 : digits) + '%'; }
  function num(x, digits) { return x == null ? '–' : Number(x).toFixed(digits == null ? 1 : digits); }
  // A Brier difference and its 95% interval, [mean, low, high]; above zero the model did worse.
  function gap(g) {
    var f = function (x) { return (x < 0 ? '\u2212' : '+') + Math.abs(x).toFixed(4); };
    return f(g[0]) + ', 95% interval ' + f(g[1]) + ' to ' + f(g[2]);
  }
  function round(x) { return x == null ? '–' : String(Math.round(x)); }
  function range(lo, hi) { return lo == null || hi == null ? '' : Math.round(lo) + '–' + Math.round(hi); }
  // US Eastern calendar date of a Date, as YYYY-MM-DD, built from parts so no locale's date pattern matters.
  var ET_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
  function etDate(d) {
    var p = {};
    ET_DAY.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  }
  // A timestamp string as a Date, or null when it is missing or not a date (new Date(null) would be 1970).
  function parseTime(v) {
    var d = typeof v === 'string' && v ? new Date(v) : null;
    return d && !isNaN(d.getTime()) ? d : null;
  }
  function fmtDate(iso, opts) {
    // iso is an ET calendar date (YYYY-MM-DD); pin it to noon UTC so no
    // viewer time zone shifts it to a neighbouring day. Anything else prints nothing.
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    return new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', Object.assign({ timeZone: 'UTC' }, opts));
  }
  // Times are US Eastern, like the ET dates the games are grouped under.
  function fmtTime(iso) {
    var d = parseTime(iso);
    return d ? d.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET' : '';
  }
  function fmtStamp(d) {
    return d.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
  }
  function team(data, id) {
    return data.teams[id] || { abbr: id, name: id, short: id };
  }
  function getJSON(name) {
    return fetch(DATA + name, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) {
        var err = new Error(name + ': HTTP ' + r.status);
        err.status = r.status;
        throw err;
      }
      return r.json();
    });
  }

  // A <details> whose contents, a list of nodes from build(), are made the first time it opens. Until then it holds
  // `words` as one line of text: a browser that opens a closed <details> for a find-in-page match can still find
  // them. A click (or Enter on the summary) builds just before it opens, the toggle event covers any other opening.
  function lazyDetails(cls, summary, words, build) {
    var top = el('summary', null, summary);
    var box = el('div', { class: 'lazy' }, words);
    var node = el('details', { class: cls }, top, box);
    var built = false;
    function fill() {
      if (built) return;
      built = true;
      box.textContent = '';
      try {
        build().forEach(function (n) { if (n) box.appendChild(n); });
      } catch (e) {
        console.error('predictions: details:', e);
        box.textContent = '';
        box.appendChild(el('p', { class: 'nba-empty' }, 'This part could not be shown right now.'));
      }
    }
    top.addEventListener('click', fill);
    node.addEventListener('toggle', function () { if (node.open) fill(); });
    return node;
  }

  // Tooltip shared by every chart mark.
  var tip = el('div', { class: 'nba-tip', role: 'status', hidden: '' });
  document.body.appendChild(tip);
  function showTip(target, text) {
    tip.textContent = text;
    tip.hidden = false;
    var r = target.getBoundingClientRect();
    var t = tip.getBoundingClientRect();
    var left = Math.min(window.innerWidth - t.width - 8, Math.max(8, r.left + r.width / 2 - t.width / 2));
    tip.style.left = left + window.scrollX + 'px';
    tip.style.top = r.top + window.scrollY - t.height - 10 + 'px';
  }
  function hideTip() { tip.hidden = true; }

  // ---------------------------------------------------------------- slate
  function strip(data, g) {
    var home = team(data, g.home), away = team(data, g.away);
    var mkt = marketLine(home, away, g);
    if (!Number.isFinite(g.p_home)) return el('div', { class: 'strip-wrap' }, el('p', { class: 'strip-none' }, 'No pick yet.'), mkt);
    var pa = 1 - g.p_home;
    var fav = g.p_home >= 0.5 ? 'home' : 'away';
    var bar = el('div', {
      class: 'strip fav-' + fav,
      role: 'img',
      'aria-label': home.short + ' ' + pct(g.p_home) + ' to win, ' + away.short + ' ' + pct(pa)
    },
      el('span', { class: 's-away', style: 'flex-basis:' + (pa * 100).toFixed(2) + '%' }),
      el('span', { class: 's-home' }),
      el('i', { class: 's-mid', 'aria-hidden': 'true' }),
      g.market && g.market.p_market != null
        ? el('i', { class: 's-mkt', style: 'left:' + ((1 - g.market.p_market) * 100).toFixed(2) + '%', 'aria-hidden': 'true' })
        : null
    );
    var labels = el('div', { class: 'strip-labels', 'aria-hidden': 'true' },
      el('span', { class: fav === 'away' ? 'fav' : '' }, away.abbr + ' ' + pct(pa)),
      el('span', { class: fav === 'home' ? 'fav' : '' }, pct(g.p_home) + ' ' + home.abbr)
    );
    return el('div', { class: 'strip-wrap' }, bar, labels, mkt);
  }

  // What a pick made before its game has a line rests on, by the data's `basis` ("form", or a file without the field: the game features alone).
  function earlyBasis(g) { return g.basis === 'earlier lines' ? 'the betting lines of each team\u2019s earlier games and who is out' : 'team form alone'; }

  function marketLine(home, away, g) {
    var mkt = null;
    if (g.market && g.market.p_market != null) {
      var mfav = g.market.p_market >= 0.5 ? home : away;
      var mp = g.market.p_market >= 0.5 ? g.market.p_market : 1 - g.market.p_market;
      var spread = g.market.spread == null ? '' : ', ' + home.abbr + ' ' + (g.market.spread > 0 ? '+' : '') + g.market.spread;
      mkt = el('p', { class: 'strip-mkt' }, el('i', { class: 'mkt-key', 'aria-hidden': 'true' }),
        'Betting line' + (g.market.books > 1 ? ' (' + g.market.books + ' books)' : '') + ': ' + mfav.abbr + ' ' + pct(mp) + spread +
        (g.p_model != null ? '. The model without the line: ' + home.abbr + ' ' + pct(g.p_model) : ''));
    } else if (g.uses_line === false) {
      mkt = el('p', { class: 'strip-mkt' }, 'No betting line posted yet; this pick comes from ' + earlyBasis(g) + '.');
    }
    return mkt;
  }

  function playerTable(data, rows, tid) {
    var t = team(data, tid);
    if (!rows.length) return el('p', { class: 'nba-note' }, 'No projections for ' + t.short + ' yet.');
    var stats = [['pts', 'PTS'], ['reb', 'REB'], ['ast', 'AST'], ['fg3m', '3PM']];
    var head = el('tr', null, el('th', { scope: 'col' }, t.short));
    stats.forEach(function (s) { head.appendChild(el('th', { scope: 'col' }, s[1])); });
    var body = el('tbody');
    rows.forEach(function (p) {
      var name = el('th', { scope: 'row' }, p.name);
      if (p.status) name.appendChild(el('span', { class: 'p-status' }, ' ' + p.status.toLowerCase()));
      var tr = el('tr', null, name);
      stats.forEach(function (s) {
        tr.appendChild(el('td', null,
          el('span', { class: 'v' }, num(p[s[0]])),
          el('span', { class: 'r' }, range(p[s[0] + '_lo'], p[s[0] + '_hi']))
        ));
      });
      body.appendChild(tr);
    });
    return el('div', { class: 'table-scroll' }, el('table', { class: 'ptable' }, el('thead', null, head), body));
  }

  function injuryList(data, g) {
    var items = [];
    ['away', 'home'].forEach(function (side) {
      var t = team(data, g[side]);
      (g.injuries[side] || []).forEach(function (i) {
        items.push(el('li', null, el('span', { class: 'i-team' }, t.abbr), ' ', i.name, ' ', el('span', { class: 'i-status' }, i.status)));
      });
    });
    return items;
  }

  function matchup(data, g) {
    return el('h4', { class: 'g-teams' }, team(data, g.away).short, el('span', { class: 'g-at' }, ' at '), team(data, g.home).short);
  }
  function tipTime(g) { return el('time', { datetime: g.start }, fmtTime(g.start)); }
  function rare(g) { return g.novelty >= 0.9; }
  function playerNames(g) {
    return g.players.away.concat(g.players.home).map(function (p) { return p.name; }).join(', ');
  }

  // The projected margin in words, from the home team's projected points less the away team's, before rounding: the
  // rounded scores can hide it.
  function margin(away, home, d) {
    if (d === 0) return 'even';
    return (d > 0 ? home : away).abbr + ' by ' + (Math.abs(d) < 0.5 ? 'under half a point' : num(Math.abs(d)));
  }

  // What a game shows under its heading: the win-probability strip, the projected score and margin, the rare-matchup
  // flag, and the player lines and injury report to open.
  function gameBody(data, g) {
    var home = team(data, g.home), away = team(data, g.away);
    var ph = g.points.home, pa = g.points.away;
    var out = [strip(data, g)];
    if (ph.mid != null && pa.mid != null) {
      out.push(el('p', { class: 'g-proj' },
        'Projected score ',
        el('b', null, away.abbr + ' ' + round(pa.mid)), ', ',
        el('b', null, home.abbr + ' ' + round(ph.mid)),
        el('span', { class: 'g-range' }, ' (80% ranges ' + range(pa.lo, pa.hi) + ' and ' + range(ph.lo, ph.hi) + ')')
      ));
      out.push(el('p', { class: 'g-margin' }, 'Projected margin ', el('b', null, margin(away, home, ph.mid - pa.mid))));
    }
    if (rare(g)) {
      var share = g.novelty >= 0.995 ? 'almost every' : pct(g.novelty) + ' of';
      out.push(el('p', { class: 'g-flag', title: 'The variance of the model\u2019s Gaussian process for this game, ranked against recent games the model was checked on: how far this game\u2019s inputs sit from the games it learned from.' },
        'Rare matchup: its inputs sit further from the model\u2019s training games than ' + share + ' recent games.'));
    }
    var more = el('div', { class: 'g-mores' }, lazyDetails('g-more', 'Player projections', playerNames(g), function () {
      return [
        el('div', { class: 'ptables' },
          playerTable(data, g.players.away, g.away),
          playerTable(data, g.players.home, g.home)),
        el('p', { class: 'nba-note' }, 'Median forecast with the 80% range under it. Players listed out are left off.')
      ];
    }));
    var hurt = (g.injuries.away || []).concat(g.injuries.home || []);
    if (hurt.length) {
      more.appendChild(lazyDetails('g-more', 'Injury report (' + hurt.length + ')', hurt.map(function (i) { return i.name; }).join(', '),
        function () { return [el('ul', { class: 'injuries' }, injuryList(data, g))]; }));
    }
    out.push(more);
    return out;
  }

  function gameCard(data, g) {
    return el('article', { class: 'game' }, el('header', { class: 'g-head' }, matchup(data, g), tipTime(g)), gameBody(data, g));
  }

  // A later day's game: one line with the matchup, the pick and the tip time, which opens to the rest of the card.
  function gameRow(data, g) {
    var pick = 'No pick yet';
    if (Number.isFinite(g.p_home)) {
      var homeFav = g.p_home >= 0.5;
      pick = team(data, homeFav ? g.home : g.away).abbr + ' ' + pct(homeFav ? g.p_home : 1 - g.p_home);
    }
    return lazyDetails('game game-row', el('div', { class: 'row-line' },
      matchup(data, g), el('span', { class: 'row-pick' }, pick), tipTime(g), rare(g) ? el('span', { class: 'row-rare' }, 'Rare matchup') : null
    ), playerNames(g), function () { return gameBody(data, g); });
  }

  // Above a later day's rows: what opening one gives, and which picks were made without a betting line.
  function rowsNote(games) {
    var bare = games.filter(function (g) { return !(g.market && g.market.p_market != null) && g.uses_line === false; });
    var bases = bare.map(earlyBasis).filter(function (b, i, all) { return all.indexOf(b) === i; });
    return el('p', { class: 'nba-note' }, 'Open a game for its projected score, player lines and injuries.' + (!bare.length ? ''
      : ' No betting line posted yet' + (bare.length === games.length ? ': these' : ' for ' + bare.length + ' of the ' + games.length + ' games: those') + ' picks come from ' + bases.join(', or ') + '.'));
  }

  function renderSlate(data) {
    var box = document.getElementById('slate');
    box.textContent = '';
    var now = new Date();
    var made = parseTime(data.generated_at);
    // The pipeline publishes several times a day, so a file this old means its updates did not run.
    if (made && now - made > 36 * 3600e3) {
      box.appendChild(el('p', { class: 'nba-note' },
        'These picks are from ' + fmtDate(etDate(made), { month: 'long', day: 'numeric' }) + '; today\u2019s update has not run yet.'));
    }
    // A game stays in the file until the next update replaces it, so drop the ones whose ET date has passed and the
    // ones that tipped off more than 3 hours ago (they are over). A tip time that does not parse is kept.
    var today = etDate(now);
    var over = now.getTime() - 3 * 3600e3;
    var games = data.games.filter(function (g) {
      var tip = parseTime(g.start);
      return g.date >= today && !(tip && tip.getTime() < over);
    });
    if (!games.length) {
      box.appendChild(el('p', { class: 'nba-empty' },
        'No games in the next three days. New picks appear after the morning update.'));
      return;
    }
    var byDate = {};
    var order = [];
    games.forEach(function (g) {
      if (!byDate[g.date]) { byDate[g.date] = []; order.push(g.date); }
      byDate[g.date].push(g);
    });
    // The first day's games are drawn in full; each later day's are one-line rows that open.
    order.forEach(function (d, i) {
      var list = el('div', { class: 'day-games' }, i ? rowsNote(byDate[d]) : null);
      byDate[d].forEach(function (g) {
        try {
          list.appendChild(i ? gameRow(data, g) : gameCard(data, g));
        } catch (e) {
          console.error('predictions: game ' + g.game_id + ':', e);
          list.appendChild(el('p', { class: 'nba-empty' }, 'This game could not be shown right now.'));
        }
      });
      box.appendChild(el('div', { class: 'day' },
        el('h3', { class: 'day-date' },
          fmtDate(d, { weekday: 'long' }) + ' ', el('br'), fmtDate(d, { month: 'long', day: 'numeric' })),
        list));
    });
  }

  // ---------------------------------------------------------------- record
  function renderRecord(data) {
    var rec = data.record || {};
    var box = document.getElementById('record');
    box.textContent = '';
    if (!rec.n) {
      box.appendChild(el('p', { class: 'nba-empty' },
        'No finished games with a published prediction yet this season. The record starts after the first predicted game ends.'));
    } else {
      var items = [
        ['Winners picked', rec.correct + ' of ' + rec.n + ' (' + pct(rec.accuracy, 1) + ')'],
        ['Brier score', num(rec.brier, 3) + ' (0.25 is a coin flip; lower is better)'],
        ['Team points', 'off by ' + num(rec.team_pts_mae) + ' a game on average' +
          (rec.team_pts_n_split ? ' (over the ' + rec.team_pts_n_split + ' games logged with both, ' + num(rec.team_pts_mae_split) +
            ' for the published score and ' + num(rec.team_pts_mae_tfm) + ' for TimesFM\u2019s own split)' : '')]
      ];
      if (rec.backfilled) {
        var pre = rec.before_tipoff;
        items.push(['Before tip-off', pre.n ? pre.correct + ' of ' + pre.n + ' picks published before the game were right' : 'none yet']);
        items.push(['After the fact', rec.backfilled + ' games from before this page went live, predicted afterwards with models trained only on earlier days, the injury report published before tip-off and the closing line; marked \u201cafter\u201d below']);
      }
      if (rec.vs_market && rec.vs_market.n) {
        var v = rec.vs_market;
        items.push(['Against the line', 'The model picked ' + v.equine_correct + ' of ' + v.n + ', the betting line ' +
          v.market_correct + ' of ' + v.n + ' (Brier ' + num(v.equine_brier, 3) + ' vs ' + num(v.market_brier, 3) +
          (v.brier_gap ? '; difference ' + gap(v.brier_gap) : '') + ')']);
      }
      if (rec.early && rec.early.n) {
        var e = rec.early;
        items.push(['Earlier picks', e.n + ' games picked a median of ' + Math.round(e.hours_before) +
          ' hours before tip-off, against the line posted then: Brier ' + num(e.pick_brier, 3) + ' vs ' + num(e.line_brier, 3) +
          ' (difference ' + gap(e.vs_line) + '); the closing line scored ' + num(e.close_brier, 3) +
          '. Before tip-off the line moved toward the model\u2019s pick in ' + e.moved_toward + ' of ' + e.moved_n + ' games.']);
      }
      if (rec.player_mae) {
        items.push(['Player lines', 'off by ' + num(rec.player_mae.pts) + ' points, ' + num(rec.player_mae.reb) +
          ' rebounds and ' + num(rec.player_mae.ast) + ' assists on average']);
      }
      var dl = el('dl', { class: 'facts' });
      items.forEach(function (it) { dl.appendChild(el('dt', null, it[0])); dl.appendChild(el('dd', null, it[1])); });
      box.appendChild(dl);
    }
  }

  function finalScore(data, r) {
    return team(data, r.away).abbr + '\u00a0' + round(r.away_pts) + ', ' + team(data, r.home).abbr + '\u00a0' + round(r.home_pts);
  }

  function resultsTable(data, results) {
    var body = el('tbody');
    results.forEach(function (r) {
      var pick = team(data, r.p_home >= 0.5 ? r.home : r.away);
      var conf = r.p_home >= 0.5 ? r.p_home : 1 - r.p_home;
      body.appendChild(el('tr', { class: r.correct ? 'hit' : 'miss' },
        el('td', { class: 'mono' }, fmtDate(r.date, { month: 'short', day: 'numeric' })),
        el('td', { class: 'fin' }, finalScore(data, r)),
        el('td', { class: 'pk' }, pick.abbr + ' ' + pct(conf), r.backfilled ? el('span', { class: 'bf-tag', title: 'Predicted after the game, using only what was known before tip-off' }, ' after') : null),
        el('td', null, r.pred_away_pts == null ? '–' : round(r.pred_away_pts) + '–' + round(r.pred_home_pts)),
        el('td', { class: 'res' }, r.correct ? 'Right' : 'Wrong')
      ));
    });
    return el('div', { class: 'table-scroll' }, el('table', { class: 'rtable' },
      el('thead', null, el('tr', null,
        el('th', { scope: 'col' }, 'Date'), el('th', { scope: 'col' }, 'Final'),
        el('th', { scope: 'col' }, 'Model pick'), el('th', { scope: 'col' }, 'Projected score'),
        el('th', { scope: 'col' }, 'Result'))),
      body));
  }

  // The first date in the list (the newest) is shown; the games of the other dates open from one line.
  function renderResults(data) {
    var res = document.getElementById('results');
    res.textContent = '';
    if (!data.results.length) return;
    var first = data.results.filter(function (r) { return r.date === data.results[0].date; });
    var rest = data.results.filter(function (r) { return r.date !== data.results[0].date; });
    res.appendChild(el('h3', { class: 'sub-h' }, 'The last seven days'));
    res.appendChild(resultsTable(data, first));
    if (rest.length) {
      res.appendChild(lazyDetails('g-more', 'Earlier games (' + rest.length + ')',
        rest.map(function (r) { return finalScore(data, r); }).join('; '), function () { return [resultsTable(data, rest)]; }));
    }
  }

  // ---------------------------------------------------------------- backtest
  var MODEL_NAMES = { equine_market: 'Gaussian process with the line', market: 'Betting line (close)', equine_early: 'Gaussian process on earlier lines, before the game has one', equine_gp: 'Gaussian process on team form alone', logistic: 'Logistic regression', elo: 'Elo rating', home_team: 'Always the home team' };

  function seasonLabel(s) { return (s - 1) + '–' + String(s).slice(2); }

  function calibrationChart(points) {
    var W = 320, H = 320, P = 50, S = W - P - 18;
    var x = function (v) { return P + v * S; };
    var y = function (v) { return H - P - v * S; };
    var chart = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'calib', role: 'img',
      'aria-label': 'Calibration: predicted home win probability against how often the home team won' });
    [0, 0.25, 0.5, 0.75, 1].forEach(function (t) {
      chart.appendChild(svg('line', { x1: x(0), x2: x(1), y1: y(t), y2: y(t), class: 'grid' }));
      var ly = svg('text', { x: P - 8, y: y(t) + 4, class: 'tick', 'text-anchor': 'end' }); ly.textContent = pct(t); chart.appendChild(ly);
      var lx = svg('text', { x: x(t), y: H - P + 18, class: 'tick', 'text-anchor': 'middle' }); lx.textContent = pct(t); chart.appendChild(lx);
    });
    chart.appendChild(svg('line', { x1: x(0), y1: y(0), x2: x(1), y2: y(1), class: 'ref' }));
    var xl = svg('text', { x: x(0.5), y: H - 4, class: 'axis', 'text-anchor': 'middle' }); xl.textContent = 'Predicted';
    chart.appendChild(xl);
    var yl = svg('text', { x: 12, y: y(0.5), class: 'axis', 'text-anchor': 'middle', transform: 'rotate(-90 12 ' + y(0.5) + ')' });
    yl.textContent = 'Observed';
    chart.appendChild(yl);
    points.forEach(function (p) {
      var label = 'Predicted ' + pct(p.predicted) + ', home team won ' + pct(p.observed) + ' of ' + p.n.toLocaleString('en-US') + ' games';
      var g = svg('g', { class: 'pt', tabindex: '0', role: 'img', 'aria-label': label });
      g.appendChild(svg('circle', { cx: x(p.predicted), cy: y(p.observed), r: 14, class: 'hit-area' }));
      g.appendChild(svg('circle', { cx: x(p.predicted), cy: y(p.observed), r: 5, class: 'dot' }));
      g.addEventListener('pointerenter', function () { showTip(g, label); });
      g.addEventListener('pointerleave', hideTip);
      g.addEventListener('focus', function () { showTip(g, label); });
      g.addEventListener('blur', hideTip);
      chart.appendChild(g);
    });
    return chart;
  }

  // How often the model was right in each third of the backtest games, from the most ordinary to the rarest matchups,
  // and which way that goes, read from the percentages as they are shown.
  function noveltyText(thirds) {
    var a = thirds.map(function (t) { return Math.round(t.accuracy * 100); });
    var trend = a[0] > a[1] && a[1] > a[2] ? 'the rarer the matchup, the less often it was right'
      : a[0] < a[1] && a[1] < a[2] ? 'the rarer the matchup, the more often it was right'
        : 'how often it was right did not steadily rise or fall with rarity';
    return 'Sorted by how unusual a game\u2019s inputs are to the model (its Gaussian-process variance), it picked ' + a[0] +
      '% of the most ordinary third correctly, ' + a[1] + '% of the middle third and ' + a[2] + '% of the rarest third: ' + trend +
      '. The probabilities stayed calibrated in every third (calibration error at most ' +
      num(Math.max(thirds[0].ece, thirds[1].ece, thirds[2].ece), 3) + ').';
  }

  function renderBacktest(bt) {
    var box = document.getElementById('backtest');
    box.textContent = '';
    var w = bt.winner;
    var models = ['equine_market', 'market', 'equine_early', 'equine_gp', 'logistic', 'elo', 'home_team'].filter(function (m) { return w.seasons[0] && w.seasons[0][m]; });

    var head = el('tr', null, el('th', { scope: 'col' }, 'Model'));
    w.seasons.forEach(function (s) { head.appendChild(el('th', { scope: 'col' }, seasonLabel(s.season))); });
    var body = el('tbody');
    models.forEach(function (m) {
      var ours = m === (models[0] === 'equine_market' ? 'equine_market' : 'equine_gp');
      var tr = el('tr', { class: ours ? 'ours' : '' }, el('th', { scope: 'row' }, MODEL_NAMES[m]));
      w.seasons.forEach(function (s) {
        tr.appendChild(el('td', null,
          el('span', { class: 'v' }, pct(s[m].accuracy, 1)),
          el('span', { class: 'r' }, 'Brier ' + num(s[m].brier, 3))));
      });
      body.appendChild(tr);
    });
    box.appendChild(el('h3', { class: 'sub-h' }, 'Winners picked correctly'));
    box.appendChild(el('div', { class: 'table-scroll' },
      el('table', { class: 'btable' }, el('thead', null, head), body)));

    var nov = w.by_novelty || [];
    var calib = el('figure', { class: 'calib-fig' },
      calibrationChart(w.reliability_market_model || w.reliability),
      el('figcaption', null,
        'Calibration of ' + (w.reliability_market_model ? 'the Gaussian-process model with the line' : 'the Gaussian-process model') + ' over every backtest game. When it says the home team has a 70% chance, the home team should win about 70% of those games; dots on the dashed line mean the probabilities can be taken at face value. ',
        nov.length === 3 ? noveltyText(nov) : ''));
    box.appendChild(calib);

    var f = bt.forecast, z = bt.forecast_zero_shot;
    if (f) {
      var stats = [['pts', 'Player points'], ['reb', 'Player rebounds'], ['ast', 'Player assists'], ['fg3m', 'Player threes']];
      var pick = function (src, key) { return key === 'team' ? src.team_points : src.players[key]; };
      var rows = [['team', 'Team points']].concat(stats.filter(function (s) { return f.players[s[0]]; }));
      var fb = el('tbody');
      rows.forEach(function (r) {
        var cur = pick(f, r[0]);
        var cells = [el('th', { scope: 'row' }, r[1]), el('td', null, num(cur.mae, 2))];
        if (z) cells.push(el('td', null, num(pick(z, r[0]).mae, 2)));
        cells.push(el('td', null, num(cur.baseline_mae, 2)), el('td', null, pct(cur.coverage_80)));
        fb.appendChild(el('tr', null, cells));
      });
      var head = [el('th', { scope: 'col' }, 'Forecast'), el('th', { scope: 'col' }, z ? 'Fine-tuned miss' : 'TimesFM miss')];
      if (z) head.push(el('th', { scope: 'col' }, 'Zero-shot miss'));
      head.push(el('th', { scope: 'col' }, 'Baseline miss'), el('th', { scope: 'col' }, 'Inside 80% range'));
      box.appendChild(el('h3', { class: 'sub-h' }, 'TimesFM forecasts, ' + seasonLabel(f.season)));
      box.appendChild(el('p', { class: 'nba-note' },
        'Average miss on the next game. ' +
        (z ? 'Fine-tuned means TimesFM\u2019s output head retrained on NBA data from before the season; zero-shot is the released model. ' : '') +
        'The baseline is an exponentially weighted average of the same stat, and the last column is how often the result landed inside the 80% range. On its own, picking the side TimesFM gives more points gets the winner right only ' +
        pct(f.winner_from_points_accuracy, 1) + ' of the time, so the scores on this page keep TimesFM\u2019s total and split it by the win model\u2019s pick.'));
      box.appendChild(el('div', { class: 'table-scroll' }, el('table', { class: 'btable' },
        el('thead', null, el('tr', null, head)), fb)));
    }
  }

  // ---------------------------------------------------------------- method
  function fineTuneParagraph(ft) {
    if (!ft || ft.reason) return null;
    var today = ft.used
      ? 'Today\u2019s update kept the fine-tuned head: on the ' + ft.holdout_games +
        ' most recent games it missed by ' + pct(1 - ft.mae_ratio, 1) + ' less than the released model.'
      : 'Today\u2019s update kept the released model, because the fine-tuned head did not forecast the ' +
        ft.holdout_games + ' most recent games any better.';
    return el('p', null, el('b', null, 'Daily fine-tuning. '),
      'At every update TimesFM\u2019s output head is retrained on NBA team and player series, ' +
      'holding out the ' + ft.holdout_games + ' most recent games, and kept only if it beats the released model on them. ' + today);
  }

  function renderMethod(data) {
    var m = data.models, w = m.winner, f = m.forecast, d = data.data;
    var box = document.getElementById('method');
    box.textContent = '';
    var tuning = fineTuneParagraph(f.fine_tune);
    var paras = [
      el('p', null, el('b', null, 'Data. '),
        'Every regular-season, play-in and playoff game since ' + d.first_season + ', ' +
        d.games.toLocaleString('en-US') + ' games and ' + d.player_games.toLocaleString('en-US') +
        ' player appearances, pulled from ESPN’s public scoreboard data. A scheduled job adds the night’s games early each morning and refreshes the injury report late each afternoon, Eastern time.'),
      el('p', null, el('b', null, 'Winner. '),
        'Each game is described by ' + w.features.length + ' numbers computed only from what was known before tip-off: Elo ratings, recent offensive and defensive efficiency, the four factors, rest and back-to-backs, and each roster\u2019s expected strength, from player plus-minus ratings weighted by projected minutes and each player\u2019s chance of playing in the NBA\u2019s official injury report. A neural network (' +
        w.embedding + ') embeds those numbers' + (w.mirrored ? ', plus one that marks which side has home court,' : '') + ' and a Gaussian-process head turns the embedding into a win probability, shrinking it toward 50% when a matchup looks unlike its training data.' +
        (w.mirrored ? ' Each training game is used twice, once from each team\u2019s side, and each prediction averages the two views, so the model treats home and away teams consistently.' : '') +
        ' It is retrained at every update on ' +
        w.trained_on.toLocaleString('en-US') + ' games.' +
        (w.early ? ' Before a game has a betting line, its pick comes from the lines of the two teams\u2019 earlier games instead: they are turned into the line to expect, adjusted for who is out and who is tired, and a Gaussian-process head trained on past closing lines and results turns that into the win probability.' : '') +
        (w.stacked ? ' When a betting line is posted, a second Gaussian-process head takes two inputs, the line\u2019s win probability (several sportsbooks\u2019 median, bookmaker margin removed) and the team-form model\u2019s, and its output is the published pick. Over three seasons that model matched the closing line within noise and did not beat it, nor the opening line: what the features know, the betting market has largely priced in already.' : '')),
      el('p', null, el('b', null, 'Scores and stat lines. '),
        'TimesFM 2.5 reads each team’s points, and each rotation player’s points, rebounds, assists and threes, as a time series of up to ' +
        f.context + ' games and forecasts the next one. The released model does this without any training on basketball' +
        (tuning ? '; the daily fine-tuning below retrains only its output head, on NBA series' : '') + '. Its XReg mode first fits a ridge regression on home or away, the opponent’s defensive rating and rest days, and TimesFM forecasts what that regression leaves over. A game\u2019s projected score is TimesFM\u2019s total for the two teams, split so the margin matches the win probability, converted to points the way betting lines convert a spread into odds. Each team\u2019s series alone picks winners poorly: from 2021\u201322 to 2025\u201326, in the games where TimesFM\u2019s split and the win model picked different winners, the win model was right 63% of the time, and the split score missed by 0.2 to 0.35 fewer points per team every season. The 2.5 checkpoint is used because its weights are Apache-2.0 licensed; TimesFM 3.0’s weights are licensed only for non-production use.'),
      tuning,
      el('p', null, el('b', null, 'Code. '),
        'The pipeline, the data and every published prediction are in ',
        el('a', { class: 'ulink', href: REPO, target: '_blank' }, 'martinez-hub/nbaPredicts'), '.')
    ];
    paras.forEach(function (p) { if (p) box.appendChild(p); });
  }

  // ---------------------------------------------------------------- load
  // Each piece of the stamp (update time, box-score date, season) is shown only when its field is valid.
  function renderStamp(data) {
    var made = parseTime(data.generated_at);
    var through = fmtDate(data.data && data.data.through, { month: 'long', day: 'numeric' });
    var text = made ? 'Updated ' + fmtStamp(made) : '';
    if (through) text += (text ? ', with box scores through ' : 'Box scores through ') + through;
    if (text) text += '.';
    if (typeof data.season === 'string') text += (text ? ' ' : '') + 'Season ' + data.season.replace('-', '–') + '.';
    document.getElementById('stamp').textContent = text;
  }

  function fail(err) {
    console.error('predictions: latest.json:', err);
    document.getElementById('stamp').textContent =
      'The predictions could not be loaded right now. Reload the page, or check back after the next update.';
    document.getElementById('slate').textContent = '';
    settle('failed');
  }

  // index.html starts <main> as data-state="loading", which holds the slate's space and keeps the sections after it
  // out of the page, so the games push nothing down (predictions.css). An address that names one of those sections
  // is followed once they are there.
  function settle(state) {
    root.setAttribute('data-state', state);
    var target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
    if (target && target !== root && !window.scrollY) target.scrollIntoView();
  }

  // Each part renders on its own, so a field missing from one part leaves the others on the page. A part that
  // throws is logged and its box is cleared (the stamp) or replaced by a short note.
  var PARTS = [['stamp', renderStamp], ['slate', renderSlate], ['record', renderRecord], ['results', renderResults], ['method', renderMethod]];

  getJSON('latest.json').then(function (data) {
    PARTS.forEach(function (part) {
      try {
        part[1](data);
      } catch (e) {
        console.error('predictions: ' + part[0] + ':', e);
        var box = document.getElementById(part[0]);
        box.textContent = '';
        if (part[0] !== 'stamp') box.appendChild(el('p', { class: 'nba-empty' }, 'This part could not be shown right now.'));
      }
    });
    settle('ready');
  }, fail);

  // A 404 means no backtest has been published; anything else (network, bad JSON, a render error) is logged.
  getJSON('backtest.json').then(renderBacktest).catch(function (err) {
    var box = document.getElementById('backtest');
    box.textContent = '';
    if (err && err.status === 404) {
      box.appendChild(el('p', { class: 'nba-empty' }, 'The backtest results are not published yet. They are recomputed every Monday.'));
      return;
    }
    console.error('predictions: backtest:', err);
    box.appendChild(el('p', { class: 'nba-empty' }, 'The backtest results could not be shown right now.'));
  });
})();
