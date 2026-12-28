# Linux desktop CI cache

**Decision:** measure before pruning. The reported 1–3 minute restore is for
an archive, not necessarily Rust recompilation. `scripts/ci-sources` runs
*after* extraction, also serves release builds, and can't reduce transfer
size. Changing its timestamp rules risks missing rebuilds. The diagnostic
below does not restore, touch, save or invalidate anything.

## Evidence

- At `f829359`, the app and GPUI test lockfiles contain 966 and 812 distinct
  external `(name, version, source)` tuples respectively; **788 overlap**.
  Count the `[[package]]` entries with a `source` in `Cargo.lock` and
  `scripts/gpui-base.Cargo.lock` and intersect those sets. This includes
  other platforms and optional dependencies, not 788 proven duplicate builds.
- The app uses `target/debug`; `scripts/test-base` explicitly selects
  `target/gpui-base-test`. Even identical dependencies cannot reuse artifacts
  across these roots. Within each root, the test invocation after `--no-run`
  can reuse artifacts; counting Cargo invocations alone overstates rebuilds.
- The Linux cache includes **both** roots plus the rest of `target`, registry
  index, crate archives and Git databases. Local macOS sample: 55,959,577,
  214,761,273 and 781,005,188 bytes respectively for the three Cargo home
  paths. This is a shared developer cache, not a Linux CI size estimate.
  The clean worktree had no target or source note and 1,867 indexed files
  with Ghostty uninitialized. No remote timings, Rust builds or speedups
  were measured.

## Read-only probe

On a clean checkout with the CI submodules initialized, run after cache
extraction **before recording a new note** and again after compilation:

```sh
python3 scripts/ci_cache_report.py
python3 -B -m unittest discover -s scripts -p test_ci_cache_report.py
```

`bytes` counts regular file lengths once per inode, skipping symlinks;
`target` means the remainder after the two named subtrees. Empty or absent
paths are omitted. These are not compressed bytes. `sources` compares the
recursive Git index with `target/.ci-sources`, not unstaged edits or Cargo
fingerprints. An uninitialized submodule omits its files. No note means
unknown freshness, not a hit.

For a future controlled Linux comparison, capture stdout from each existing
`--no-run` invocation with `--message-format=json` added, keeping stderr and
exit status intact. Pass the separate JSONL files to the probe, e.g.
`python3 scripts/ci_cache_report.py app.jsonl base.jsonl`. It counts Cargo
`compiler-artifact` events by `fresh`, not unique crates or CPU time. Compare
cold, exact, source-only and dependency-change restores on equivalent hosted
runners. Record archive bytes and restore seconds from the cache action,
then compile and test seconds separately. Compare median end-to-end time;
smaller archives can cost more in recompilation.

## Proposed experiment, not enabled

1. Split Linux download paths (`~/.cargo/registry/{index,cache}` and
   `~/.cargo/git/db`) from compiled outputs. Key downloads by a separate
   namespace, platform, toolchain and both lockfiles so a vendor edit doesn't
   require another copy. Check whether the extra archive overhead pays off.
2. Trial a new Linux-only target namespace with `target/debug`,
   `target/gpui-base-test/debug` and `target/.ci-sources` **together**.
   First confirm no other needed build outputs are excluded; the GPUI test
   workspace is regenerated. Keep platform, Rust, Zig, build config/profile,
   source-note format and cache layout in the compatibility prefix. Hash the
   current dependency inputs, including vendor, submodule revision, crates
   and lockfiles, in the suffix. Allow fallback only within that prefix.
   Never mix notes from another build or drop vendored artifacts blindly.
3. Independently compare sequential builds sharing a target directory if
   artifact counts warrant it. Features, profiles and path identities may
   differ. Check both locked suites and rebuild behavior before adoption.

Retain trusted master-push-only writes on misses, no self-hosted cache
access, no PR writes, and separate release keys. No workflow changes are
needed for the local probe.
