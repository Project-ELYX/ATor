#!/usr/bin/env python3
"""
Build a searchable SQLite index from Anna's Archive metadata torrents.

Usage: python3 build_index.py <metadata_dir> [output.db]

Reads .jsonl.seekable.zst files from metadata_dir, extracts title/author/ISBN
and cross-references against the byte offsets file to map each record to its
torrent. Outputs a SQLite database with FTS5 full-text search.

A file is only marked as processed once it has been read to the very end
(checked against the size recorded in its zstd seek table). A file that is
truncated or corrupt is rolled back and retried on the next run.

Requires: zstandard (pip install zstandard)
"""

import json
import sqlite3
import struct
import sys
import os
import time
from pathlib import Path

try:
    import zstandard as zstd
except ImportError:
    zstd = None


# Bump when the table layout changes. Databases built with an older layout
# must be rebuilt (a text primary key can't be converted in place cheaply).
SCHEMA_VERSION = 2

BATCH_SIZE = 10_000
READ_CHUNK = 1024 * 1024
FTS_CHUNK = 1_000_000
SEEKABLE_MAGIC = 0x8F92EAB1
SKIPPABLE_MAGIC = 0x184D2A5E


class IncompleteFileError(Exception):
    """The file ended before all of its data was read."""


def create_db(db_path):
    conn = sqlite3.connect(db_path)

    has_records = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='records'"
    ).fetchone()
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if has_records and version != SCHEMA_VERSION:
        conn.close()
        print(f"{db_path} was built with an older table layout (version {version}).")
        print("Delete it and run the indexer again to rebuild it.")
        sys.exit(1)

    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA cache_size=-262144")  # 256 MiB page cache for bulk loads
    conn.execute("PRAGMA busy_timeout=5000")
    # Integer primary key: rows are appended in order. The old text key
    # (aacid) meant a random insert into a huge text index for every row.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS records (
            id INTEGER PRIMARY KEY,
            aacid TEXT,
            title TEXT,
            author TEXT,
            isbn TEXT,
            lang TEXT,
            source TEXT,
            size_bytes INTEGER,
            format TEXT,
            md5 TEXT,
            torrent TEXT,
            byte_start INTEGER
        )
    """)
    conn.execute("""
        CREATE VIRTUAL TABLE IF NOT EXISTS records_fts USING fts5(
            title, author, isbn, source,
            content=records,
            content_rowid=id
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS process_log (
            filename TEXT PRIMARY KEY,
            records_added INTEGER,
            processed_at TEXT,
            first_id INTEGER,
            status TEXT
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT
        )
    """)
    conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
    conn.commit()
    return conn


def get_meta(conn, key, default=0):
    row = conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return int(row[0]) if row else default


def set_meta(conn, key, value):
    conn.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (key, str(value)))


def seek_table_total(filepath):
    """Total decompressed size recorded in the file's zstd seek table.

    Returns None when the file has no valid seek table (for example because
    it was cut short, since the table is the last thing in the file).
    """
    size = os.path.getsize(filepath)
    if size < 9 + 8:
        return None
    with open(filepath, "rb") as f:
        f.seek(size - 9)
        num_frames, descriptor, magic = struct.unpack("<IBI", f.read(9))
        if magic != SEEKABLE_MAGIC or (descriptor & 0x7C) != 0:
            return None
        entry_size = 12 if descriptor & 0x80 else 8  # bit 7: per-frame checksum
        table_len = num_frames * entry_size
        start = size - 9 - table_len
        if start < 8:
            return None
        f.seek(start - 8)
        frame_magic, frame_size = struct.unpack("<II", f.read(8))
        if frame_magic != SKIPPABLE_MAGIC or frame_size != table_len + 9:
            return None
        table = f.read(table_len)
        if len(table) != table_len:
            return None
    total = 0
    for i in range(num_frames):
        _compressed, decompressed = struct.unpack_from("<II", table, i * entry_size)
        total += decompressed
    return total


def _parse_line(line, stats):
    line = line.strip()
    if not line:
        return None
    try:
        obj = json.loads(line)
    except ValueError:  # JSONDecodeError and UnicodeDecodeError
        stats["bad_lines"] += 1
        return None
    if not isinstance(obj, dict):
        stats["bad_lines"] += 1
        return None
    return obj


def stream_zst_jsonl(filepath, stats=None):
    """Yield one dict per JSON line.

    Raises IncompleteFileError after the last record if the amount of data
    read doesn't match the seek table, so callers never mistake a truncated
    file for a finished one. Unparseable lines are skipped and counted in
    stats["bad_lines"].
    """
    if stats is None:
        stats = {}
    stats.setdefault("bad_lines", 0)
    if zstd is None:
        raise RuntimeError("Need zstandard: pip install zstandard")

    expected = seek_table_total(filepath)
    dctx = zstd.ZstdDecompressor()
    total = 0
    buf = b""
    with open(filepath, "rb") as f:
        with dctx.stream_reader(f, read_across_frames=True) as reader:
            while True:
                chunk = reader.read(READ_CHUNK)
                if not chunk:
                    break
                total += len(chunk)
                lines = (buf + chunk).split(b"\n")
                buf = lines.pop()  # last piece may be an unfinished line
                for line in lines:
                    obj = _parse_line(line, stats)
                    if obj is not None:
                        yield obj

    obj = _parse_line(buf, stats)
    if obj is not None:
        yield obj

    if expected is None:
        raise IncompleteFileError(
            "no zstd seek table at the end of the file (file is probably truncated)"
        )
    if total != expected:
        raise IncompleteFileError(
            f"read {total:,} of {expected:,} bytes (file is truncated or corrupt)"
        )


def to_text(value):
    """Turn a JSON value into clean text. Lists become 'a; b', never \"['a', 'b']\"."""
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, (list, tuple)):
        parts = (to_text(v) for v in value)
        return "; ".join(p for p in parts if p)
    if isinstance(value, dict):
        return ""
    return str(value).strip()


