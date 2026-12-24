"""Read-only assertions for the synthetic Windows Offline pairing run."""
import json
import sqlite3
from contextlib import closing


def workspace(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("Failed workspace integrity check")
        revision, data = db.execute(
            "SELECT revision, data FROM documents WHERE name='workspace'"
        ).fetchone()
        return revision, json.loads(data)


def check_first_merge(directory):
    backups = list(directory.glob("before-lan-*.sqlite"))
    if len(backups) != 1:
        raise ValueError("Expected one safety copy after the first reviewed merge")
    old_revision, before = workspace(backups[0])
    new_revision, after = workspace(directory / "studyflow.sqlite")
    title = "Native LAN record"
    if new_revision <= old_revision or any(t["title"] == title for t in before["tasks"]):
        raise ValueError("Missing pre-merge workspace")
    if sum(t["title"] == title for t in after["tasks"]) != 1:
        raise ValueError("Expected exactly one approved phone task")
    ids = [task["id"] for task in after["tasks"]]
    if len(set(ids)) != len(ids) or not {t["id"] for t in before["tasks"]}.issubset(ids):
        raise ValueError("Duplicated or lost Windows task after first merge")
