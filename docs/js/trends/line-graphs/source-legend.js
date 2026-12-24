/* trends page, source trends over time: the one legend for both charts.
   point at a name to lift its line in both, click it to hide or show the line in both. */

var LEGEND_MARKS = {
  circle: '<circle cx="15" cy="8" r="4.5"/>',
  rect: '<rect x="10.5" y="3.5" width="9" height="9"/>',
  triangle: '<path d="M15 2.5 L20 12 H10 Z"/>',
  rectRot: '<path d="M15 2 L21 8 L15 14 L9 8 Z"/>'
};

function legendIcon(ds) {
  var dash = ds.borderDash.length ? ' stroke-dasharray="4 3"' : '';
  var color = esc(ds.lineColor);
  var mark = LEGEND_MARKS[ds.pointStyle] || LEGEND_MARKS.circle;
  return '<svg width="30" height="16" viewBox="0 0 30 16" aria-hidden="true" stroke="' + color + '" stroke-width="2" fill="' + (ds.hollow ? '#0e0c14' : color) + '">' +
    '<path d="M0 8 H30"' + dash + '/>' + mark + '</svg>';
}

function drawSourceLegend() {
  var chart = document.getElementById(SOURCE_CANVASES[0])._chartInstance;
  if (!chart) return;
  document.getElementById('source-legend').innerHTML = chart.data.datasets.map(function(ds, i) {
    return '<button type="button" data-i="' + esc(i) + '" aria-pressed="' + chart.isDatasetVisible(i) + '">' + legendIcon(ds) + esc(ds.label) + '</button>';
  }).join('');
}

(function() {
  var legend = document.getElementById('source-legend');
  var lifted = null;

  function lift(button) {
    var index = button && button.getAttribute('aria-pressed') === 'true' ? +button.dataset.i : null;
    if (index === lifted) return;
    lifted = index;
    liftSource(index);
  }
  legend.addEventListener('pointerover', function(e) { if (e.pointerType === 'mouse') lift(e.target.closest('button')); });
  legend.addEventListener('pointerleave', function() { lift(null); });
  legend.addEventListener('focusin', function(e) { if (e.target.matches(':focus-visible')) lift(e.target); });
  legend.addEventListener('focusout', function() { lift(null); });
  legend.addEventListener('click', function(e) {
    var button = e.target.closest('button');
    if (!button) return;
    var show = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', show);
    lift(null);
    SOURCE_CANVASES.forEach(function(id) {
      document.getElementById(id)._chartInstance[show ? 'show' : 'hide'](+button.dataset.i);  /* these two glide */
    });
    if (show && e.pointerType === 'mouse') lift(button);
  });
})();
