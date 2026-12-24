#!/usr/bin/env python3
"""Scrape live swarm counters and write swarm_triage.csv at the repository root."""

import asyncio
import csv
import http.client
import json
import os
import socket
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

if __package__:
    from . import trackers
else:
    import trackers

ROOT = Path(__file__).resolve().parents[1]
PER_TRACKER_TIMEOUT = 180
BATCH_SIZE = 70
RECHECK_SIZE = 35
HTTP_BATCH_SIZE = 24
UDP_INTERVAL = 0.2
HTTP_INTERVAL = 0.5
MAX_FAILURES = 4


async def scrape_batches(hashes, size, fetch, results, *, udp):
    """
    Pace batches and retry failed requests or short UDP replies once.

    Takes hashes, batch size, an async fetch function, a result map and a UDP flag.
    Returns None and updates the result map with measured counters.
    """
    batches = iter(hashes[i:i + size] for i in range(0, len(hashes), size))
    interval = UDP_INTERVAL if udp else HTTP_INTERVAL
    failures = 0
    next_send = 0
    pace = asyncio.Lock()

    async def worker():
        """
        Process the next available batches at this endpoint's request rate.

        Reads the shared batch iterator and uses the enclosing fetch function.
        Returns None and merges successful replies into the shared results.
        """
        nonlocal next_send, failures
        for batch in batches:
            retries = 0
            while batch and retries < 2:
                if failures >= MAX_FAILURES:
                    return
                async with pace:
                    await asyncio.sleep(max(0, next_send - time.monotonic()))
                    next_send = time.monotonic() + interval
                try:
                    reply = await fetch(batch)
                    if udp and not reply:
                        raise ValueError("empty UDP response")
                except trackers.RateLimited:
                    raise
                except (OSError, asyncio.TimeoutError, ValueError, http.client.HTTPException):
                    failures += 1
                    retries += 1
                    continue
                results.update(reply)
                failures = 0
                retries = 0
                # UDP responses cover a prefix. HTTP maps can omit unknown hashes.
                if not udp or len(reply) >= len(batch):
                    break
                batch = batch[len(reply):]

    if udp:
        await asyncio.gather(worker(), worker())
    else:
        # Keep a single HTTP request in flight so a 429 stops the next batch.
        await worker()


async def query_tracker(url, hashes, batch_size, results):
    """
    Open one UDP transport or run blocking HTTP requests off the event loop.

    Takes an announce URL, hashes, UDP batch size and an output dictionary.
    Returns None and writes received counters into the dictionary.
    """
    parsed = urlsplit(url)
    if parsed.scheme == "udp":
        transport, client = await asyncio.get_running_loop().create_datagram_endpoint(
            trackers.UDPTracker, remote_addr=(parsed.hostname, parsed.port), family=socket.AF_INET
        )
        try:
            await scrape_batches(hashes, batch_size, client.scrape, results, udp=True)
        finally:
            transport.close()
    else:
        client = trackers.HTTPTracker(url)

        async def fetch(batch):
            """
            Run an HTTP scrape in a worker thread.

            Takes one batch of hashes for the current tracker URL.
            Returns the counters reported for that batch.
            """
            return await asyncio.to_thread(client.scrape, batch)

        try:
            await scrape_batches(hashes, HTTP_BATCH_SIZE, fetch, results, udp=False)
        finally:
            client.close()


async def scrape_tracker(url, hashes, batch_size):
    """
    Collect counters from one endpoint until its time limit expires.

    Takes the tracker URL, requested hashes and maximum UDP batch size.
    Returns the counters received so far, including any explicit zeros.
    """
    started = time.monotonic()
    results = {}
    try:
        await asyncio.wait_for(
            query_tracker(url, hashes, batch_size, results), timeout=PER_TRACKER_TIMEOUT
        )
    except asyncio.TimeoutError:
        print(f"{url}: time limit reached, keeping partial results")
    except OSError as exc:
        print(f"{url}: {exc}")
    seeded = sum(row["seeders"] > 0 for row in results.values())
    print(
        f"{url}: {len(results)}/{len(hashes)} counters, "
        f"{seeded} hashes with seeders in {time.monotonic() - started:.1f}s"
    )
    return results


