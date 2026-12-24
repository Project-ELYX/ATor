/* trends page: the start-vs-now cards. one card per danger level, plus the total and TB at risk. */

var CARD_LEVELS = ['dead', 'critical', 'endangered', 'healthy'];

function riskTb(scrape) { return scrape.dead_tb + scrape.critical_tb + scrape.endangered_tb; }

/* direction of a straight-line fit over every scrape, not just first against last: the counts
   swing a lot between scrapes. 'steady' unless the slope stands clear of that swing (t >= 2). */
function trendDirection(times, values) {
  var n = values.length;
  if (n < 5) return 'early';
  var mt = 0, mv = 0, stt = 0, stv = 0, sse = 0, i;
  for (i = 0; i < n; i++) { mt += times[i] / n; mv += values[i] / n; }
  for (i = 0; i < n; i++) { stt += Math.pow(times[i] - mt, 2); stv += (times[i] - mt) * (values[i] - mv); }
  if (stt === 0 || !Number.isFinite(stt)) return 'steady';
  var slope = stv / stt;
  for (i = 0; i < n; i++) sse += Math.pow(values[i] - mv - slope * (times[i] - mt), 2);
  var error = Math.sqrt(sse / (n - 2) / stt);
  if (!Number.isFinite(slope) || !Number.isFinite(error) || Math.abs(slope) < 2 * error || slope === 0) return 'steady';
  return slope > 0 ? 'up' : 'down';
}

/* the card shows the mark, the tooltip says it in words */
var TREND_MARKS = { up: '\u25B2<span class="word"> rising</span>', down: '\u25BC<span class="word"> falling</span>', steady: '\u2013', early: '\u2013' };
var TREND_NOTES = { up: 'Rising', down: 'Falling', steady: 'No clear trend', early: 'Too few scrapes to say' };

function fillCard(key, scrapes, valueOf) {
  var card = document.getElementById('card-' + key);
  var values = scrapes.map(valueOf);
  var first = values[0], last = values[values.length - 1];
  var show = function(v) { return isNaN(v) ? '\u2014' : Number(v.toFixed(1)).toLocaleString(); };
  card.querySelector('.was').textContent = show(first);
  card.querySelector('.now').textContent = show(last);
  card.classList.toggle('unchanged', first === last);
  var times = scrapes.map(function(s) { return new Date(s.scrape_time).getTime() / 3600000; });
  var trend = trendDirection(times, values);
  var mark = card.querySelector('.level-desc');
  mark.innerHTML = TREND_MARKS[trend];
  mark.title = TREND_NOTES[trend] + ' (line fit over ' + values.length + ' scrapes)';
}

function fillTrendCards(scrapes) {
  CARD_LEVELS.forEach(function(k) { fillCard(k, scrapes, function(s) { return s[k]; }); });
  fillCard('risk', scrapes, riskTb);
  fillCard('total', scrapes, function(s) { return s.total; });
  /* first card in the row, so its note tells you what every "start" number means */
  var note = document.querySelector('#card-total .level-desc');
  note.textContent = 'since ' + new Date(scrapes[0].scrape_time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  note.title = 'Grey number: first scrape. Coloured number: latest scrape.';
}