def first_text(*values):
    for value in values:
        text = to_text(value)
        if text:
            return text
    return ""


def to_int(value):
    if isinstance(value, dict):
        value = value.get("$numberLong", 0)
    try:
        return int(value)
    except (ValueError, TypeError):
        return 0


def extract_fields(record, source_type):
    aacid = to_text(record.get("aacid"))
    meta = record.get("metadata")
    if not isinstance(meta, dict):
        meta = {}

    title = ""
    author = ""
    isbn = ""
    lang = ""
    size_bytes = 0
    fmt = ""
    md5 = ""

    rec = meta.get("record")
    if isinstance(rec, dict):
        title = first_text(rec.get("Title_EN"), rec.get("Title_CZ"), rec.get("title"))
        author = first_text(rec.get("Authors"), rec.get("authors"), rec.get("author"))
        isbn = first_text(rec.get("isbn"), rec.get("Isbn"), rec.get("ISBN"))
    else:
        title = first_text(meta.get("Title"), meta.get("title"), meta.get("name"))
        author = first_text(meta.get("Authors"), meta.get("authors"), meta.get("author"))
        isbn = first_text(meta.get("Isbn"), meta.get("isbn"), meta.get("ISBN"))
        lang = first_text(meta.get("Lang"), meta.get("lang"), meta.get("language"))
        size_bytes = to_int(
            meta.get("Size") or meta.get("size") or meta.get("filesize") or 0
        )

        fname = first_text(
            meta.get("LocalFilePath"), meta.get("filename"), meta.get("Download")
        )
        if fname:
            ext = Path(fname).suffix.lower().lstrip(".")
            if ext in ("pdf", "epub", "djvu", "mobi", "azw3", "fb2", "cbr", "cbz", "txt", "doc", "docx"):
                fmt = ext

        # Only a real md5 goes in the md5 column (a sha256 here would never
        # match the byte offsets lookup and would be stored under the wrong name).
        md5 = to_text(meta.get("md5"))

    return {
        "aacid": aacid,
        "title": title,
        "author": author,
        "isbn": isbn,
        "lang": lang,
        "source": source_type,
        "size_bytes": size_bytes,
        "format": fmt,
        "md5": md5,
    }


def get_source_type(filename):
    name = filename.lower()
    for src in [
        "worldcat", "duxiu", "nexusstc", "gbooks", "goodreads", "libby",
        "zhizhen", "trantor", "ebscohost", "cerlalc", "czech", "hathitrust",
        "magzdb", "isbngrp", "isbndb", "rgb", "motw", "hentai", "kulturpass",
        "airitibooks", "bloomsbury", "chinese_architecture", "newsarch",
        "ptpress", "sciencereading", "shukui", "sklib", "twlibrary",
        "wanfang", "zjjd", "ia2", "ia",
    ]:
        if src in name:
            return src
    if "upload_records" in name:
        return "upload"
    if "zlib" in name:
        return "zlib"
    if "byteoffsets" in name:
        return "byteoffsets"
    return "unknown"