async def collect(hashes):
    """
    Check all hashes, then recheck only missing and zero-seeder observations.

    Accepts an iterable of hexadecimal info hashes and removes duplicates.
    Returns merged counters and positive fallback URLs, both keyed by hash.
    """
    hashes = list(dict.fromkeys(hashes))
    if not hashes:
        return {}, {}
    baseline = await asyncio.gather(
        *(scrape_tracker(u, hashes, BATCH_SIZE) for u in trackers.TRACKERS)
    )
    merged = merge_tracker_results(baseline)
    missing = [h for h in hashes if h not in merged or merged[h]["seeders"] == 0]
    if not missing:
        return merged, {}

    print(f"Checking {len(missing)} zero or missing hashes on additional trackers")
    urls = trackers.COMMUNITY_TRACKERS + trackers.FALLBACK_TRACKERS
    extra = await asyncio.gather(*(scrape_tracker(u, missing, RECHECK_SIZE) for u in urls))
    community_hits = set()
    fallback_hits = {}
    for url, stats in zip(urls, extra):
        for h, row in stats.items():
            if row["seeders"] == 0:
                continue
            if url in trackers.COMMUNITY_TRACKERS:
                community_hits.add(h)
            else:
                fallback_hits.setdefault(h, []).append(url)

    seeded = community_hits | fallback_hits.keys()
    print(
        f"Additional trackers reported seeders for {len(seeded)}/{len(missing)} hashes "
        f"({len(community_hits)} community, {len(fallback_hits)} fallback, "
        f"{len(fallback_hits.keys() - community_hits)} fallback only)"
    )
    return merge_tracker_results([merged, *extra]), fallback_hits


def load_torrents(path):
    """
    Read a torrent catalog from disk.

    Takes the path to a JSON array of torrent records.
    Returns records that contain an info hash.
    """
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    return [d for d in data if d.get("btih")]


def merge_tracker_results(all_results):
    """
    Avoid double counting peers reported by multiple trackers.

    Accepts one mapping of info hashes to counters per tracker.
    Returns the maximum value for each hash and counter.
    """
    merged = {}
    for tracker_results in all_results:
        for h, stats in tracker_results.items():
            if h not in merged:
                merged[h] = dict(stats)
            else:
                for key, count in stats.items():
                    merged[h][key] = max(merged[h][key], count)
    return merged


def build_rows(torrents, results, found):
    """
    Prepare the triage CSV and attach per-torrent fallback URLs.

    Takes catalog entries, merged counters and fallback URLs keyed by hash.
    Returns rows ordered by seeder count, with failed lookups last.
    """
    extra_slots = trackers.MAX_TRACKERS - len(trackers.MAGNET_TRACKERS)
    rows = []
    for t in torrents:
        btih = t["btih"]
        live = results.get(btih)
        size = t.get("data_size")
        row = {
            "btih": btih,
            "display_name": t.get("display_name", ""),
            "group": t.get("top_level_group_name", ""),
            "source": t.get("group_name", ""),
            "data_size_gb": round(size / (1024**3), 2) if size is not None else None,
            "is_metadata": t.get("is_metadata", False),
            "march_seeders": t.get("seeders", 0),
            "march_leechers": t.get("leechers", 0),
            "live_seeders": live["seeders"] if live else "FAILED",
            "live_leechers": live["leechers"] if live else "FAILED",
            "live_completed": live["completed"] if live else "FAILED",
            # Keep the common list out of the CSV. generate_json adds it once.
            "magnet_link": trackers.enrich_magnet(
                t.get("magnet_link", ""), found.get(btih, ())[:extra_slots]
            ),
            "aa_was_seeding": t.get("aa_currently_seeding", False),
            "obsolete": t.get("obsolete", False),
        }

        if not live:
            row["delta_seeders"] = "FAILED"
        elif row["march_seeders"] is None:
            row["delta_seeders"] = None
        else:
            row["delta_seeders"] = live["seeders"] - row["march_seeders"]

        rows.append(row)

    rows.sort(key=lambda r: r["btih"])
    return rows


