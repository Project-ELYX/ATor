/* ATor dashboard logic */

let allRows = [], filtered = [], sortCol = 'live_seeders', sortDir = 'asc';
let activeCount = 0, refilterTimer = null;
const PAGE = window.matchMedia('(max-width: 768px)').matches ? 25 : 100;
let page = 0;
const LEVELS = ['dead', 'critical', 'endangered', 'healthy'];

async function init() {
  try {
    const d = await loadSwarmData();
    allRows = d.rows.map(r => {
      if (r.live_seeders <= 0 && r.live_leechers > 0) r.swarm_state = 'fragment';
      else if (r.live_seeders > 0 && r.live_leechers > r.live_seeders) r.swarm_state = 'supply-limited';
      else if (r.live_seeders > 0) r.swarm_state = 'stable';
      else r.swarm_state = 'gone';
      r._nameLower = String(r.name || '').toLowerCase();
      return r;
    });
    activeCount = allRows.reduce((n, r) => n + (r.obsolete ? 0 : 1), 0);
    const s = d.stats;

    setScrapePill(s.scrape_time);
    document.getElementById('s-total').textContent = s.total.toLocaleString();
    document.getElementById('s-dead').textContent = s.dead.toLocaleString();
    document.getElementById('s-critical').textContent = s.critical.toLocaleString();
    document.getElementById('s-endangered').textContent = s.endangered.toLocaleString();
    document.getElementById('s-healthy').textContent = s.healthy.toLocaleString();
    document.getElementById('s-dead-tb').textContent = s.dead_tb;
    document.getElementById('s-crit-tb').textContent = s.critical_tb;
    document.getElementById('s-total-tb').textContent = s.total_tb.toLocaleString();
    document.getElementById('s-endang-tb').textContent = s.endangered_tb;
    document.getElementById('s-healthy-tb').textContent = s.healthy_tb;
    LEVELS.forEach(function(k) {
      const pct = 100 * s[k] / s.total;
      document.querySelectorAll('.level.' + k + ' .level-gauge i, .level-gauge.split i.' + k).forEach(i => { i.style.width = pct + '%'; });
      document.getElementById('p-' + k).textContent = Math.round(pct) + '%';
    });

    const sources = [...new Set(allRows.map(r => r.source))].sort();
    const sel = document.getElementById('f-source');
    sources.forEach(src => { const o = document.createElement('option'); o.value = src; o.textContent = src; sel.appendChild(o); });

    document.getElementById('loading').style.display = 'none';
    document.getElementById('table-wrap').style.display = '';
    render();
    showPickSource();
    if (typeof updateMyTorrents === 'function') updateMyTorrents();
  } catch (e) {
    document.getElementById('loading').innerHTML =
      '<div style="color:var(--red)">Failed to load data: ' + esc(e && e.message ? e.message : String(e)) +
      '</div><div style="margin-top:8px">Make sure swarm_triage.json is in the same directory.</div>';
  }
}

