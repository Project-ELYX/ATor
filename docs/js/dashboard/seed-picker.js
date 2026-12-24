/* dashboard, got space to give: rolls a list of torrents that fits the space someone has. */

let bulkSelected = [];

/* what each menu choice does, in the order the code below really works */
const PICK_MODES = {
  'mixed-rescue': 'A bit of each: critical, endangered and dead.',
  'danger-first': 'Dead ones first, then critical, then endangered.',
  'anna-formula': '"Need seeds" ones first, then by Anna\'s own score.',
  'smallest-first': '"Need seeds" ones first, smallest to biggest.',
  'biggest-impact': '"Need seeds" ones first, worst off and biggest.'
};

function showPickMode() {
  const mode = document.getElementById('bulk-strategy').value;
  const noDead = document.getElementById('bulk-skip-dead').checked;
  document.getElementById('bulk-mode').textContent =
    noDead && mode === 'mixed-rescue' ? 'A bit of each: critical, endangered and healthy.' :
    noDead && mode === 'danger-first' ? 'Critical ones first, then endangered.' : PICK_MODES[mode];
}

/* the table's filters narrow the roll too, all but the danger level: that is the menu's job */
function pickFilters() {
  const val = id => document.getElementById(id).value.trim();
  const range = (min, max, unit) => min && max ? min + ' to ' + max + unit : min ? 'over ' + min + unit : 'under ' + max + unit;
  const list = [];
  if (val('f-source')) list.push(val('f-source'));
  if (val('f-type')) list.push(val('f-type') + ' only');
  const embargo = { hide: 'no embargoed', only: 'embargoed only' }[val('f-embargo')];
  if (embargo) list.push(embargo);
  if (val('f-min') || val('f-max')) list.push(range(val('f-min'), val('f-max'), ' GB'));
  if (val('f-anna-min') || val('f-anna-max')) list.push('score ' + range(val('f-anna-min'), val('f-anna-max'), ''));
  if (val('f-search')) list.push('"' + val('f-search') + '"');
  return list;
}

function showPickSource() {
  const list = pickFilters();
  document.getElementById('bulk-from').textContent = list.length ? list.join(', ') : 'all sources';
  document.getElementById('bulk-from').classList.toggle('narrowed', list.length > 0);
}

/* a roll that came up empty says why */
function whyEmpty(matching, candidates, strategy, skipDead) {
  if (!matching.length) return 'No torrents match your filters. Clear one and try again.';
  if (!candidates.length) return 'Everything that matches is dead, and you\'re skipping dead ones.';
  if (strategy === 'mixed-rescue' && !skipDead && candidates.every(r => r.danger === 'healthy')) return 'Good news: everything that matches is already healthy. Try another source.';
  return 'Nothing that needs help fits in that space. Try a bigger size.';
}

