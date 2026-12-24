/* trends page, worst-hit sources: the ten collections with the biggest share of torrents dead or critical. */

function drawWorstHitTable(bySource) {
  var ranked = bySource.map(function(s) {
    var dead = s.torrents.dead || 0;
    var critical = s.torrents.critical || 0;
    var total = s.torrents.total || 0;
    var pct = total > 0 ? +((dead + critical) / total * 100).toFixed(1) : 0;
    var risk_tb = +((s.tb.dead || 0) + (s.tb.critical || 0)).toFixed(1);
    return { name: s.name, dead: dead, critical: critical, total: total, pct: pct, risk_tb: risk_tb };
  }).sort(function(a, b) { return b.pct - a.pct; }).slice(0, 10);

  var html = '<table class="worst-tbl"><thead><tr><th>Source</th><th>Dead or critical</th><th>Dead</th><th>Critical</th><th>Total</th><th>TB</th></tr></thead><tbody>';
  ranked.forEach(function(r) {
    var barColor = r.pct > 75 ? 'var(--red)' : r.pct > 50 ? 'var(--blue)' : r.pct > 25 ? 'var(--orange)' : 'var(--green)';
    html += '<tr><td>' + esc(r.name) + '</td><td><div class="pct-bar"><div class="pct-fill" style="width:' + esc(r.pct) + '%;background:' + barColor + '"></div><span>' + esc(r.pct) + '%</span></div></td><td style="color:var(--red)">' + esc(r.dead) + '</td><td style="color:var(--blue)">' + esc(r.critical) + '</td><td>' + esc(r.total) + '</td><td>' + esc(r.risk_tb) + '</td></tr>';
  });
  html += '</tbody></table>';
  document.getElementById('worst-sources').innerHTML = html;
}
