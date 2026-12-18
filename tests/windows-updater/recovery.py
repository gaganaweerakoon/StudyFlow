"""Disposable SQLite contract double for C/A. Never opens a StudyFlow installation."""
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from lab import digest, require


def snapshot(path):
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        require(db.execute('PRAGMA quick_check').fetchall() == [('ok',)], 'integrity')
        schema = db.execute('PRAGMA user_version').fetchone()[0]
        rows = db.execute('SELECT * FROM records ORDER BY id').fetchall()
        return schema, rows


class Profile(TemporaryDirectory):
    """Single-owner fixture, with a second account isolated outside the backup."""
    def __init__(self):
        super().__init__()
        root = Path(self.name)
        self.current = root / 'student.sqlite'
        self.backup = root / 'snapshot.sqlite'
        self.journal = root / 'transaction'
        self.other = root / 'other.sqlite'
        for file, owner in [(self.current, 'student'), (self.other, 'other')]:
            with closing(sqlite3.connect(file)) as db:
                db.executescript('PRAGMA user_version=1; CREATE TABLE records(id TEXT PRIMARY KEY, value TEXT);')
                db.executemany('INSERT INTO records VALUES (?, ?)', [
                    ('owner', owner), ('note', 'draft'), ('grant', 'earned-once'), ('equipped', 'item'),
                    ('sync:offline-1', 'pending'), ('preferences', 'quiet')])
                db.commit()

    def record(self, state, target):
        tmp = self.journal.with_suffix('.tmp')
        with tmp.open('w') as f:
            json.dump(dict(state=state, target=target, backup=digest(self.backup.read_bytes())), f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, self.journal)

    def prepare(self, target, focus='idle', flushed=True, owner='student'):
        require(focus == 'idle' and flushed, 'defer')
        require(not self.journal.exists(), 'busy')
        original = snapshot(self.current)
        require(dict(original[1])['owner'] == owner, 'account')
        with closing(sqlite3.connect(self.current)) as db:
            db.execute('VACUUM INTO ?', (str(self.backup),))
        require(snapshot(self.backup) == original, 'backup')
        self.record('prepared', target)

    def read(self, target):
        j = json.loads(self.journal.read_text())
        require(j['target'] == target and digest(self.backup.read_bytes()) == j['backup'], 'binding')
        return j['state']

    def replace(self, target):
        require(self.read(target) == 'prepared', 'busy')
        require(snapshot(self.current) == snapshot(self.backup), 'changed')
        self.record('replacing', target)  # simulated handoff only

    def recover(self, target, healthy=False):
        phase = self.read(target)
        if phase == 'healthy':
            return 'healthy'
        if phase == 'prepared':
            return 'revalidate'
        current, saved = snapshot(self.current), snapshot(self.backup)
        if healthy:
            require(current[1] == saved[1], 'health')
            self.record('healthy', target)
            return 'healthy'
        if current[0] > saved[0] or current[1] != saved[1]:
            return 'preserve_both_and_repair_forward'
        return 'trusted_repair_available'

    def restore_copy(self):
        # Recovery is rehearsed in a separate directory. Never overwrite the active DB.
        dest = self.current.with_name('restore-test.sqlite')
        with closing(sqlite3.connect(self.backup)) as src, closing(sqlite3.connect(dest)) as out:
            src.backup(out)
        require(snapshot(dest) == snapshot(self.backup), 'restore')
        return snapshot(dest)