def print_report(rows):
    """
    Print active swarm totals and lists of high-priority torrents.

    Accepts the prepared CSV rows, including obsolete and failed entries.
    Returns None and writes the report to standard output.
    """
    scraped = [r for r in rows if isinstance(r["live_seeders"], int) and not r.get("obsolete")]
    failed = sum(r["live_seeders"] == "FAILED" for r in rows if not r["obsolete"])
    if not scraped:
        return

    dead = sum(1 for r in scraped if r["live_seeders"] == 0)
    critical = sum(1 for r in scraped if 0 < r["live_seeders"] <= 2)
    endangered = sum(1 for r in scraped if 2 < r["live_seeders"] <= 5)
    healthy = sum(1 for r in scraped if r["live_seeders"] > 5)

    sized = [r for r in scraped if r["data_size_gb"] is not None]
    total_dead_gb = sum(r["data_size_gb"] for r in sized if r["live_seeders"] == 0)
    total_critical_gb = sum(
        r["data_size_gb"] for r in sized if 0 < r["live_seeders"] <= 2
    )

    print(f"\n--- TRIAGE REPORT ---")
    print(f"Dead (0 seeders):      {dead:>6}  ({total_dead_gb:.1f} GB)")
    print(f"Critical (1-2):        {critical:>6}  ({total_critical_gb:.1f} GB)")
    print(f"Endangered (3-5):      {endangered:>6}")
    print(f"Healthy (>5):          {healthy:>6}")
    print(f"Failed to scrape:      {failed:>6}")

    if dead > 0:
        print(f"\n--- TOP 20 DEAD TORRENTS (largest first) ---")
        dead_rows = sorted(
            [r for r in sized if r["live_seeders"] == 0],
            key=lambda r: -r["data_size_gb"],
        )
        for r in dead_rows[:20]:
            print(
                f"  {r['data_size_gb']:>8.1f} GB  {r['source']:>20s}  {r['display_name'][:70]}"
            )

    if critical > 0:
        print(f"\n--- TOP 20 CRITICAL TORRENTS (fewest seeders, then largest) ---")
        crit_rows = sorted(
            [r for r in sized if 0 < r["live_seeders"] <= 2],
            key=lambda r: (r["live_seeders"], -r["data_size_gb"]),
        )
        for r in crit_rows[:20]:
            print(
                f"  {r['live_seeders']} seeders  {r['data_size_gb']:>8.1f} GB  "
                f"{r['source']:>20s}  {r['display_name'][:60]}"
            )


def main():
    """
    Scrape the catalog and write swarm_triage.csv in the repository root.

    Reads an optional catalog path from the command line.
    Returns None on success and exits with an error if all trackers fail.
    """
    torrent_file = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "torrentlist_combined.json"
    output_file = ROOT / "swarm_triage.csv"

    print(f"Loading torrents from {torrent_file}")
    torrents = load_torrents(torrent_file)
    print(f"Active torrents with btih: {len(torrents)}")
    started = time.monotonic()
    results, found = asyncio.run(collect([t["btih"] for t in torrents]))
    if not results:
        sys.exit("All trackers failed")
    print(f"Merged {len(results)}/{len(torrents)} in {time.monotonic() - started:.1f}s")

    rows = build_rows(torrents, results, found)
    if not rows:
        sys.exit("No rows to write")
    fd, tmp_name = tempfile.mkstemp(dir=output_file.parent, prefix=".swarm_triage.", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            writer.writerows(rows)
        os.replace(tmp_path, output_file)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    print(f"Output: {output_file}")
    print_report(rows)


if __name__ == "__main__":
    main()
