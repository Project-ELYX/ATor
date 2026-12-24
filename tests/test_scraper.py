import asyncio
import http.client
import io
import json
import os
import struct
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import generate_json
import scrape_swarm
import trackers


def bencode_dict(d):
    out = bytearray(b"d")
    for k, v in sorted(d.items()):
        out.extend(f"{len(k)}:".encode("ascii") + k)
        if isinstance(v, dict):
            out.extend(bencode_dict(v))
        elif isinstance(v, int):
            out.extend(f"i{v}e".encode("ascii"))
        else:
            out.extend(f"{len(v)}:".encode("ascii") + v)
    out.extend(b"e")
    return bytes(out)


class FakeHTTPResponse:
    def __init__(self, status, body, will_close=False):
        self.status = status
        self._body = body
        self.will_close = will_close

    def read(self, n=-1):
        return self._body if n < 0 else self._body[:n]


class ScraperTests(unittest.TestCase):
    def test_udp_short_prefix_continuation_collects_all_hashes(self):
        hashes = [f"{i:040x}" for i in range(70)]
        calls = []

        async def fake_fetch(batch):
            calls.append(len(batch))
            return {h: {"seeders": 1, "leechers": 0, "completed": 0} for h in batch[:20]}

        results = {}
        asyncio.run(scrape_swarm.scrape_batches(hashes, 70, fake_fetch, results, udp=True))
        self.assertEqual(len(results), 70)
        self.assertEqual(calls, [70, 50, 30, 10])

    def test_udp_empty_reply_terminates_after_retries(self):
        hashes = [f"{i:040x}" for i in range(10)]
        calls = 0

        async def fake_fetch(batch):
            nonlocal calls
            calls += 1
            return {}

        results = {}
        asyncio.run(scrape_swarm.scrape_batches(hashes, 10, fake_fetch, results, udp=True))
        self.assertEqual(results, {})
        self.assertEqual(calls, 2)

    def test_udp_tracker_error_received_and_action3_message(self):
        async def run():
            loop = asyncio.get_running_loop()
            client = trackers.UDPTracker()
            fut1 = loop.create_future()
            client.pending[100] = (2, fut1)
            client.datagram_received(struct.pack(">II", 3, 100) + b"rate limited\x00", ("127.0.0.1", 80))
            with self.assertRaises(OSError) as ctx1:
                await fut1
            self.assertIn("rate limited", str(ctx1.exception))
            self.assertEqual(client.expires, 0)

            fut2 = loop.create_future()
            client.pending[101] = (2, fut2)
            client.error_received(ConnectionRefusedError("icmp unreachable"))
            with self.assertRaises(ConnectionRefusedError):
                await fut2

            fut3 = loop.create_future()
            client.pending[102] = (2, fut3)
            client.connection_lost(None)
            with self.assertRaises(OSError):
                await fut3

        asyncio.run(run())

    def test_scrape_path_bep48(self):
        self.assertEqual(trackers.scrape_path("https://example.com/announce"), "/scrape")
        self.assertEqual(trackers.scrape_path("https://example.com/sub/announce"), "/sub/scrape")
        self.assertEqual(trackers.scrape_path("https://example.com/announce.php"), "/scrape.php")
        with self.assertRaises(ValueError):
            trackers.scrape_path("https://example.com/not-a-tracker")

    def test_http_scrape_escapes_slash_and_special_bytes(self):
        h = "2f00252b" + "ab" * 16
        raw = bytes.fromhex(h)
        payload = bencode_dict({b"files": {raw: {b"complete": 4, b"incomplete": 2, b"downloaded": 9}}})
        seen_targets = []

        class FakeConn:
            def __init__(self, host, port, timeout=None):
                pass

            def request(self, method, target, headers=None):
                seen_targets.append((method, target))

            def getresponse(self):
                return FakeHTTPResponse(200, payload)

            def close(self):
                pass

        with mock.patch("http.client.HTTPSConnection", FakeConn):
            res = trackers.http_scrape("https://tracker.example/sub/announce", [h])

        self.assertEqual(res, {h: {"seeders": 4, "leechers": 2, "completed": 9}})
        self.assertEqual(seen_targets[0][0], "GET")
        self.assertTrue(seen_targets[0][1].startswith("/sub/scrape?info_hash=%2F%00%25%2B"))

    def test_http_tracker_reuses_connection_and_reconnects_on_disconnect(self):
        h1 = "11" * 20
        h2 = "22" * 20
        body1 = bencode_dict({b"files": {bytes.fromhex(h1): {b"complete": 1, b"incomplete": 0, b"downloaded": 0}}})
        body2 = bencode_dict({b"files": {bytes.fromhex(h2): {b"complete": 2, b"incomplete": 0, b"downloaded": 0}}})
        conns = []

        class FakeConn:
            def __init__(self, host, port, timeout=None):
                self.idx = len(conns)
                self.reqs = 0
                conns.append(self)

            def request(self, method, target, headers=None):
                self.reqs += 1

            def getresponse(self):
                if self.idx == 0 and self.reqs == 1:
                    return FakeHTTPResponse(200, body1)
                if self.idx == 0 and self.reqs == 2:
                    raise http.client.RemoteDisconnected("stale keep-alive")
                return FakeHTTPResponse(200, body2)

            def close(self):
                pass

        with mock.patch("http.client.HTTPSConnection", FakeConn):
            client = trackers.HTTPTracker("https://tracker.example/announce")
            try:
                self.assertEqual(client.scrape([h1])[h1]["seeders"], 1)
                self.assertEqual(client.scrape([h2])[h2]["seeders"], 2)
            finally:
                client.close()
        self.assertEqual(len(conns), 2)

    def test_http_scrape_429_raises_rate_limited(self):
        class FakeConn:
            def __init__(self, host, port, timeout=None):
                pass

            def request(self, method, target, headers=None):
                pass

            def getresponse(self):
                return FakeHTTPResponse(429, b"")

            def close(self):
                pass

        with mock.patch("http.client.HTTPSConnection", FakeConn):
            with self.assertRaises(trackers.RateLimited):
                trackers.http_scrape("https://tracker.example/announce", ["aa" * 20])

    def test_build_rows_sorts_deterministically_by_btih(self):
        torrents = [
            {"btih": "f" * 40, "display_name": "z", "seeders": 1},
            {"btih": "a" * 40, "display_name": "a", "seeders": 5},
        ]
        results = {"f" * 40: {"seeders": 0, "leechers": 0, "completed": 0}}
        rows = scrape_swarm.build_rows(torrents, results, {})
        self.assertEqual([r["btih"] for r in rows], ["a" * 40, "f" * 40])

    def test_atomic_write_json_preserves_target_on_error(self):
        with tempfile.TemporaryDirectory() as td:
            target = Path(td) / "out.json"
            target.write_text('{"ok": true}', encoding="utf-8")

            with self.assertRaises(TypeError):
                generate_json.atomic_write_json(target, {"bad": object()})

            self.assertEqual(target.read_text(encoding="utf-8"), '{"ok": true}')
            self.assertEqual(list(Path(td).iterdir()), [target])

    def test_update_history_handles_corrupt_file_and_bad_snapshots(self):
        with tempfile.TemporaryDirectory() as td:
            hist = Path(td) / "torrent_history.json"
            hist.write_text("{corrupt json", encoding="utf-8")
            rows = [{"btih": "a" * 40, "live_seeders": 3}]

            stderr = io.StringIO()
            with mock.patch("sys.stderr", stderr):
                generate_json.update_history(rows, hist)
            self.assertIn("Warning:", stderr.getvalue())
            self.assertEqual(rows[0]["trend"], "new")

            now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            hist.write_text(
                json.dumps({
                    "snapshots": [
                        "bad-entry",
                        {"time": "not-an-iso", "data": {}},
                        {"time": now_iso, "data": {"a" * 40: 1}},
                    ]
                }),
                encoding="utf-8",
            )
            generate_json.update_history(rows, hist)
            self.assertEqual(rows[0]["trend"], "recovering")


if __name__ == "__main__":
    unittest.main()
