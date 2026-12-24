/* trends page, whole swarm over time: the two graphs at the top. also fills the status cards, from the same history. */

async function loadTrends() {
  try {
    var lines = await loadHistoryLines();

    if (lines.length < 2) {
      document.getElementById('loading').style.display = 'none';
      document.getElementById('trends-status').style.display = '';
      return;
    }

    document.getElementById('loading').style.display = 'none';
    document.getElementById('charts').style.display = '';
    document.getElementById('snapshot').style.display = '';

    var latest = lines[lines.length - 1];
    setScrapePill(latest.scrape_time);
    fillTrendCards(lines);
    document.querySelectorAll('.tl-span').forEach(function(el) {
      el.textContent = lines.length + ' scrapes, ' + fmtDate(lines[0].scrape_time) + ' to ' + fmtDate(latest.scrape_time);
    });

    var labels = lines.map(function(s) { return fmtDate(s.scrape_time); });

    new Chart(document.getElementById('chart-health'), {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          traceLine('Endangered', lines, 'endangered', 'endangered'),
          traceLine('Critical', lines, 'critical', 'critical'),
          traceLine('Dead', lines, 'dead', 'dead'),
          traceLine('Healthy', lines, 'healthy', 'healthy')
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        transitions: LIFT_TRANSITION,
        plugins: {
          legend: LEVEL_LEGEND,
          tooltip: {mode: 'index', intersect: false, usePointStyle: true}
        },
        scales: {
          x: {grid: {color: '#1c1824'}, ticks: {maxRotation: 0, autoSkipPadding: 24, maxTicksLimit: 10}},
          y: {grid: {color: '#1c1824'}, beginAtZero: true}
        },
        interaction: {mode: 'nearest', axis: 'x', intersect: false}
      }
    });

    new Chart(document.getElementById('chart-tb'), {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          traceLine('Endangered TB', lines, 'endangered_tb', 'endangered'),
          traceLine('Critical TB', lines, 'critical_tb', 'critical'),
          traceLine('Dead TB', lines, 'dead_tb', 'dead')
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        transitions: LIFT_TRANSITION,
        plugins: {
          legend: LEVEL_LEGEND,
          tooltip: {mode: 'index', intersect: false, usePointStyle: true, callbacks: {label: function(c) { return c.dataset.label + ': ' + c.parsed.y.toFixed(1) + ' TB'; }}}
        },
        scales: {
          x: {grid: {color: '#1c1824'}, ticks: {maxRotation: 0, autoSkipPadding: 24, maxTicksLimit: 10}},
          y: {grid: {color: '#1c1824'}, beginAtZero: true, ticks: {callback: function(v) { return v + ' TB'; }}}
        },
        interaction: {mode: 'nearest', axis: 'x', intersect: false}
      }
    });
  } catch(e) {
    document.getElementById('loading').style.display = 'none';
    var status = document.getElementById('trends-status');
    status.style.display = '';
    var p = status.querySelector('p');
    if (p) p.textContent = 'Could not load history data (' + (e && e.message ? e.message : 'network error') + '). Try refreshing later.';
  }
}

loadTrends();