def load_byte_offsets(metadata_dir, conn, force=False):
    """Fill in torrent/byte_start for each record. Returns False on a read error."""
    bo_files = sorted(Path(metadata_dir).glob("*byteoffsets*.jsonl.seekable.zst"))
    if not bo_files:
        print("No byte offsets file found — torrent mapping will be skipped")
        return True

    pending = bo_files if force else [f for f in bo_files if not is_done(conn, f.name)]
    if not pending:
        print("Byte offsets already applied (skipping)")
        return True

    # Without this index every UPDATE ... WHERE md5=? scans the whole table.
    # It is built once here, after the bulk load, which is far cheaper than
    # keeping it up to date while inserting. Partial index skips empty md5s.
    print("Building md5 index...")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_records_md5 ON records(md5) WHERE md5 != ''")
    conn.commit()

    all_ok = True
    for bo_file in pending:
        print(f"Loading byte offsets from {bo_file.name}...")
        count = 0
        file_ok = True
        batch = []
        try:
            for record in stream_zst_jsonl(bo_file):
                meta = record.get("metadata", {})
                if not isinstance(meta, dict):
                    continue
                md5 = to_text(meta.get("md5"))
                torrent = to_text(meta.get("torrent_filename"))
                byte_start = to_int(meta.get("byte_start", 0))
                if md5 and torrent:
                    batch.append((torrent, byte_start, md5))
                    count += 1
                    if len(batch) >= 50000:
                        conn.executemany(
                            "UPDATE records SET torrent=?, byte_start=? WHERE md5=? AND md5 != '' AND torrent IS NULL",
                            batch,
                        )
                        conn.commit()
                        batch = []
                        print(f"  byte offsets: {count:,} processed", end="\r")
        except Exception as e:
            file_ok = False
            all_ok = False
            print(f"\n    WARNING: byte offsets hit error at {count:,}: {e}")
            print("    Run the indexer again once the file is complete.")

        if batch:
            conn.executemany(
                "UPDATE records SET torrent=?, byte_start=? WHERE md5=? AND md5 != '' AND torrent IS NULL",
                batch,
            )
            conn.commit()
        if file_ok:
            conn.execute(
                "INSERT OR REPLACE INTO process_log VALUES (?,?,?,?,?)",
                (bo_file.name, count, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), None, "done"),
            )
            conn.commit()
        print(f"  byte offsets: {count:,} total")
    return all_ok


def insert_batch(conn, batch):
    conn.executemany(
        """INSERT INTO records
           (aacid, title, author, isbn, lang, source, size_bytes, format, md5)
           VALUES (?,?,?,?,?,?,?,?,?)""",
        batch,
    )
    conn.commit()


def is_done(conn, filename):
    row = conn.execute(
        "SELECT records_added FROM process_log WHERE filename=? AND status='done'",
        (filename,),
    ).fetchone()
    return row


def process_file(filepath, conn):
    """Index one file. Returns (records_added, ok).

    The file is only logged as done after it was read completely. On any
    error its rows are removed again so the next run starts it from scratch.
    """
    filename = filepath.name
    source = get_source_type(filename)

    if source == "byteoffsets":
        return 0, True

    existing = is_done(conn, filename)
    if existing:
        print(f"  Skipping {filename} (already processed, {existing[0]:,} records)")
        return 0, True

    print(f"  Processing {filename} ({source})...")
    count = 0
    batch = []
    start = time.time()
    stats = {"bad_lines": 0}
    bad_records = 0

    # Rows from this file are the newest ones, so everything with
    # id >= first_id belongs to it. Stored up front so a crash can be undone.
    first_id = conn.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM records").fetchone()[0]
    conn.execute(
        "INSERT OR REPLACE INTO process_log VALUES (?,?,?,?,?)",
        (filename, 0, None, first_id, "partial"),
    )
    conn.commit()

    error = None
    try:
        for record in stream_zst_jsonl(filepath, stats):
            try:
                fields = extract_fields(record, source)
            except Exception:
                bad_records += 1
                continue
            if not fields["title"] and not fields["isbn"]:
                continue
            batch.append((
                fields["aacid"], fields["title"], fields["author"],
                fields["isbn"], fields["lang"], fields["source"],
                fields["size_bytes"], fields["format"], fields["md5"],
            ))
            count += 1
            if len(batch) >= BATCH_SIZE:
                insert_batch(conn, batch)
                elapsed = time.time() - start
                rate = count / elapsed if elapsed > 0 else 0
                print(f"    {count:>12,} records ({rate:,.0f}/sec)", end="\r")
                batch = []
        if batch:
            insert_batch(conn, batch)
    except Exception as e:
        error = e

    if error is not None:
        conn.execute("DELETE FROM records WHERE id >= ?", (first_id,))
        conn.execute("DELETE FROM process_log WHERE filename=?", (filename,))
        conn.commit()
        print(f"\n    ERROR: {filename} was NOT indexed: {error}")
        print(f"    Discarded the {count:,} records read before the error; "
              "it will be retried on the next run.")
        return 0, False

    conn.execute(
        "UPDATE process_log SET records_added=?, processed_at=?, status='done' WHERE filename=?",
        (count, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), filename),
    )
    conn.commit()
    index_new_rows(conn)

    elapsed = time.time() - start
    print(f"    {count:>12,} records in {elapsed:.0f}s ({source})")
    if stats["bad_lines"] or bad_records:
        print(f"    Skipped {stats['bad_lines']:,} unreadable lines "
              f"and {bad_records:,} records with unexpected structure.")
    return count, True