function generateBulk() {
  const spaceVal = parseFloat(document.getElementById('bulk-space').value);
  const msg = document.getElementById('bulk-msg');
  if (!spaceVal || spaceVal <= 0) { msg.textContent = 'Pick a size above, or type your own.'; document.getElementById('bulk-space').focus(); return; }
  msg.textContent = '';
  const unit = document.getElementById('bulk-unit').value;
  const budgetGB = unit === 'tb' ? spaceVal * 1024 : spaceVal;
  const strategy = document.getElementById('bulk-strategy').value;
  const skipDead = document.getElementById('bulk-skip-dead').checked;

  document.getElementById('f-danger').value = '';  /* back to Total, so the menu decides the mix */
  clearBulk();
  const matching = filtered.filter(r => r.magnet && r.data_size_gb > 0 && !r.obsolete);
  let candidates = matching.slice();
  if (skipDead) candidates = candidates.filter(r => r.danger !== 'dead');
  if (typeof mySeedSet !== 'undefined' && mySeedSet.size > 0)
    candidates = candidates.filter(r => !mySeedSet.has(r.btih));

  const dOrder = { dead: 0, critical: 1, endangered: 2, healthy: 3, unknown: 4 };
  var sBonus = { 'supply-limited': -2, stable: 0, fragment: 5, gone: 10 };
  var tBonus = { hemorrhaging: -3, bleeding: -1, 'new': 0, stable: 0, recovering: 1, rallying: 3 };
  var jitter = function () { return (Math.random() - 0.5) * 3; };

  if (strategy === 'mixed-rescue') {
    const buckets = { dead: [], critical: [], endangered: [], healthy: [] };
    candidates.forEach(r => { if (buckets[r.danger]) buckets[r.danger].push(r); });
    Object.values(buckets).forEach(b => b.sort((a, b) =>
      (a.live_seeders + 0.3 * (a.live_leechers || 0) + (sBonus[a.swarm_state] || 0) + (tBonus[a.trend] || 0)) - (b.live_seeders + 0.3 * (b.live_leechers || 0) + (sBonus[b.swarm_state] || 0) + (tBonus[b.trend] || 0)) + jitter()
    ));
    const order = skipDead ? ['critical', 'endangered', 'healthy'] : ['critical', 'endangered', 'dead'];
    const indices = { dead: 0, critical: 0, endangered: 0, healthy: 0 };
    bulkSelected = [];
    let usedGB = 0, stuck = 0;
    while (stuck < order.length) {
      stuck = 0;
      for (const level of order) {
        const bucket = buckets[level];
        let added = false;
        while (indices[level] < bucket.length) {
          const r = bucket[indices[level]];
          indices[level]++;
          if (usedGB + r.data_size_gb <= budgetGB) {
            bulkSelected.push(r);
            usedGB += r.data_size_gb;
            added = true;
            break;
          }
        }
        if (!added) stuck++;
      }
    }
  } else {
    switch (strategy) {
      case 'danger-first':
        candidates.sort((a, b) => {
          const da = dOrder[a.danger] ?? 4, db = dOrder[b.danger] ?? 4;
          if (da !== db) return da - db;
          return (a.live_seeders + 0.3 * (a.live_leechers || 0) + (sBonus[a.swarm_state] || 0) + (tBonus[a.trend] || 0)) - (b.live_seeders + 0.3 * (b.live_leechers || 0) + (sBonus[b.swarm_state] || 0) + (tBonus[b.trend] || 0)) + jitter();
        });
        break;
      case 'anna-formula':
        candidates.sort((a, b) => {
          var sa = (sBonus[a.swarm_state] || 0), sb = (sBonus[b.swarm_state] || 0);
          if (sa !== sb) return sa - sb;
          var va = a.anna_score >= 0 ? a.anna_score : 1e9;
          var vb = b.anna_score >= 0 ? b.anna_score : 1e9;
          return va - vb + jitter();
        });
        break;
      case 'smallest-first':
        candidates.sort((a, b) => {
          var sa = (sBonus[a.swarm_state] || 0), sb = (sBonus[b.swarm_state] || 0);
          if (sa !== sb) return sa - sb;
          return a.data_size_gb - b.data_size_gb + jitter() * 0.5;
        });
        break;
      case 'biggest-impact':
        candidates.sort((a, b) => {
          var sa = (sBonus[a.swarm_state] || 0), sb = (sBonus[b.swarm_state] || 0);
          if (sa !== sb) return sa - sb;
          const da = dOrder[a.danger] ?? 4, db = dOrder[b.danger] ?? 4;
          if (da !== db) return da - db;
          return b.data_size_gb - a.data_size_gb + jitter();
        });
        break;
    }
    bulkSelected = [];
    let usedGB = 0;
    for (const r of candidates) {
      if (usedGB + r.data_size_gb > budgetGB) continue;
      bulkSelected.push(r);
      usedGB += r.data_size_gb;
    }
  }

  if (!bulkSelected.length) { msg.textContent = whyEmpty(matching, candidates, strategy, skipDead); return; }

  const totalGB = bulkSelected.reduce((s, r) => s + r.data_size_gb, 0);
  const counts = { dead: 0, critical: 0, endangered: 0, healthy: 0 };
  bulkSelected.forEach(r => { if (counts[r.danger] !== undefined) counts[r.danger]++; });

  document.getElementById('bulk-count').textContent = bulkSelected.length.toLocaleString();
  document.getElementById('bulk-size').textContent = totalGB >= 1024 ? (totalGB / 1024).toFixed(1) + ' TB' : totalGB.toFixed(1) + ' GB';
  document.getElementById('bulk-dead').textContent = counts.dead.toLocaleString();
  document.getElementById('bulk-crit').textContent = counts.critical.toLocaleString();
  document.getElementById('bulk-result').style.display = '';
  document.getElementById('bulk-clear-btn').style.display = '';
  document.getElementById('bulk-gen-btn').textContent = '\u21BB Pick again';

  const selectedBtihs = new Set(bulkSelected.map(r => r.btih));
  filtered = filtered.filter(r => selectedBtihs.has(r.btih));
  document.getElementById('count-line').textContent =
    'Showing ' + filtered.length.toLocaleString() + ' of ' + allRows.filter(r => !r.obsolete).length.toLocaleString() + ' torrents, picked for you';
  document.getElementById('table-wrap').classList.add('bulk-filtered');
  page = 0;
  renderPage();
}

