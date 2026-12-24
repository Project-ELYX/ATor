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
  if (!matching.length) {
    if (typeof mySeedHide !== 'undefined' && mySeedHide && typeof mySeedSet !== 'undefined' && mySeedSet.size > 0) {
      return 'No torrents match your filters (some may be hidden by My Torrents). Clear a filter and try again.';
    }
    return 'No torrents match your filters. Clear one and try again.';
  }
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
  if (typeof mySeedHide !== 'undefined' && mySeedHide && typeof mySeedSet !== 'undefined' && mySeedSet.size > 0)
    candidates = candidates.filter(r => !mySeedSet.has(r.btih));

  const dOrder = { dead: 0, critical: 1, endangered: 2, healthy: 3, unknown: 4 };
  var sBonus = { 'supply-limited': -2, stable: 0, fragment: 5, gone: 10 };
  var tBonus = { hemorrhaging: -3, bleeding: -1, 'new': 0, stable: 0, recovering: 1, rallying: 3 };
  var jitter = function () { return (Math.random() - 0.5) * 3; };

  if (strategy === 'mixed-rescue') {
    const buckets = { dead: [], critical: [], endangered: [], healthy: [] };
    candidates.forEach(r => { if (buckets[r.danger]) buckets[r.danger].push(r); });
    Object.keys(buckets).forEach(k => {
      buckets[k] = buckets[k]
        .map(r => ({
          r,
          key: r.live_seeders + 0.3 * (r.live_leechers || 0) + (sBonus[r.swarm_state] || 0) + (tBonus[r.trend] || 0) + jitter()
        }))
        .sort((a, b) => a.key - b.key)
        .map(x => x.r);
    });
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
    let keyed;
    switch (strategy) {
      case 'danger-first':
        keyed = candidates.map(r => ({
          r,
          p1: dOrder[r.danger] ?? 4,
          p2: r.live_seeders + 0.3 * (r.live_leechers || 0) + (sBonus[r.swarm_state] || 0) + (tBonus[r.trend] || 0) + jitter()
        }));
        candidates = keyed.sort((a, b) => (a.p1 - b.p1) || (a.p2 - b.p2)).map(x => x.r);
        break;
      case 'anna-formula':
        keyed = candidates.map(r => ({
          r,
          p1: sBonus[r.swarm_state] || 0,
          p2: (r.anna_score >= 0 ? r.anna_score : 1e9) + jitter()
        }));
        candidates = keyed.sort((a, b) => (a.p1 - b.p1) || (a.p2 - b.p2)).map(x => x.r);
        break;
      case 'smallest-first':
        keyed = candidates.map(r => ({
          r,
          p1: sBonus[r.swarm_state] || 0,
          p2: r.data_size_gb + jitter() * 0.5
        }));
        candidates = keyed.sort((a, b) => (a.p1 - b.p1) || (a.p2 - b.p2)).map(x => x.r);
        break;
      case 'biggest-impact':
        keyed = candidates.map(r => ({
          r,
          p1: sBonus[r.swarm_state] || 0,
          p2: dOrder[r.danger] ?? 4,
          p3: -r.data_size_gb + jitter()
        }));
        candidates = keyed.sort((a, b) => (a.p1 - b.p1) || (a.p2 - b.p2) || (a.p3 - b.p3)).map(x => x.r);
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
  const totalActive = typeof activeCount === 'number' ? activeCount : allRows.filter(r => !r.obsolete).length;
  document.getElementById('count-line').textContent =
    'Showing ' + filtered.length.toLocaleString() + ' of ' + totalActive.toLocaleString() + ' torrents, picked for you';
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
  if (!bulkSelected.length || !navigator.clipboard || !navigator.clipboard.writeText) return;
  const magnets = bulkSelected.map(r => r.magnet).join('\n');
  const btn = document.getElementById('bulk-copy-btn');
  const orig = btn.textContent;
  navigator.clipboard.writeText(magnets).then(() => {
    btn.textContent = '\u2713 Copied!';
    setTimeout(() => btn.textContent = orig, 2000);
  }, () => {
    btn.textContent = 'Copy failed';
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
