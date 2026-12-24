import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from paired_store import check_first_merge


class PairedStoreTest(unittest.TestCase):
    def test_requires_verified_backup_and_single_approved_copy(self):
        with TemporaryDirectory() as root:
            path = Path(root)
            original = {"id": "pc", "title": "Original"}
            phone = {"id": "mobile", "title": "Native LAN record"}

            def write(name, revision, tasks):
                db = sqlite3.connect(path / name)
                with db:
                    db.execute("CREATE TABLE IF NOT EXISTS documents(name TEXT PRIMARY KEY, revision INTEGER, data TEXT)")
                    db.execute("REPLACE INTO documents VALUES ('workspace',?,?)", (revision, json.dumps({"tasks": tasks})))
                db.close()

            write("studyflow.sqlite", 2, [original, phone])
            with self.assertRaises(ValueError):
                check_first_merge(path)
            write("before-lan-test.sqlite", 1, [original])
            check_first_merge(path)
            for revision, tasks in [(1, [original, phone]), (2, [phone]), (2, [original, phone, phone]), (2, [original])]:
                write("studyflow.sqlite", revision, tasks)
                with self.assertRaises(ValueError):
                    check_first_merge(path)


if __name__ == "__main__":
    unittest.main()
