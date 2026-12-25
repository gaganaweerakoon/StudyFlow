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


def first_import_snapshot(directory):
    revision, data = workspace(directory / "studyflow.sqlite")
    tasks = data["tasks"]
    if sum(task["title"] == "Windows test task" for task in tasks) != 1:
        raise ValueError("The synthetic Windows seed must be durably saved before pairing")
    if any(task["title"] == "Unpaired Android record" for task in tasks):
        raise ValueError("The unpaired Android task appeared in Windows")
    return {"revision": revision, "data": data,
            "copies": sorted(item.name for item in directory.glob("before-lan-*.sqlite"))}


def check_first_import(directory, before):
    after = first_import_snapshot(directory)
    if after != before:
        fields = sorted(key for key in before["data"].keys() | after["data"].keys()
                        if key not in before["data"] or key not in after["data"]
                        or before["data"][key] != after["data"][key])
        raise ValueError(
            f"First import changed Windows: fields={fields}, "
            f"revision changed={after['revision'] != before['revision']}, "
            f"copies changed={after['copies'] != before['copies']}"
        )
