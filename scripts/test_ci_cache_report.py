"""Offline CI cache report fixtures, no Rust toolchain required."""

from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from ci_cache_report import artifact_counts, artifact_report, cache_bytes, cache_sizes, source_delta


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

    def test_split_counts_shared_inputs_per_job_but_not_other_target_files(self):
        target = self.root / 'target'
        cargo = self.root / '.cargo'
        app = target / 'debug/deps'
        base = target / 'gpui-base-test/debug/deps'
        for path in (app, base, cargo / 'registry/cache', cargo / 'git/db'):
            path.mkdir(parents=True)
        (app / 'lib').write_bytes(b'app')
        (app / 'alias').hardlink_to(app / 'lib')
        (base / 'alias').hardlink_to(app / 'lib')
        (base / 'lib').write_bytes(b'base')
        (target / '.ci-sources').write_bytes(b'note')
        (target / 'unrelated').write_bytes(b'ignore')
        (cargo / 'registry/cache/item').write_bytes(b'crate')
        (cargo / 'git/db/item').write_bytes(b'git')
        report = cache_sizes(self.root, cargo)
        self.assertEqual(sum(report['bytes'].values()), 25)
        self.assertEqual(report['split_bytes'], {
            'app': 3, 'gpui': 7, 'cargo': 8, 'note': 4,
            'app_with_cargo_and_note': 15, 'gpui_with_cargo_and_note': 19,
            'both_jobs': 34, 'overlap': 15})

    def test_partial_restore_does_not_project_missing_job_or_follow_symlinks(self):
        target = self.root / 'target'
        cargo = self.root / '.cargo'
        self.assertEqual(cache_sizes(self.root, cargo)['split_bytes'], {'cargo': 0})
        app = target / 'debug'
        app.mkdir(parents=True)
        (app / 'item').write_bytes(b'app')
        (app / 'cycle').symlink_to(target)
        (target / '.ci-sources').symlink_to(app / 'item')
        (target / 'gpui-base-test').symlink_to(app)
        (target / 'registry/cache').mkdir(parents=True)
        (target / 'registry/cache/item').write_bytes(b'ignore')
        cargo.symlink_to(target)
        self.assertEqual(cache_sizes(self.root, cargo)['split_bytes'], {
            'cargo': 0, 'app': 3, 'app_with_cargo_and_note': 3})

    def test_package_overlap_counts_distinct_ids_not_events(self):
        app = self.root / 'app.jsonl'
        base = self.root / 'base.jsonl'
        common = '{"reason":"compiler-artifact","fresh":true,"package_id":"a@1"}\n'
        app.write_text(common * 2 + common.replace('a@1', 'b@1'))
        base.write_text(common.replace('true', 'false') + common.replace('a@1', 'b@2'))
        report = artifact_report([app, base])
        self.assertEqual(report['package_ids'], {'first': 2, 'second': 2, 'both': 1})
        self.assertEqual(report['artifacts'][str(app)], {'fresh': 3, 'rebuilt': 0})
        self.assertEqual(report['artifacts'][str(base)], {'fresh': 1, 'rebuilt': 1})
        self.assertNotIn('package_ids', artifact_report([base]))

    def test_cargo_messages(self):
        log = self.root / 'build.jsonl'
        log.write_text('{"reason":"compiler-artifact","fresh":true}\n'
                       '{"reason":"compiler-artifact","fresh":false}\n'
                       '{"reason":"build-finished","success":true}\n')
        self.assertEqual(artifact_counts(log), {'fresh': 1, 'rebuilt': 1})
