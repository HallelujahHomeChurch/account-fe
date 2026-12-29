#!/usr/bin/env python3
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('artifact', Path(__file__).with_name('release-artifact.py'))
artifact = importlib.util.module_from_spec(spec)
spec.loader.exec_module(artifact)
TESTED, RUN, ATTEMPT = 'a' * 40, '100', '1'


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.dist, self.candidate = self.root / 'dist', self.root / 'candidate'
        self.dist.mkdir()
        (self.dist / 'assets').mkdir()
        (self.dist / '.well-known').mkdir()
        (self.dist / '.well-known/security.txt').write_text('security')
        (self.dist / 'index.html').write_text(f'<meta name="hhc-app-release" content="{TESTED}-{RUN}-{ATTEMPT}">')
        (self.dist / 'assets/app.js').write_text('fixture-public-js')
        env = dict.fromkeys(artifact.CONFIG, '')
        env.update(GITHUB_SHA=TESTED, GITHUB_RUN_ID=RUN, GITHUB_RUN_ATTEMPT=ATTEMPT, SENTRY_BUILD_SOURCEMAPS='false')
        patcher = patch.dict(os.environ, env)
        patcher.start()
        self.addCleanup(patcher.stop)

    def verify(self):
        return artifact.verify(self.candidate, TESTED, RUN, ATTEMPT)

    def test_exact_manifest_and_config_identity(self):
        artifact.freeze(self.dist, self.candidate)
        self.assertEqual(self.verify()['site']['.well-known/security.txt'], artifact.digest(self.candidate / 'site/.well-known/security.txt'))
        with patch.dict(os.environ, {'VITE_TURNSTILE_SITE_KEY': 'changed'}), self.assertRaises(ValueError):
            self.verify()
        with self.assertRaises(ValueError):
            artifact.verify(self.candidate, TESTED, RUN, '2')
        (self.candidate / 'site/assets/app.js').write_text('tampered')
        with self.assertRaises(ValueError):
            self.verify()

    def test_map_disclosure_and_extra_files_rejected(self):
        (self.dist / 'assets/app.js.map').write_text('private')
        with self.assertRaises(ValueError):
            artifact.freeze(self.dist, self.candidate)
        self.candidate.rmdir()
        (self.dist / 'assets/app.js.map').unlink()
        artifact.freeze(self.dist, self.candidate)
        (self.candidate / 'site/assets/leak.map').write_text('private')
        with self.assertRaises(ValueError):
            self.verify()

    def test_encrypted_maps_are_exact_and_private(self):
        key = subprocess.run(['age-keygen'], capture_output=True, text=True, check=True).stdout
        recipient = subprocess.run(['age-keygen', '-y'], input=key, capture_output=True, text=True, check=True).stdout.strip()
        with patch.dict(os.environ, {'CI_RELEASE_ARTIFACT_RECIPIENT': recipient, 'CI_RELEASE_ARTIFACT_IDENTITY': key,
                                     'SENTRY_BUILD_SOURCEMAPS': 'true'}):
            (self.dist / 'assets/app.js.map').write_text('private fixture map')
            artifact.freeze(self.dist, self.candidate)
            self.verify()
            self.assertFalse(list((self.candidate / 'site').rglob('*.map')))
            self.assertNotIn(b'private fixture map', (self.candidate / 'maps.age').read_bytes())
            target = self.root / 'maps'
            artifact.decrypt(self.candidate, target, TESTED, RUN, ATTEMPT)
            self.assertEqual((target / 'assets/app.js.map').read_text(), 'private fixture map')
            self.assertEqual((target / 'assets/app.js').read_bytes(), (self.candidate / 'site/assets/app.js').read_bytes())
            with patch.dict(os.environ, {'CI_RELEASE_ARTIFACT_IDENTITY': 'wrong key'}), self.assertRaises(ValueError):
                artifact.decrypt(self.candidate, self.root / 'wrong', TESTED, RUN, ATTEMPT)
            (self.candidate / 'maps.age').write_bytes(b'tampered')
            with self.assertRaises(ValueError):
                self.verify()


if __name__ == '__main__':
    unittest.main()
