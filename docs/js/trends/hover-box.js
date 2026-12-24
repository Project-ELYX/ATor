/* trends page: the hover box with one collection's torrents and terabytes, shared by the strips and the treemap. */

var STRIP_LEVELS = ['dead', 'critical', 'endangered', 'healthy'];

function share(part, whole) {
  var pct = whole ? 100 * (part || 0) / whole : 0;
  if (pct > 0 && pct < 1) return '<1%';
  if (pct > 99 && pct < 100 - 1e-9) return '>99%';
  return Math.round(pct) + '%';
}

function readoutHtml(source) {
  var tb = function(v) { v = v || 0; return v > 0 && v < 0.1 ? '<0.1' : v.toFixed(1); };
  var line = function(label, cls, key) {
    return '<tr class="' + esc(cls) + '"><th>' + esc(label) + '</th><td>' + esc((source.torrents[key] || 0).toLocaleString()) + '</td><td>' + esc(share(source.torrents[key], source.torrents.total)) +
      '</td><td>' + esc(tb(source.tb[key])) + ' TB</td><td>' + esc(share(source.tb[key], source.tb.total)) + '</td></tr>';
  };
  return '<strong>' + esc(source.name) + '</strong><table><tr><th></th><th class="group" colspan="2">Torrents</th><th class="group" colspan="2">Terabytes</th></tr>' +
    STRIP_LEVELS.map(function(k) { return line(k.charAt(0).toUpperCase() + k.slice(1), k, k); }).join('') + line('Total', 'sum', 'total') + '</table>';
}

/* every item in root matching selector carries data-i, its index in sources. hover, tap or keyboard focus shows the box. */
function attachReadout(root, selector, sources) {
  var readout = document.getElementById('strip-readout');
  var current = null;

  function hide() {
    if (current === null) return;
    current = null;
    readout.hidden = true;
    root.querySelectorAll('.lit').forEach(function(el) { el.classList.remove('lit'); });
  }
  function show(item, x, y) {
    if (current !== item.dataset.i) {
      hide();
      current = item.dataset.i;
      root.querySelectorAll(selector + '[data-i="' + current + '"]').forEach(function(el) { el.classList.add('lit'); });
      readout.innerHTML = readoutHtml(sources[current]);
      readout.hidden = false;
    }
    var left = Math.min(x + 16, window.innerWidth - readout.offsetWidth - 8);
    var top = y + 18 + readout.offsetHeight > window.innerHeight ? y - readout.offsetHeight - 12 : y + 18;
    readout.style.left = Math.max(8, left) + 'px';
    readout.style.top = Math.max(8, top) + 'px';
  }
  function follow(e) {
    var item = e.target.closest(selector);
    if (item && root.contains(item)) show(item, e.clientX, e.clientY); else hide();
  }
  root.addEventListener('pointermove', follow);
  document.addEventListener('pointerdown', follow);
  root.addEventListener('pointerleave', function(e) { if (e.pointerType === 'mouse') hide(); });
  root.addEventListener('focusin', function(e) {
    var item = e.target.closest(selector);
    if (!item || !item.matches(':focus-visible')) return;
    var box = item.getBoundingClientRect();
    show(item, box.left + box.width / 3, Math.min(box.bottom, box.top + 60) - 10);
  });
  root.addEventListener('focusout', hide);
  window.addEventListener('scroll', hide, { passive: true });
}
