# Changelog

All notable changes to `tn` are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project uses
[Semantic Versioning](https://semver.org/).

## v0.3.0 - 2026-12-11

### Added

- `tn doctor [--json] [--sizes]` - diagnose the workspace, remotes, recovery
  vault, gitlinks, ignore files and repository state; optionally scan for
  files over the GitHub size thresholds.
- `--json` for `tn push` / `tn sync` - machine-readable reports with per-repo
  Gitea results, mirror changes (or the full dry-run plan) and the root backup
  result.
- `tn hooks install --auto` - post-commit hook that runs `tn push` in the
  background, with a recursion guard and a log at `.git/tn-hook.log`.
- GitHub Enterprise support: repositories on the same host as the workspace
  backup remote are treated as part of the GitHub layer, not managed projects.

### Changed

- CI matrix moved to Node.js 24 and 26.
- Docs: new command documentation for `doctor`, JSON reports and auto hooks.

## v0.2.0 - 2026-12-11

### Added

- Recursive discovery of nested Git repositories at any depth, including hidden
  directories; repositories whose `origin` is GitHub are excluded.
- Recovery vault mirrors nested paths (`.tn-recovery/<relative/path>.git`) and
  restores them on the next invocation after an interruption.
- `tn status --mirror` - compare each working tree with the GitHub backup index.
- `tn hooks install|remove` - post-commit hook management.
- `tn clone` renames the cloned remote when `giteaRemote` is not `origin`.
- Cross-platform GitHub Actions CI, MIT license, `how-to-use.md`.

### Changed

- Faster scoped pushes: batched and parallelized Git queries, fewer redundant
  status calls (median scoped push on Windows: 4612 ms -> 2410 ms).

### Fixed

- `.tnignore` honors backslash-escaped characters; matching is validated
  against `git check-ignore`.
- Windows drive-letter paths are no longer mistaken for scp-style Git hosts.

## v0.1.0 - 2026-12-10

### Added

- Initial release: `tn init`, `tn push`, `tn sync`, `tn status` and `tn clone`.
- Dual-remote sync: sub-repositories push to Gitea, snapshots mirror into the
  root repository and push to GitHub.
- Safe indexing with an atomic `.git` vault, `try/finally` and signal handlers.
- Gitlink remediation, deletion propagation, `.gitignore` / `.tnignore`
  filtering, 50 MB warnings and 100 MB blocking.
- `--dry-run`, `--gitea-only`, `--github-only` and `--force-github`.
- Crash recovery from `.tn-recovery` on the next invocation.
