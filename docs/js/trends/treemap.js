/* trends page, where the terabytes are: a treemap. box size is terabytes, brightness is the share in danger. */

/* each step is clearly brighter than the last, so the order survives any kind of colour vision */
function dangerStep(source) {
  var pct = 100 * ((source.tb.dead || 0) + (source.tb.critical || 0)) / source.tb.total;
  return pct < 25 ? 1 : pct < 50 ? 2 : pct < 75 ? 3 : 4;
}

/* squarified treemap: fills the short side row by row */
function layoutBoxes(items, width, height) {
  if (!items || !items.length || width <= 0 || height <= 0) return [];
  var total = items.reduce(function(sum, it) { return sum + it.tb; }, 0);
  if (total <= 0) return [];
  var queue = items.map(function(it) { return { i: it.i, area: it.tb * width * height / total }; });
  var x = 0, y = 0, w = width, h = height, boxes = [];
  var areaOf = function(row) { return row.reduce(function(sum, b) { return sum + b.area; }, 0); };
  var worst = function(row, side) {
    var t = areaOf(row);
    return Math.max.apply(null, row.map(function(b) { return Math.max(side * side * b.area / (t * t), t * t / (side * side * b.area)); }));
  };
  while (queue.length) {
    var side = Math.min(w, h);
    if (side <= 0) break;
    var row = [queue.shift()];
    while (queue.length && worst(row.concat(queue[0]), side) <= worst(row, side)) row.push(queue.shift());
    var thick = areaOf(row) / side, offset = 0, across = w >= h;
    if (thick <= 0) break;
    row.forEach(function(b) {
      var len = b.area / thick;
      boxes.push(across ? { i: b.i, x: x, y: y + offset, w: thick, h: len } : { i: b.i, x: x + offset, y: y, w: len, h: thick });
      offset += len;
    });
    if (across) { x += thick; w -= thick; } else { y += thick; h -= thick; }
  }
  return boxes;
}

function drawSourceMap(sources) {
  var map = document.getElementById('source-map');
  var items = sources.map(function(s, i) { return { i: i, tb: s.tb.total }; })
    .filter(function(it) { return it.tb > 0; })
    .sort(function(a, b) { return b.tb - a.tb; });

  function draw() {
    if (!map.clientWidth) return;
    map.innerHTML = layoutBoxes(items, map.clientWidth, map.clientHeight).map(function(b) {
      var s = sources[b.i];
      var tb = (s.tb.total >= 10 ? Math.round(s.tb.total) : s.tb.total.toFixed(1)) + ' TB';
      var danger = share((s.tb.dead || 0) + (s.tb.critical || 0), s.tb.total) + ' in danger';
      return '<div class="map-box step-' + dangerStep(s) + '" data-i="' + esc(b.i) + '" tabindex="0" aria-label="' + esc(s.name) + ', ' + esc(tb) + ', ' + esc(danger) +
        '" style="left:' + b.x + 'px;top:' + b.y + 'px;width:' + b.w + 'px;height:' + b.h + 'px"><div><b>' + esc(s.name) + '</b><span>' + esc(tb) + '</span><span>' + esc(danger) + '</span></div></div>';
    }).join('');
    /* a label that does not fit gets smaller type first, then loses lines from the bottom */
    map.querySelectorAll('.map-box > div').forEach(function(label) {
      var box = label.parentNode;
      var spills = function() { return label.offsetHeight > box.clientHeight || label.scrollWidth > box.clientWidth; };
      if (spills()) label.className = 'tight';
      while (label.lastChild && spills()) label.lastChild.remove();
    });
  }
  new ResizeObserver(draw).observe(map);
  attachReadout(map, '.map-box', sources);
}
