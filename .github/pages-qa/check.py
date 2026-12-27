"""Shared release checks for pull requests and the exact Pages artifact."""
import hashlib
import json
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import zipfile

BUILD = Path('.github/pages-build')
QA = Path('.github/pages-qa')
SITE = Path('site.zip')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def command(*args, cwd='.'):
    print('>', *args, flush=True)
    subprocess.run(args, cwd=cwd, check=True)


def validate_lock(folder):
    pkg = json.loads((folder / 'package.json').read_bytes())
    lock = json.loads((folder / 'package-lock.json').read_bytes())
    require(lock['lockfileVersion'] == 3, 'Unexpected lockfile format')
    entries = lock['packages']
    for key in ('dependencies', 'devDependencies'):
        require(pkg.get(key) == entries[''].get(key), 'Manifest and lockfile disagree')
    for name, entry in entries.items():
        if not name:
            continue
        require(entry['resolved'].startswith('https://registry.npmjs.org/') and
                entry['integrity'].startswith('sha512-'), 'Unverified dependency: ' + name)
    return entries


def check_dependencies():
    npm = shutil.which('npm.cmd' if sys.platform == 'win32' else 'npm')
    build, tests = validate_lock(BUILD), validate_lock(QA)
    for name, version in build['']['dependencies'].items():
        key = 'node_modules/' + name
        require(build[key]['version'] == tests[key]['version'] == version,
                'Divergent tool versions: ' + name)
    for folder in (BUILD, QA):
        command(npm, 'ci', '--include=dev', '--include=optional', '--ignore-scripts',
                '--no-fund', '--no-audit', '--engine-strict', cwd=folder)
        command(npm, 'audit', '--include=dev', '--include=optional', '--ignore-scripts',
                '--audit-level=low', '--registry=https://registry.npmjs.org/', cwd=folder)


def validate_archive(archive):
    seen = set()
    for entry in archive.infolist():
        name = entry.filename
        require(name and not name.startswith('/') and '\\' not in name and ':' not in name
                and all(part not in ('', '.', '..') for part in name.rstrip('/').split('/'))
                and not stat.S_ISLNK(entry.external_attr >> 16)
                and name.casefold() not in seen, 'Invalid archive entry: ' + name)
        seen.add(name.casefold())
    require({'app.js', 'index.html', 'content.js', 'site.css'} <= seen, 'Incomplete site')
    require(archive.testzip() is None, 'Invalid ZIP checksum')


def build():
    expected = Path('site.zip.sha256').read_text().split()
    require(expected == [hashlib.sha256(SITE.read_bytes()).hexdigest(), SITE.name],
            'The site archive does not match the reviewed checksum')
    target = Path('public')
    target.mkdir()
    with zipfile.ZipFile(SITE) as archive:
        validate_archive(archive)
        archive.extractall(target)
    command('node', str((BUILD / 'build.mjs').resolve()), cwd=target)
    command('node', str(QA / 'smoke.mjs'))


if __name__ == '__main__':
    command(sys.executable, str(QA / 'test_release.py'))
    check_dependencies()
    build()
