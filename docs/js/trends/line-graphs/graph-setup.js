/* trends page: where the graph history comes from, and the settings every line graph starts with. */

var HISTORY_URL = 'https://raw.githubusercontent.com/Project-ELYX/ATor/data/history.jsonl';
var historyLinesPromise = null;

function loadHistoryLines() {
  if (!historyLinesPromise) {
    historyLinesPromise = fetch(HISTORY_URL)
      .then(function(r) {
        if (!r.ok) throw new Error(r.status);
        return r.text();
      })
      .then(function(text) {
        var lines = [];
        text.trim().split('\n').forEach(function(l) {
          if (!l) return;
          try { lines.push(JSON.parse(l)); } catch (e) { /* skip malformed line */ }
        });
        return lines;
      })
      .catch(function(e) {
        historyLinesPromise = null;
        throw e;
      });
  }
  return historyLinesPromise;
}

Chart.defaults.color = '#958fa3';
Chart.defaults.borderColor = '#1c1824';
Chart.defaults.font.family = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
Chart.defaults.font.size = 12;
Chart.defaults.elements.point.hoverRadius = 5;

/* Chart.js has no setting for the gap between a top legend and its plot, so add one to the legend's height */
Chart.register({
  id: 'legendGap',
  beforeInit: function(chart) {
    if (!chart.legend || !chart.legend.options.display || chart.legend.options.position !== 'top') return;
    var fit = chart.legend.fit;
    chart.legend.fit = function() { fit.call(this); this.height += 18; };
  }
});

function fmtDate(iso) {
  var d = new Date(iso);
  return d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ' ' +
    d.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
}
