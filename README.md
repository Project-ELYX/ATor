# ATor — AA Torrent Swarm Triage

**Live dashboard:** [https://Project-ELYX.github.io/ATor/web](https://Project-ELYX.github.io/ATor/web)

Anna's Archive was taken down on December 16, 2026 by enforcement action. This tool tracks the health of the torrent swarm that holds the archive's data — 25,386 torrents spanning 167 million files.

## The bigger problem

Anna's Archive was the primary seeder for most of its torrents. When their servers went dark, thousands of torrents lost their biggest (sometimes only) seeder. Without coordination, volunteers seed randomly and the most endangered torrents die.

## What's in this repo (REORGANIZED and UPDATED)

```
ATor/
├── scrape_swarm.py          # UDP tracker scraper (zero dependencies)
├── generate_json.py         # converts scrape CSV → dashboard JSON
├── .github/workflows/       # auto-scrape every 6 hours via GitHub Actions
├── web/                     # live dashboard (GitHub Pages)
│   └── index.html
├── indexer/                 # book search index builder
│   ├── build_index.py
│   └── magnets_priorityorder.txt
└── swarmwatch/              # system tray seeder health monitor
    ├── swarmwatch.py
    └── config.ini
```
### Dashboard — the web view

Browse all torrents filtered by danger level, source library, and size. Copy magnet links with one click. Bulk Seed Generator picks the most endangered torrents that fit your available disk space. No install required — just open the page.

### Auto-scrape — GitHub Actions

The swarm data refreshes automatically every 6 hours via GitHub Actions. Fresh data is pushed to the `data` branch to keep `main`'s commit history clean. The dashboard fetches from the `data` branch automatically.

### Book Search Index — find any book in the torrents

**Status: actively building.** We're indexing all of Anna's metadata catalogs into a searchable SQLite database so you can look up a specific book by title, author, or ISBN and find out exactly which torrent it's in.

The indexer streams Anna's `.jsonl.seekable.zst` metadata files, extracts title/author/ISBN/source/MD5 from each record, cross-references against byte offsets to map records to their torrents, and builds a SQLite FTS5 full-text search index.

#### Building the index yourself

**What you need:**
- The metadata torrents (~577 GB compressed). Magnet links are in `indexer/magnets_priorityorder.txt`, sorted by priority.
- Python 3.10+ and the `zstandard` library
- ~5-10 GB of free space for the output database
- A few hours of processing time (CPU-bound on zstd decompression)

```bash
pip install zstandard
cd indexer
python build_index.py /path/to/metadata/files anna_index.db
```

The indexer resumes on crash — it tracks which files have been processed, so you can restart it at any time without losing progress. Corrupt frames in the compressed data are caught and skipped (the metadata torrents are large and some have minor corruption).

Once built, search with:
```sql
sqlite3 anna_index.db "SELECT * FROM records_fts WHERE records_fts MATCH 'neuroscience consciousness';"
```

**Note:** We are actively building a hosted version of this index so you won't need to download the metadata yourself. It will not be the raw torrent, it will be what enables searching book locations inside torrents. Stay tuned.

## Current triage (Dec 16, 2026)

| Status | Torrents | Data |
|--------|----------|------|
| Dead (0 seeders) | 6,390 | 321 TB |
| Critical (1-2 seeders) | 7,194 | 218 TB |
| Endangered (3-5 seeders) | 9,196 | — |
| Healthy (>5 seeders) | 2,606 | — |

**86% of the swarm is at 5 seeders or fewer.**

## How to help seed

1. Open the [dashboard](https://Project-ELYX.github.io/ATor/web)
2. Filter by "Dead" or "Critical"
3. Find a torrent that fits your available disk space
4. Click "copy" to grab the magnet link
5. Paste into your torrent client (qBittorrent, Transmission, Deluge, etc.)
6. Keep seeding

## How to refresh the data yourself

```bash
git clone https://github.com/Project-ELYX/ATor.git
cd ATor
python3 scrape_swarm.py torrentlist_combined.json
python3 generate_json.py
```

This scrapes live seeder counts from the tracker (~2 minutes for all 25k torrents) and regenerates the dashboard JSON. The data also auto-updates every 6 hours via GitHub Actions.

## Seeding priority formula

From Anna's Archive torrent page (archived Dec 15, 2026):

```
score = (seeders + 0.1 * leechers) * (torrent_size / avg_size) + random(0, 2)
```

Sort ascending — lowest score = most urgent. The random jitter spreads volunteers across similarly-scored torrents.

## Suggestions or requests?

Open an issue on this repo and I'll do my best to get it added as quick as I can!

## License

This tool is released into the public domain. Use it however you want. Feel free to take and use the scraper module in your own builds.
