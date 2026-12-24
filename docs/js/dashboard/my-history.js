/* my-history.js — what has happened to the torrents in My Torrents,
   from the daily medians in daily_history.json.
   The chart shares its look and legend with the trends page. */

(function () {
  var LOCAL = 'daily_history.json';
  var REMOTE = 'https://raw.githubusercontent.com/Project-ELYX/ATor/data/daily_history.json';
  var PER_PAGE = 10;
  var STRIP_DAYS = 30;
  var request = null;
  var shown = [];
  var chart = null;

  async function loadHistory() {
    var r = await fetch(LOCAL);
    if (!r.ok) r = await fetch(REMOTE);
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }

  /* index into LEVELS */
  function level(seeders) {
    return seeders === 0 ? 0 : seeders <= 2 ? 1 : seeders <= 5 ? 2 : 3;
  }

  function dayLabel(day) {
    return new Date(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  /* first against last day with a count, null when there is none. from: index of the day to start at. */
  function compare(row, medians, from) {
    var counts = (medians || []).slice(from).filter(function (n) { return n !== null; });
    if (!counts.length) return null;
    var first = counts[0], last = counts[counts.length - 1];
    return { name: row.name, medians: medians, first: first, last: last, change: level(last) - level(first) };
  }

  function badge(seeders) {
    var name = LEVELS[level(seeders)];
    return '<span class="badge badge-' + name + '">' + name + '</span>';
  }

  function itemHtml(t, days) {
    var recent = t.medians.slice(-STRIP_DAYS);
    var perDay = days.slice(-STRIP_DAYS).map(function (day, i) {
      return day + ': ' + (recent[i] === null ? 'no count' : recent[i]);
    });
    return '<li><div class="my-hist-name">' + esc(t.name) + '</div>' +
      badge(t.first) + ' \u2192 ' + badge(t.last) + ' ' + t.first + ' \u2192 ' + t.last + ' seeders' +
      '<div class="my-hist-strip" role="img" title="Seeders per day\n' + perDay.join('\n') + '">' +
      recent.map(function (n) { return n === null ? '<i></i>' : '<i class="' + LEVELS[level(n)] + '"></i>'; }).join('') +
      '</div></li>';
  }

  /* how many torrents are at each level, leaving out those without a count */
  function countLevels(seeders) {
    var point = { dead: 0, critical: 0, endangered: 0, healthy: 0 };
    seeders.forEach(function (n) { if (n !== null && n >= 0) point[LEVELS[level(n)]]++; });
    return point;
  }

  /* one point per tracked day, then the live counts */
  function levelsPerDay(rows, data) {
    return data.days.map(function (day, i) {
      return countLevels(rows.map(function (r) { return (data.seeders[r.btih] || [])[i]; }));
    }).concat(countLevels(rows.map(function (r) { return r.live_seeders; })));
  }

  /* dashed line at the start date, with the time before it dimmed. its label sits in the gap under the legend. */
  function startMarker(index, label) {
    return {
      id: 'startMarker',
      afterDatasetsDraw: function (chart) {
        var area = chart.chartArea, c = chart.ctx;
        var x = chart.scales.x.getPixelForValue(index);
        c.save();
        if (index < chart.data.labels.length - 1) {  /* not when they started today */
          c.fillStyle = '#0a081073';
          c.fillRect(area.left, area.top, x - area.left, area.bottom - area.top);
        }
        c.strokeStyle = '#a88bf7';
        c.lineWidth = 1.5;
        c.setLineDash([5, 4]);
        c.beginPath();
        c.moveTo(x, area.top);
        c.lineTo(x, area.bottom);
        c.stroke();
        c.fillStyle = '#a88bf7';
        c.font = '11px ' + Chart.defaults.font.family;
        c.textAlign = 'left';
        c.textBaseline = 'bottom';
        var width = c.measureText(label).width;
        c.fillText(label, Math.max(area.left, Math.min(x - width / 2, chart.width - width)), area.top - 3);
        c.restore();
      }
    };
  }

  function drawChart(canvas, points, days, since) {
    var start = days.findIndex(function (day) { return day >= since; });
    if (start < 0) start = days.length;  /* after the last tracked day: the live point */
    var label = since < days[0] ? 'you started before tracking began' : 'you started, ' + dayLabel(since);
    return new Chart(canvas, {
      type: 'line',
      data: {
        labels: days.map(dayLabel).concat('Now'),
        datasets: [
          traceLine('Endangered', points, 'endangered', 'endangered'),
          traceLine('Critical', points, 'critical', 'critical'),
          traceLine('Dead', points, 'dead', 'dead'),
          traceLine('Healthy', points, 'healthy', 'healthy')
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        transitions: LIFT_TRANSITION,
        plugins: {
          legend: Object.assign({}, LEVEL_LEGEND, { labels: Object.assign({}, LEVEL_LEGEND.labels, { padding: 8 }) }),  /* one row in the narrow panel */
          tooltip: { mode: 'index', intersect: false, usePointStyle: true }
        },
        scales: {
          x: { grid: { color: '#1c1824' }, ticks: { maxRotation: 0, autoSkipPadding: 24, maxTicksLimit: 10 } },
          y: { grid: { color: '#1c1824' }, beginAtZero: true, ticks: { precision: 0 } }
        },
        interaction: { mode: 'nearest', axis: 'x', intersect: false }
      },
      plugins: since ? [startMarker(start, label)] : []
    });
  }

  /* everything in the box is replaced at once, so an old chart never outlives its canvas */
  function fill(box, html) {
    if (chart) chart.destroy();
    chart = null;
    box.innerHTML = html;
  }

  /* only good news, so a figure of 0 is left out */
  function figuresHtml(improved, revived, period) {
    var figures = [
      [revived.length, 'back from dead', 'revived'],
      [improved.length, 'improved', 'healthy']
    ].filter(function (f) { return f[0]; });
    if (!figures.length) return '';
    return period + '<div class="level-figs my-figs">' + figures.map(function (f) {
      return '<span class="level ' + f[2] + '"><b>' + f[0].toLocaleString() + '</b> ' + f[1] + '</span>';
    }).join('') + '</div>';
  }

  function render(box, rows, since, data) {
    var days = data.days;
    /* one period for the figures and the list: since they started once a later day is finished, else since tracking began */
    var started = since > days[0] && since < days[days.length - 1];
    var from = started ? days.findIndex(function (day) { return day >= since; }) : 0;
    var period = '<p class="my-period' + (started ? ' since' : '') + '">' +
      (started ? 'Since you started, ' + dayLabel(since) : 'Since tracking began, ' + dayLabel(days[0])) +
      '<i class="icon icon-info th-info" role="img" title="Daily medians, while &quot;Now&quot; in the chart is the live count"></i></p>';
    var all = rows.map(function (r) { return compare(r, data.seeders[r.btih], from); }).filter(Boolean);
    var improved = all.filter(function (t) { return t.change > 0; });
    var revived = improved.filter(function (t) { return t.first === 0; });
    var items = revived.concat(
      improved.filter(function (t) { return t.first > 0; }),
      all.filter(function (t) { return t.change === 0; }),
      all.filter(function (t) { return t.change < 0; }));
    var page = 0, pages = Math.ceil(items.length / PER_PAGE);

    var points = levelsPerDay(rows, data);
    function describe(point) { return LEVELS.map(function (name) { return point[name] + ' ' + name; }).join(', '); }

    var details = box.querySelector('details');
    fill(box,
      '<div class="my-chart"><canvas id="chart-my-levels" role="img" aria-label="Your torrents by danger level per day. ' +
      dayLabel(days[0]) + ': ' + describe(points[0]) + '. Now: ' + describe(points[points.length - 1]) + '."></canvas></div>' +
      figuresHtml(improved, revived, period) +
      '<details class="my-progress"' + (details && details.open ? ' open' : '') + '><summary>See per-torrent progress</summary>' +
      '<ul class="my-hist"></ul>' +
      (pages > 1 ? '<nav class="pager" aria-label="Pages of your torrents"><span></span><span class="pager-btns">' +
        '<button type="button" class="btn">&lsaquo; Previous</button><span></span><button type="button" class="btn">Next &rsaquo;</button>' +
        '</span></nav>' : '') + '</details>');
    chart = drawChart(box.querySelector('canvas'), points, days, since);

    var spans = box.querySelectorAll('.pager span');  /* range, buttons, page number */
    var buttons = box.querySelectorAll('.pager button');
    function drawPage() {
      var start = page * PER_PAGE, end = Math.min(start + PER_PAGE, items.length);
      box.querySelector('ul').innerHTML = items.slice(start, end).map(function (t) { return itemHtml(t, days); }).join('');
      if (pages < 2) return;
      spans[0].textContent = (start + 1).toLocaleString() + '\u2013' + end.toLocaleString() + ' of ' + items.length.toLocaleString();
      spans[2].textContent = 'Page ' + (page + 1).toLocaleString() + ' of ' + pages.toLocaleString();
      buttons[0].disabled = page === 0;
      buttons[1].disabled = page === pages - 1;
    }
    buttons.forEach(function (button, i) {
      button.addEventListener('click', function () {
        page += i ? 1 : -1;
        drawPage();
        details = box.querySelector('details');
        if (details.getBoundingClientRect().top < 0) details.scrollIntoView();
      });
    });
    drawPage();
  }

  /* rows: the dashboard rows that are in My Torrents. since: the day they started seeding, YYYY-MM-DD, or empty. */
  window.showMyHistory = async function (rows, since) {
    var box = document.getElementById('my-history');
    shown = rows;
    if (!rows.length) { fill(box, ''); return; }
    try {
      request = request || loadHistory();
      var data = await request;
      if (shown === rows) render(box, rows, since, data);
    } catch (e) {
      request = null; /* the next call tries again */
      if (shown === rows) fill(box, '<p>The history is not available yet.</p>');
    }
  };
})();
