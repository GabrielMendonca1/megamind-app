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


def cache_sizes(root, cargo):
    # Model independent archives in one metadata walk. A hard link shared by
    # two jobs costs bytes in both, but only once in the old combined cache.
    sizes = Counter()
    split = Counter(cargo=0)
    seen = set()
    target = root / 'target'
    jobs = {'debug': 'app', 'gpui-base-test': 'gpui'}
    archives = {job: job + '_with_cargo_and_note' for job in jobs.values()}

    def count(stat, scope):
        if stat.st_nlink > 1:
            key = scope, stat.st_dev, stat.st_ino
            if key in seen:
                return 0
            seen.add(key)
        return stat.st_size

    def scan(path, group, scopes):
        with os.scandir(path) as entries:
            for entry in entries:
                if entry.is_dir(follow_symlinks=False):
                    if path == target and entry.name in jobs:
                        job = jobs[entry.name]
                        split[job] = 0
                        scan(entry.path, 'target/' + entry.name, (job, archives[job]))
                    else:
                        scan(entry.path, group, scopes)
                elif entry.is_file(follow_symlinks=False):
                    stat = entry.stat(follow_symlinks=False)
                    sizes[group] += count(stat, 'combined')
                    buckets = scopes
                    if path == target and entry.name == '.ci-sources':
                        buckets = ('note', *archives.values())
                    if buckets:
                        split['union'] += count(stat, 'union')
                    for scope in buckets:
                        split[scope] += count(stat, scope)

    if not target.is_symlink() and target.is_dir():
        scan(target, 'target', ())
    if not cargo.is_symlink():
        for name in ('registry/index', 'registry/cache', 'git/db'):
            path = cargo / name
            if not path.parent.is_symlink() and not path.is_symlink() and path.is_dir():
                scan(path, name, ('cargo', *archives.values()))

    for job, archive in archives.items():
        if job not in split:
            del split[archive]
        else:
            split.setdefault(archive, 0)
    union = split.pop('union', 0)
    if archives.keys() <= split.keys():
        split['both_jobs'] = sum(split[name] for name in archives.values())
        split['overlap'] = split['both_jobs'] - union
    return {'bytes': dict(sizes), 'split_bytes': dict(split)}


def cache_bytes(root, cargo):
    return cache_sizes(root, cargo)['bytes']


def artifact_counts(log, packages=None):
    fresh = rebuilt = 0
    with log.open() as stream:
        for line in stream:
            event = json.loads(line)
            if event.get('reason') == 'compiler-artifact':
                if packages is not None and 'package_id' in event:
                    packages.add(event['package_id'])
                if event['fresh']:
                    fresh += 1
                else:
                    rebuilt += 1
    return {'fresh': fresh, 'rebuilt': rebuilt}


def artifact_report(logs):
    packages = [set(), set()] if len(logs) == 2 else [None] * len(logs)
    report = {'artifacts': {str(log): artifact_counts(log, ids)
                            for log, ids in zip(logs, packages)}}
    if len(logs) == 2:
        left, right = packages
        report['package_ids'] = {'first': len(left), 'second': len(right),
                                 'both': len(left & right)}
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('logs', nargs='*', type=Path, help='Cargo --message-format=json logs')
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    print(json.dumps({
        'sources': source_delta(root),
        **cache_sizes(root, Path.home() / '.cargo'),
        **artifact_report(args.logs),
    }, indent=2, sort_keys=True))
