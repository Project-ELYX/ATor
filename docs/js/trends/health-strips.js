/* trends page, health by source: one full-width strip per collection, split by danger level.
   Torrent count on one side, terabytes on the other, with the shared hover readout. */

function stripRow(source, index, measure) {
  var m = source[measure];
  var parts = STRIP_LEVELS.filter(function(k) { return m[k]; }).map(function(k) {
    var grow = m.total > 0 ? (m[k] / m.total) : 0;
    return '<i class="' + esc(k) + '" style="flex-grow:' + grow + '"><span>' + esc(share(m[k], m.total)) + '</span></i>';
  }).join('');
  return '<div class="strip-row" data-i="' + esc(index) + '" tabindex="0"><span class="strip-name">' + esc(source.name) + '</span><span class="strip">' + parts + '</span></div>';
}

function drawSourceStrips(sources) {
  ['torrents', 'tb'].forEach(function(measure) {
    document.getElementById('strips-' + measure).innerHTML = sources.map(function(s, i) { return stripRow(s, i, measure); }).join('');
  });
  attachReadout(document.getElementById('source-charts'), '.strip-row', sources);
}