function render() {
  clearTimeout(refilterTimer);
  const danger = document.getElementById('f-danger').value;
  const source = document.getElementById('f-source').value;
  const type = document.getElementById('f-type').value;
  const minGB = parseFloat(document.getElementById('f-min').value);
  const maxGB = parseFloat(document.getElementById('f-max').value);
  const hasMinGB = Number.isFinite(minGB);
  const hasMaxGB = Number.isFinite(maxGB);
  const annaMin = parseFloat(document.getElementById('f-anna-min').value);
  const annaMax = parseFloat(document.getElementById('f-anna-max').value);
  const hasAnnaMin = !isNaN(annaMin);
  const hasAnnaMax = !isNaN(annaMax);
  const search = document.getElementById('f-search').value.toLowerCase();

  document.querySelectorAll('#levels .level').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.level === danger)));

  filtered = allRows.filter(r => {
    if (danger === 'obsolete') { if (!r.obsolete) return false; }
    else if (danger) { if (r.danger !== danger || r.obsolete) return false; }
    else { if (r.obsolete) return false; }
    if (source && r.source !== source) return false;
    if (type === 'content' && r.is_metadata) return false;
    if (type === 'metadata' && !r.is_metadata) return false;
    if (hasMinGB && (r.data_size_gb == null || r.data_size_gb < minGB)) return false;
    if (hasMaxGB && (r.data_size_gb == null || r.data_size_gb > maxGB)) return false;
    if (hasAnnaMin && (r.anna_score < 0 || r.anna_score < annaMin)) return false;
    if (hasAnnaMax && (r.anna_score < 0 || r.anna_score > annaMax)) return false;
    if (search && !r._nameLower.includes(search)) return false;
    if (mySeedHide && mySeedSet.size > 0 && mySeedSet.has(r.btih)) return false;
    return true;
  });

  sortRows(filtered);

  document.getElementById('count-line').textContent =
    'Showing ' + filtered.length.toLocaleString() + ' of ' + activeCount.toLocaleString() + ' torrents';

  var obsBanner = document.getElementById('obsolete-banner');
  if (obsBanner) obsBanner.style.display = danger === 'obsolete' ? '' : 'none';

  markSortedColumn();
  page = 0;
  renderPage();
}

function sortRows(rows) {
  const dOrder = { dead: 0, critical: 1, endangered: 2, healthy: 3, unknown: 4 };
  rows.sort((a, b) => {
    let va, vb;
    switch (sortCol) {
      case 'danger': va = dOrder[a.danger] ?? 4; vb = dOrder[b.danger] ?? 4; break;
      case 'change':
        va = a.live_seeders >= 0 ? a.live_seeders - (a.prev_seeders !== undefined ? a.prev_seeders : a.live_seeders) : -1e9;
        vb = b.live_seeders >= 0 ? b.live_seeders - (b.prev_seeders !== undefined ? b.prev_seeders : b.live_seeders) : -1e9;
        break;
      case 'source': case 'name':
        va = a[sortCol]; vb = b[sortCol];
        return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
      case 'swarm_state':
        var sOrder = { 'supply-limited': 0, fragment: 1, stable: 2, gone: 3 };
        va = sOrder[a.swarm_state] ?? 3; vb = sOrder[b.swarm_state] ?? 3;
        break;
      case 'trend':
        var tOrder = { hemorrhaging: 0, bleeding: 1, 'new': 2, stable: 3, recovering: 4, rallying: 5 };
        va = tOrder[a.trend] ?? 3; vb = tOrder[b.trend] ?? 3;
        break;
      case 'delta':
        va = a.live_seeders >= 0 && a.old_seeders != null ? a.live_seeders - a.old_seeders : null;
        vb = b.live_seeders >= 0 && b.old_seeders != null ? b.live_seeders - b.old_seeders : null;
        break;
      default: va = a[sortCol]; vb = b[sortCol];
    }
    if (va === null || va === undefined || !Number.isFinite(va)) {
      va = sortDir === 'asc' ? Infinity : -Infinity;
    }
    if (vb === null || vb === undefined || !Number.isFinite(vb)) {
      vb = sortDir === 'asc' ? Infinity : -Infinity;
    }
    return sortDir === 'asc' ? va - vb : vb - va;
  });
}

function markSortedColumn() {
  document.querySelectorAll('th').forEach(th => th.classList.remove('sort-asc', 'sort-desc'));
  document.querySelectorAll('th').forEach(th => {
    if (th.dataset.col === sortCol) th.classList.add(sortDir === 'asc' ? 'sort-asc' : 'sort-desc');
  });
}

/* a new sort order. a rolled list stays rolled, it only changes order. */
function resort() {
  if (!bulkSelected.length) { render(); return; }
  sortRows(filtered);
  markSortedColumn();
  page = 0;
  renderPage();
}

/* a filter changed, so a rolled list no longer matches it */
function refilter() {
  if (bulkSelected.length) clearBulk(); else render();
  document.getElementById('bulk-msg').textContent = '';
  showPickSource();
}

