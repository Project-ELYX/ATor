"""Tracker lists, magnet links and read-only UDP and HTTP scrape clients."""

import asyncio
import http.client
import random
import struct
import time
from urllib.parse import parse_qs, quote, urlencode, urlsplit

# Keep the existing four as the full-catalog baseline.
TRACKERS = (
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.tracker.cl:1337/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://open.stealth.si:80/announce",
)
COMMUNITY_TRACKERS = (
    "udp://tracker-udp.gbitt.info:80/announce",
    "udp://tracker.evergarden.uk:1914/announce",
    "udp://tracker.ducks.party:1984/announce",
    "udp://open.ftorrent.com:443/announce",
)
# Recheck zero or missing counts only. Each endpoint contributed a distinct
# repeat observation in the December 2026 comparison with the four main trackers.
# Add a fallback to a magnet only when it reported a seeder for that hash.
FALLBACK_TRACKERS = (
    "udp://udp.augrains.com:6969/announce",
    "udp://kolankoalastree.newtrackon.co.nz:1337/announce",
    "udp://tracker.qu.ax:6969/announce",
    "udp://seedpeer.net:6969/announce",
    "udp://tracker2.dler.org:80/announce",
    "udp://tracker.dhitechnical.com:6969/announce",
    "udp://tracker.theoks.net:6969/announce",
    "udp://tracker.skynetcloud.site:6969/announce",
    "udp://tracker.peerfect.org:6969/announce",
    "udp://leet-tracker.moe:1337/announce",
    "udp://tracker.wildkat.net:6969/announce",
    "udp://tracker.willy.pro:6969/announce",
    "udp://208.83.20.20:6969/announce",
    "https://tracker.7471.top/announce",
    "https://1337.abcvg.info/announce",
    "https://tracker.yume-hatsuyuki.moe/announce",
    "https://tracker.foreverpirates.co/announce",
    "https://tracker.vectahosting.eu/announce",
    "https://tracker.zhuqiy.com/announce",
    "http://tracker.renfei.net:8080/announce",
)
MAGNET_TRACKERS = TRACKERS + COMMUNITY_TRACKERS
MAX_TRACKERS = 10
TIMEOUT = 5


def enrich_magnet(magnet, trackers=MAGNET_TRACKERS):
    """
    Append missing tracker URLs without changing other magnet parameters.

    Accepts a magnet URI and an iterable of announce URLs.
    Returns the URI with up to MAX_TRACKERS distinct tracker addresses.
    """
    if not magnet or not trackers:
        return magnet
    existing = set(parse_qs(urlsplit(magnet).query).get("tr", []))
    for url in trackers:
        if len(existing) >= MAX_TRACKERS:
            break
        if url not in existing:
            magnet += "&tr=" + quote(url, safe="")
            existing.add(url)
    return magnet


class UDPTracker(asyncio.DatagramProtocol):
    """BEP 15. Share one connected socket and connection ID per tracker."""

    def __init__(self):
        """
        Initialize the UDP transaction table and connection state.

        Takes no arguments beyond the new instance.
        Returns None.
        """
        self.pending = {}
        self.connect_lock = asyncio.Lock()
        self.expires = 0

    def connection_made(self, transport):
        """
        Remember the socket opened by the event loop.

        Receives the connected UDP transport from asyncio.
        Returns None and stores the transport on this client.
        """
        self.transport = transport

    def _fail_pending(self, exc):
        """Fail all in-flight futures immediately when the transport errors or closes."""
        for _, future in list(self.pending.values()):
            if not future.done():
                future.set_exception(exc)

    def error_received(self, exc):
        """Propagate socket/ICMP errors to pending UDP requests without waiting for timeout."""
        self._fail_pending(exc)

    def connection_lost(self, exc):
        """Fail any remaining pending requests if the UDP socket closes unexpectedly."""
        self._fail_pending(exc or OSError("UDP socket closed"))

    def datagram_received(self, data, addr):
        """
        Route a reply to its pending transaction by ID and action.

        Receives the datagram bytes and sender address from asyncio.
        Returns None and resolves the matching future, if any.
        """
        if len(data) < 8:
            return
        action, tid = struct.unpack_from(">II", data)
        if tid not in self.pending:
            return
        expected, future = self.pending[tid]
        if not future.done():
            if action == 3:
                self.expires = 0
                msg = data[8:].decode("utf-8", errors="replace").rstrip("\x00").strip()[:120]
                detail = f": {msg}" if msg else ""
                future.set_exception(OSError(f"tracker rejected the request{detail}"))
            elif action == expected:
                future.set_result(data[8:])

    async def request(self, connection_id, action, body=b""):
        """
        Send a BEP 15 request and wait for the matching reply.

        Accepts a connection ID, an action code and an optional binary payload.
        Returns the response bytes without the action and transaction ID.
        """
        tid = random.getrandbits(32)
        while tid in self.pending:
            tid = random.getrandbits(32)
        future = asyncio.get_running_loop().create_future()
        self.pending[tid] = action, future
        try:
            self.transport.sendto(struct.pack(">QII", connection_id, action, tid) + body)
            return await asyncio.wait_for(future, TIMEOUT)
        finally:
            del self.pending[tid]

    async def scrape(self, hashes):
        """
        Refresh the connection ID when needed and request swarm counters.

        Accepts an ordered batch of hexadecimal info hashes.
        Returns counters keyed by hash for the prefix covered by the reply.
        """
        async with self.connect_lock:
            if time.monotonic() >= self.expires:
                reply = await self.request(0x41727101980, 0)
                if len(reply) < 8:
                    raise ValueError("short connect response")
                self.connection_id = struct.unpack_from(">Q", reply)[0]
                self.expires = time.monotonic() + 55
        data = await self.request(self.connection_id, 2, b"".join(map(bytes.fromhex, hashes)))
        if len(data) % 12 or len(data) > 12 * len(hashes):
            raise ValueError("malformed scrape response")
        return {
            h: {"seeders": s, "leechers": l, "completed": c}
            for h, (s, c, l) in zip(hashes, struct.iter_unpack(">III", data))
        }


