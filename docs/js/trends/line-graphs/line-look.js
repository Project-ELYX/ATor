/* trends page: lines and the markers, with marker shapes off and on. */

var LINE_LIFTED = 3.5;
var LEVEL_STYLES = {
  endangered: { color: '#b9863a', marker: 'rect', filled: false },
  critical: { color: '#5b9ade', marker: 'triangle', filled: true },
  dead: { color: '#e0485f', marker: 'rectRot', filled: true },
  healthy: { color: '#3f9c7d', marker: 'circle', filled: false }
};

/* off: a small dot per scrape, gone once the history is long. on: bigger markers, thinned out
   to a dozen or two per line and staggered, so they are always there and do not stack. */
function markerRadius(c) {
  var count = c.chart.data.labels.length;
  if (!markerShapesOn()) return count <= 60 ? 2.5 : count <= 150 ? 1.5 : 0;
  return (c.dataIndex + c.datasetIndex) % Math.ceil(count / 24) === 0 ? 4 : 0;
}

/* sets line and markers from ds.lineColor, ds.marker and ds.filled. color is the line's own, or a faded one. */
function styleLine(ds, color) {
  var shapes = markerShapesOn();
  color = color || ds.lineColor;
  ds.hollow = !shapes || !ds.filled;
  ds.borderColor = ds.pointBorderColor = color;
  ds.borderWidth = shapes ? 2 : 1.75;
  ds.pointStyle = shapes ? ds.marker : 'circle';
  ds.pointRadius = markerRadius;
  ds.pointHoverRadius = shapes ? 6 : 4;
  ds.pointBorderWidth = shapes ? 2 : 1.5;
  ds.pointBackgroundColor = ds.hollow ? '#0e0c14' : color;
  return ds;
}

/* lifts one line and fades the rest. null puts them all back. short fade lets a running
   show or hide glide finish instead of cutting it off. */
var LIFT_TRANSITION = { lift: { animation: { duration: 180 } } };
function liftLine(chart, index) {
  chart.data.datasets.forEach(function(ds, i) {
    ds.faded = index !== null && i !== index;
    styleLine(ds, ds.faded ? ds.lineColor + '22' : ds.lineColor);
    if (i === index) ds.borderWidth = LINE_LIFTED;
    ds.order = i === index ? 0 : 1;
  });
  chart.update(function(c) { return chart.isDatasetVisible(c.datasetIndex) ? 'lift' : 'hide'; });
}

/* 1 danger level over time with a fade underneath */
function traceLine(label, scrapes, key, level) {
  var look = LEVEL_STYLES[level];
  return styleLine({
    label: label, data: scrapes.map(function(s) { return s[key]; }),
    level: level, lineColor: look.color, marker: look.marker, filled: look.filled, tension: 0.2, fill: 'origin',
    backgroundColor: function(c) {
      var area = c.chart.chartArea;
      if (!area) return 'transparent';
      var fade = c.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
      fade.addColorStop(0, look.color + (c.dataset.faded ? '08' : '40'));
      fade.addColorStop(1, look.color + '00');
      return fade;
    }
  });
}
