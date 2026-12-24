/* trends page, source trends over time: the two graphs, one line per collection, dead and critical only. */

/* colorpallete */
var SOURCE_COLORS = ['#4a9bff', '#ff4d3d', '#12b89a', '#b05cff', '#ff9433', '#a6ecff', '#ff6fb5', '#86d117', '#5a5fe8', '#f5d327'];
var SOURCE_SHAPES = ['circle', 'rect', 'triangle', 'rectRot', 'circle', 'rect', 'triangle', 'rectRot', 'circle', 'rect'];
var SOURCE_FILLED = [false, false, false, false, true, true, true, true, true, false];
var SOURCE_CANVASES = ['chart-source-trends', 'chart-source-tb-trends'];

/* pointing at a name in the legend lifts that line out of both charts. null puts them all back. */
function liftSource(index) {
  SOURCE_CANVASES.forEach(function(id) {
    var chart = document.getElementById(id)._chartInstance;
    if (chart) liftLine(chart, index);
  });
}

var sourceTrendsExpanded = false;
var sourceTrendsData = null;

function buildSourceTrendsChart(canvasId, valueFn, labelSuffix, top) {
  var canvas = document.getElementById(canvasId);
  if (canvas._chartInstance) canvas._chartInstance.destroy();

  var d = sourceTrendsData;
  if (!d) return;

  var sources = d.allSources.slice(0, top);
  var datasets = sources.map(function(src, i) {
    var n = i % SOURCE_COLORS.length, color = SOURCE_COLORS[n];
    return styleLine({
      label: src.replace(/^aa_/, '').replace(/_/g, ' '),
      data: d.points.map(function(p) { var s = p.by_source[src]; return s ? valueFn(s) : 0; }),
      lineColor: color, marker: SOURCE_SHAPES[n], filled: SOURCE_FILLED[n],
      backgroundColor: color, fill: false, tension: 0.2,
      borderDash: i >= SOURCE_COLORS.length ? [6, 4] : []
    });
  });

  canvas._chartInstance = new Chart(canvas, {
    type: 'line',
    data: { labels: d.labels, datasets: datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      transitions: LIFT_TRANSITION,
      plugins: {
        legend: {display: false},  /* source-legend.js (next door) draws one for both charts */
        tooltip: {mode: 'index', intersect: false, usePointStyle: true, itemSort: function(a, b) { return b.parsed.y - a.parsed.y; }, callbacks: {label: function(c) { return c.dataset.label + ': ' + c.parsed.y + (labelSuffix || ''); }}}
      },
      scales: {
        x: {grid: {color: '#1c1824'}, ticks: {maxRotation: 0, autoSkipPadding: 24, maxTicksLimit: 10}},
        y: {grid: {color: '#1c1824'}, beginAtZero: true, ticks: labelSuffix === ' TB' ? {callback: function(v){return v + ' TB';}} : {}}
      },
      interaction: {mode: 'nearest', axis: 'x', intersect: false}
    }
  });
}

function drawSourceTrends(top) {
  buildSourceTrendsChart('chart-source-trends', function(s) { return s.dead + s.critical; }, '', top);
  buildSourceTrendsChart('chart-source-tb-trends', function(s) { return +((s.dead_tb + s.crit_tb) / 1024).toFixed(1); }, ' TB', top);
  drawSourceLegend();
}

function toggleSourceTrends() {
  sourceTrendsExpanded = !sourceTrendsExpanded;
  drawSourceTrends(sourceTrendsExpanded ? sourceTrendsData.allSources.length : 10);
  document.getElementById('source-trends-toggle').textContent = sourceTrendsExpanded ? 'Show top 10' : 'Show all sources';
}

async function loadSourceTrends() {
  try {
    var r = await fetch(HISTORY_URL);
    if (!r.ok) return;
    var text = await r.text();
    var lines = text.trim().split('\n').filter(Boolean).map(function(l) { return JSON.parse(l); });

    var withSources = lines.filter(function(l) { return l.by_source; });
    if (withSources.length < 2) return;

    var sourceTotals = {};
    withSources.forEach(function(p) {
      Object.keys(p.by_source).forEach(function(src) {
        var s = p.by_source[src];
        if (!sourceTotals[src]) sourceTotals[src] = 0;
        sourceTotals[src] += s.dead + s.critical;
      });
    });

    var allSources = Object.keys(sourceTotals).sort(function(a, b) { return sourceTotals[b] - sourceTotals[a]; });

    sourceTrendsData = {
      points: withSources,
      labels: withSources.map(function(s) { return fmtDate(s.scrape_time); }),
      allSources: allSources
    };

    document.getElementById('source-trends').style.display = '';

    drawSourceTrends(10);
  } catch(e) { /* source trends are supplemental */ }
}

document.getElementById('source-trends-toggle').addEventListener('click', toggleSourceTrends);

document.addEventListener('markershapes', function() {
  LEVEL_CANVASES.concat(SOURCE_CANVASES).forEach(function(id) {
    var chart = Chart.getChart(id);
    if (!chart) return;
    chart.data.datasets.forEach(function(ds) { styleLine(ds); });
    chart.update('none');
  });
  drawSourceLegend();
});

loadSourceTrends();
