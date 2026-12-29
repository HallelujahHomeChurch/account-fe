#!/usr/bin/env python3
"""Freeze, verify, and decrypt an exact Account frontend candidate."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile


CONFIG = ('VITE_TURNSTILE_SITE_KEY', 'VITE_SENTRY_DSN', 'VITE_SENTRY_ENVIRONMENT',
          'SENTRY_BUILD_SOURCEMAPS', 'CI_RELEASE_ARTIFACT_RECIPIENT')


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def inventory(root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError('Missing artifact directory')
    files = {}
    for path in sorted(root.rglob('*')):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise ValueError('Unexpected artifact file type')
        if path.is_file():
            files[path.relative_to(root).as_posix()] = digest(path)
    return files


def config_hash():
    values = {key: os.environ.get(key, '') for key in CONFIG}
    return hashlib.sha256(json.dumps(values, sort_keys=True).encode()).hexdigest()


def encrypted_maps(dist, output):
    recipient = os.environ['CI_RELEASE_ARTIFACT_RECIPIENT']
    if not re.fullmatch(r'age1[0-9a-z]{58}', recipient):
        raise ValueError('Missing or invalid release artifact encryption recipient')
    # The archive is outside the upload directory and only ciphertext reaches candidate/.
    with tempfile.TemporaryFile() as archive:
        with tarfile.open(fileobj=archive, mode='w') as tar:
            tar.add(dist / 'assets', arcname='assets')
        archive.seek(0)
        subprocess.run(['age', '-r', recipient, '-o', str(output)], stdin=archive, check=True)


def identity(tested, run, attempt):
    if not re.fullmatch(r'[0-9a-f]{40}', tested) or not all(re.fullmatch(r'[1-9][0-9]*', value) for value in (run, attempt)):
        raise ValueError('Invalid tested release identity')
    return f'{tested}-{run}-{attempt}'


def marker(site, expected):
    html = (site / 'index.html').read_text()
    if re.findall(r'<meta name="hhc-app-release" content="([^"<>]+)"\s*/?>', html) != [expected]:
        raise ValueError('Frontend release marker differs from tested identity')


def freeze(dist, candidate):
    tested, run, attempt = (os.environ[key] for key in ('GITHUB_SHA', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT'))
    release_id = identity(tested, run, attempt)
    marker(dist, release_id)
    files = inventory(dist)
    maps = [name for name in files if name.lower().endswith('.map')]
    candidate.mkdir()
    maps_enabled = os.environ['SENTRY_BUILD_SOURCEMAPS'] == 'true'
    if bool(maps) != maps_enabled or any(not name.startswith('assets/') for name in maps):
        raise ValueError('Unexpected source-map presence or location')
    ciphertext = None
    if maps_enabled:
        encrypted_maps(dist, candidate / 'maps.age')
        ciphertext = digest(candidate / 'maps.age')
    for name in maps:
        (dist / name).unlink()
    shutil.move(dist, candidate / 'site')
    manifest = {'tested_commit': tested, 'run_id': run, 'run_attempt': attempt, 'release_id': release_id,
                'config_sha256': config_hash(), 'site': inventory(candidate / 'site'), 'maps_sha256': ciphertext}
    (candidate / 'manifest.json').write_text(json.dumps(manifest, sort_keys=True, indent=2) + '\n')


def verify(candidate, tested, run, attempt):
    manifest = json.loads((candidate / 'manifest.json').read_text())
    expected = identity(tested, run, attempt)
    if (manifest['tested_commit'], manifest['run_id'], manifest['run_attempt'], manifest['release_id']) != (tested, run, attempt, expected):
        raise ValueError('Artifact identity differs from admitted CI')
    if manifest['config_sha256'] != config_hash():
        raise ValueError('Production build configuration changed')
    site = candidate / 'site'
    files = inventory(site)
    if files != manifest['site'] or any(name.lower().endswith('.map') for name in files):
        raise ValueError('Public site manifest mismatch or source-map disclosure')
    marker(site, expected)
    maps = os.environ['SENTRY_BUILD_SOURCEMAPS'] == 'true'
    expected_entries = {'manifest.json', 'site', *(['maps.age'] if maps else [])}
    if {path.name for path in candidate.iterdir()} != expected_entries:
        raise ValueError('Unexpected release artifact contents')
    if maps:
        if (candidate / 'maps.age').is_symlink() or digest(candidate / 'maps.age') != manifest['maps_sha256']:
            raise ValueError('Encrypted map artifact digest mismatch')
    elif manifest['maps_sha256'] is not None:
        raise ValueError('Unexpected encrypted maps')
    return manifest


def decrypt(candidate, target, tested, run, attempt):
    manifest = verify(candidate, tested, run, attempt)
    if not manifest['maps_sha256']:
        raise ValueError('No private source-map artifact')
    target.mkdir(mode=0o700)
    with tempfile.TemporaryFile() as archive:
        result = subprocess.run(['age', '-d', '-i', '-', str(candidate / 'maps.age')],
                                input=(os.environ['CI_RELEASE_ARTIFACT_IDENTITY'].strip() + '\n').encode(),
                                stdout=archive, stderr=subprocess.DEVNULL)
        if result.returncode:
            raise ValueError('Source-map artifact decryption failed')
        archive.seek(0)
        with tarfile.open(fileobj=archive) as tar:
            if any(not (member.isfile() or member.isdir()) or not (member.name == 'assets' or member.name.startswith('assets/'))
                   for member in tar.getmembers()):
                raise ValueError('Unexpected source-map archive member')
            tar.extractall(target, filter='data')
    files = inventory(target)
    assets = {name: checksum for name, checksum in manifest['site'].items() if name.startswith('assets/')}
    if {name: checksum for name, checksum in files.items() if not name.lower().endswith('.map')} != assets or not any(name.lower().endswith('.map') for name in files):
        raise ValueError('Private maps do not match the public client assets')


if __name__ == '__main__':
    try:
        action, *args = sys.argv[1:]
        if action == 'freeze':
            freeze(*map(Path, args))
        elif action == 'verify':
            verify(Path(args[0]), *args[1:])
        elif action == 'decrypt':
            decrypt(Path(args[0]), Path(args[1]), *args[2:])
        else:
            raise ValueError('Unknown release-artifact operation')
    except (KeyError, OSError, ValueError, subprocess.SubprocessError, tarfile.TarError) as error:
        sys.exit(f'Release artifact rejected: {error}')
