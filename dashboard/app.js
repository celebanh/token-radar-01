// Token Radar Dashboard
// Reads window.RADAR (provided by data.js) and renders the ranked pre-token board,
// live token comparison set, filterable table, modal detail panel, and footer metadata.
// Fully static, zero network requests.

(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;

  var app = document.getElementById('app');
  var state = {
    q: '',
    category: 'all',
    kind: 'all', // 'all' | 'pre-token' | 'trading'
    tab: 'pre-token', // 'pre-token' | 'live'
    sort: 'implied',
    dir: -1, // -1 descending, 1 ascending
    selected: null
  };

  // --- Formatting Helpers (Compact format with exact title values) ---
  var usdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFormatter.format(n);
  }

  function fmtExact(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return usdFormatter.format(n);
  }

  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  // --- URL State Sync ---
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('kind')) state.kind = params.get('kind');
    if (params.get('tab')) state.tab = params.get('tab');
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.kind !== 'all') params.set('kind', state.kind);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // --- Data Filtering & Sorting ---
  function getFilteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.kind !== 'all' && r.kind !== state.kind) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function sortRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'change_7d') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.token_odds_pct; bv = b.token_odds_pct; }
      else if (key === 'ev') { av = a.expected_value_per_hour_usd; bv = b.expected_value_per_hour_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }

      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // --- UI Components ---
  function renderHeader() {
    return '<header class="top">' +
      '<div class="brand"><span class="mark"></span><span class="brand-name">Token Radar &bull; Protocol Valuation Engine</span></div>' +
      '<div class="top-meta">' +
        '<span>Snapshot: <b>' + DATA.as_of + '</b></span>' +
        '<span>Model: <b>' + DATA.model_version + '</b></span>' +
        '<span>Source: DefiLlama</span>' +
      '</div>' +
    '</header>';
  }

  function renderLede() {
    var meta = DATA.metadata;
    // Filter intercept explicitly to ensure it is not displayed
    var surviving = meta.surviving_terms.filter(function(t) { return t !== 'intercept' && t !== 'Intercept'; });
    var sentence = 'Model ' + DATA.model_version + ' fitted on ' + surviving.join(' + ') + ' with MdAPE CV ' + (meta.mdape_cv * 100).toFixed(1) + '% and LOO ' + (meta.mdape_loo * 100).toFixed(1) + '% across ' + meta.calibration_size + ' calibrated protocols.';
    return '<section class="lede">' +
      '<div>' +
        '<h1>' + DATA.board_size + ' pre-token protocols ranked by implied value</h1>' +
        '<p>' + DATA.watchlist_size + ' of them are on the snapshot\'s watchlist; every one is covered</p>' +
        '<div class="summary-strip">' +
          '<span><b>Coverage:</b> ' + DATA.board_size + ' scored pre-token protocols (out of ' + DATA.total_protocols + ' total), with ' + DATA.watchlist_size + ' on the core watchlist.</span>' +
          '<span><b>Model:</b> ' + sentence + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="facts">' +
        '<div class="fact"><span>Watchlist Size</span><b>' + DATA.watchlist_size + '</b></div>' +
        '<div class="fact"><span>Board Rows</span><b>' + DATA.board_size + '</b></div>' +
        '<div class="fact"><span>Early Protocols</span><b>' + DATA.early_size + '</b></div>' +
        '<div class="fact"><span>Live-Token Set Aside</span><b>' + DATA.live_size + '</b></div>' +
      '</div>' +
    '</section>';
  }

  function renderControls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var catOptions = '<option value="all">All categories (' + DATA.rows.length + ')</option>';
    categories.forEach(function (c) {
      catOptions += '<option value="' + c + '" ' + (state.category === c ? 'selected' : '') + '>' + c + '</option>';
    });

    return '<div class="controls">' +
      '<div class="field">' +
        '<label for="q">Search (press "/")</label>' +
        '<input type="search" id="q" placeholder="Filter protocols or chains..." value="' + escapeHtml(state.q) + '">' +
      '</div>' +
      '<div class="field">' +
        '<label for="category-select">Category</label>' +
        '<select id="category-select">' + catOptions + '</select>' +
      '</div>' +
      '<div class="field">' +
        '<label for="kind-select">Kind Filter</label>' +
        '<select id="kind-select">' +
          '<option value="all" ' + (state.kind === 'all' ? 'selected' : '') + '>All kinds</option>' +
          '<option value="pre-token" ' + (state.kind === 'pre-token' ? 'selected' : '') + '>Pre-token</option>' +
          '<option value="trading" ' + (state.kind === 'trading' ? 'selected' : '') + '>Trading</option>' +
        '</select>' +
      '</div>' +
      '<div class="field">' +
        '<span class="sub" style="margin-bottom:4px">View Mode</span>' +
        '<div class="tabs">' +
          '<button type="button" data-tab="pre-token" aria-pressed="' + (state.tab === 'pre-token') + '">Scored Board</button>' +
          '<button type="button" data-tab="live" aria-pressed="' + (state.tab === 'live') + '">Live Tokens (' + DATA.live_size + ')</button>' +
        '</div>' +
      '</div>' +
      '<div class="count" id="result-count"></div>' +
    '</div>';
  }

  function sortIndicator(key) {
    if (state.sort !== key) return '';
    return state.dir < 0 ? ' &darr;' : ' &uarr;';
  }

  function renderTableHead() {
    return '<thead><tr>' +
      '<th><button type="button" data-sort="implied">Rank' + sortIndicator('implied') + '</button></th>' +
      '<th><button type="button" data-sort="name">Protocol &amp; Category' + sortIndicator('name') + '</button></th>' +
      '<th><button type="button" data-sort="tvl">TVL' + sortIndicator('tvl') + '</button></th>' +
      '<th><button type="button" data-sort="change_7d">7d Change' + sortIndicator('change_7d') + '</button></th>' +
      '<th><button type="button" data-sort="age">Age' + sortIndicator('age') + '</button></th>' +
      '<th><button type="button" data-sort="implied">Implied Value (Range)' + sortIndicator('implied') + '</button></th>' +
      '<th><button type="button" data-sort="odds">Token Odds' + sortIndicator('odds') + '</button></th>' +
      '<th><button type="button" data-sort="ev">EV / Hour' + sortIndicator('ev') + '</button></th>' +
      '<th>Kind</th>' +
    '</tr></thead>';
  }

  function renderBoardTable() {
    var list = sortRows(getFilteredRows());
    if (list.length === 0) {
      return '<div class="panel"><div class="empty">' +
        '<h2>No protocols match your filter criteria</h2>' +
        '<p>Try clearing your search query or switching category filters.</p>' +
        '<button class="button primary" id="clear-filters">Reset filters</button>' +
      '</div></div>';
    }

    var maxImplied = list[0].implied_value_usd || 1;
    var rowsHtml = '';

    // High performance single innerHTML string concatenation for 200+ rows
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var chgClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var chgText = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var barPct = Math.max(4, Math.min(100, Math.round((r.implied_value_usd / maxImplied) * 100)));
      var oddsPct = r.token_odds_pct;
      var kindChip = r.kind === 'pre-token' ? '<span class="chip pre">pre-token</span>' : '<span class="chip trading">trading</span>';
      var isSelected = state.selected === r.slug ? 'true' : 'false';
      var chainsStr = r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'Multi-chain';

      rowsHtml += '<tr data-slug="' + r.slug + '" data-selected="' + isSelected + '" tabindex="0">' +
        '<td class="num">#' + r.rank + '</td>' +
        '<td>' +
          '<div class="name">' +
            '<b>' + escapeHtml(r.name) + '</b>' +
            '<span class="sub">' + escapeHtml(r.category || 'Other') + ' &bull; ' + escapeHtml(chainsStr) + '</span>' +
          '</div>' +
        '</td>' +
        '<td class="num" title="' + fmtExact(r.tvl_usd) + '">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num ' + chgClass + '" title="' + r.change_7d + '%">' + chgText + '</td>' +
        '<td class="num" title="' + (r.age_days || 0) + ' days">' + fmtAge(r.age_days) + '</td>' +
        '<td>' +
          '<div class="range-bar" title="Low: ' + fmtExact(r.implied_value_low_usd) + ' | Implied: ' + fmtExact(r.implied_value_usd) + ' | High: ' + fmtExact(r.implied_value_high_usd) + '">' +
            '<div class="bar-track"><div class="bar-fill" style="width: ' + barPct + '%"></div></div>' +
            '<div class="range-labels"><span>' + fmtUsd(r.implied_value_low_usd) + '</span><span>' + fmtUsd(r.implied_value_usd) + '</span></div>' +
          '</div>' +
        '</td>' +
        '<td>' +
          '<div class="meter" title="' + oddsPct + '% peer confidence odds">' +
            '<span class="num" style="font-size:12px; width:28px">' + oddsPct + '%</span>' +
            '<div class="meter-track"><div class="meter-fill" style="width: ' + oddsPct + '%"></div></div>' +
          '</div>' +
        '</td>' +
        '<td class="num" title="' + fmtExact(r.expected_value_per_hour_usd) + ' per farming hour"><b>$' + r.expected_value_per_hour_usd + '/hr</b></td>' +
        '<td>' + kindChip + '</td>' +
      '</tr>';
    }

    return '<div class="panel"><div class="table-wrap"><table>' +
      renderTableHead() +
      '<tbody>' + rowsHtml + '</tbody>' +
    '</table></div></div>';
  }

  function renderLiveTable() {
    var rowsHtml = '';
    DATA.live.forEach(function (r) {
      var chgClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var chainsStr = r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'Multi-chain';
      rowsHtml += '<tr>' +
        '<td><span class="chip trading">live token</span></td>' +
        '<td><div class="name"><b>' + escapeHtml(r.name) + '</b><span class="sub">' + escapeHtml(r.category || 'Other') + ' &bull; ' + escapeHtml(chainsStr) + '</span></div></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num ' + chgClass + '">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num"><b>' + fmtUsd(r.mcap_usd) + '</b></td>' +
        '<td class="num">' + (r.symbol || '---') + '</td>' +
      '</tr>';
    });

    return '<div class="panel"><div class="table-wrap"><table>' +
      '<thead><tr><th>Status</th><th>Protocol</th><th>TVL</th><th>7d Change</th><th>Market Cap</th><th>Symbol</th></tr></thead>' +
      '<tbody>' + rowsHtml + '</tbody>' +
    '</table></div></div>';
  }

  function renderFooter() {
    var meta = DATA.metadata;
    // Filter intercept explicitly
    var surviving = meta.surviving_terms.filter(function(t) { return t !== 'intercept' && t !== 'Intercept'; });
    return '<footer>' +
      '<div>' +
        '<span>Model: <b>' + DATA.model_version + ' fitted on ' + surviving.join(' + ') + '</b></span>' +
        '<span>MdAPE (CV/LOO): <b>' + (meta.mdape_cv * 100).toFixed(1) + '% / ' + (meta.mdape_loo * 100).toFixed(1) + '%</b></span>' +
        '<span>Calibration Size: <b>' + meta.calibration_size + '</b></span>' +
        '<span>Snapshot As Of: <b>' + DATA.as_of + '</b></span>' +
      '</div>' +
      '<div>' +
        '<span>Implied values are model estimates based on protocol metrics, not financial or investment advice.</span>' +
      '</div>' +
    '</footer>';
  }

  // --- Detail Drawer ---
  function renderDetailDrawer() {
    var r = null;
    if (state.selected) {
      for (var i = 0; i < DATA.rows.length; i++) {
        if (DATA.rows[i].slug === state.selected) { r = DATA.rows[i]; break; }
      }
    }
    if (!r) return '<dialog id="detail" class="detail"></dialog>';

    var stepsHtml = '';
    if (r.farm_steps && r.farm_steps.length) {
      r.farm_steps.forEach(function (stepStr, idx) {
        // Parse step string which has "Cost: ... Time: ..."
        var costIdx = stepStr.indexOf(' Cost: ');
        var timeIdx = stepStr.indexOf('. Time: ');
        var actionText = stepStr;
        var costText = 'none specified';
        var timeText = '5 minutes';

        if (costIdx >= 0) {
          actionText = stepStr.slice(0, costIdx);
          var rest = stepStr.slice(costIdx + 7);
          var tIdx = rest.indexOf('. Time: ');
          if (tIdx >= 0) {
            costText = rest.slice(0, tIdx);
            timeText = rest.slice(tIdx + 8).replace(/\.$/, '');
          } else {
            costText = rest;
          }
        }

        stepsHtml += '<li>' +
          '<b>Step ' + (idx + 1) + ': ' + escapeHtml(actionText) + '</b>' +
          '<div class="step-meta"><span>Cost: ' + escapeHtml(costText) + '</span><span>Time: ' + escapeHtml(timeText) + '</span></div>' +
        '</li>';
      });
    }

    // Calculate peer count behind token odds
    var cat = r.category || 'Other';
    var peerCount = DATA.rows.filter(function (row) { return (row.category || 'Other') === cat; }).length;

    return '<dialog id="detail" class="detail" open>' +
      '<div class="detail-head">' +
        '<div>' +
          '<span class="brand-name">Rank #' + r.rank + ' &bull; ' + escapeHtml(r.category || 'Other') + '</span>' +
          '<h2>' + escapeHtml(r.name) + '</h2>' +
          '<span class="sub">Chains: ' + escapeHtml((r.chains || []).join(', ')) + ' &bull; Slug: ' + r.slug + '</span>' +
        '</div>' +
        '<button class="close" id="close-detail" aria-label="Close details">✕</button>' +
      '</div>' +

      '<div class="detail-section">' +
        '<h3>Implied Value &amp; Valuation Range</h3>' +
        '<div class="equation">' +
          '<div><span>Implied Valuation</span><b>' + fmtExact(r.implied_value_usd) + '</b></div>' +
          '<div><span>Valuation Range (Low - High)</span><b>' + fmtExact(r.implied_value_low_usd) + ' &mdash; ' + fmtExact(r.implied_value_high_usd) + '</b></div>' +
          '<div><span>TVL Base</span><b>' + fmtExact(r.tvl_usd) + '</b></div>' +
          '<div><span>7d Growth Velocity</span><b>' + fmtPct(r.change_7d) + '</b></div>' +
          '<div><span>Protocol Age</span><b>' + fmtAge(r.age_days) + '</b></div>' +
          '<div><span>Token Odds (Peer Confidence)</span><b>' + r.token_odds_pct + '% (' + peerCount + ' ' + cat + ' peers evaluated)</b></div>' +
          '<div><span>Expected Value Verdict</span><b class="pos">$' + r.expected_value_per_hour_usd + ' / hour</b></div>' +
        '</div>' +
        '<p class="sub" style="margin-top:8px">Range built using calibrated residual percentiles (p10 to p90) adjusted for category scale and TVL premium.</p>' +
      '</div>' +

      '<div class="detail-section">' +
        '<h3>Full Farm Plan (' + (r.farm_steps ? r.farm_steps.length : 0) + ' Steps)</h3>' +
        '<ol class="steps">' + stepsHtml + '</ol>' +
      '</div>' +

      '<div class="detail-section">' +
        '<h3>Snapshot Metadata</h3>' +
        '<div class="equation">' +
          '<div><span>Listed At</span><b>' + (r.listed_at || 'Unknown') + '</b></div>' +
          '<div><span>Gecko ID</span><b>' + (r.gecko_id || 'none') + '</b></div>' +
          '<div><span>Symbol</span><b>' + (r.symbol || 'none') + '</b></div>' +
          '<div><span>Kind</span><b>' + r.kind + '</b></div>' +
        '</div>' +
      '</div>' +
    '</dialog>';
  }

  // --- Main Render & Event Binding ---
  function render() {
    var filtered = getFilteredRows();
    var html = '<div class="shell">' +
      renderHeader() +
      renderLede() +
      renderControls() +
      (state.tab === 'pre-token' ? renderBoardTable() : renderLiveTable()) +
      renderFooter() +
      renderDetailDrawer() +
    '</div>';

    app.innerHTML = html;

    // Update count
    var countEl = document.getElementById('result-count');
    if (countEl) {
      countEl.textContent = state.tab === 'pre-token' ? filtered.length + ' rows shown' : DATA.live.length + ' live protocols';
    }

    bindEvents();
  }

  function bindEvents() {
    var searchInput = document.getElementById('q');
    if (searchInput) {
      searchInput.addEventListener('input', function (e) {
        state.q = e.target.value;
        writeHash();
        render();
        // Keep focus on search after re-render
        var input = document.getElementById('q');
        if (input) {
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }
      });
    }

    var catSelect = document.getElementById('category-select');
    if (catSelect) {
      catSelect.addEventListener('change', function (e) {
        state.category = e.target.value;
        writeHash();
        render();
      });
    }

    var kindSelect = document.getElementById('kind-select');
    if (kindSelect) {
      kindSelect.addEventListener('change', function (e) {
        state.kind = e.target.value;
        writeHash();
        render();
      });
    }

    // Tab buttons
    var tabBtns = document.querySelectorAll('.tabs button');
    tabBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.tab = btn.getAttribute('data-tab');
        writeHash();
        render();
      });
    });

    // Table sort buttons
    var sortBtns = document.querySelectorAll('th button[data-sort]');
    sortBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort');
        if (state.sort === key) {
          state.dir = -state.dir;
        } else {
          state.sort = key;
          state.dir = -1;
        }
        render();
      });
    });

    // Row clicks for detail drawer
    var rows = document.querySelectorAll('tbody tr[data-slug]');
    rows.forEach(function (tr) {
      var slug = tr.getAttribute('data-slug');
      tr.addEventListener('click', function () {
        state.selected = slug;
        writeHash();
        render();
      });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          state.selected = slug;
          writeHash();
          render();
        }
      });
    });

    // Close detail drawer
    var closeBtn = document.getElementById('close-detail');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        state.selected = null;
        writeHash();
        render();
      });
    }

    // Clear filters button
    var clearBtn = document.getElementById('clear-filters');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        state.q = '';
        state.category = 'all';
        state.kind = 'all';
        writeHash();
        render();
      });
    }
  }

  // --- HTML Escaping Helper ---
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // --- Keyboard Shortcuts ("/" to focus search, "Escape" to clear/close) ---
  window.addEventListener('keydown', function (e) {
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
      e.preventDefault();
      var input = document.getElementById('q');
      if (input) input.focus();
    } else if (e.key === 'Escape') {
      if (state.selected) {
        state.selected = null;
        writeHash();
        render();
      } else if (state.q || state.category !== 'all' || state.kind !== 'all') {
        state.q = '';
        state.category = 'all';
        state.kind = 'all';
        writeHash();
        render();
      }
    }
  });

  // Initialize
  readHash();
  render();

})();
