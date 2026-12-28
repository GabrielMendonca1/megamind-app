"""Read-only Linux CI cache diagnostics. See docs/ci-speed.md."""

import argparse
from collections import Counter
import json
import os
from pathlib import Path
import subprocess


def source_delta(root):
    # Match ci-sources record, including Git's path quoting and submodule index.
    raw = subprocess.check_output(['git', 'ls-files', '-s', '--recurse-submodules'], cwd=root)
    current = {}
    for row in raw.splitlines():
        meta, path = row.split(b'\t', 1)
        current[path] = meta.split()[1]

    note = root / 'target/.ci-sources'
    if note.parent.is_symlink() or note.is_symlink() or not note.is_file():
        return {'tracked': len(current), 'note': 'unavailable'}
    previous = {}
    for row in note.read_bytes().splitlines():
        blob, path = row.split(b'\t', 1)
        previous[path] = blob
    common = current.keys() & previous.keys()
    changed = sum(current[p] != previous[p] for p in common)
    return {'unchanged': len(common) - changed, 'changed': changed,
            'added': len(current.keys() - previous.keys()),
            'deleted': len(previous.keys() - current.keys())}


def cache_bytes(root, cargo):
    # Count hard-linked artifacts once, never traverse test-base's vendor links.
    seen = set()
    sizes = Counter()

    def scan(path, group):
        with os.scandir(path) as entries:
            for entry in entries:
                bucket = group
                if path == target and entry.name in ('debug', 'gpui-base-test'):
                    bucket = 'target/' + entry.name
                if entry.is_dir(follow_symlinks=False):
                    scan(entry.path, bucket)
                elif entry.is_file(follow_symlinks=False):
                    stat = entry.stat(follow_symlinks=False)
                    if stat.st_nlink > 1:
                        key = stat.st_dev, stat.st_ino
                        if key in seen:
                            continue
                        seen.add(key)
                    sizes[bucket] += stat.st_size

    target = root / 'target'
    if not target.is_symlink() and target.is_dir():
        scan(target, 'target')
    for name in ('registry/index', 'registry/cache', 'git/db'):
        path = cargo / name
        if not path.parent.is_symlink() and not path.is_symlink() and path.is_dir():
            scan(path, name)
    return dict(sizes)


def artifact_counts(log):
    fresh = rebuilt = 0
    with log.open() as stream:
        for line in stream:
            event = json.loads(line)
            if event.get('reason') == 'compiler-artifact':
                if event['fresh']:
                    fresh += 1
                else:
                    rebuilt += 1
    return {'fresh': fresh, 'rebuilt': rebuilt}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('logs', nargs='*', type=Path, help='Cargo --message-format=json logs')
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    print(json.dumps({
        'sources': source_delta(root),
        'bytes': cache_bytes(root, Path.home() / '.cargo'),
        'artifacts': {str(log): artifact_counts(log) for log in args.logs},
    }, indent=2, sort_keys=True))
