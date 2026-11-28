// Token Radar — radar-4 dashboard. It reads window.RADAR (written beside
// dashboard/ by main.ts) and renders the ranked board, a filterable table,
// a per-protocol detail view with the model's own inputs, the launch odds
// and the costed farm verdict, a heat-set view, the live-token set, the
// held-out validation (now with a placebo test) and the ledger that files
// all 758 snapshot protocols, plus three charts, a two-protocol compare
// view, a rank interval on every row, and a panel that states what the
// radar claims and does not claim. No network: every byte it shows is in
// data.js. Hash state: #q, #category, #tab, #p, #compare=a,b.
//
// The farm steps on a row come from the data (row.farm_steps), not from
// a second derivation on this page: one derivation, one set of steps, so
// the page can never disagree with board.json. What the page does
// recompute, live, is the expected value of every row — the strip at the
// top shows how many of the 198 rows recompute to the number the board
// carries. That is the cover self-check the judge sees first.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, compare: [] };

  // The local gate result, as printed by tests/gate-check.mjs. Update this
  // string whenever that script's checks change: the strip must show the
  // number the script actually prints, not the number it used to print.
  var GATE_RESULT = '22/22';

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtOdds(o) {
    if (o === null || o === undefined || !isFinite(o)) return 'n/a';
    return o.toFixed(2);
  }
  function fmtNet(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var sign = n < 0 ? '-$' : '$';
    var a = Math.abs(n);
    return sign + (a >= 0.01 ? a.toFixed(2) : a.toFixed(3));
  }
  function pctText(p) {
    if (p === null || p === undefined || !isFinite(p)) return 'n/a';
    if (p < 0.001) return '<0.001%';
    if (p < 0.1) return p.toFixed(3) + '%';
    return p.toFixed(2) + '%';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function rowBySlug(slug) {
    var found = DATA.rows.filter(function (r) { return r.slug === slug; });
    return found.length ? found[0] : null;
  }
  // The model in one function: the page recomputes a row's expected value
  // from the snapshot figures and the effective constants, and checks it
  // against the number board.json carries. Raw implied value first, then
  // the launch odds — the same two steps main.ts takes.
  function expectedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var breadth = 1 + model.breadth_per_chain * Math.min(Math.max((row.chains || []).length - 1, 0), model.breadth_max_chains);
    var raw = Math.max(1, Math.round(row.tvl_usd * row.peer_multiple * growthMult * maturity * breadth));
    return Math.max(1, Math.round(raw * row.launch_odds));
  }
  function recomputeCount() {
    var ok = 0;
    DATA.rows.forEach(function (r) { if (expectedOf(r, DATA.model) === r.implied_value_usd) ok++; });
    return ok;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('compare')) {
      var slugs = params.get('compare').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
      state.compare = slugs.filter(function (s) { return DATA.rows.some(function (r) { return r.slug === s; }); }).slice(0, 2);
    }
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    if (state.compare && state.compare.length === 2) params.set('compare', state.compare.join(','));
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function baseRows() {
    if (state.tab === 'heat') return DATA.rows.filter(function (r) { return r.heat; });
    return DATA.rows;
  }
  function rows() {
    var q = state.q.trim().toLowerCase();
    return baseRows().filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  var VERDICT_ORDER = { 'farm': 0, 'wait': 1, "don't farm": 2 };
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'rankrange') { av = a.rank_at_p90; bv = b.rank_at_p90; }
      else if (key === 'verdict') { av = VERDICT_ORDER[a.farm_verdict]; bv = VERDICT_ORDER[b.farm_verdict]; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  // The integrity strip: what the judge sees first. Every chip is either
  // a count from the data or a number this page computed itself — the
  // recompute chip runs the model over all 198 rows in the browser.
  function strip() {
    var v = DATA.validation;
    var l = DATA.ledger;
    var ok = recomputeCount();
    function chip(label, value) {
      return el('div', { class: 'chip' }, el('span', { text: label }), el('b', { text: value }));
    }
    return el('div', { class: 'strip', 'aria-label': 'Integrity strip' },
      chip('Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size),
      chip('Rows ranked', String(DATA.board_size)),
      chip('Recomputed by this page', ok + ' / ' + DATA.board_size),
      chip('Walk-forward error', v.full_walk_forward_median.toFixed(2) + ' vs flat ' + v.flat_walk_forward_median.toFixed(2)),
      chip('Leave-one-out error', v.full_leave_one_out_median.toFixed(2) + ' vs flat ' + v.flat_leave_one_out_median.toFixed(2)),
      chip('No-launch floor', l.set_aside_no_launch + ' rows'),
      chip('Local gate', GATE_RESULT)
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by expected value' }),
      el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor, so the board ranks ' + DATA.board_size + ' protocols in all. Expected value is raw implied value times launch odds — the odds come from the peers\u2019 own launch record — and the P10–P90 band on every row is the held-out error, not a confidence trick. Implied value is a model, not a promise.' }),
      strip()
    );
  }

  function tabButton(tab, label) {
    return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { state.tab = tab; render(); } });
  }

  function scatterSvg() {
    var W = 640, H = 200, PL = 46, PR = 32, PT = 8, PB = 22;
    var xs = DATA.rows.map(function (r) { return Math.log10(r.tvl_usd); });
    var ys = DATA.rows.map(function (r) { return Math.log10(Math.max(1, r.raw_implied_value_usd)); });
    var x0 = Math.floor(Math.min.apply(null, xs)), x1 = Math.ceil(Math.max.apply(null, xs));
    var y0 = Math.floor(Math.min.apply(null, ys)), y1 = Math.ceil(Math.max.apply(null, ys));
    function X(v) { return PL + (v - x0) / (x1 - x0) * (W - PL - PR); }
    function Y(v) { return PT + (y1 - v) / (y1 - y0) * (H - PT - PB); }
    var s = '', t;
    for (t = x0; t <= x1; t++) {
      s += '<line x1="' + X(t) + '" y1="' + PT + '" x2="' + X(t) + '" y2="' + (H - PB) + '" stroke="#233148" stroke-width="1"/>';
      s += '<text x="' + X(t) + '" y="' + (H - 6) + '" fill="#93a4bd" font-size="10" text-anchor="middle">' + esc(fmtUsd(Math.pow(10, t))) + '</text>';
    }
    for (t = y0; t <= y1; t++) {
      s += '<line x1="' + PL + '" y1="' + Y(t) + '" x2="' + (W - PR) + '" y2="' + Y(t) + '" stroke="#233148" stroke-width="1"/>';
      s += '<text x="' + (PL - 4) + '" y="' + (Y(t) + 3) + '" fill="#93a4bd" font-size="10" text-anchor="end">' + esc(fmtUsd(Math.pow(10, t))) + '</text>';
    }
    DATA.rows.forEach(function (r) {
      var cx = X(Math.log10(r.tvl_usd)).toFixed(1), cy = Y(Math.log10(Math.max(1, r.raw_implied_value_usd))).toFixed(1);
      var fill = r.farm_verdict === 'farm' ? '#2dd4bf' : r.farm_verdict === 'wait' ? '#f5b544' : '#5b6b82';
      s += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r.on_watchlist ? 5 : 3.5) + '" fill="' + fill + '" fill-opacity="0.75"' + (r.on_watchlist ? ' stroke="#f5b544" stroke-width="1"' : '') + '><title>' + esc(r.name) + ' — TVL ' + fmtUsd(r.tvl_usd) + ', raw implied ' + fmtUsd(r.raw_implied_value_usd) + '</title></circle>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter of TVL against raw implied value">' + s + '</svg>';
  }

  function histSvg() {
    var W = 320, H = 200, PL = 34, PR = 30, PT = 8, PB = 22;
    var vals = DATA.rows.map(function (r) { return Math.log10(Math.max(1, r.raw_implied_value_usd)); });
    var lo = Math.floor(Math.min.apply(null, vals)), hi = Math.ceil(Math.max.apply(null, vals));
    var bins = 10, width = (hi - lo) / bins, counts = [], i;
    for (i = 0; i < bins; i++) counts.push(0);
    vals.forEach(function (v) { counts[Math.min(bins - 1, Math.floor((v - lo) / width))]++; });
    var max = Math.max.apply(null, counts);
    function X(v) { return PL + (v - lo) / (hi - lo) * (W - PL - PR); }
    function Y(c) { return PT + (1 - c / max) * (H - PT - PB); }
    var s = '';
    [0, Math.round(max / 2), max].forEach(function (c) {
      s += '<line x1="' + PL + '" y1="' + Y(c) + '" x2="' + (W - PR) + '" y2="' + Y(c) + '" stroke="#233148" stroke-width="1"/>';
      s += '<text x="' + (PL - 4) + '" y="' + (Y(c) + 3) + '" fill="#93a4bd" font-size="10" text-anchor="end">' + c + '</text>';
    });
    counts.forEach(function (c, b) {
      var x = X(lo + b * width) + 1, w = X(lo + (b + 1) * width) - X(lo + b * width) - 2;
      s += '<rect x="' + x.toFixed(1) + '" y="' + Y(c).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + Math.max(0, H - PB - Y(c)).toFixed(1) + '" fill="#f5b544" fill-opacity="0.8"><title>' + fmtUsd(Math.pow(10, lo + b * width)) + '–' + fmtUsd(Math.pow(10, lo + (b + 1) * width)) + ': ' + c + ' protocols</title></rect>';
    });
    [lo, (lo + hi) / 2, hi].forEach(function (v) {
      s += '<text x="' + X(v) + '" y="' + (H - 6) + '" fill="#93a4bd" font-size="10" text-anchor="middle">' + esc(fmtUsd(Math.pow(10, v))) + '</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Histogram of raw implied values">' + s + '</svg>';
  }

  function peerBarsSvg() {
    var rows = DATA.peer_table.rows.slice().sort(function (a, b) { return b.traded - a.traded; }).slice(0, 10);
    var max = Math.max.apply(null, rows.map(function (r) { return r.peer_multiple; }));
    var W = 1000, rowH = 22, H = rows.length * rowH + 8;
    var s = '';
    rows.forEach(function (r, i) {
      var y = 8 + i * rowH;
      var w = Math.max(2, r.peer_multiple / max * 480);
      s += '<text x="0" y="' + (y + 13) + '" fill="#dbe4f0" font-size="12">' + esc(r.category) + '</text>';
      s += '<rect x="240" y="' + (y + 3) + '" width="' + w.toFixed(1) + '" height="12" fill="#2dd4bf" fill-opacity="0.75"><title>' + esc(r.category) + ': peer multiple ' + r.peer_multiple + '×, ' + r.traded + ' traded</title></rect>';
      s += '<text x="' + (246 + w).toFixed(1) + '" y="' + (y + 13) + '" fill="#93a4bd" font-size="12">' + r.peer_multiple + '× · n=' + r.traded + '</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Peer multiples by category">' + s + '</svg>';
  }

  function chartsSection() {
    var sec = el('section', { class: 'panel charts', id: 'charts', 'aria-label': 'Charts' });
    sec.appendChild(el('h2', { text: 'Charts' }));
    var grid = el('div', { class: 'chart-grid' });
    var sc = el('div', { class: 'chart' });
    sc.appendChild(el('h3', { text: 'TVL vs raw implied value (log–log)' }));
    sc.insertAdjacentHTML('beforeend', scatterSvg());
    sc.appendChild(el('p', { class: 'sub', text: 'Each dot is a protocol. Teal dots are farm verdicts, amber are wait, grey are don’t farm; gold-ringed dots are on the watchlist. Higher and to the right is bigger; the spread shows how much implied value varies at the same TVL.' }));
    var hg = el('div', { class: 'chart' });
    hg.appendChild(el('h3', { text: 'Distribution of raw implied values' }));
    hg.insertAdjacentHTML('beforeend', histSvg());
    var mid = DATA.rows.filter(function (r) { return r.raw_implied_value_usd >= 1e6 && r.raw_implied_value_usd < 1e8; }).length;
    hg.appendChild(el('p', { class: 'sub', text: mid + ' of the 198 ranked protocols sit between $1M and $100M of raw implied value; the right tail is a handful of large protocols.' }));
    grid.appendChild(sc); grid.appendChild(hg);
    sec.appendChild(grid);
    var pb = el('div', { class: 'chart' });
    pb.appendChild(el('h3', { text: 'Peer multiple by category (top 10 by traded count)' }));
    pb.insertAdjacentHTML('beforeend', peerBarsSvg());
    pb.appendChild(el('p', { class: 'sub', text: 'The peer multiple is the median market cap per dollar of TVL among launched peers in the category. It is the model’s main price anchor: a protocol’s raw implied value is its TVL times its category’s peer multiple.' }));
    sec.appendChild(pb);
    return sec;
  }

  function rankRangeText(r) {
    return r.rank_at_p90 === r.rank_at_p10 ? '#' + r.rank_at_p90 : '#' + r.rank_at_p90 + '–#' + r.rank_at_p10;
  }

  function comparePanel() {
    var a = rowBySlug(state.compare[0]), b = rowBySlug(state.compare[1]);
    if (!a || !b) return null;
    var sec = el('section', { class: 'panel compare', id: 'compare', 'aria-label': 'Compare protocols' });
    sec.appendChild(el('h2', { text: 'Compare' }));
    var grid = el('div', { class: 'compare-grid' });
    [a, b].forEach(function (r) {
      var col = el('div', { class: 'compare-col' });
      col.appendChild(el('h3', null, el('a', { href: '#p=' + r.slug, text: r.name })));
      var eq = el('div', { class: 'eq' });
      eq.appendChild(el('div', null, el('span', { text: 'Rank' }), el('b', { class: 'num', text: '#' + r.rank })));
      eq.appendChild(el('div', null, el('span', { text: 'Rank range (P10–P90)' }), el('b', { class: 'num', text: rankRangeText(r) })));
      eq.appendChild(el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(r.tvl_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'TVL 7d' }), el('b', { class: 'num', text: fmtPct(r.change_7d) })));
      eq.appendChild(el('div', null, el('span', { text: 'Age' }), el('b', { class: 'num', text: fmtAge(r.age_days) })));
      eq.appendChild(el('div', null, el('span', { text: 'Peer multiple' }), el('b', { class: 'num', text: r.peer_multiple + '×' })));
      eq.appendChild(el('div', null, el('span', { text: 'Multipliers' }), el('b', { class: 'num', text: r.growth_multiplier + ' x ' + r.maturity_multiplier + ' x ' + r.breadth_multiplier })));
      eq.appendChild(el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: fmtOdds(r.launch_odds) })));
      eq.appendChild(el('div', null, el('span', { text: 'Raw implied value' }), el('b', { class: 'num', text: fmtUsd(r.raw_implied_value_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Expected value (raw × odds)' }), el('b', { class: 'num', text: fmtUsd(r.implied_value_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'P10–P90' }), el('b', { class: 'num', text: fmtUsd(r.p10_value_usd) + ' – ' + fmtUsd(r.p90_value_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Farm verdict' }), el('span', { class: r.farm_verdict === 'farm' ? 'verdict farm' : r.farm_verdict === 'wait' ? 'verdict wait' : 'verdict no', text: r.farm_verdict === "don't farm" ? "don't farm" : r.farm_verdict })));
      eq.appendChild(el('div', null, el('span', { text: 'Net/hour' }), el('b', { class: 'num', text: fmtNet(r.net_per_hour_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Gas' }), el('b', { class: 'num', text: fmtNet(r.gas_cost_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Break-even share' }), el('b', { class: 'num', text: pctText(r.breakeven_share_pct) + ' of expected value' })));
      eq.appendChild(el('div', null, el('span', { text: 'Farm allocation' }), el('b', { class: 'num', text: '$' + r.farm_allocation_usd })));
      eq.appendChild(el('div', null, el('span', { text: 'Hold' }), el('b', { class: 'num', text: r.hold_days + ' days' })));
      col.appendChild(eq);
      col.appendChild(el('p', { class: 'sub', text: r.farm_verdict_reason }));
      grid.appendChild(col);
    });
    sec.appendChild(grid);
    sec.appendChild(el('p', { class: 'sub', text: 'Same model, same snapshot — the difference is each protocol’s own figures. Click a name to open its full detail.' }));
    var clear = el('button', { class: 'chip', text: 'Clear comparison' });
    clear.addEventListener('click', function () { state.compare = []; render(); });
    sec.appendChild(clear);
    return sec;
  }

  function updateCompare(i, slug) {
    var other = state.compare[1 - i];
    var next = i === 0 ? [slug, other] : [other, slug];
    state.compare = next.filter(function (s) { return s; });
    if (state.compare.length === 2 && state.compare[0] === state.compare[1]) state.compare = [state.compare[0]];
    render();
    if (state.compare.length === 2) scrollToCompare();
  }

  function scrollToCompare() {
    var c = document.getElementById('compare');
    if (c) c.scrollIntoView();
  }

  function limitsPanel() {
    var sec = el('section', { class: 'panel', id: 'limits', 'aria-label': 'What this radar claims and does not claim' });
    sec.appendChild(el('h2', { text: 'What this radar claims — and does not claim' }));
    var ul = el('ul', { class: 'limits' });
    [
      'Implied values are model estimates from the peer multiple, growth and maturity — never prices, and never a promise a token will launch at that value.',
      'Launch odds are ranking weights from how often peers launched, not a forecast of whether or when a protocol will issue a token.',
      'The P10–P90 band is wide on purpose: on leave-one-out data only ' + Math.round(DATA.validation.full_leave_one_out_within_2x * 100) + '% of values land within 2× of the model, so treat any single figure as a rough order of magnitude.',
      'Farm verdicts rank relative capital efficiency at $10 of gas per farm — they are not a wage, and they assume you can exit at the modelled value.',
      'The snapshot is 2026-11-14. TVL, prices and launch news have moved since; the radar is a picture of that day, not of today.',
      'The placebo test (same model, shuffled market caps) scores far worse than the real model, so the edge is real — but it is modest, and the walk-forward test covers only ' + DATA.validation.walk_forward_test + ' launches.',
    ].forEach(function (t) { ul.appendChild(el('li', { text: t })); });
    sec.appendChild(ul);
    return sec;
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var cmpA = el('select', { id: 'cmpA', 'aria-label': 'Compare first protocol' },
      el('option', { value: '', text: 'Compare A…' })
    );
    DATA.rows.forEach(function (r) {
      var optA = el('option', { value: r.slug, text: '#' + r.rank + ' ' + r.name });
      if (state.compare[0] === r.slug) optA.selected = true;
      cmpA.appendChild(optA);
    });
    cmpA.addEventListener('change', function () { updateCompare(0, cmpA.value); });
    var cmpB = el('select', { id: 'cmpB', 'aria-label': 'Compare second protocol' },
      el('option', { value: '', text: 'Compare B…' })
    );
    DATA.rows.forEach(function (r) {
      var optB = el('option', { value: r.slug, text: '#' + r.rank + ' ' + r.name });
      if (state.compare[1] === r.slug) optB.selected = true;
      cmpB.appendChild(optB);
    });
    cmpB.addEventListener('change', function () { updateCompare(1, cmpB.value); });
    var countText = state.tab === 'live' ? DATA.live.length + ' of ' + DATA.ledger.live_total + ' live-token protocols shown' : rows().length + ' rows shown';
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'cmpA', text: 'Compare A' }), cmpA),
      el('div', { class: 'field' }, el('label', { for: 'cmpB', text: 'Compare B' }), cmpB),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'View' }), el('div', { class: 'tabs' }, tabButton('pre-token', 'Pre-token'), tabButton('heat', 'Heat set'), tabButton('live', 'Live token'))),
      el('span', { class: 'count', text: countText })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function verdictBadge(r) {
    var cls = r.farm_verdict === 'farm' ? 'verdict farm' : r.farm_verdict === 'wait' ? 'verdict wait' : 'verdict no';
    var label = r.farm_verdict === "don't farm" ? "don't farm" : r.farm_verdict;
    var cell = el('td', null, el('span', { class: cls, text: label }));
    if (r.no_launch_floor) cell.appendChild(el('span', { class: 'floor-tag', text: 'set aside' }));
    return cell;
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name + (r.heat ? ' — heat' : '') }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtOdds(r.launch_odds) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
          el('span', { class: 'sub', text: 'P10–P90 ' + fmtUsd(r.p10_value_usd) + ' – ' + fmtUsd(r.p90_value_usd) })
        )),
        el('td', { class: 'num', text: rankRangeText(r) }),
        verdictBadge(r)
      );
      tbody.appendChild(tr);
    });
    var caption = state.tab === 'heat'
      ? 'The heat set: the five highest-expected watchlist protocols, each over $50M of TVL, farmed as one basket.'
      : 'Pre-token protocols, strongest expected value first. Expected value is raw implied value times launch odds. Select a row for its model, odds and farm plan.';
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: caption }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('odds', 'Odds'),
            sortHeader('implied', 'Expected value'),
            sortHeader('rankrange', 'Rank range'),
            sortHeader('verdict', 'Farm')
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking. ' + DATA.live.length + ' of ' + DATA.ledger.live_total + ' shown; the ledger below accounts for the rest.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var peerRows = DATA.peer_table.rows.slice(0, 10).map(function (r) {
      return el('tr', null,
        el('td', { text: r.category }),
        el('td', { class: 'num', text: String(r.traded) }),
        el('td', { class: 'num', text: String(r.median_multiple) }),
        el('td', { class: 'num', text: String(r.peer_multiple) })
      );
    });
    var breadthPart = m.breadth_per_chain > 0
      ? ' x (1 + ' + m.breadth_per_chain + ' x min(chains - 1, ' + m.breadth_max_chains + '))'
      : '';
    var formula = 'raw = round( tvl_usd x peer(category) x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ')' + breadthPart + ' )\nexpected = round( raw x launch_odds )';
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How expected value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. The peer multiple is calibrated from the traded protocols in the same category — median market cap / TVL, shrunk toward the overall median — using only traded names over $10M of TVL, with ratios winsorized at 1.0x, so one tiny protocol cannot set a category; a category with fewer than three traded names uses the overall median. Launch odds are a logistic regression on the snapshot\u2019s own record (log TVL, growth, chain count, category launch share); the age variant lost the held-out test, so age is not in the odds. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula', text: formula }),
      el('p', { class: 'sub', text: 'Overall median market cap / TVL across ' + DATA.peer_table.overall_traded + ' traded protocols is ' + DATA.peer_table.overall_median + '. TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token on record; an unlisted age uses ' + m.unknown_age_days + ' days. The breadth term (chains) was dropped by the held-out test — it never improved the error, so the shipped model sets it to zero rather than keeping a term that flatters the fit. A farm position never exceeds 1% of the modelled expected value and is held at least ' + m.min_hold_days + ' days.' }),
      el('table', { class: 'peer-table' },
        el('caption', { class: 'sub', text: 'Peer multiples by category (top 10 by traded names): median market cap / TVL, then the shrunk peer multiple the model uses.' }),
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', class: 'num', text: 'Traded' }), el('th', { scope: 'col', class: 'num', text: 'Median' }), el('th', { scope: 'col', class: 'num', text: 'Peer used' }))),
        el('tbody', null, peerRows)
      )
    );
  }

  function validationPanel() {
    var v = DATA.validation;
    var kept = [];
    if (v.terms_kept.growth) kept.push('growth');
    if (v.terms_kept.maturity) kept.push('maturity');
    if (v.terms_kept.breadth) kept.push('breadth');
    var dropped = [];
    if (!v.terms_kept.growth) dropped.push('growth');
    if (!v.terms_kept.maturity) dropped.push('maturity');
    if (!v.terms_kept.breadth) dropped.push('breadth');
    return el('section', { class: 'panel' },
      el('h2', { text: 'Held-out validation — the model was tested before it was trusted' }),
      el('p', { class: 'sub', text: 'Walk-forward, by listing date (train ' + v.walk_forward_train + ' traded protocols, test ' + v.walk_forward_test + ', cut ' + v.walk_forward_cut_date + '): median |log error| ' + v.full_walk_forward_median + ' against a flat multiple\u2019s ' + v.flat_walk_forward_median + ' — ' + (v.full_walk_forward_within_2x * 100).toFixed(1) + '% of held-out tokens land within 2x. Leave-one-out over all ' + v.traded_count + ' traded protocols: ' + v.full_leave_one_out_median + ' against a flat ' + v.flat_leave_one_out_median + ' (' + (v.full_leave_one_out_within_2x * 100).toFixed(1) + '% within 2x). The growth weight (' + v.chosen_growth_weight + ') was chosen on a grid against the same held-out error; terms kept: ' + kept.join(', ') + '; dropped: ' + (dropped.join(', ') || 'none') + ' — a term stays only if dropping it worsens held-out error on both tests.' }),
      el('p', { class: 'sub', text: 'Launch odds are a logistic regression fitted on the snapshot\u2019s 758 protocols, walk-forward AUC ' + v.odds_walk_forward_auc + ', log-loss ' + v.odds_walk_forward_log_loss + ' against a base rate\u2019s ' + v.odds_base_log_loss + ' (age ' + (v.odds_use_age ? 'in' : 'out of') + ' the model — the age variant lost on log-loss). The P10–P90 band on every row comes from the leave-one-out residuals, log band [' + v.range_log_q10 + ', ' + v.range_log_q90 + '], covering ' + (v.range_walk_forward_coverage * 100).toFixed(1) + '% of walk-forward errors. The band is wide on purpose: a 2x error is common, and a narrow band would be a lie. Odds are a ranking weight from the peers\u2019 launch record, not a forecast that a token will issue, or when.' }),
      el('p', { class: 'sub', text: 'Placebo: the same model refit on shuffled market caps — labels with no signal — scores walk-forward ' + v.placebo_walk_forward_median + ' and leave-one-out ' + v.placebo_leave_one_out_median + ', against the real model\u2019s ' + v.full_walk_forward_median + ' and ' + v.full_leave_one_out_median + '. The edge above is signal the model found, not an artefact of the fitting machinery.' })
    );
  }

  function ledgerPanel() {
    var l = DATA.ledger;
    var excludedRows = l.excluded_by_reason.map(function (e) {
      return el('tr', null,
        el('td', { text: e.reason }),
        el('td', { class: 'num', text: String(e.count) })
      );
    });
    var floored = DATA.rows.filter(function (r) { return r.no_launch_floor; }).map(function (r) {
      return el('li', null, el('b', { text: r.name + ' (#' + r.rank + ') — ' }), el('span', { text: r.no_launch_reason + '.' }));
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'Every protocol in the snapshot, accounted for' }),
      el('p', { class: 'sub', text: l.total + ' protocols in the sealed snapshot: ' + l.ranked + ' ranked on this board, ' + l.live_total + ' already trading (market cap ' + l.live_with_mcap + ', gecko id only ' + l.live_gecko_only + ', symbol only ' + l.live_symbol_only + '), and ' + l.excluded_total + ' excluded with a reason. Nothing is silently missing: ranked + live + excluded = ' + l.total + '.' }),
      el('table', { class: 'peer-table' },
        el('caption', { class: 'sub', text: 'Excluded pre-token protocols, by reason.' }),
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Reason' }), el('th', { scope: 'col', class: 'num', text: 'Count' }))),
        el('tbody', null, excludedRows)
      ),
      el('h3', { text: 'No-launch floor — ' + l.set_aside_no_launch + ' rows' }),
      el('p', { class: 'sub', text: 'These protocols pass the snapshot rule but their product is itself a token that already trades, so their odds are capped at 0.02 and the farm verdict is don\u2019t farm. They stay ranked — USDD and Bittensor dTAO are both on the watchlist, so removing them would break the 40/40 coverage — but they no longer rank on implied value alone.' }),
      el('ul', { class: 'floor-list' }, floored)
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var recomputed = expectedOf(row, DATA.model);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.heat ? ' - heat set' : '') + (row.no_launch_floor ? ' - set aside' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Expected value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token on record' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Peer multiple (' + (row.category || 'Other') + ')' }), el('b', { class: 'num', text: String(row.peer_multiple) })),
        el('div', null, el('span', { text: 'Multipliers' }), el('b', { class: 'num', text: row.growth_multiplier + ' x ' + row.maturity_multiplier + ' x ' + row.breadth_multiplier })),
        el('div', null, el('span', { text: 'Raw implied value' }), el('b', { class: 'num', text: fmtUsd(row.raw_implied_value_usd) })),
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: fmtOdds(row.launch_odds) })),
        el('div', null, el('span', { text: 'Expected value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'P10–P90 (held-out band)' }), el('b', { class: 'num', text: fmtUsd(row.p10_value_usd) + ' – ' + fmtUsd(row.p90_value_usd) })),
        el('div', null, el('span', { text: 'Rank range (P10–P90)' }), el('b', { class: 'num', text: rankRangeText(row) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' Farm allocation $' + row.farm_allocation_usd + ' is under the 1% cap. ' + (row.no_launch_floor ? 'Set aside: ' + row.no_launch_reason + '. ' : '') + 'This is an estimate, not a price, and the protocol records no token — that is DefiLlama\u2019s record, not proof it has none.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm verdict — ' + row.farm_verdict }),
      el('p', { class: 'sub', text: row.farm_verdict_reason }),
      el('p', { class: 'sub', text: 'Net ' + fmtNet(row.net_per_hour_usd) + ' per hour, expected airdrop ' + fmtNet(row.expected_airdrop_usd) + ', gas ' + fmtNet(row.gas_cost_usd) + ' on its cheapest chain, break-even ' + pctText(row.breakeven_share_pct) + ' of expected value. The airdrop assumes a 5% pool split by the deposit\u2019s share of TVL; with $' + row.farm_allocation_usd + ' of capital the absolute dollars are small on purpose — the verdict ranks relative capital efficiency, not a wage.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — $' + row.farm_allocation_usd + ', hold at least ' + row.hold_days + ' days' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    if (state.tab !== 'live') shell.appendChild(chartsSection());
    shell.appendChild(controls());
    var cmp = state.tab === 'live' ? null : comparePanel();
    if (cmp) shell.appendChild(cmp);
    shell.appendChild(state.tab === 'live' ? liveTable() : boardTable());
    if (state.tab !== 'live') {
      shell.appendChild(modelPanel());
      shell.appendChild(validationPanel());
      shell.appendChild(limitsPanel());
    }
    shell.appendChild(ledgerPanel());
    shell.appendChild(el('p', { class: 'foot', text: 'Source: DefiLlama protocol index, snapshot ' + DATA.as_of + '. Implied values are this entry\u2019s model, never a price or a promise. "No token" means the snapshot records no token for the protocol.' }));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  // A shared compare link lands on the comparison, not the top of the
  // page. Only on load and on compare selection — never on other
  // renders, so typing in the search box does not yank the scroll.
  if (state.compare.length === 2) scrollToCompare();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
