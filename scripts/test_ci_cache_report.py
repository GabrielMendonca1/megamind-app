"""Offline CI cache report fixtures, no Rust toolchain required."""

from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from ci_cache_report import artifact_counts, cache_bytes, source_delta


class CacheReportTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_index_against_real_record_including_submodule(self):
        def git(work, *args):
            subprocess.run(['git', '-c', 'user.name=Fixture', '-c', 'user.email=test@localhost',
                            '-c', 'commit.gpgsign=false', *args], cwd=work, check=True,
                           stdout=subprocess.PIPE)

        git(self.root, 'init', '-q')
        sub = self.root / 'sub'
        sub.mkdir()
        git(sub, 'init', '-q')
        for work in (self.root, sub):
            for name in ('same name', 'edit', 'gone'):
                (work / name).write_text('old')
            git(work, 'add', 'same name', 'edit', 'gone')
        git(sub, 'commit', '-qm', 'fixture')
        git(self.root, 'submodule', 'add', './sub', 'sub')
        self.assertEqual(source_delta(self.root), {'tracked': 7, 'note': 'unavailable'})
        scripts = self.root / 'scripts'
        scripts.mkdir()
        script = shutil.copy(Path(__file__).with_name('ci-sources'), scripts)
        subprocess.run(['bash', script, 'record'], check=True)
        note = self.root / 'target/.ci-sources'
        original = note.read_bytes()
        for work in (sub, self.root):
            (work / 'gone').rename(work / 'new')
            (work / 'edit').write_text('new')
            git(work, 'add', '-A', '--', 'gone', 'new', 'edit')
        self.assertEqual(source_delta(self.root),
                         {'changed': 2, 'deleted': 2, 'added': 2, 'unchanged': 3})
        self.assertEqual(original, note.read_bytes())

    def test_sizes_exclude_links_and_non_cached_paths(self):
        cargo = self.root / '.cargo'
        target = self.root / 'target'
        for path in (target / 'debug', target / 'gpui-base-test/debug', target / 'other',
                     cargo / 'registry/index', cargo / 'registry/cache', cargo / 'git/db',
                     cargo / 'registry/src'):
            path.mkdir(parents=True)
            (path / 'item').write_bytes(b'abc')
        (target / 'debug/link').hardlink_to(target / 'debug/item')
        (target / 'vendor').symlink_to(cargo)
        self.assertEqual(cache_bytes(self.root, cargo), {
            'target/debug': 3, 'target/gpui-base-test': 3, 'target': 3,
            'registry/index': 3, 'registry/cache': 3, 'git/db': 3})

    def test_cargo_messages(self):
        log = self.root / 'build.jsonl'
        log.write_text('{"reason":"compiler-artifact","fresh":true}\n'
                       '{"reason":"compiler-artifact","fresh":false}\n'
                       '{"reason":"build-finished","success":true}\n')
        self.assertEqual(artifact_counts(log), {'fresh': 1, 'rebuilt': 1})
