#!/usr/bin/env python3
"""Convert the scraper CSV to dashboard JSON and update the three-day history."""

import csv
import json
import os
import random
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path

if __package__:
    from . import trackers
else:
    import trackers

ROOT = Path(__file__).resolve().parents[1]


def input_file():
    """
    Select the input file for the dashboard export.

    Reads an optional command-line path, defaulting to the root CSV or JSON.
    Returns a Path for the selected file.
    """
    if len(sys.argv) > 1:
        return Path(sys.argv[1])
    csv_path = ROOT / "swarm_triage.csv"
    return csv_path if csv_path.exists() else ROOT / "swarm_triage.json"


def danger_level(seeders):
    """
    Classify a torrent by its seeder count.

    Accepts an integer count, using a negative value for missing data.
    Returns the danger label or 'unknown' when the count is unavailable.
    """
    if seeders < 0:
        return "unknown"
    if seeders == 0:
        return "dead"
    if seeders <= 2:
        return "critical"
    if seeders <= 5:
        return "endangered"
    return "healthy"


def dashboard_row(r):
    """
    Convert one CSV record to the dashboard schema.

    Accepts a row of strings from the scraper CSV.
    Returns a dictionary with typed counters, flags and a danger label.
    """
    ls = int(r["live_seeders"]) if r["live_seeders"] != "FAILED" else -1
    ll = int(r["live_leechers"]) if r["live_leechers"] != "FAILED" else -1
    lc = int(r["live_completed"]) if r["live_completed"] != "FAILED" else -1
    return {
        "btih": r["btih"],
        "name": r["display_name"],
        "group": r["group"],
        "source": r["source"],
        "data_size_gb": float(r["data_size_gb"]) if r["data_size_gb"] else None,
        "is_metadata": r["is_metadata"] == "True",
        "old_seeders": int(r["march_seeders"]) if r["march_seeders"] else None,
        "old_leechers": int(r["march_leechers"]) if r["march_leechers"] else None,
        "live_seeders": ls,
        "live_leechers": ll,
        "live_completed": lc,
        "danger": danger_level(ls),
        "anna_score": -1,
        "magnet": r["magnet_link"],
        "aa_seeding": r["aa_was_seeding"] == "True" if r["aa_was_seeding"] else None,
        "obsolete": r.get("obsolete", "False") == "True",
    }


def load_rows(input_path):
    """
    Read a scraper CSV or a dashboard JSON export.

    Accepts the path to the input file.
    Returns a list of dashboard rows.
    """
    with input_path.open(encoding="utf-8", newline="") as f:
        if input_path.suffix == ".json":
            data = json.load(f)
            return data["rows"] if isinstance(data, dict) else data
        return [dashboard_row(r) for r in csv.DictReader(f)]


def enrich_rows(rows, input_path, out_path):
    """
    Add common tracker URLs and previous seeder counts in place.

    Takes dashboard rows and the input and output paths for this run.
    Returns None and updates each row's magnet and previous count.
    """
    prev_by_btih = {}
    if out_path.exists() and input_path != out_path:
        try:
            with out_path.open(encoding="utf-8") as f:
                prev_data = json.load(f)
            for pr in prev_data.get("rows", []):
                prev_by_btih[pr["btih"]] = pr.get("live_seeders", -1)
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            pass

    for r in rows:
        if r.get("magnet"):
            r["magnet"] = trackers.enrich_magnet(r["magnet"])
        prev = prev_by_btih.get(r["btih"])
        r["prev_seeders"] = prev if prev is not None else r["live_seeders"]


def trend(old, new):
    """
    Compare two observations to determine the seeder trend.

    Accepts old and new seeder counts, either of which may be missing.
    Returns a trend label or 'new' when the observations cannot be compared.
    """
    if old is None or new is None or new < 0:
        return "new"
    delta = new - old
    if delta <= -3:
        return "hemorrhaging"
    if delta <= -1:
        return "bleeding"
    if delta == 0:
        return "stable"
    return "recovering" if delta <= 2 else "rallying"


