import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from lab import Pair, Reject, check_profile, eligible, encode, synthetic
from recovery import Profile, snapshot
from transport import Wire, transfer


class Routes(unittest.TestCase):
    def setUp(self):
        key = Ed25519PrivateKey.generate()
        a = synthetic('2.1.0', bytes(range(256)) * 1024, key)
        b = synthetic('2.1.2', a.data + b'new', key)
        self.p = Pair(a, b, encode(a, b))
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cache = self.root / 'base'
        self.cache.write_bytes(a.data)
        self.stage = self.root / 'stage'
        self.stage.mkdir()
        self.wire = Wire()

    def route(self, **kw):
        return transfer(self.p, self.cache, self.stage, self.wire, **kw)[0]

    def test_threshold(self):
        self.assertTrue(eligible(70, 100))
        self.assertFalse(eligible(71, 100))

    def test_direct_skipped_release(self):
        self.assertEqual(self.route(), 'delta')
        self.assertEqual((self.stage / 'reconstructed').read_bytes(), self.p.target.data)
        self.assertNotIn('full', self.wire.counts)
        self.assertEqual(self.cache.read_bytes(), self.p.base.data)

    def test_missing(self):
        self.cache.unlink()
        self.assertEqual(self.route(), 'no_base')
        self.assertEqual(list(self.wire.counts), ['latest', 'full'])

    def test_corrupt_cache(self):
        self.cache.write_bytes(b'x' * len(self.p.base.data))
        self.assertEqual(self.route(), 'base_mismatch')
        self.assertNotIn('patch', self.wire.counts)

    def test_authenticated_patch_for_wrong_output(self):
        alternate = synthetic('2.1.2', self.p.base.data + b'bad', Ed25519PrivateKey.generate())
        self.p = Pair(self.p.base, self.p.target, encode(self.p.base, alternate))
        self.assertEqual(self.route(), 'patch_failed')
        self.assertEqual((self.stage / 'full').read_bytes(), self.p.target.data)
        self.assertFalse((self.stage / 'reconstructed').exists())

    def test_tamper(self):
        self.wire.fault = 'corrupt'
        self.assertEqual(self.route(), 'patch_failed')
        self.assertEqual([f.name for f in self.stage.iterdir()], ['full'])

    def test_interrupted_then_full(self):
        self.wire.fault = 'disconnect'
        self.assertEqual(self.route(), 'patch_failed')
        self.assertEqual(list(self.wire.counts), ['latest', 'policy', 'patch', 'full'])

    def test_offline(self):
        self.wire.fault = 'offline'
        with self.assertRaisesRegex(Reject, 'interrupted'):
            self.route()
        self.assertFalse(list(self.stage.iterdir()))

    def test_expiry_replay(self):
        for kwargs in [dict(floor=2), dict(now=200), dict(now=99)]:
            with self.assertRaisesRegex(Reject, 'stale'):
                self.p.authorize(**kwargs)

    def test_invalid_policy(self):
        self.p.sig = bytes(64)
        self.assertEqual(self.route(), 'patch_failed')
        self.assertNotIn('patch', self.wire.counts)

    def test_untrusted_target_stops(self):
        def bad_signature(_):
            raise InvalidSignature()
        self.p.target.verify = bad_signature
        with self.assertRaises(InvalidSignature):
            self.route()
        self.assertFalse(list(self.stage.iterdir()))
        self.assertEqual(list(self.wire.counts), ['latest', 'policy', 'patch', 'full'])

    def test_signed_unsupported_profile(self):
        key = Ed25519PrivateKey.generate()
        self.p = Pair(self.p.base, self.p.target, self.p.patch, key)
        self.p.meta = self.p.meta.replace(b'vcdiff-0', b'vcdiff-9')
        self.p.sig = key.sign(self.p.meta)
        self.assertEqual(self.route(), 'patch_failed')
        self.assertNotIn('patch', self.wire.counts)

    def test_bootstrap(self):
        key = Ed25519PrivateKey.generate()
        old = synthetic('2.0.2', self.p.base.data, key)
        self.p = Pair(old, self.p.base, encode(old, self.p.base))
        self.assertEqual(self.route(), 'bootstrap')
        self.assertEqual(list(self.wire.counts), ['latest', 'full'])

    def test_platform_and_edition(self):
        for index, value in enumerate(('connected', 'windows-aarch64', 'beta', 'msi')):
            context = list(self.p.target.context)
            context[index] = value
            self.p.target.context = tuple(context)
            with self.assertRaisesRegex(Reject, 'edition'):
                Pair(self.p.base, self.p.target, self.p.patch)

    def test_downgrade(self):
        with self.assertRaisesRegex(Reject, 'downgrade'):
            Pair(self.p.target, self.p.base, self.p.patch)

    def test_low_disk(self):
        with self.assertRaisesRegex(Reject, 'low_disk'):
            self.route(space=0)
        self.assertEqual(list(self.wire.counts), ['latest'])

    def test_profile(self):
        patch = self.p.patch
        for bad in [patch[:-1], patch + b'x', patch[:4] + b'\x01' + patch[5:],
                    patch[:5] + b'\x02' + patch[6:]]:
            with self.assertRaises(Reject):
                check_profile(bad, len(self.p.base.data), len(self.p.target.data))
        with self.assertRaises(Reject):
            check_profile(patch, len(self.p.base.data), 1)


