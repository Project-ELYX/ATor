![ATor Banner](docs/assets/ATorBanner.png)

<div align="center">

# ATor

**Torrent swarm triage for Anna's Archive**

[![Stars](https://img.shields.io/github/stars/Project-ELYX/ATor?style=flat-square&color=yellow)](https://github.com/Project-ELYX/ATor/stargazers)
[![Forks](https://img.shields.io/github/forks/Project-ELYX/ATor?style=flat-square)](https://github.com/Project-ELYX/ATor/network/members)
[![Issues](https://img.shields.io/github/issues/Project-ELYX/ATor?style=flat-square)](https://github.com/Project-ELYX/ATor/issues)
[![License](https://img.shields.io/badge/license-Public%20Domain-brightgreen?style=flat-square)](#license)
[![Python 3.10+](https://img.shields.io/badge/python-3.10+-blue?style=flat-square&logo=python&logoColor=white)](https://python.org)
[![Auto-scrape](https://img.shields.io/badge/data-updated%20every%202h-orange?style=flat-square)](#auto-scrape)

**[Live Dashboard](https://Project-ELYX.github.io/ATor/)** · **[How to Help](#how-to-help-seed)** · **[Book Search (coming soon)](#book-search-index)**

</div>

---

Anna's Archive was taken down on December 16, 2026. Their servers were the primary seeder for most of the swarm: 25,386 torrents spanning 167 million files. Without coordination, the most endangered torrents die silently.

ATor tracks what's alive, what's dying, and what's already gone.

## Swarm Status

![Live share of torrents at 5 seeders or fewer](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FProject-ELYX%2FATor%2Fdata%2Fhistory.jsonl&search=%28%3Fs%29.%2A%22at_risk_pct%22%3A%20%28%5Cd%2B%29&replace=%241%25%20of%20torrents%20are%20at%205%20seeders%20or%20fewer&label=&color=c0392b&style=flat-square) On 16 December it was 90%. **[See the trend →](https://Project-ELYX.github.io/ATor/trends/)**

| Status | Now |
|:-------|:----|
| 💀 Dead (0 seeders) | ![Live dead count and size](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FProject-ELYX%2FATor%2Fdata%2Fhistory.jsonl&search=%28%3Fs%29.%2A%22dead%22%3A%20%28%5Cd%2B%29%2C%20%22dead_tb%22%3A%20%28%5Cd%2B%29&replace=%241%20torrents%2C%20%242%20TB&label=&color=555555&style=flat-square) |
| 🔴 Critical (1-2 seeders) | ![Live critical count and size](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FProject-ELYX%2FATor%2Fdata%2Fhistory.jsonl&search=%28%3Fs%29.%2A%22critical%22%3A%20%28%5Cd%2B%29%2C%20%22critical_tb%22%3A%20%28%5Cd%2B%29&replace=%241%20torrents%2C%20%242%20TB&label=&color=c0392b&style=flat-square) |
| 🟡 Endangered (3-5 seeders) | ![Live endangered count and size](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FProject-ELYX%2FATor%2Fdata%2Fhistory.jsonl&search=%28%3Fs%29.%2A%22endangered%22%3A%20%28%5Cd%2B%29%2C%20%22endangered_tb%22%3A%20%28%5Cd%2B%29&replace=%241%20torrents%2C%20%242%20TB&label=&color=b7791f&style=flat-square) |
| 🟢 Healthy (>5 seeders) | ![Live healthy count and size](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FProject-ELYX%2FATor%2Fdata%2Fhistory.jsonl&search=%28%3Fs%29.%2A%22healthy%22%3A%20%28%5Cd%2B%29%2C%20%22healthy_tb%22%3A%20%28%5Cd%2B%29&replace=%241%20torrents%2C%20%242%20TB&label=&color=2e7d32&style=flat-square) |

Data refreshes every 2 hours. **[Open the dashboard →](https://Project-ELYX.github.io/ATor/)**

---

## What's here

ATor has two faces: a **web dashboard** anyone can use in a browser, and **tools you run yourself** to scrape and index.

### 🌐 Web Dashboard

**[Open the dashboard →](https://Project-ELYX.github.io/ATor/)**

Filter torrents by danger level, source library, and size. Copy magnet links with one click. The **Bulk Seed Generator** picks the most endangered torrents that fit your available disk space.

ATor supplements the December 2026 catalog with 15 historical records. The scraper checks all 25,520 hashes. The dashboard counts 25,391 active torrents and lists 129 obsolete versions separately.

- The [March 2024 catalog](https://web.archive.org/web/20240324090640id_/https://annas-archive.org/dyn/torrents.json) lists nine Libgen Comics torrents, eight marked obsolete.
- The [May 2024 catalog](https://web.archive.org/web/20240523102003id_/https://annas-archive.se/dyn/torrents.json) and [June 2024 listing](https://web.archive.org/web/20240610040539/https://annas-archive.org/torrents) identify two earlier versions of `aa_derived_mirror_metadata`. Both are marked obsolete because later versions superseded them. The June listing gives only a rounded size, so its exact byte count remains unknown.
- The [January 2026 catalog](https://web.archive.org/web/20260111040851id_/https://annas-archive.se/dyn/torrents.json) lists three Spotify data torrents.
- The external magnet for [Siku Quanshu (四库全书 in Chinese)](https://web.archive.org/web/20251001215307/https://annas-archive.org/torrents#aa_misc_data) has no recorded size or baseline.

Baseline counts come from the linked snapshots. The dashboard shows a dash for missing values and skips torrents of unknown size in size-based suggestions.

### 🔧 Self-Hosted Tools

<details>
<summary><strong>Swarm Scraper:</strong> live seeder counts from public trackers</summary>

```bash
git clone https://github.com/Project-ELYX/ATor.git
cd ATor
python3 scripts/scrape_swarm.py torrentlist_combined.json
python3 scripts/generate_json.py swarm_triage.csv
```

Run both commands from the repository root with Python 3.10+ and the standard library.
The scraper queries four public UDP trackers concurrently. It sends only hashes with zero or missing seeder counts to the additional UDP and HTTP(S) trackers listed in `scripts/trackers.py`. Trackers can see the requested hashes and the caller's IP address.

The scraper keeps the highest count per metric. If no tracker returns a counter, the CSV marks the lookup as `FAILED` and the dashboard shows `unknown`. Dashboard magnets include eight common trackers and up to two additional trackers that reported seeders for that torrent. The CSV, dashboard JSON and history stay in the repository root.

</details>

<details>
<summary><strong>Book Search Index</strong> — find any book across all torrents</summary>

🚧 **Actively building** — hosted search coming soon.

The indexer processes Anna's metadata catalogs (`.jsonl.seekable.zst` files) into a searchable SQLite database. Look up any book by title, author, or ISBN and find exactly which torrent it lives in.

```bash
pip install zstandard
cd indexer
python build_index.py /path/to/metadata/files anna_index.db
```

**What you need to build it yourself:**
- The metadata torrents (~577 GB compressed) — magnet links in `indexer/magnets_priorityorder.txt`
- Python 3.10+ and `zstandard`
- ~100+ GB free for the output database (269M+ records across all sources)
- Several hours of processing time (I/O bound, resumes on crash)

The indexer **resumes on crash** — it tracks processed files, so restart anytime and finished files are skipped. A file only counts as processed once it has been read to the end (checked against the size in its zstd seek table). A truncated or corrupt file is reported, its partial rows are discarded, and it is retried on the next run. Lines that are not valid JSON are skipped and counted.

Databases built with an older version of the indexer use a different table layout and must be deleted and rebuilt.

Once built:
```sql
sqlite3 anna_index.db "SELECT * FROM records_fts WHERE records_fts MATCH 'neuroscience consciousness';"
```

</details>

### Auto-Scrape

Swarm data refreshes automatically every 2 hours via GitHub Actions. Fresh data pushes to the `data` branch to keep `main` clean. The dashboard pulls from `data` automatically.

---

## How to Help Seed

1. Open the **[dashboard](https://Project-ELYX.github.io/ATor/)**
2. Filter by **Dead** or **Critical**
3. Find a torrent that fits your disk space
4. Copy the magnet link
5. Paste into your torrent client (qBittorrent, Transmission, Deluge, etc.)
6. **Keep seeding**

Every seeder counts. One person on a dead torrent brings it back to life.

## Seeding Priority

From Anna's Archive torrent page (archived Dec 15, 2026):

```
score = (seeders + 0.1 * leechers) * (torrent_size / avg_size) + random(0, 2)
```

Sort ascending: lowest score = most urgent. The random jitter spreads volunteers across similarly-scored torrents.

---

## Repo Structure

```
ATor/
├── scripts/
│   ├── scrape_swarm.py          # concurrent scrape and CSV export
│   ├── trackers.py              # tracker lists, scrape clients and magnets
│   └── generate_json.py         # scrape CSV → dashboard JSON
├── torrentlist_combined.json    # master torrent list
├── .github/workflows/           # auto-scrape every 2h
├── docs/                         # live dashboard (GitHub Pages)
└── indexer/                     # book search index builder
    ├── build_index.py
    └── magnets_priorityorder.txt
```

## Contributing

Open an issue or submit a PR. If you've got an idea for making the rescue effort more effective, let us know!

## License

Public domain. Take what you want and use it well.
