#!/usr/bin/env python3
"""Keep one median seeder count per torrent and UTC day, read from the data branch."""

import csv
import io
import json
import subprocess
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import median_low

ROOT = Path(__file__).resolve().parents[1]
HISTORY = ROOT / "daily_history.json"


def git(*args):
    """
    Run a git command in the repository.

    Accepts the command's arguments.
    Returns its output as text, or raises CalledProcessError when it fails.
    """
    return subprocess.run(
        ["git", *args], cwd=ROOT, capture_output=True, check=True, encoding="utf-8"
    ).stdout


def load_history():
    """
    Read the existing daily history.

    Returns its days and seeder lists, both empty when there is no usable file.
    """
    try:
        with HISTORY.open(encoding="utf-8") as f:
            data = json.load(f)
        return data["days"], data["seeders"]
    except (OSError, ValueError, KeyError, TypeError):
        return [], {}


def new_days(last_day):
    """
    Group the scrapes on the data branch by UTC day.

    Accepts the last day already in the history, or an empty string.
    Returns (day, commits) pairs in date order for the finished days after it.
    """
    today = datetime.now(timezone.utc).date().isoformat()
    commits = defaultdict(list)
    for line in git("log", "--format=%H %ct", "origin/data").splitlines():
        commit, timestamp = line.split()
        day = datetime.fromtimestamp(int(timestamp), timezone.utc).date().isoformat()
        if last_day < day < today:
            commits[day].append(commit)
    return sorted(commits.items())


def read_counts(commits):
    """
    Collect the live seeder counts from several scrapes.

    Accepts commit hashes, skipping those without a scraper CSV.
    Returns a dictionary of info hashes and their counts.
    """
    counts = defaultdict(list)
    for commit in commits:
        try:
            text = git("show", f"{commit}:swarm_triage.csv")
        except subprocess.CalledProcessError:
            continue
        for r in csv.DictReader(io.StringIO(text)):
            if r["live_seeders"] not in ("", "FAILED"):
                counts[r["btih"]].append(int(r["live_seeders"]))
    return counts


def main():
    """
    Append the median counts of every finished day that is not in the history yet.

    Returns None after writing the file, or leaves it untouched without a new day.
    """
    days, seeders = load_history()
    pending = new_days(days[-1] if days else "")
    if not pending:
        print("Daily history: no new day")
        return

    for day, commits in pending:
        counts = read_counts(commits)
        for btih in counts:
            seeders.setdefault(btih, [None] * len(days))
        for btih, medians in seeders.items():
            medians.append(median_low(counts[btih]) if btih in counts else None)
        days.append(day)

    with HISTORY.open("w", encoding="utf-8") as f:
        json.dump({"days": days, "seeders": seeders}, f, separators=(",", ":"))
    print(f"Daily history: {len(days)} days, {len(seeders)} torrents")


if __name__ == "__main__":
    main()