function clearBulk() {
  bulkSelected = [];
  document.getElementById('bulk-msg').textContent = '';
  document.getElementById('bulk-result').style.display = 'none';
  document.getElementById('bulk-clear-btn').style.display = 'none';
  document.getElementById('bulk-gen-btn').textContent = 'Pick torrents for me';
  document.getElementById('table-wrap').classList.remove('bulk-filtered');
  render();
}

function downloadBulkMagnets() {
  if (!bulkSelected.length) return;
  const content = bulkSelected.map(r => '# ' + r.name + ' (' + r.data_size_gb + ' GB, ' + r.danger + ')\n' + r.magnet).join('\n\n');
  dl('ator_seed_pack.txt', content, 'text/plain');
}

function copyBulkMagnets() {
  if (!bulkSelected.length) return;
  const magnets = bulkSelected.map(r => r.magnet).join('\n');
  navigator.clipboard.writeText(magnets).then(() => {
    const btn = document.getElementById('bulk-copy-btn');
    const orig = btn.textContent;
    btn.textContent = '\u2713 Copied!';
    setTimeout(() => btn.textContent = orig, 2000);
  });
}

document.getElementById('bulk-presets').addEventListener('click', function(e) {
  var b = e.target.closest('button');
  if (!b) return;
  document.getElementById('bulk-space').value = b.dataset.n;
  document.getElementById('bulk-unit').value = b.dataset.u;
  markPreset();
});

function markPreset() {
  var n = document.getElementById('bulk-space').value, u = document.getElementById('bulk-unit').value;
  document.querySelectorAll('#bulk-presets button').forEach(function(b) {
    b.setAttribute('aria-pressed', String(b.dataset.n === n && b.dataset.u === u));
  });
}
document.getElementById('bulk-space').addEventListener('input', markPreset);
document.getElementById('bulk-unit').addEventListener('change', markPreset);

document.getElementById('bulk-strategy').addEventListener('change', showPickMode);
document.getElementById('bulk-skip-dead').addEventListener('change', showPickMode);
showPickMode();

document.getElementById('bulk-gen').addEventListener('submit', function(e) { e.preventDefault(); generateBulk(); });
document.getElementById('bulk-clear-btn').addEventListener('click', clearBulk);
document.getElementById('bulk-download-btn').addEventListener('click', downloadBulkMagnets);
document.getElementById('bulk-copy-btn').addEventListener('click', copyBulkMagnets);
