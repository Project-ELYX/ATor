/* my-torrents.js — upload .torrent files or paste info hashes to filter
   out what you already seed. Everything stays in localStorage. */

var mySeedSet = new Set();
var mySeedHide = false;

(function () {
  var STORAGE_KEY = 'ator-my-seeds';
  var HIDE_KEY = 'ator-my-hide';

  /* --- localStorage --- */

  function loadSeeds() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) JSON.parse(raw).forEach(function (h) { mySeedSet.add(h); });
      mySeedHide = localStorage.getItem(HIDE_KEY) === '1';
    } catch (e) { /* corrupt — start fresh */ }
  }

  function saveSeeds() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(mySeedSet)));
      localStorage.setItem(HIDE_KEY, mySeedHide ? '1' : '0');
    } catch (e) { /* storage blocked or full */ }
  }

  /* --- bencode: find the raw bytes of the "info" dict value --- */

  function findInfoSpan(buf) {
    if (!buf || buf.length < 2 || buf[0] !== 0x64) return null;
    var pos = 1;
    var MAX_DEPTH = 64;

    function readLen() {
      if (pos >= buf.length || buf[pos] < 0x30 || buf[pos] > 0x39) return -1;
      var len = 0;
      while (pos < buf.length && buf[pos] !== 0x3a) {
        var b = buf[pos];
        if (b < 0x30 || b > 0x39) return -1;
        len = len * 10 + (b - 0x30);
        if (len > buf.length - pos) return -1;
        pos++;
      }
      if (pos >= buf.length || buf[pos] !== 0x3a) return -1;
      pos++;
      if (len > buf.length - pos) return -1;
      return len;
    }

    function skip(depth) {
      if (depth > MAX_DEPTH || pos >= buf.length) return false;
      var c = buf[pos];
      if (c === 0x64) {
        pos++;
        while (pos < buf.length && buf[pos] !== 0x65) {
          var kl = readLen();
          if (kl < 0) return false;
          pos += kl;
          if (!skip(depth + 1)) return false;
        }
        if (pos >= buf.length || buf[pos] !== 0x65) return false;
        pos++;
        return true;
      }
      if (c === 0x6c) {
        pos++;
        while (pos < buf.length && buf[pos] !== 0x65) {
          if (!skip(depth + 1)) return false;
        }
        if (pos >= buf.length || buf[pos] !== 0x65) return false;
        pos++;
        return true;
      }
      if (c === 0x69) {
        pos++;
        if (pos < buf.length && buf[pos] === 0x2d) pos++;
        if (pos >= buf.length || buf[pos] < 0x30 || buf[pos] > 0x39) return false;
        while (pos < buf.length && buf[pos] >= 0x30 && buf[pos] <= 0x39) pos++;
        if (pos >= buf.length || buf[pos] !== 0x65) return false;
        pos++;
        return true;
      }
      var len = readLen();
      if (len < 0) return false;
      pos += len;
      return true;
    }

    while (pos < buf.length && buf[pos] !== 0x65) {
      var kLen = readLen();
      if (kLen < 0) return null;
      var isInfo = kLen === 4 &&
        buf[pos] === 0x69 && buf[pos + 1] === 0x6e &&
        buf[pos + 2] === 0x66 && buf[pos + 3] === 0x6f;
      pos += kLen;
      if (isInfo) {
        var s = pos;
        if (!skip(0)) return null;
        return { start: s, end: pos };
      }
      if (!skip(0)) return null;
    }
    return null;
  }

  function hexFromBytes(arr) {
    var h = '';
    for (var i = 0; i < arr.length; i++) h += arr[i].toString(16).padStart(2, '0');
    return h;
  }

  async function extractHash(arrayBuf) {
    var buf = new Uint8Array(arrayBuf);
    var span = findInfoSpan(buf);
    if (!span || !crypto || !crypto.subtle) return null;
    var digest = await crypto.subtle.digest('SHA-1', buf.subarray(span.start, span.end));
    return hexFromBytes(new Uint8Array(digest));
  }

  /* --- base32 for magnet links that use it --- */

  function base32ToHex(b32) {
    var alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    var bits = '';
    for (var i = 0; i < b32.length; i++) {
      var v = alpha.indexOf(b32[i].toUpperCase());
      if (v < 0) return null;
      bits += v.toString(2).padStart(5, '0');
    }
    var hex = '';
    for (var i = 0; i + 3 < bits.length; i += 4) hex += parseInt(bits.substr(i, 4), 2).toString(16);
    return hex.length === 40 ? hex : null;
  }

  function normalizeHash(s) {
    s = s.trim();
    var m = s.match(/xt=urn:btih:([0-9a-fA-F]{40}|[A-Za-z2-7]{32})/);
    if (m) return m[1].length === 32 ? base32ToHex(m[1]) : m[1].toLowerCase();
    if (/^[0-9a-f]{40}$/i.test(s)) return s.toLowerCase();
    if (/^[A-Za-z2-7]{32}$/.test(s)) return base32ToHex(s);
    return null;
  }

  /* --- process inputs --- */

  async function addFiles(files) {
    var added = 0;
    for (var i = 0; i < files.length; i++) {
      try {
        var buf = await files[i].arrayBuffer();
        var hash = await extractHash(buf);
        if (hash && !mySeedSet.has(hash)) { mySeedSet.add(hash); added++; }
      } catch (e) { /* skip unreadable files */ }
    }
    if (added) { saveSeeds(); updateMyTorrents(); refilterIfReady(); }
    return added;
  }

  function addPasted(text) {
    var lines = text.split(/[\n,]+/);
    var added = 0;
    lines.forEach(function (line) {
      var h = normalizeHash(line);
      if (h && !mySeedSet.has(h)) { mySeedSet.add(h); added++; }
    });
    if (added) { saveSeeds(); updateMyTorrents(); refilterIfReady(); }
    return added;
  }

  function clearAll() {
    mySeedSet.clear();
    mySeedHide = false;
    saveSeeds();
    updateMyTorrents();
    refilterIfReady();
  }

  /* --- UI --- */

  window.updateMyTorrents = function () {
    var count = document.getElementById('my-torrents-count');
    var actions = document.getElementById('my-actions');
    var hideBox = document.getElementById('my-hide');
    if (!count) return;
    if (mySeedSet.size === 0) {
      count.textContent = '';
      if (actions) actions.style.display = 'none';
      return;
    }
    var rows = typeof allRows !== 'undefined' ? allRows : [];
    var matched = 0, matchedGB = 0;
    rows.forEach(function (r) {
      if (mySeedSet.has(r.btih)) { matched++; matchedGB += r.data_size_gb || 0; }
    });
    var sizeStr = matchedGB >= 1024
      ? (matchedGB / 1024).toFixed(1) + ' TB'
      : matchedGB.toFixed(1) + ' GB';
    count.textContent = rows.length
      ? matched + ' of ' + rows.length + ' matched (' + sizeStr + ')'
      : mySeedSet.size + ' hashes loaded';
    if (actions) actions.style.display = '';
    if (hideBox) hideBox.checked = mySeedHide;
  };

  function refilterIfReady() {
    if (typeof refilter === 'function') refilter();
  }

  /* --- wire up DOM --- */

  function setup() {
    var uploadBtn = document.getElementById('my-upload-btn');
    var fileInput = document.getElementById('my-files');
    var dropZone = document.getElementById('my-drop');
    var pasteBtn = document.getElementById('my-paste-btn');
    var pasteArea = document.getElementById('my-paste');
    var hideBox = document.getElementById('my-hide');
    var clearBtn = document.getElementById('my-clear-btn');
    if (!uploadBtn) return;

    uploadBtn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      if (this.files.length) addFiles(this.files);
      this.value = '';
    });

    dropZone.addEventListener('dragover', function (e) {
      e.preventDefault(); dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', function () {
      dropZone.classList.remove('dragover');
    });
    dropZone.addEventListener('drop', function (e) {
      e.preventDefault(); dropZone.classList.remove('dragover');
      var torrentFiles = [];
      for (var i = 0; i < e.dataTransfer.files.length; i++) {
        if (e.dataTransfer.files[i].name.endsWith('.torrent')) torrentFiles.push(e.dataTransfer.files[i]);
      }
      if (torrentFiles.length) addFiles(torrentFiles);
    });

    pasteBtn.addEventListener('click', function () {
      if (pasteArea.value.trim()) { addPasted(pasteArea.value); pasteArea.value = ''; }
    });

    hideBox.addEventListener('change', function () {
      mySeedHide = this.checked;
      saveSeeds();
      refilterIfReady();
    });

    clearBtn.addEventListener('click', clearAll);
  }

  loadSeeds();
  setup();
  updateMyTorrents();
})();
