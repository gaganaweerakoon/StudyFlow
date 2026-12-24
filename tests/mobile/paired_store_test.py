import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from paired_store import check_first_import, first_import_snapshot


class PairedStoreTest(unittest.TestCase):
    def test_preserves_windows_revision_records_and_existing_copies(self):
        with TemporaryDirectory() as root:
            path = Path(root)
            windows = {"id": "pc", "title": "Windows test task"}
            phone = {"id": "mobile", "title": "Unpaired Android record"}

            def write(name, revision, tasks):
                db = sqlite3.connect(path / name)
                with db:
                    db.execute("CREATE TABLE IF NOT EXISTS documents(name TEXT PRIMARY KEY, revision INTEGER, data TEXT)")
                    db.execute("REPLACE INTO documents VALUES ('workspace',?,?)", (revision, json.dumps({"tasks": tasks})))
                db.close()

            write("studyflow.sqlite", 2, [windows])
            write("before-lan-existing.sqlite", 1, [windows])
            before = first_import_snapshot(path)
            check_first_import(path, before)
            for revision, tasks in [(3, [windows]), (2, [windows, phone]), (2, []), (2, [windows, windows])]:
                write("studyflow.sqlite", revision, tasks)
                with self.assertRaises(ValueError):
                    check_first_import(path, before)
            write("studyflow.sqlite", 2, [windows])
            write("before-lan-unexpected.sqlite", 2, [windows])
            with self.assertRaises(ValueError):
                check_first_import(path, before)


if __name__ == "__main__":
    unittest.main()
