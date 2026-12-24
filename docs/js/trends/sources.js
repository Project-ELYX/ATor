/* trends page: loads latest scrape, adds up by collection, and hands it to the health strips,
   the treemap and the worst-hit table. */

function sumBySource(rows) {
  var bySource = {};
  rows.forEach(function(r) {
    var key = r.source || 'unknown';
    var s = bySource[key] = bySource[key] || { name: key.replace(/^aa_/, '').replace(/_/g, ' '), torrents: { total: 0 }, tb: { total: 0 } };
    var tb = (r.data_size_gb || 0) / 1024;
    s.torrents.total += 1; s.torrents[r.danger] = (s.torrents[r.danger] || 0) + 1;
    s.tb.total += tb; s.tb[r.danger] = (s.tb[r.danger] || 0) + tb;
  });
  return Object.keys(bySource).map(function(k) { return bySource[k]; })
    .sort(function(a, b) { return b.torrents.total - a.torrents.total; });
}

async function loadSourceCharts() {
  try {
    var d = await loadSwarmData();
    var rows = d.rows.filter(function(r) { return !r.obsolete; }); // superseded torrents are not counted, same as the dashboard

    document.getElementById('source-charts').style.display = '';
    document.getElementById('source-extra').style.display = '';

    var bySource = sumBySource(rows);
    drawSourceStrips(bySource);
    drawSourceMap(bySource);
    drawWorstHitTable(bySource);
  } catch(e) { /* source charts are supplemental, fail silently */ }
}

loadSourceCharts();