def index_new_rows(conn):
    """Add rows that aren't in the search index yet (no full rebuild)."""
    last = get_meta(conn, "fts_last_id")
    top = conn.execute("SELECT COALESCE(MAX(id), 0) FROM records").fetchone()[0]
    if last >= top:
        return 0
    added = top - last
    print(f"Adding {added:,} id slots to the search index...")
    while last < top:
        upto = min(last + FTS_CHUNK, top)
        conn.execute(
            """INSERT INTO records_fts(rowid, title, author, isbn, source)
               SELECT id, title, author, isbn, source
               FROM records WHERE id > ? AND id <= ?""",
            (last, upto),
        )
        set_meta(conn, "fts_last_id", upto)
        conn.commit()
        last = upto
    return added


def finalize_db(conn, optimize_fts=False):
    """Optimize FTS segments if updated, truncate WAL, and close the connection."""
    try:
        if optimize_fts:
            print("Optimizing full-text search index...")
            conn.execute("INSERT INTO records_fts(records_fts) VALUES('optimize')")
            conn.commit()
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        conn.close()


def rebuild_fts(conn):
    print("Rebuilding full-text search index...")
    conn.execute("INSERT INTO records_fts(records_fts) VALUES('rebuild')")
    top = conn.execute("SELECT COALESCE(MAX(id), 0) FROM records").fetchone()[0]
    set_meta(conn, "fts_last_id", top)
    conn.commit()
    print("FTS index rebuilt.")


def recover_partial(conn):
    """Undo a file that was interrupted (crash, Ctrl+C) during an earlier run."""
    rows = conn.execute(
        "SELECT filename, first_id FROM process_log WHERE status != 'done'"
    ).fetchall()
    if not rows:
        return
    first_id = min(r[1] for r in rows)
    for filename, _ in rows:
        print(f"  Last run stopped in the middle of {filename}; starting it again.")
    conn.execute("DELETE FROM records WHERE id >= ?", (first_id,))
    conn.execute("DELETE FROM process_log WHERE status != 'done'")
    conn.commit()
    if get_meta(conn, "fts_last_id") >= first_id:
        # Search index already covers rows that were just removed.
        rebuild_fts(conn)


def main():
    if zstd is None:
        print("Need zstandard: pip install zstandard")
        sys.exit(1)

    if len(sys.argv) < 2:
        print("Usage: python3 build_index.py <metadata_dir> [output.db]")
        sys.exit(1)

    metadata_dir = Path(sys.argv[1])
    db_path = sys.argv[2] if len(sys.argv) > 2 else str(metadata_dir / "anna_index.db")

    if not metadata_dir.is_dir():
        print(f"Not a directory: {metadata_dir}")
        sys.exit(1)

    zst_files = sorted(metadata_dir.glob("*.jsonl.seekable.zst"))
    if not zst_files:
        print(f"No .jsonl.seekable.zst files found in {metadata_dir}")
        sys.exit(1)

    print(f"Found {len(zst_files)} metadata files in {metadata_dir}")
    print(f"Output: {db_path}")

    conn = create_db(db_path)
    total = 0
    failed = []
    offsets_ok = True
    fts_updated = False
    try:
        recover_partial(conn)

        to_do = [
            f for f in zst_files
            if "byteoffsets" not in f.name and not is_done(conn, f.name)
        ]
        if to_do:
            # Bulk loading is much faster without this index; it is rebuilt in
            # one pass by load_byte_offsets afterwards.
            conn.execute("DROP INDEX IF EXISTS idx_records_md5")
            conn.commit()

        for f in zst_files:
            if "byteoffsets" in f.name:
                continue
            added, ok = process_file(f, conn)
            total += added
            if added > 0:
                fts_updated = True
            if not ok:
                failed.append(f.name)

        print(f"\nTotal records: {total:,}")

        offsets_ok = load_byte_offsets(metadata_dir, conn, force=total > 0)

        if index_new_rows(conn) > 0:
            fts_updated = True
        finalize_db(conn, optimize_fts=fts_updated and not failed)
    finally:
        try:
            conn.close()
        except sqlite3.Error:
            pass

    db_size = os.path.getsize(db_path)
    print(f"\nDone. Database: {db_path} ({db_size / 1e9:.1f} GB)")
    print(f"Search with: SELECT * FROM records_fts WHERE records_fts MATCH 'your search terms';")

    if failed or not offsets_ok:
        print("\nSome files were NOT fully indexed:")
        for name in failed:
            print(f"  - {name}")
        if not offsets_ok:
            print("  - byte offsets file")
        print("Fix or re-download them and run the indexer again; finished files are skipped.")
        sys.exit(1)


if __name__ == "__main__":
    main()
