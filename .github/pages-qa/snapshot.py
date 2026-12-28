"""Back up the last successful deployment before allowing a new one."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import time
import urllib.request
import zipfile

from check import require, validate_archive


LIVE = 'https://nikavoosi.github.io/leadomx-demo/'
GENERATED = ('index.html', 'fonts/common-1.woff2', 'fonts/common-2.woff2',
             'fonts/ui-2.woff2', 'images/bag-320.webp', 'images/bag-460.webp',
             'images/bag-640.webp')


def api(path):
    return json.loads(subprocess.check_output(
        ['gh', 'api', 'repos/' + os.environ['GITHUB_REPOSITORY'] + path]))


def deployed_revision(get=api):
    # A rejected or failed deployment may be newer than the live site.
    for deployment in get('/deployments?environment=github-pages&per_page=100'):
        statuses = get('/deployments/' + str(deployment['id']) + '/statuses')
        if not statuses or statuses[0]['state'] in ('failure', 'error', 'inactive'):
            continue
        require(statuses[0]['state'] == 'success', 'A Pages deployment is unresolved')
        sha = deployment['sha']
        require(deployment['ref'] in ('main', 'refs/heads/main') and
                re.fullmatch('[a-f0-9]{40}', sha), 'Unexpected Pages revision')
        return sha
    raise ValueError('No verified live release to back up')


def live(path):
    url = LIVE + ('' if path == 'index.html' else path)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=20) as response:
                require(response.status == 200 and response.url == url, 'Unexpected live URL')
                data = response.read()
                require(data, 'Empty live asset ' + path)
                return data
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def checksum(data):
    return hashlib.sha256(data).hexdigest()


def changes(previous, candidate):
    return sorted(name for name in previous.keys() | candidate.keys()
                  if name != 'icon-license.txt' and previous.get(name) != candidate.get(name))


def snapshot(previous, candidate, directory, fetch=live):
    require(re.fullmatch('[a-f0-9]{40}', previous), 'Invalid release identifier')
    directory.mkdir()
    source = directory / 'source.zip'
    subprocess.run(['git', 'archive', '--format=zip', '-o', str(source), previous], check=True)
    with zipfile.ZipFile(source) as repo:
        require(repo.testzip() is None, 'Invalid source backup')
        raw = repo.read('site.zip')
        require(raw == subprocess.check_output(['git', 'show', previous + ':site.zip']),
                'Source backup does not match the deployed revision')
        if 'site.zip.sha256' in repo.namelist():
            require(repo.read('site.zip.sha256').decode().split() == [checksum(raw), 'site.zip'],
                    'Unexpected previous site checksum')
        marker = '.github/pages-build/studio.json'
        studio = json.loads(repo.read(marker)) if marker in repo.namelist() else None
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        validate_archive(archive)
        files = {f.filename: archive.read(f) for f in archive.infolist() if not f.is_dir()}
    if studio is not None:
        prefix = studio['prefix']
        require(re.fullmatch(r'studio-[a-f0-9]{8}', prefix), 'Unexpected Studio release')
        def check_file(item):
            path, expected = item
            require(re.fullmatch(r'(?:index\.html|(?:assets|images|views|fonts)/[\w-]+\.\w+)', path),
                    'Unexpected Studio file')
            key = prefix + '/' + path
            require(checksum(files[key]) == expected and files[key] == fetch(key),
                    'Live Studio asset drift: ' + path)
        with ThreadPoolExecutor(max_workers=4) as workers:
            list(workers.map(check_file, studio['files'].items()))
    # The static builder replaces the entry page and adds six generated assets.
    for name in ['site.css', 'app.js', 'content.js']:
        require(files[name] == fetch(name), 'Live source drift: ' + name)
    for name in GENERATED:
        data = fetch(name)
        if name.endswith('.woff2'):
            require(data.startswith(b'wOF2'), 'Invalid font')
        elif name.endswith('.webp'):
            require(data[8:12] == b'WEBP', 'Invalid image')
        elif studio is not None:
            require(data == files[studio['prefix'] + '/index.html'], 'Live Studio entry mismatch')
        else:
            require(b'<main id="main"' in data and b'</html>' in data, 'Invalid live HTML')
        files[name] = data
    public = directory / 'public.zip'
    with zipfile.ZipFile(public, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    with zipfile.ZipFile(public) as archive:
        validate_archive(archive)
        require(set(archive.namelist()) == set(files)
                and all(archive.read(k) == v for k, v in files.items()), 'Backup readback failed')
    next_files = {p.relative_to(candidate).as_posix(): p.read_bytes()
                  for p in candidate.rglob('*') if p.is_file()}
    changed = changes(files, next_files)
    record = dict(previous=previous, candidate=os.environ['GITHUB_SHA'],
                  source_sha256=checksum(source.read_bytes()), public_sha256=checksum(public.read_bytes()),
                  files=len(files), changed=changed, owner_required=bool(changed))
    (directory / 'manifest.json').write_text(json.dumps(record, indent=2))
    print('Previous release:', previous, 'Verified backup files:', len(files),
          'Changed public files:', len(changed))
    return record


if __name__ == '__main__':
    previous = deployed_revision()
    result = snapshot(previous, Path('public'), Path('rollback'))
    require(previous == deployed_revision(), 'Live release changed during backup')
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        print('sensitive=' + json.dumps(result['owner_required']), file=output)
        print('previous=' + previous, file=output)
    with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as output:
        print('### Verified rollback copy\n', file=output)
        print('Previous release', previous, '·', result['files'], 'files\n', file=output)
        print('Public archive SHA-256', result['public_sha256'], '\n', file=output)
        print('Changed public files requiring owner review:', len(result['changed']), file=output)
        for name in result['changed'][:40]:
            print(' -', re.sub(r'[^a-zA-Z0-9._/-]', '_', name), file=output)