function renderPage() {
  const tbody = document.getElementById('tbody');
  const start = page * PAGE;
  const end = Math.min(start + PAGE, filtered.length);
  let h = '';
  for (let i = start; i < end; i++) {
    const r = filtered[i];
    const dangerClass = ['dead', 'critical', 'endangered', 'healthy', 'unknown'].includes(r.danger) ? r.danger : 'unknown';
    const prev = r.prev_seeders !== undefined ? r.prev_seeders : r.live_seeders;
    const chg = r.live_seeders >= 0 ? r.live_seeders - prev : null;
    const chgHtml = chg === null ? '\u2014' : chg < 0 ? '<span class="delta-neg">' + esc(chg) + '</span>' : chg > 0 ? '<span class="delta-pos">+' + esc(chg) + '</span>' : '<span class="delta-zero">\u00B10</span>';
    const bl = r.live_seeders >= 0 && r.old_seeders != null ? r.live_seeders - r.old_seeders : null;
    const blHtml = bl === null ? '' : bl < 0 ? '<span class="delta-neg">' + esc(bl) + '</span>' : bl > 0 ? '<span class="delta-pos">+' + esc(bl) + '</span>' : '<span class="delta-zero">\u00B10</span>';
    var swarmBadge = { fragment: 'badge-fragment', 'supply-limited': 'badge-supply', stable: 'badge-stable', gone: 'badge-gone' }[r.swarm_state] || '';
    var swarmLabel = { fragment: 'fragments', 'supply-limited': 'need seeds', stable: 'stable', gone: 'gone' }[r.swarm_state] || '\u2014';
    var trendBadge = { hemorrhaging: 'badge-hemorrhaging', bleeding: 'badge-bleeding', stable: 'badge-trend-stable', recovering: 'badge-recovering', rallying: 'badge-rallying', 'new': 'badge-trend-new' }[r.trend] || '';
    var trendLabel = r.trend || '\u2014';
    var seeded = !mySeedHide && mySeedSet.size > 0 && mySeedSet.has(r.btih);
    h += '<tr class="danger-' + dangerClass + (seeded ? ' seeded' : '') + '">' +
      '<td data-l="Status"><span class="badge badge-' + dangerClass + '">' + esc(r.danger || 'unknown') + '</span></td>' +
      '<td data-l="Seeders">' + (r.live_seeders >= 0 ? esc(r.live_seeders) : '\u2014') + '</td>' +
      '<td data-l="Change">' + chgHtml + '</td>' +
      '<td data-l="Trend"><span class="badge ' + trendBadge + '">' + esc(trendLabel) + '</span></td>' +
      '<td data-l="Leechers">' + (r.live_leechers >= 0 ? esc(r.live_leechers) : '\u2014') + '</td>' +
      '<td data-l="Swarm"><span class="badge ' + swarmBadge + '">' + esc(swarmLabel) + '</span></td>' +
      '<td data-l="Baseline">' + esc(r.old_seeders ?? '\u2014') + ' ' + blHtml + '</td>' +
      '<td data-l="Size GB">' + esc(r.data_size_gb ?? '\u2014') + '</td>' +
      '<td data-l="Anna score">' + (r.anna_score >= 0 ? esc(r.anna_score.toFixed(1)) : '\u2014') + '</td>' +
      '<td data-l="Source">' + esc(String(r.source ?? '')) + '</td>' +
      '<td class="name-col" title="' + esc(r.name) + '">' + esc(r.name) + '</td>' +
      '<td class="mag-col"><button class="mag" data-i="' + i + '">copy</button></td>' +
      '</tr>';
  }
  tbody.innerHTML = h;
  document.getElementById('table-wrap').scrollTop = 0;
  renderPager(start, end);
}

function pageCount() { return Math.max(1, Math.ceil(filtered.length / PAGE)); }

