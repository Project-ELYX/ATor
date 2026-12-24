/* trends page, whole swarm over time: the legend of both charts. pointing at a danger level lifts
   its line in both charts, clicking hides or shows it in the chart that was clicked. */

var LEVEL_CANVASES = ['chart-health', 'chart-tb', 'chart-my-levels'];  /* the last one is in My Torrents on the dashboard */

/* a chart that does not show this level (there is no healthy TB line) stays as it is */
function liftLevel(level) {
  if (!window.matchMedia('(hover: hover)').matches) level = null;  /* touch has no pointer to leave, so it would stay lifted. don't break this again. */
  LEVEL_CANVASES.forEach(function(id) {
    var chart = Chart.getChart(id);
    if (!chart) return;
    var index = chart.data.datasets.findIndex(function(ds, i) { return ds.level === level && chart.isDatasetVisible(i); });
    liftLine(chart, index < 0 ? null : index);
  });
}

var LEVEL_LEGEND = {
  position: 'top',
  labels: {
    usePointStyle: true, boxWidth: 8, boxHeight: 8, padding: 16,
    sort: function(a, b) { return a.datasetIndex - b.datasetIndex; }  /* lifting a line must not move its name */
  },
  onHover: function(e, item, legend) {
    e.native.target.style.cursor = 'pointer';
    var chart = legend.chart;
    liftLevel(chart.isDatasetVisible(item.datasetIndex) ? chart.data.datasets[item.datasetIndex].level : null);
  },
  onLeave: function(e) {
    e.native.target.style.cursor = '';
    liftLevel(null);
  },
  onClick: function(e, item, legend) {
    var chart = legend.chart, show = !chart.isDatasetVisible(item.datasetIndex);
    liftLevel(null);
    chart[show ? 'show' : 'hide'](item.datasetIndex);
    if (show) liftLevel(chart.data.datasets[item.datasetIndex].level);
  }
};
