import sqlite3
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "indexer"))

import build_index


def make_seekable_file(path, frames, *, checksum=False, frame_magic=0x184D2A5E, footer_magic=0x8F92EAB1, descriptor=None, frame_size_override=None):
    table = bytearray()
    for comp, decomp in frames:
        if checksum:
            table.extend(struct.pack("<III", comp, decomp, 0x12345678))
        else:
            table.extend(struct.pack("<II", comp, decomp))
    if descriptor is None:
        descriptor = 0x80 if checksum else 0x00
    footer = struct.pack("<IBI", len(frames), descriptor, footer_magic)
    frame_size = len(table) + 9 if frame_size_override is None else frame_size_override
    header = struct.pack("<II", frame_magic, frame_size)
    # Prepend a small dummy zstd payload before the skippable seek-table frame
    Path(path).write_bytes(b"payload" + header + bytes(table) + footer)


class IndexerTests(unittest.TestCase):
    def test_seek_table_total_valid_with_and_without_checksum(self):
        with tempfile.TemporaryDirectory() as td:
            p1 = Path(td) / "a.jsonl.seekable.zst"
            make_seekable_file(p1, [(10, 100), (20, 250)], checksum=False)
            self.assertEqual(build_index.seek_table_total(p1), 350)

            p2 = Path(td) / "b.jsonl.seekable.zst"
            make_seekable_file(p2, [(5, 50), (15, 175)], checksum=True)
            self.assertEqual(build_index.seek_table_total(p2), 225)

    def test_seek_table_total_rejects_truncated_spoofed_and_reserved_bits(self):
        with tempfile.TemporaryDirectory() as td:
            # Too short
            short = Path(td) / "short.zst"
            short.write_bytes(b"12345")
            self.assertIsNone(build_index.seek_table_total(short))

            # Missing skippable frame magic
            bad_hdr = Path(td) / "bad_hdr.zst"
            make_seekable_file(bad_hdr, [(10, 100)], frame_magic=0xDEADBEEF)
            self.assertIsNone(build_index.seek_table_total(bad_hdr))

            # Mismatched frame size
            bad_sz = Path(td) / "bad_sz.zst"
            make_seekable_file(bad_sz, [(10, 100)], frame_size_override=999)
            self.assertIsNone(build_index.seek_table_total(bad_sz))

            # Reserved bits set in descriptor
            bad_desc = Path(td) / "bad_desc.zst"
            make_seekable_file(bad_desc, [(10, 100)], descriptor=0x04)
            self.assertIsNone(build_index.seek_table_total(bad_desc))

            # Spoofed huge num_frames in trailing 9 bytes (must not OOM)
            spoof = Path(td) / "spoof.zst"
            spoof.write_bytes(b"\x00" * 32 + struct.pack("<IBI", 0x40000000, 0, build_index.SEEKABLE_MAGIC))
            self.assertIsNone(build_index.seek_table_total(spoof))

    def test_create_db_sets_bulk_pragmas_and_schema_v2(self):
        with tempfile.TemporaryDirectory() as td:
            db = Path(td) / "test.db"
            conn = build_index.create_db(str(db))
            try:
                self.assertEqual(conn.execute("PRAGMA user_version").fetchone()[0], 2)
                self.assertEqual(conn.execute("PRAGMA journal_mode").fetchone()[0].lower(), "wal")
                self.assertEqual(conn.execute("PRAGMA cache_size").fetchone()[0], -262144)
                self.assertEqual(conn.execute("PRAGMA busy_timeout").fetchone()[0], 5000)
            finally:
                conn.close()

    def test_load_byte_offsets_ignores_torrent_resumes_and_uses_partial_index(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = Path(td)
            # .torrent file must be ignored even if it sorts before .jsonl.seekable.zst
            (td_path / "aa_byteoffsets.torrent").write_bytes(b"not zst")
            bo_zst = td_path / "zz_byteoffsets.jsonl.seekable.zst"
            bo_zst.write_bytes(b"placeholder")

            db = td_path / "index.db"
            conn = build_index.create_db(str(db))
            try:
                conn.execute(
                    "INSERT INTO records (id, aacid, title, author, isbn, lang, source, size_bytes, format, md5) "
                    "VALUES (1, 'a1', 'Book One', 'Author', '123', 'en', 'ia', 100, 'pdf', 'deadbeef')"
                )
                conn.commit()

                fake_records = [
                    {"metadata": {"md5": "deadbeef", "torrent_filename": "t1.torrent", "byte_start": {"$numberLong": "4096"}}}
                ]
                with mock.patch.object(build_index, "stream_zst_jsonl", return_value=iter(fake_records)) as mocked:
                    self.assertTrue(build_index.load_byte_offsets(td_path, conn))
                    mocked.assert_called_once_with(bo_zst)

                row = conn.execute("SELECT torrent, byte_start FROM records WHERE id=1").fetchone()
                self.assertEqual(row, ("t1.torrent", 4096))

                idx_sql = conn.execute(
                    "SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_records_md5'"
                ).fetchone()[0]
                self.assertIn("WHERE md5 != ''", idx_sql)

                plan = " ".join(
                    str(r) for r in conn.execute(
                        "EXPLAIN QUERY PLAN UPDATE records SET torrent=?, byte_start=? "
                        "WHERE md5=? AND md5 != '' AND torrent IS NULL",
                        ("t1.torrent", 0, "deadbeef"),
                    ).fetchall()
                )
                self.assertIn("idx_records_md5", plan)
                self.assertNotIn("SCAN records", plan)

                # Second call with force=False skips already-done byteoffsets file
                with mock.patch.object(build_index, "stream_zst_jsonl", side_effect=AssertionError("should skip")):
                    self.assertTrue(build_index.load_byte_offsets(td_path, conn, force=False))

                # New unmapped record + force=True maps only the new record
                conn.execute(
                    "INSERT INTO records (id, aacid, title, author, isbn, lang, source, size_bytes, format, md5) "
                    "VALUES (2, 'a2', 'Book Two', 'Author', '456', 'en', 'ia', 200, 'pdf', 'deadbeef')"
                )
                conn.commit()
                with mock.patch.object(build_index, "stream_zst_jsonl", return_value=iter(fake_records)):
                    self.assertTrue(build_index.load_byte_offsets(td_path, conn, force=True))
                row2 = conn.execute("SELECT torrent, byte_start FROM records WHERE id=2").fetchone()
                self.assertEqual(row2, ("t1.torrent", 4096))
            finally:
                conn.close()

    def test_index_new_rows_and_finalize_db_checkpoints_wal(self):
        with tempfile.TemporaryDirectory() as td:
            db = Path(td) / "fts.db"
            conn = build_index.create_db(str(db))
            conn.execute(
                "INSERT INTO records (id, aacid, title, author, isbn, lang, source, size_bytes, format, md5) "
                "VALUES (1, 'a1', 'Neuroscience Consciousness', 'Author', '9780', 'en', 'worldcat', 500, 'epub', '')"
            )
            conn.commit()
            added = build_index.index_new_rows(conn)
            self.assertEqual(added, 1)
            self.assertEqual(build_index.index_new_rows(conn), 0)

            build_index.finalize_db(conn, optimize_fts=True)

            wal_path = Path(str(db) + "-wal")
            self.assertTrue(not wal_path.exists() or wal_path.stat().st_size == 0)

            reopened = sqlite3.connect(str(db))
            try:
                hits = reopened.execute(
                    "SELECT title FROM records_fts WHERE records_fts MATCH 'neuroscience'"
                ).fetchall()
                self.assertEqual(hits, [("Neuroscience Consciousness",)])
            finally:
                reopened.close()

    def test_recover_partial_rolls_back_interrupted_file(self):
        with tempfile.TemporaryDirectory() as td:
            db = Path(td) / "recover.db"
            conn = build_index.create_db(str(db))
            try:
                conn.execute(
                    "INSERT INTO records (id, aacid, title, author, isbn, lang, source, size_bytes, format, md5) "
                    "VALUES (1, 'a1', 'Done Book', '', '', '', 'ia', 0, '', '')"
                )
                conn.execute(
                    "INSERT INTO records (id, aacid, title, author, isbn, lang, source, size_bytes, format, md5) "
                    "VALUES (2, 'a2', 'Partial Book', '', '', '', 'ia', 0, '', '')"
                )
                conn.execute("INSERT INTO process_log VALUES ('done.zst', 1, '2026-01-01T00:00:00Z', 1, 'done')")
                conn.execute("INSERT INTO process_log VALUES ('partial.zst', 0, NULL, 2, 'partial')")
                conn.commit()

                build_index.recover_partial(conn)

                ids = [r[0] for r in conn.execute("SELECT id FROM records").fetchall()]
                self.assertEqual(ids, [1])
                logs = [r[0] for r in conn.execute("SELECT filename FROM process_log").fetchall()]
                self.assertEqual(logs, ["done.zst"])
            finally:
                conn.close()


if __name__ == "__main__":
    unittest.main()