function renderPager(start, end) {
  const n = pageCount();
  document.getElementById('pager').hidden = false;
  document.getElementById('pager-range').textContent = filtered.length
    ? (start + 1).toLocaleString() + '\u2013' + end.toLocaleString() + ' of ' + filtered.length.toLocaleString()
    : 'Nothing matches these filters';
  document.getElementById('pager-btns').hidden = n < 2;
  document.getElementById('pager-count').textContent = n.toLocaleString();
  const box = document.getElementById('pager-page');
  box.max = n;
  box.value = page + 1;
  document.querySelectorAll('#pager-btns button').forEach(b => {
    b.disabled = (b.dataset.go === 'first' || b.dataset.go === 'prev') ? page === 0 : page === n - 1;
  });
}

function goToPage(p) {
  page = Math.min(Math.max(0, p), pageCount() - 1);
  renderPage();
  const wrap = document.getElementById('table-wrap');
  if (wrap.getBoundingClientRect().top < 0) wrap.scrollIntoView();
}

function setSort(col) {
  if (sortCol === col) {
    sortDir = sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    sortCol = col;
    sortDir = 'asc';
  }
  resort();
}

document.getElementById('f-sort').addEventListener('change', function () {
  const v = this.value.split('_');
  sortCol = { seeders: 'live_seeders', anna: 'anna_score', size: 'data_size_gb', change: 'change' }[v[0]] || v[0];
  sortDir = v[1];
  resort();
});

function exportMagnets() {
  const m = filtered.filter(r => r.magnet).map(r => r.magnet).join('\n');
  dl('anna_magnets.txt', m, 'text/plain');
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exportCSV() {
  const cols = ['btih', 'danger', 'live_seeders', 'prev_seeders', 'trend', 'live_leechers', 'old_seeders', 'data_size_gb', 'anna_score', 'source', 'name', 'magnet'];
  let c = cols.join(',') + '\n';
  filtered.forEach(r => {
    c += cols.map(k => csvCell(r[k])).join(',') + '\n';
  });
  dl('anna_triage.csv', c, 'text/csv');
}

document.getElementById('pager-btns').addEventListener('click', function(e) {
  var b = e.target.closest('button');
  if (b) goToPage({ first: 0, prev: page - 1, next: page + 1, last: pageCount() - 1 }[b.dataset.go]);
});
document.getElementById('pager-page').addEventListener('change', function() { goToPage((parseInt(this.value, 10) || 1) - 1); });

document.getElementById('levels').addEventListener('click', function(e) {
  var b = e.target.closest('.level');
  if (!b) return;
  var sel = document.getElementById('f-danger');
  sel.value = sel.value === b.dataset.level ? '' : b.dataset.level;
  refilter();
});

document.getElementById('export-magnets-btn').addEventListener('click', exportMagnets);
document.getElementById('export-csv-btn').addEventListener('click', exportCSV);

function debouncedRefilter() {
  clearTimeout(refilterTimer);
  refilterTimer = setTimeout(refilter, 150);
}

['f-search', 'f-min', 'f-max', 'f-anna-min', 'f-anna-max'].forEach(function(id) {
  document.getElementById(id).addEventListener('input', debouncedRefilter);
});
['f-danger', 'f-source', 'f-type'].forEach(function(id) {
  document.getElementById(id).addEventListener('change', refilter);
});

document.querySelectorAll('th[data-sort]').forEach(function(th) {
  th.addEventListener('click', function() { setSort(this.getAttribute('data-sort')); });
});

document.getElementById('tbody').addEventListener('click', function(e) {
  var btn = e.target.closest('button.mag[data-i]');
  if (!btn) return;
  var idx = parseInt(btn.getAttribute('data-i'), 10);
  var r = filtered[idx];
  if (r && r.magnet && navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(r.magnet).then(function() {
      btn.textContent = '\u2713'; btn.classList.add('ok');
      setTimeout(function() { btn.textContent = 'copy'; btn.classList.remove('ok'); }, 1500);
    }, function() {
      btn.textContent = 'failed';
      setTimeout(function() { btn.textContent = 'copy'; }, 1500);
    });
  }
});

init();