class Recovery(unittest.TestCase):
    def setUp(self):
        self.p = Profile()
        self.addCleanup(self.p.cleanup)
        self.orig = snapshot(self.p.current)
        self.other = self.p.other.read_bytes()

    def tearDown(self):
        self.assertEqual(self.other, self.p.other.read_bytes())
        self.assertEqual(dict(snapshot(self.p.current)[1])['sync:offline-1'], 'pending')

    def edit(self, sql):
        with closing(sqlite3.connect(self.p.current)) as db:
            db.execute(sql)
            db.commit()

    def test_defer(self):
        for state in ['running', 'paused', 'review']:
            with self.assertRaisesRegex(Reject, 'defer'):
                self.p.prepare('target', focus=state)
        with self.assertRaisesRegex(Reject, 'defer'):
            self.p.prepare('target', flushed=False)
        with self.assertRaisesRegex(Reject, 'account'):
            self.p.prepare('target', owner='other')
        self.assertFalse(self.p.journal.exists())

    def test_interrupted_install_and_failed_launch(self):
        self.p.prepare('target')
        self.assertEqual(self.p.recover('target'), 'revalidate')
        self.p.replace('target')
        with self.assertRaisesRegex(Reject, 'busy'):
            self.p.replace('target')
        self.assertEqual(self.p.recover('target'), 'trusted_repair_available')
        for _ in range(2):
            self.assertEqual(self.p.restore_copy(), self.orig)
        self.assertEqual(snapshot(self.p.current), self.orig)

    def test_incompatible_schema(self):
        self.p.prepare('target')
        self.p.replace('target')
        self.edit('PRAGMA user_version=2')
        self.assertEqual(self.p.recover('target'), 'preserve_both_and_repair_forward')

    def test_post_upgrade_edits(self):
        self.p.prepare('target')
        self.p.replace('target')
        self.edit("UPDATE records SET value='new' WHERE id='note'")
        self.assertEqual(self.p.recover('target'), 'preserve_both_and_repair_forward')
        self.assertEqual(dict(snapshot(self.p.current)[1])['note'], 'new')
        self.assertEqual(snapshot(self.p.backup), self.orig)

    def test_stale_revision(self):
        self.p.prepare('target')
        self.edit("UPDATE records SET value='changed' WHERE id='note'")
        with self.assertRaisesRegex(Reject, 'changed'):
            self.p.replace('target')

    def test_damaged_backup(self):
        self.p.prepare('target')
        self.p.backup.write_bytes(b'incomplete')
        with self.assertRaisesRegex(Reject, 'binding'):
            self.p.replace('target')

    def test_healthy(self):
        self.p.prepare('target')
        self.p.replace('target')
        self.assertEqual(self.p.recover('target', healthy=True), 'healthy')
        self.assertEqual(self.p.recover('target'), 'healthy')