def atomic_write_json(path, payload):
    """Write JSON to a sibling temp file and replace the target atomically."""
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f)
        os.replace(tmp_path, path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def update_history(rows, history_path):
    """
    Keep three days of snapshots and calculate the trend for each torrent.

    Accepts the current dashboard rows and the history file path.
    Returns None, updates the rows and saves the rolling history.
    """
    now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    cutoff = time.time() - 3 * 86400

    history = {"snapshots": []}
    if history_path.exists():
        try:
            with history_path.open(encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict) and isinstance(loaded.get("snapshots"), list):
                history = loaded
            else:
                print(f"Warning: unexpected schema in {history_path}, resetting", file=sys.stderr)
        except (OSError, ValueError) as exc:
            print(f"Warning: failed to read {history_path}: {exc}", file=sys.stderr)
            history = {"snapshots": []}

    # Trim snapshots older than 3 days
    kept = []
    for s in history["snapshots"]:
        if not isinstance(s, dict) or not isinstance(s.get("time"), str) or not isinstance(s.get("data"), dict):
            continue
        try:
            ts = datetime.fromisoformat(s["time"].replace("Z", "+00:00")).timestamp()
        except ValueError:
            continue
        if ts > cutoff:
            kept.append(s)
    history["snapshots"] = kept

    # Append current scrape
    current_snap = {r["btih"]: r["live_seeders"] for r in rows if r["live_seeders"] >= 0}
    history["snapshots"].append({"time": now_iso, "data": current_snap})

    oldest = history["snapshots"][0]["data"] if len(history["snapshots"]) > 1 else {}
    for r in rows:
        h = r["btih"]
        r["trend"] = trend(oldest.get(h), current_snap.get(h))

    atomic_write_json(history_path, history)
    print(f"Torrent history: {len(history['snapshots'])} snapshots, {len(current_snap)} torrents tracked")


def score_rows(rows):
    """
    Apply the size-weighted priority score with reproducible jitter.

    Accepts dashboard rows containing sizes and live peer counts.
    Returns None and updates scores for rows with seeders.
    """
    sizes = [r["data_size_gb"] for r in rows if r["data_size_gb"] is not None]
    avg_size = sum(sizes) / max(len(sizes), 1)
    rng = random.Random(42)
    for r in rows:
        if r["live_seeders"] > 0 and r["data_size_gb"] is not None and avg_size > 0:
            size_frac = r["data_size_gb"] / avg_size
            r["anna_score"] = round(
                (r["live_seeders"] + 0.1 * r["live_leechers"]) * size_frac
                + rng.uniform(0, 2),
                3,
            )


def summarize(rows):
    """
    Calculate totals and sizes by danger level, counting obsolete rows separately.

    Accepts the current dashboard rows.
    Returns the statistics dictionary used by the dashboard and history log.
    """
    active = [r for r in rows if not r.get("obsolete")]
    scraped = [r for r in active if r["live_seeders"] >= 0]
    stats = {
        "total": len(active),
        "scraped": len(scraped),
        "obsolete_total": len(rows) - len(active),
        "obsolete_with_seeders": sum(
            1 for r in rows if r.get("obsolete") and r["live_seeders"] > 0
        ),
        "total_tb": round(sum(r["data_size_gb"] or 0 for r in scraped) / 1024, 1),
        "scrape_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    for level in ("dead", "critical", "endangered", "healthy"):
        sizes = [r["data_size_gb"] or 0 for r in scraped if r["danger"] == level]
        stats[level] = len(sizes)
        stats[level + "_tb"] = round(sum(sizes) / 1024, 1)
    return stats


def main():
    """
    Regenerate the dashboard and history next to the selected input file.

    Reads an optional CSV or JSON path from the command line.
    Returns None after writing both JSON files and printing the totals.
    """
    input_path = input_file()
    if not input_path.exists():
        sys.exit(f"Not found: {input_path}. Run scripts/scrape_swarm.py first.")

    rows = load_rows(input_path)
    out_path = input_path.parent / "swarm_triage.json"
    enrich_rows(rows, input_path, out_path)
    update_history(rows, input_path.parent / "torrent_history.json")
    score_rows(rows)
    stats = summarize(rows)

    atomic_write_json(out_path, {"rows": rows, "stats": stats})

    print(f"Written: {out_path}")
    print(f"  {stats['total']} torrents — {stats['dead']} dead ({stats['dead_tb']} TB), "
          f"{stats['critical']} critical ({stats['critical_tb']} TB), "
          f"{stats['endangered']} endangered, {stats['healthy']} healthy")


if __name__ == "__main__":
    main()
