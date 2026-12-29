# Desktop CI: measuring the Linux split

## Measured baseline (before the split)

- Run `52402030839`: Linux **484s** and Windows **222s**, both green.
  macOS never acquired a runner. That's a scheduling gap, not a test result
  or a full desktop timing.
- Linux restored a **4421 MiB** archive. Uncompressed regular files in
  `target/debug` and `target/gpui-base-test` accounted for **16.7 GB** and
  **3.87 GB** respectively. The archive also included other target files and
  Cargo downloads. Don't infer compressed shares or restore times from these
  decimal GB figures.
- Run `52400985731`: Linux **484s**, including 129s restore, 148s build
  (both suites), 87s app/shell tests and 58s GPUI/docs. Docs overlapped
  GPUI; the last step isn't 58s of guaranteed savings.
- At `f829359`, `Cargo.lock` and `scripts/gpui-base.Cargo.lock` had 966 and
  812 distinct external `(name, version, source)` tuples; **788 overlap**.
  That includes optional and non-Linux packages. Separate target roots can't
  reuse each other's compiled artifacts, but lockfile overlap alone doesn't
  prove duplicate builds.

## What to compare

The split puts locked GPUI builds and tests on a parallel hosted Linux job.
The app job retains herdr-shell and CLI docs. Each job needs its own target
subtree and matching `target/.ci-sources` note. Never borrow another job's
note: `scripts/ci-sources` adjusts freshness **after** extraction, not transfer
size. Cargo registry index, crate archives and Git databases may be duplicated.
Only trusted master pushes seed build caches on misses. Expect cold PRs until
master seeds each new namespace; a compatible fallback isn't an exact hit.
Don't restore the old combined archive twice to hide that cost.

**Projections, not results:** moving GPUI off the app path should reduce the
app restore and compile load. Even subtracting 58s alone leaves 426s. Windows
also exceeds 180s. Three minutes is a stretch goal, not a gate. Use existing
run logs, not extra paid runs, to track these guardrails:

- Compare cold, fallback and exact hits separately, including source-only and
  dependency changes. Compare medians over at least three similar runs when
  available. Record queue time separately from execution; track the slowest
  required path through aggregation, not the sum of parallel job durations.
- For each Linux job record archive MiB, restore, setup, build, tests/docs and
  save seconds. Investigate warm app restores still near 129s, combined
  archive sizes above 4421 MiB, frequent eviction or growing total runner
  minutes. Check shared downloads and rebuild counts before pruning anything.
- A provisional **180s** warm execution budget per parallel leg is 30s setup
  and restore, 50s build, 90s tests and 10s other overhead. Report misses;
  don't cut suites, change timeouts, spend money or relax runner restrictions.
  A missing platform is never green.

## Offline read-only probe

```sh
python3 -B scripts/ci_cache_report.py
python3 -B -m unittest discover -s scripts -p test_ci_cache_report.py
```

Use an existing checkout after extraction **before recording a new note**
for freshness, or after compilation for sizes. No build or restore is needed.
The probe reads metadata, the index, the note and any supplied logs. It
neither hashes artifact contents nor changes files or caches.

- `bytes` is the old combined view: regular file lengths once per inode,
  skipping symlinks. `target` means everything outside the two named subtrees
  under `target/`, including the note. Cross-tree hard links are charged to
  the first path seen here.
- `split_bytes.app` measures `target/debug`; `gpui` measures
  `target/gpui-base-test`. `cargo` covers `~/.cargo/registry/index`,
  `~/.cargo/registry/cache` and `~/.cargo/git/db`; `note` measures the source
  note if present. Each `*_with_cargo_and_note` models one archive from the
  available files, counting hard links once within that archive. `both_jobs`
  sums both estimates, charging shared inputs twice. `overlap` is the extra
  copy: Cargo, note and any cross-tree hard links, not identical content in
  separate files. These are uncompressed estimates, not predictions of
  independent jobs' download sets. Absent
  targets and their estimates are omitted. For separate runners compare the
  two individual reports rather than treating a missing tree as zero.
- `sources` compares the recursive Git index with the note, not unstaged edits
  or Cargo fingerprints. Uninitialized submodules omit their files. No note
  means unknown freshness, not a hit.
- With existing `--message-format=json` stdout logs from the two `--no-run`
  builds, use `python3 -B scripts/ci_cache_report.py app.jsonl base.jsonl`.
  `artifacts` counts fresh/rebuilt `compiler-artifact` events per log. With
  exactly two logs `package_ids` counts distinct IDs in the first, second and
  both, including fresh artifacts. Features and profiles can differ; shared
  IDs don't imply interchangeable binaries, identical bytes or CPU savings.

## Linux test symbols

The split Linux app and GPUI jobs use `debug=0` for dev and test builds,
so their v4 archives omit compiler debug information. This trades source-line
backtraces for smaller binaries. It does not disable test assertions, change
optimization levels or modify the Windows, Mac or release profiles. Compare
`split_bytes` after a fresh build with the v3 cold run (52409826426):
7,909,702,996 bytes in `target/debug` and 3,865,868,604 in
`target/gpui-base-test`. The old 20.6 GB figure came from a different,
accumulated archive. Measure cache transfer separately from compilation.

## Reviewed Mac: offline owner checklist

The existing `MEGAMIND_REVIEWED_MAC` path is an exception for one reviewed
pair, not a way to bypass unavailable hosted capacity. **Review only**: no
variable edits, runner changes, workflow dispatches, retries or spending.

1. From already available event metadata require `pull_request` in
   `GabrielMendonca1/megamind-app`, the same head repository, and both actor
   and PR author equal to owner `GabrielMendonca1`. Reject forks, bots,
   untrusted contributions and missing or ambiguous evidence. Owner identity
   alone isn't code review.
2. Record the full 40-hex event `base.sha` and `head.sha` in that order.
   With existing trusted local Git objects, verify both commit IDs and the
   event's synthetic merge commit and parents (base then head). Inspect the
   entire PR and actual merged tree, including workflows, pinned actions,
   dependencies, submodules, build scripts, tests and native screenshot code.
   Don't check out or execute PR code on the packaging Mac. Stop if any
   input can't be verified or trusted.
3. Compare the literal candidate `BASE_SHA:HEAD_SHA` with the reviewed pair
   and latest available event evidence. No branch names, abbreviations or
   wildcards. Any base or head movement invalidates review; start over. The
   owner must separately authorize any live use and retire the pin afterward.
   A pin doesn't itself trigger CI or prove a runner is available.
4. Preserve the exact workflow gate, isolated app homes and test temp paths,
   no self-hosted build-cache restore/save, full macOS tests and native pixels.
   Profile isolation is not a sandbox. Otherwise stay hosted and report the
   required check as pending or unsuccessful; never substitute a Linux pass.