def decode_scrape(data):
    """
    Decode a bencoded HTTP scrape response without converting binary keys.

    Accepts the response body as bytes.
    Returns the files dictionary or raises ValueError for a malformed reply.
    """
    pos = 0

    def read(depth):
        """
        Decode one bencoded value and advance the shared cursor.

        Accepts the current nesting depth in the response body.
        Returns bytes, an integer, a list or a dictionary.
        """
        nonlocal pos
        if depth > 10 or pos >= len(data):
            raise ValueError("invalid bencode")
        tag = data[pos:pos + 1]
        if tag in (b"d", b"l"):
            pos += 1
            result = {} if tag == b"d" else []
            while data[pos:pos + 1] != b"e":
                item = read(depth + 1)
                if tag == b"d":
                    if not isinstance(item, bytes) or item in result:
                        raise ValueError("invalid dictionary key")
                    result[item] = read(depth + 1)
                else:
                    result.append(item)
            pos += 1
            return result
        if tag == b"i":
            end = data.index(b"e", pos + 1)
            value = int(data[pos + 1:end])
            pos = end + 1
            return value
        if not tag.isdigit():
            raise ValueError("invalid string")
        start = data.index(b":", pos) + 1
        length = int(data[pos:start - 1])
        pos = start + length
        if length < 0 or pos > len(data):
            raise ValueError("truncated string")
        return data[start:pos]

    obj = read(0)
    if (data[pos:].strip() or not isinstance(obj, dict)
            or b"failure reason" in obj or b"failure_reason" in obj
            or not isinstance(obj.get(b"files"), dict)):
        raise ValueError("invalid HTTP scrape")
    return obj[b"files"]


class RateLimited(OSError):
    """The HTTP tracker has asked us to stop sending requests."""


def scrape_path(url):
    """Derive the BEP 48 scrape path from an announce URL."""
    path = urlsplit(url).path or "/announce"
    head, sep, tail = path.rpartition("/")
    if not tail.startswith("announce"):
        raise ValueError(f"cannot derive BEP 48 scrape path from {url}")
    return f"{head}{sep}scrape{tail[len('announce'):]}"


class HTTPTracker:
    """BEP 48 HTTP(S) scrape client that reuses one connection across batches."""

    def __init__(self, url):
        self.url = url
        self.parsed = urlsplit(url)
        self.path = scrape_path(url)
        self.connection = None

    def _connect(self):
        cls = http.client.HTTPSConnection if self.parsed.scheme == "https" else http.client.HTTPConnection
        return cls(self.parsed.hostname, self.parsed.port, timeout=TIMEOUT)

    def close(self):
        if self.connection is not None:
            try:
                self.connection.close()
            except OSError:
                pass
            self.connection = None

    def scrape(self, hashes):
        """Read BEP 48 counters for one batch without following redirects."""
        query = urlencode(
            [("info_hash", bytes.fromhex(h)) for h in hashes],
            quote_via=lambda v, safe="", *a, **kw: quote(v, safe=b""),
        )
        prefix = f"{self.parsed.query}&" if self.parsed.query else ""
        target = f"{self.path}?{prefix}{query}"

        for attempt in range(2):
            if self.connection is None:
                self.connection = self._connect()
            try:
                self.connection.request("GET", target, headers={"Connection": "keep-alive"})
                response = self.connection.getresponse()
                if response.status == 429:
                    self.close()
                    raise RateLimited("HTTP 429, stopping this tracker for the current run")
                if response.status != 200:
                    response.read()
                    if response.will_close:
                        self.close()
                    raise OSError(f"HTTP {response.status}")
                data = response.read(65537)
                if response.will_close:
                    self.close()
                if len(data) > 65536:
                    raise ValueError("oversized scrape response")
                break
            except (http.client.RemoteDisconnected, http.client.BadStatusLine, ConnectionResetError, BrokenPipeError):
                self.close()
                if attempt == 1:
                    raise

        files = decode_scrape(data)
        results = {}
        for h in hashes:
            entry = files.get(bytes.fromhex(h))
            if not isinstance(entry, dict):
                continue
            counts = [entry.get(key) for key in (b"complete", b"incomplete", b"downloaded")]
            if all(isinstance(n, int) and 0 <= n <= 0xFFFFFFFF for n in counts):
                results[h] = dict(zip(("seeders", "leechers", "completed"), counts))
        return results


def http_scrape(url, hashes):
    """
    Read BEP 48 counters without following redirects.

    Accepts an HTTP(S) announce URL and a batch of hexadecimal info hashes.
    Returns valid counters keyed by hash. Raises RateLimited on HTTP 429.
    """
    client = HTTPTracker(url)
    try:
        return client.scrape(hashes)
    finally:
        client.close()
