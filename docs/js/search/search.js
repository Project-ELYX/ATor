/* ATor search page */

var API_BASE = ''; /* set when the tunnel is live */
var SEARCH_LIMIT = 20;
var currentOffset = 0;
var currentQuery = '';
document.getElementById('q').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') doSearch();
});
document.getElementById('search-btn').addEventListener('click', doSearch);

function fmtSize(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
  return (bytes / 1073741824).toFixed(2) + ' GB';
}

function doSearch() {
  var q = document.getElementById('q').value.trim();
  if (!q) return;
  currentQuery = q;
  currentOffset = 0;
  fetchResults();
}

function loadMore() {
  currentOffset += SEARCH_LIMIT;
  fetchResults(true);
}

function fetchResults(append) {
  if (!API_BASE) {
    document.getElementById('search-status').style.display = '';
    document.getElementById('search-status').innerHTML =
      '<div style="color:var(--orange)"><span class="icon icon-cog"></span> Search API is being set up. Check back soon.</div>';
    return;
  }

  var url = API_BASE + '/api/search?q=' + encodeURIComponent(currentQuery) +
    '&limit=' + SEARCH_LIMIT + '&offset=' + currentOffset;

  document.getElementById('search-status').style.display = 'none';
  if (!append) {
    document.getElementById('results').innerHTML = '';
    document.getElementById('results').style.display = 'none';
    document.getElementById('empty').style.display = 'none';
    document.getElementById('search-stats').style.display = 'none';
  }

  var loadingEl = document.getElementById('search-loading');
  if (!loadingEl) {
    loadingEl = document.createElement('div');
    loadingEl.id = 'search-loading';
    loadingEl.className = 'search-status';
    loadingEl.innerHTML = '<div class="spinner" style="margin:0 auto 8px"></div>Searching…';
    document.getElementById('results').parentNode.insertBefore(loadingEl, document.getElementById('results'));
  }
  loadingEl.style.display = '';

  fetch(url)
    .then(function(r) {
      if (r.status === 429) throw new Error('429 limit');
      if (!r.ok) throw new Error('API returned ' + r.status);
      return r.json();
    })
    .then(function(data) {
      loadingEl.style.display = 'none';

      if (data.results.length === 0 && currentOffset === 0) {
        document.getElementById('empty').style.display = '';
        document.getElementById('search-stats').style.display = 'none';
        return;
      }

      document.getElementById('search-stats').style.display = '';
      document.getElementById('search-stats').textContent =
        'Results for "' + String(data.query ?? '') + '"';

      var container = document.getElementById('results');
      container.style.display = '';

      data.results.forEach(function(r) {
        var card = document.createElement('div');
        card.className = 'result-card';
        var meta =
            (r.author ? '<span>' + esc(r.author) + '</span>' : '') +
            (r.year ? '<span>' + esc(r.year) + '</span>' : '') +
            (r.lang ? '<span>' + esc(String(r.lang).toUpperCase()) + '</span>' : '') +
            (r.format ? '<span>' + esc(String(r.format).toUpperCase()) + '</span>' : '') +
            '<span>' + esc(fmtSize(r.size_bytes)) + '</span>' +
            (r.publisher ? '<span>' + esc(r.publisher) + '</span>' : '');
        var torrent = '';
        if (r.torrent) {
          torrent = '<div class="result-torrent">' +
            '<span class="icon icon-sm icon-download" style="vertical-align:-2px;margin-right:4px;background:var(--green)"></span>' +
            '<span style="color:var(--green)">Available</span> in torrent <code>' + esc(r.torrent) + '</code>' +
            (r.file_path ? ' &mdash; file <code>' + esc(r.file_path) + '</code>' : '') +
            '</div>';
        } else {
          torrent = '<div class="result-torrent" style="color:var(--text2)">' +
            '<span class="icon icon-sm icon-info" style="vertical-align:-2px;margin-right:4px;background:var(--text2)"></span>' +
            'Torrent mapping pending' +
            '</div>';
        }
        card.innerHTML =
          '<div class="result-title">' + esc(r.title || 'Untitled') + '</div>' +
          (r.series ? '<div class="result-series">' + esc(r.series) + '</div>' : '') +
          '<div class="result-meta">' + meta + '</div>' +
          torrent;
        container.appendChild(card);
      });

      var existingMore = document.getElementById('load-more');
      if (existingMore) existingMore.remove();

      if (data.has_more) {
        var btn = document.createElement('div');
        btn.id = 'load-more';
        btn.className = 'load-more';
        btn.innerHTML = '<button class="btn">Load more results</button>';
        btn.querySelector('button').addEventListener('click', loadMore);
        container.appendChild(btn);
      }
    })
    .catch(function() {
      loadingEl.style.display = 'none';
      document.getElementById('search-status').style.display = '';
      document.getElementById('search-status').innerHTML =
        '<div style="color:var(--orange)">Search is offline or has hit its daily limit. Try again later.</div>';
    });
}
