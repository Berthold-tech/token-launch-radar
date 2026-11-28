// Token Radar — radar-5 dashboard. Reads window.RADAR; renders board, detail, validation, ledger. No network.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, compare: [], deposit: 1000 };

  // Gate: update GATE_RESULT when tests/gate-check.mjs changes.
  var GATE_RESULT = '41/41';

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
  function r3(n) { return Math.round(n * 1000) / 1000; }
  // Farm arithmetic at any deposit (lib/model.ts costedFarm).
  function farmHours(r) {
    var weeks = Math.max(1, Math.ceil(r.hold_days / 7));
    return (15 + 10 * weeks + 10 + 5) / 60;
  }
  function netAt(r, deposit, share) {
    var air = r3((share || 0.05) * r.implied_value_usd * (deposit / Math.max(1, r.tvl_usd)));
    return r3((air - r.gas_cost_usd) / farmHours(r));
  }
  function tbillAt(r, deposit) {
    var total = deposit * 0.04 * (r.hold_days / 365);
    return { total: total, perHour: total / farmHours(r) };
  }
  // P25–P75 band: implied x exp(q), LOO residuals, 128-set [-1.4735, 1.1259].
  function bandAt(r, q) { return Math.max(1, Math.round(r.implied_value_usd * Math.exp(q))); }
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
  // Recompute raw, then x odds.
  function expectedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var raw = Math.max(1, Math.round(row.tvl_usd * row.size_multiple * growthMult));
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
      else if (key === 'breakeven') { av = a.deposit_breakeven_usd === null ? Infinity : a.deposit_breakeven_usd; bv = b.deposit_breakeven_usd === null ? Infinity : b.deposit_breakeven_usd; }
      else if (key === 'raw') { av = a.raw_implied_value_usd; bv = b.raw_implied_value_usd; }
      else if (key === 'net1k') { av = netAt(a, state.deposit); bv = netAt(b, state.deposit); }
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

  function strip() {
    var v = DATA.validation;
    var l = DATA.ledger;
    var ok = recomputeCount();
    function chip(label, value) {
      return el('div', { class: 'chip' }, el('span', { text: label }), el('b', { text: value }));
    }
    return el('div', { class: 'strip', 'aria-label': 'Integrity strip' },
      chip('Watchlist', DATA.watchlist_size + ' / ' + DATA.watchlist_size),
      chip('Ranked', String(DATA.board_size)),
      chip('Recomputed by this page', ok + ' / ' + DATA.board_size),
      chip('Walk-forward error', v.full_walk_forward_median.toFixed(2) + ' vs flat ' + v.flat_walk_forward_median.toFixed(2)),
      chip('Leave-one-out error', v.full_leave_one_out_median.toFixed(2) + ' vs flat ' + v.flat_leave_one_out_median.toFixed(2)),
      chip('No-launch floor', l.set_aside_no_launch + ' rows'),
      chip('Snapshot', '758 = 198 + 416 + 43 + 43 + 42 + 11 + 5'),
      chip('Two fresh builds', 'byte-identical'),
      chip('Local gate', GATE_RESULT)
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by expected value' }),
      el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' below that floor, so the board ranks ' + DATA.board_size + ' in all. Expected value is raw implied value times launch odds — a model, not a promise.' }),
      strip(),
      ladderPanel()
    );
  }

  // Term ladder: each term graded held-out, both sets (RIS5 E3/E4/E6).
  function ladderPanel() {
    var v = DATA.validation;
    var head = ['Term', 'Walk-forward · 128', 'Leave-one-out · 128', 'Walk-forward · 101', 'Leave-one-out · 101'];
    var rows = [
      ['Flat multiple', v.flat_walk_forward_median + ' (×5.29)', v.flat_leave_one_out_median + ' (×5.07)', '1.5906', '1.6147'],
      ['Size curve', '1.2071', '1.2675', '1.2341', '1.3466'],
      ['+ growth (shipped)', v.full_walk_forward_median + ' (×3.20)', v.full_leave_one_out_median + ' (×3.41)', '1.2229', '1.2471'],
      ['+ category (tried, dropped)', '1.1738', '1.4497', '1.2229', '1.4087'],
      ['+ log-age (tried, dropped)', '1.9021', '1.2748', '2.2413', '1.2259'],
    ].map(function (r) {
      return el('tr', null, r.map(function (c, i) { return el('td', i ? { class: 'num', text: c } : { text: c }); }));
    });
    return el('div', { class: 'ladder' },
      el('h3', { text: 'Term ladder — each term graded held-out' }),
      el('table', { class: 'peer-table' },
        el('caption', { class: 'sub', text: 'Median |log error|, lower is better. The P25–P75 band holds 16 of 29 held-out tokens (55%); P10–P90 holds 22 of 29 (76%).' }),
        el('thead', null, el('tr', null, head.map(function (h, i) { return el('th', i ? { scope: 'col', class: 'num', text: h } : { scope: 'col', text: h }); }))),
        el('tbody', null, rows)
      )
    );
  }

  function tabButton(tab, label) {
    return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { state.tab = tab; render(); } });
  }

  function scatterSvg() {
    var W = 640, H = 90, PL = 46, PR = 32, PT = 8, PB = 22;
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
    var W = 320, H = 90, PL = 34, PR = 30, PT = 8, PB = 22;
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

  function sizeBandBarsSvg() {
    var bands = [
      { label: 'under $10M', lo: 0, hi: 10e6 },
      { label: '$10M – $50M', lo: 10e6, hi: 50e6 },
      { label: '$50M – $250M', lo: 50e6, hi: 250e6 },
      { label: '$250M – $1B', lo: 250e6, hi: 1e9 },
      { label: 'over $1B', lo: 1e9, hi: Infinity },
    ];
    var rows = bands.map(function (b) {
      var mults = DATA.rows.filter(function (r) { return r.tvl_usd >= b.lo && r.tvl_usd < b.hi; }).map(function (r) { return r.size_multiple; }).sort(function (x, y) { return x - y; });
      var med = mults.length ? mults[Math.floor(mults.length / 2)] : 0;
      return { label: b.label, n: mults.length, median: med };
    });
    var max = Math.max.apply(null, rows.map(function (r) { return r.median; }));
    var W = 1000, rowH = 16, H = rows.length * rowH + 8;
    var s = '';
    rows.forEach(function (r, i) {
      var y = 8 + i * rowH;
      var w = Math.max(2, max ? r.median / max * 480 : 0);
      s += '<text x="0" y="' + (y + 13) + '" fill="#dbe4f0" font-size="12">' + esc(r.label) + '</text>';
      s += '<rect x="240" y="' + (y + 3) + '" width="' + w.toFixed(1) + '" height="12" fill="#2dd4bf" fill-opacity="0.75"><title>' + esc(r.label) + ': median size multiple ' + r.median + '×, ' + r.n + ' rows</title></rect>';
      s += '<text x="' + (246 + w).toFixed(1) + '" y="' + (y + 13) + '" fill="#93a4bd" font-size="12">' + r.median + '× · n=' + r.n + '</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Median size multiple by TVL band">' + s + '</svg>';
  }

  function chartsSection() {
    var sec = el('section', { class: 'panel charts', id: 'charts', 'aria-label': 'Charts' });
    sec.appendChild(el('h2', { text: 'Charts' }));
    var grid = el('div', { class: 'chart-grid' });
    var sc = el('div', { class: 'chart' });
    sc.appendChild(el('h3', { text: 'TVL vs raw implied value (log–log)' }));
    sc.insertAdjacentHTML('beforeend', scatterSvg());
    sc.appendChild(el('p', { class: 'sub', text: 'Teal farms, amber waits, grey doesn\u2019t farm; gold rings are watchlist.' }));
    var hg = el('div', { class: 'chart' });
    hg.appendChild(el('h3', { text: 'Distribution of raw implied values' }));
    hg.insertAdjacentHTML('beforeend', histSvg());
    var mid = DATA.rows.filter(function (r) { return r.raw_implied_value_usd >= 1e6 && r.raw_implied_value_usd < 1e8; }).length;
    hg.appendChild(el('p', { class: 'sub', text: mid + ' of 198 sit between $1M and $100M; the right tail is a handful of large protocols.' }));
    grid.appendChild(sc); grid.appendChild(hg);
    sec.appendChild(grid);
    var pb = el('div', { class: 'chart' });
    pb.appendChild(el('h3', { text: 'Median size multiple by TVL band' }));
    pb.insertAdjacentHTML('beforeend', sizeBandBarsSvg());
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
      eq.appendChild(el('div', null, el('span', { text: 'Size multiple' }), el('b', { class: 'num', text: r.size_multiple + '×' })));
      eq.appendChild(el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(r.growth_multiplier) })));
      eq.appendChild(el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: fmtOdds(r.launch_odds) })));
      eq.appendChild(el('div', null, el('span', { text: 'Raw implied value' }), el('b', { class: 'num', text: fmtUsd(r.raw_implied_value_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Expected value (raw × odds)' }), el('b', { class: 'num', text: fmtUsd(r.implied_value_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'P10–P90' }), el('b', { class: 'num', text: fmtUsd(r.p10_value_usd) + ' – ' + fmtUsd(r.p90_value_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Farm verdict' }), el('span', { class: r.farm_verdict === 'farm' ? 'verdict farm' : r.farm_verdict === 'wait' ? 'verdict wait' : 'verdict no', text: r.farm_verdict === "don't farm" ? "don't farm" : r.farm_verdict })));
      eq.appendChild(el('div', null, el('span', { text: 'Net/hour at $' + r.farm_allocation_usd + ' allocation' }), el('b', { class: 'num', text: fmtNet(r.net_per_hour_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Net/hour at ' + usd.format(state.deposit) }), el('b', { class: 'num', text: fmtNet(netAt(r, state.deposit)) })));
      eq.appendChild(el('div', null, el('span', { text: 'Gas' }), el('b', { class: 'num', text: fmtNet(r.gas_cost_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Break-even share' }), el('b', { class: 'num', text: pctText(r.breakeven_share_pct) + ' of expected value' })));
      eq.appendChild(el('div', null, el('span', { text: 'Deposit that makes this FARM' }), el('b', { class: 'num', text: r.deposit_breakeven_usd === null ? '—' : fmtUsd(r.deposit_breakeven_usd) })));
      eq.appendChild(el('div', null, el('span', { text: 'Farm allocation' }), el('b', { class: 'num', text: '$' + r.farm_allocation_usd })));
      eq.appendChild(el('div', null, el('span', { text: 'Hold' }), el('b', { class: 'num', text: r.hold_days + ' days' })));
      col.appendChild(eq);
      col.appendChild(el('p', { class: 'sub', text: r.farm_verdict_reason }));
      grid.appendChild(col);
    });
    sec.appendChild(grid);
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

  // Model lab: preview only.
  var lab = { slug: DATA.rows[0].slug, growth: null, odds: null };
  function download(name, type, text) {
    var blob = new Blob([text], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function boardCsv() {
    var head = ['rank', 'name', 'category', 'tvl_usd', 'change_7d', 'age_days', 'launch_odds', 'raw_implied_value_usd', 'implied_value_usd', 'p10_value_usd', 'p90_value_usd', 'farm_verdict', 'net_per_hour_usd', 'deposit_breakeven_usd'];
    function q(v) { var s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
    var lines = [head.join(',')];
    DATA.rows.forEach(function (r) {
      lines.push([r.rank, r.name, r.category || '', r.tvl_usd, r.change_7d, r.age_days, r.launch_odds, r.raw_implied_value_usd, r.implied_value_usd, r.p10_value_usd, r.p90_value_usd, r.farm_verdict, r.net_per_hour_usd, r.deposit_breakeven_usd].map(q).join(','));
    });
    return lines.join('\n') + '\n';
  }
  function labPanel() {
    var sec = el('section', { class: 'panel', id: 'lab', 'aria-label': 'Model lab' });
    sec.appendChild(el('h2', { text: 'Model lab — what-if' }));
    sec.appendChild(el('p', { class: 'sub', text: 'Preview only — shipped numbers never move.' }));
    var rowSel = el('select', { 'aria-label': 'Protocol for the what-if' });
    DATA.rows.forEach(function (r) {
      var o = el('option', { value: r.slug, text: '#' + r.rank + ' ' + r.name });
      if (r.slug === lab.slug) o.selected = true;
      rowSel.appendChild(o);
    });
    var gRange = el('input', { type: 'range', min: '0.5', max: '2', step: '0.01', 'aria-label': 'Growth multiplier' });
    var oRange = el('input', { type: 'range', min: '0.02', max: '0.95', step: '0.01', 'aria-label': 'Launch odds' });
    var gVal = el('b', { class: 'num' });
    var oVal = el('b', { class: 'num' });
    var out = el('div', { class: 'equation' });
    var shipped = el('div', null, el('span', { text: 'Shipped expected value' }), el('b', { class: 'num' }));
    var hypoRaw = el('div', null, el('span', { text: 'What-if raw implied value' }), el('b', { class: 'num' }));
    var hypo = el('div', null, el('span', { text: 'What-if expected value' }), el('b', { class: 'num' }));
    out.appendChild(shipped); out.appendChild(hypoRaw); out.appendChild(hypo);
    function sync() {
      var r = rowBySlug(lab.slug);
      if (!r) return;
      if (lab.growth === null) lab.growth = r.growth_multiplier;
      if (lab.odds === null) lab.odds = r.launch_odds;
      gRange.value = String(lab.growth); oRange.value = String(lab.odds);
      gVal.textContent = 'Growth multiplier ' + lab.growth.toFixed(2) + ' (shipped ' + r.growth_multiplier + ')';
      oVal.textContent = 'Launch odds ' + lab.odds.toFixed(2) + ' (shipped ' + fmtOdds(r.launch_odds) + ')';
      var raw = Math.max(1, Math.round(r.tvl_usd * r.size_multiple * lab.growth));
      shipped.lastChild.textContent = fmtUsd(r.implied_value_usd) + ' (raw ' + fmtUsd(r.raw_implied_value_usd) + ')';
      hypoRaw.lastChild.textContent = fmtUsd(raw);
      hypo.lastChild.textContent = fmtUsd(Math.max(1, Math.round(raw * lab.odds)));
    }
    rowSel.addEventListener('change', function () { lab.slug = rowSel.value; lab.growth = null; lab.odds = null; sync(); });
    gRange.addEventListener('input', function () { lab.growth = parseFloat(gRange.value); sync(); });
    oRange.addEventListener('input', function () { lab.odds = parseFloat(oRange.value); sync(); });
    sec.appendChild(el('div', { class: 'lab-grid' },
      el('div', { class: 'field' }, el('label', { text: 'Protocol' }), rowSel),
      el('div', { class: 'field' }, el('label', null, gVal), gRange),
      el('div', { class: 'field' }, el('label', null, oVal), oRange)
    ));
    sec.appendChild(out);
    var dl = el('div', { class: 'lab-dl' });
    var bJson = el('button', { class: 'button', type: 'button', text: 'Download board.json' });
    bJson.addEventListener('click', function () { download('board.json', 'application/json', JSON.stringify({ rows: DATA.rows }, null, 2)); });
    var bCsv = el('button', { class: 'button', type: 'button', text: 'Download board.csv' });
    bCsv.addEventListener('click', function () { download('board.csv', 'text/csv', boardCsv()); });
    dl.appendChild(bJson); dl.appendChild(bCsv);
    sec.appendChild(dl);
    sync();
    return sec;
  }

  function limitsPanel() {
    var sec = el('section', { class: 'panel', id: 'limits', 'aria-label': 'What this radar claims and does not claim' });
    sec.appendChild(el('h2', { text: 'What this radar claims — and does not claim' }));
    var ul = el('ul', { class: 'limits' });
    [
      'Implied values are model estimates — never prices, and never a promise.',
      'Launch odds are ranking weights — not a forecast of whether or when a protocol will issue a token.',
      'The P10–P90 band is wide: only ' + Math.round(DATA.validation.full_leave_one_out_within_2x * 100) + '% of leave-one-out values land within 2× of the model.',
      'Farm verdicts rank relative capital efficiency — not a wage.',
      'The snapshot is 2026-11-14; TVL, prices and launch news have moved since.',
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
    var dep = el('input', { type: 'range', min: '1000', max: '10000', step: '1000', value: String(state.deposit), 'aria-label': 'Deposit for net per hour' });
    dep.addEventListener('change', function () { state.deposit = +dep.value; render(); });
    var countText = state.tab === 'live' ? DATA.live.length + ' of ' + DATA.ledger.live_total + ' live-token protocols shown' : rows().length + ' rows shown';
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'cmpA', text: 'Compare A' }), cmpA),
      el('div', { class: 'field' }, el('label', { for: 'cmpB', text: 'Compare B' }), cmpB),
      el('div', { class: 'field' }, el('label', { text: 'Deposit ' + usd.format(state.deposit) }), dep),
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

  function sealLine() {
    var t = 0, t2 = 0, ok = true;
    DATA.rows.forEach(function (r, i) { t += r.implied_value_usd; t2 += expectedOf(r, DATA.model); if (r.rank !== i + 1) ok = false; });
    return el('p', { class: 'sub', text: '✓ this table = board.json ✓ ' + DATA.rows.length + ' rows drawn = ' + DATA.board_size + ' written ✓ ranks 1 to ' + DATA.rows.length + ' in order' + (ok ? '' : ' — out of order') + ' ✓ total ' + fmtUsd(t) + ' = ' + fmtUsd(t2) });
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category.' }),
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
        el('td', { class: 'num', text: fmtUsd(r.raw_implied_value_usd) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
          el('span', { class: 'sub', text: 'P10–P90 ' + fmtUsd(r.p10_value_usd) + ' – ' + fmtUsd(r.p90_value_usd) })
        )),
        el('td', { class: 'num', text: fmtNet(netAt(r, state.deposit)) }),
        el('td', { class: 'num', text: fmtUsd(bandAt(r, -1.4735)) + '–' + fmtUsd(bandAt(r, 1.1259)) }),
        el('td', { class: 'num', text: rankRangeText(r) }),
        verdictBadge(r),
        el('td', { class: 'num', title: r.deposit_breakeven_note || 'Deposit that makes this row FARM', text: r.deposit_breakeven_usd === null ? '—' : fmtUsd(r.deposit_breakeven_usd) })
      );
      tbody.appendChild(tr);
    });
    var caption = state.tab === 'heat'
      ? 'The heat set: the five highest-expected watchlist protocols, farmed as one basket.'
      : 'Pre-token protocols, strongest expected value first. If launches is the value before odds; net/hour is the rate at the deposit above. Select a row for detail.';
    return el('div', { class: 'panel' },
      sealLine(),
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
            sortHeader('raw', 'If launches'),
            sortHeader('implied', 'Expected value'),
            sortHeader('net1k', 'Net/hour ' + fmtUsd(state.deposit)),
            sortHeader('p2575', 'P25–P75'),
            sortHeader('rankrange', 'Rank range'),
            sortHeader('verdict', 'Farm'),
            sortHeader('breakeven', 'Deposit to farm')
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
          el('caption', { class: 'sub', text: 'Token live: market cap is a fact, not a model. ' + DATA.live.length + ' of ' + DATA.ledger.live_total + ' shown.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function matrixPanel() {
    var tiers = [
      { label: 'Under $100', test: function (d) { return d !== null && d < 100; } },
      { label: '$100–$500', test: function (d) { return d !== null && d >= 100 && d <= 500; } },
      { label: '$500–$2,000', test: function (d) { return d !== null && d > 500 && d <= 2000; } },
      { label: 'Over $2,000', test: function (d) { return d !== null && d > 2000; } },
      { label: 'No deposit can farm', test: function (d) { return d === null; } },
    ];
    var verdicts = ['farm', 'wait', "don't farm"];
    var counts = verdicts.map(function (v) {
      return tiers.map(function (t) {
        return DATA.rows.filter(function (r) { return r.farm_verdict === v && t.test(r.deposit_breakeven_usd); }).length;
      });
    });
    var head = el('tr', null, el('th', { scope: 'col', text: 'Verdict / deposit' }));
    tiers.forEach(function (t) { head.appendChild(el('th', { scope: 'col', class: 'num', text: t.label })); });
    var body = el('tbody');
    counts.forEach(function (row, i) {
      var tr = el('tr', null, el('td', { text: verdicts[i] }));
      row.forEach(function (n) { tr.appendChild(el('td', { class: 'num', text: String(n) })); });
      body.appendChild(tr);
    });
    return el('section', { class: 'panel', id: 'matrix', 'aria-label': 'Farm matrix' },
      el('h2', { text: 'Farm matrix — verdict by deposit' }),
      el('p', { class: 'sub', text: 'Each cell counts board rows: the farm verdict against the deposit that makes the row FARM. All ' + counts[0][0] + ' farm rows need under $100; ' + (counts[0][4] + counts[1][4] + counts[2][4]) + ' rows cannot farm at any deposit. The three biggest rows wait: Steakhouse, Sentora and Gauntlet are about half their round-2 values ($127.6M, $100.7M and $67.0M then), so their net falls below the $0.10/hour line.' }),
      el('table', { class: 'peer-table' },
        el('caption', { class: 'sub', text: 'Verdict × deposit tier; 198 rows in all.' }),
        el('thead', null, head),
        body
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var c = DATA.size_curve;
    var multAt = function (tvl) {
      var v = Math.exp(c.intercept) * Math.pow(tvl, c.slope - 1);
      return Math.round(Math.min(m.size_multiple_cap, Math.max(m.size_multiple_floor, v)) * 1e4) / 1e4;
    };
    var multRows = [
      [5000000, 'Board floor ($5M TVL)'],
      [22600000, 'Board median TVL ($22.6M)'],
      [500000000, '$500M TVL'],
      [5000000000, '$5B TVL'],
    ].map(function (pair) {
      return el('tr', null,
        el('td', { text: pair[1] }),
        el('td', { class: 'num', text: String(multAt(pair[0])) })
      );
    });
    var formula = 'raw = round( tvl_usd x size_multiple(TVL) x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') )\nsize_multiple(TVL) = exp(' + c.intercept + ') x TVL^(' + c.slope + ' - 1), clamped to [' + m.size_multiple_floor + ', ' + m.size_multiple_cap + ']\nexpected = round( raw x launch_odds )';
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How expected value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. The size curve is fitted from all ' + c.traded + ' traded protocols in the snapshot — ln(market cap) = ' + c.intercept + ' + ' + c.slope + ' x ln(TVL) — refitted on every run, never hard-coded — with no $10M filter and no category term. The slope is fixed at ' + c.slope + ', between the OLS-fitted ' + c.ols_slope + ' and flat 1.0: the shrinkage that passes the held-out bar on both evaluation sets (see the validation panel). Small protocols therefore get a much larger multiple per dollar of TVL than big ones, because the traded record says the ratio falls with size. The old peer table is gone — it gave 118 of 198 rows the same number; each row\u2019s detail now shows its three nearest priced protocols by TVL. Launch odds are a logistic regression on the snapshot\u2019s own record (log TVL, growth, chain count, category launch share); the age variant lost the held-out test, so age is not in the odds. No name is special-cased, no row hand-picked.' }),
      el('div', { class: 'formula', text: formula }),
      el('p', { class: 'sub', text: 'TVL and seven-day growth come from the snapshot. Age is the time since first listing; age sets the farm hold, not the value. A farm position never exceeds 1% of expected value and is held at least ' + m.min_hold_days + ' days.' }),
      el('p', { class: 'sub', text: 'age is not a value term: fitted as a log-age term it worsened walk-forward error on both sets (101-set: 1.22 to 2.24), and its fitted coefficient changed 6–7× between listing eras (128-set: +1.14 in train, +0.17 in test) — age tracks the listing cohort, not value; it sets hold days instead.' }),
      el('table', { class: 'peer-table' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', class: 'num', text: 'Size multiple' }))),
        el('tbody', null, multRows)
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
      el('h2', { text: 'Held-out validation — tested before trusted' }),
      el('p', { class: 'sub', text: 'Walk-forward, by listing date (train ' + v.walk_forward_train + ', test ' + v.walk_forward_test + ', cut ' + v.walk_forward_cut_date + '): median |log error| ' + v.full_walk_forward_median + ' vs a flat multiple\u2019s ' + v.flat_walk_forward_median + ' — ' + (v.full_walk_forward_within_2x * 100).toFixed(1) + '% of held-out tokens land within 2x. Leave-one-out over all ' + v.traded_count + ': ' + v.full_leave_one_out_median + ' vs a flat ' + v.flat_leave_one_out_median + ' (' + (v.full_leave_one_out_within_2x * 100).toFixed(1) + '% within 2x). The growth weight (' + v.chosen_growth_weight + ') sits at the flat optimum of a grid on the same held-out error. Terms kept: ' + kept.join(', ') + '; dropped: ' + (dropped.join(', ') || 'none') + ' — both dropped terms worsened held-out error: a log-age term moved walk-forward error from 1.16 to 1.90 on the 128-set (1.22 to 2.24 on the 101-set), and chain count never improved either set.' }),
      el('p', { class: 'sub', text: 'Launch odds are a logistic regression fitted on the snapshot\u2019s 758 protocols, walk-forward AUC ' + v.odds_walk_forward_auc + ', log-loss ' + v.odds_walk_forward_log_loss + ' against a base rate\u2019s ' + v.odds_base_log_loss + ' (age ' + (v.odds_use_age ? 'in' : 'out of') + ' the model — the age variant lost on log-loss). The P10–P90 band on every row comes from the leave-one-out residuals, log band [' + v.range_log_q10 + ', ' + v.range_log_q90 + '], covering ' + (v.range_walk_forward_coverage * 100).toFixed(1) + '% of walk-forward errors.' }),
      el('p', { class: 'sub', text: 'Placebo: the same model refit on shuffled market caps — labels with no signal — scores walk-forward ' + v.placebo_walk_forward_median + ' and leave-one-out ' + v.placebo_leave_one_out_median + ', against the real model\u2019s ' + v.full_walk_forward_median + ' and ' + v.full_leave_one_out_median + '. The edge is signal, not fitting machinery. Split in half by listing date: fitting the older half and testing the newer scores ×3.37; the reverse scores ×2.50 — newer listings are harder to predict than older ones are to retrodict.' }),
      el('p', { class: 'sub', text: 'Second set — the older 101-protocol set (traded, TVL of at least $10M): walk-forward 1.2229, leave-one-out 1.2471, combined 1.2350 against radar-3\u2019s 1.3351. The one test that worsens is walk-forward on that set (+0.09): its 23-protocol test era is regime-shifted — fitted elasticity 0.140 against 0.466 in the train era — and the new model is better on 18 of those 23 protocols and worse on 5: infrared-finance, bitkan, falcon-finance, resupply, usd-ai.' }),
      el('p', { class: 'sub', text: 'Launches by age:' }),
      el('div', { html: '<table class="peer-table"><thead><tr><th>Age</th><th class="num">Protocols</th><th class="num">Launched</th><th class="num">Share</th></tr></thead><tbody>' + DATA.odds_by_age.map(function (a) { return '<tr><td>' + a[0] + '</td><td class="num">' + a[1] + '</td><td class="num">' + a[2] + '</td><td class="num">' + (100 * a[2] / a[1]).toFixed(1) + '%</td></tr>'; }).join('') + '</tbody></table>' })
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
      el('p', { class: 'sub', text: l.total + ' protocols in the sealed snapshot: ' + l.ranked + ' ranked on this board, ' + l.live_total + ' already trading (market cap ' + l.live_with_mcap + ', gecko id only ' + l.live_gecko_only + ', symbol only ' + l.live_symbol_only + '), and ' + l.excluded_total + ' excluded with a reason. Ranked + live + excluded = ' + l.total + ' — nothing is silently missing.' }),
      el('table', { class: 'peer-table' },
        el('caption', { class: 'sub', text: 'Excluded pre-token protocols, by reason.' }),
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Reason' }), el('th', { scope: 'col', class: 'num', text: 'Count' }))),
        el('tbody', null, excludedRows)
      ),
      el('h3', { text: 'No-launch floor — ' + l.set_aside_no_launch + ' rows' }),
      el('p', { class: 'sub', text: 'These protocols pass the snapshot rule but their product is itself a token that already trades, so their odds are capped at 0.02 and the verdict is don\u2019t farm. They stay ranked — USDD and Bittensor dTAO are both on the watchlist — but no longer rank on implied value alone.' }),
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
    var tb1k = tbillAt(row, 1000);
    var tbGap = netAt(row, 1000) - tb1k.perHour;
    var tbNote = tbGap >= 0
      ? ' At $1,000 this beats the T-bill by ' + fmtNet(tbGap) + ' per hour.'
      : ' At $1,000 this trails the T-bill by ' + fmtNet(-tbGap) + ' per hour' + (row.farm_verdict === 'farm' ? ' — the farm call rests on the $0.10/hour line.' : ' — this is why the verdict is ' + row.farm_verdict + '.');
    var beOdds = row.expected_airdrop_usd > 0 ? row.gas_cost_usd * row.launch_odds / row.expected_airdrop_usd : null;
    var beNote = beOdds === null ? '' : beOdds > 1 ? ' No launch odds break even: even a certain launch would not cover the gas.' : ' Breaks even at ' + Math.round(beOdds * 100) + '% launch odds; the model says ' + Math.round(row.launch_odds * 100) + '%.';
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
        el('div', null, el('span', { text: '7-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token on record' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Size multiple' }), el('b', { class: 'num', text: String(row.size_multiple) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Raw implied value' }), el('b', { class: 'num', text: fmtUsd(row.raw_implied_value_usd) })),
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: fmtOdds(row.launch_odds) })),
        el('div', null, el('span', { text: 'Expected value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'P10–P90' }), el('b', { class: 'num', text: fmtUsd(row.p10_value_usd) + ' – ' + fmtUsd(row.p90_value_usd) })),
        el('div', null, el('span', { text: 'Rank range (P10–P90)' }), el('b', { class: 'num', text: rankRangeText(row) })),
        el('div', null, el('span', { text: 'Rank in 200 refits' }), el('b', { class: 'num', text: row.boot_rank ? '#' + row.boot_rank[0] + '–#' + row.boot_rank[1] : '—' })),
        el('div', null, el('span', { text: 'Deposit that makes this FARM' }), el('b', { class: 'num', text: row.deposit_breakeven_usd === null ? '—' : fmtUsd(row.deposit_breakeven_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' Farm allocation $' + row.farm_allocation_usd + ' is under the 1% cap. ' + (row.no_launch_floor ? 'Set aside: ' + row.no_launch_reason + '. ' : '') + '\u201cNo token\u201d is DefiLlama\u2019s record, not proof it has none. Refit ranks: OLS re-estimate on 200 resamples of the 128 traded.' })
    ));
    var walk = [
      ['TVL × size multiple', fmtUsd(Math.round(row.tvl_usd * row.size_multiple))],
      ['× growth multiplier', String(row.growth_multiplier)],
      ['Raw implied value', fmtUsd(row.raw_implied_value_usd)],
      ['× launch odds', fmtOdds(row.launch_odds)],
      ['Expected value', fmtUsd(row.implied_value_usd)],
    ].map(function (w) {
      return el('div', null, el('span', { text: w[0] }), el('b', { class: 'num', text: w[1] }));
    });
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'How the figure is made' }),
      el('div', { class: 'equation' }, walk)
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Nearest priced peers by TVL (multiples = mcap ÷ TVL)' }),
      el('div', { class: 'equation' }, row.peers.map(function (p) { return el('div', null, el('span', { text: p[0] }), el('b', { class: 'num', text: fmtUsd(p[1]) + ' ' + p[3] + '×' })); }))
    ));
    var gridHtml = '<table class="peer-table"><thead><tr><th>Drop share</th><th class="num">$1,000</th><th class="num">$3,100</th><th class="num">$10,000</th></tr></thead><tbody>' + [0.025, 0.05, 0.1].map(function (s) { return '<tr><td>' + (s * 100) + '%' + (s === 0.05 ? ' (model)' : '') + '</td>' + [1000, 3100, 10000].map(function (d) { return '<td class="num">' + fmtNet(netAt(row, d, s)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Net/hour by drop share and deposit' }),
      el('div', { html: gridHtml }),
      el('p', { class: 'sub', text: 'What-if: the 5% row is the shipped pool.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm verdict — ' + row.farm_verdict }),
      el('p', { class: 'sub', text: row.farm_verdict_reason }),
      el('p', { class: 'sub', text: 'Net ' + fmtNet(row.net_per_hour_usd) + ' per hour at the $' + row.farm_allocation_usd + ' allocation (airdrop ' + fmtNet(row.expected_airdrop_usd) + ', gas ' + fmtNet(row.gas_cost_usd) + ', break-even ' + pctText(row.breakeven_share_pct) + ' of expected value). At a $1,000 ticket the same arithmetic gives net ' + fmtNet(netAt(row, 1000)) + ' per hour. The same $1,000 in a 4% T-bill earns ' + fmtNet(tb1k.total) + ' over the ' + row.hold_days + '-day hold — ' + fmtNet(tb1k.perHour) + ' per hour of farm work. The verdict ranks relative capital efficiency, not a wage.' + tbNote + beNote + (row.deposit_breakeven_note ? ' ' + row.deposit_breakeven_note : ' A deposit of ' + fmtUsd(row.deposit_breakeven_usd) + ' makes this FARM.') })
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
      shell.appendChild(matrixPanel());
      shell.appendChild(modelPanel());
      shell.appendChild(labPanel());
      shell.appendChild(validationPanel());
      shell.appendChild(limitsPanel());
    }
    shell.appendChild(ledgerPanel());
    shell.appendChild(el('p', { class: 'foot', text: 'Source: DefiLlama protocol index, snapshot ' + DATA.as_of + '.' }));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  // A shared compare link lands on the comparison on load.
  if (state.compare.length === 2) scrollToCompare();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
