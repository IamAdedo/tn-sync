# tn

**Dual-remote Git sync for Gitea + GitHub.**

[![CI](https://github.com/IamAdedo/tn-sync/actions/workflows/ci.yml/badge.svg)](https://github.com/IamAdedo/tn-sync/actions/workflows/ci.yml)

`tn` keeps every project as its own Git repository (pushed to Gitea) while maintaining a single, browsable backup monorepo on GitHub. One command commits and pushes a project to Gitea, mirrors its working tree into the parent `TN` repository, and pushes that snapshot to GitHub.

```text
TalentNation/                 GitHub: github.com/<user>/TalentNation
├── .profile/                  Gitea: gitea.example.com/<user>/.profile
│   ├── .git/                  <- never indexed by the GitHub backup
│   └── ...
├── Missions/
│   └── solo/
│       └── mission-01/        Gitea: git.example.com/<user>/mission-01
│           ├── .git/
│           └── src/
└── backend-api/               Gitea: gitea.example.com/<user>/backend-api
    ├── .git/
    └── main.go
```

On GitHub, `TalentNation/Missions/solo/mission-01/src/...` is a normal directory with normal files. It is **not** a grey submodule link, and no `.git` metadata is ever uploaded.

Discovery is recursive: every Git repository below the workspace root is found, at any depth (hidden directories included), and repositories whose `origin` points at GitHub are left out - they belong to the GitHub layer, not the Gitea layer. GitHub Enterprise hosts are recognized when they match the workspace backup remote's host.

## Documentation

- [How to use `tn`](./how-to-use.md) - complete guide: setup, nested workspaces, daily workflows, configuration, recovery and troubleshooting.


---

## Why

Cloning independent repositories into subdirectories of one parent repository makes Git treat each subdirectory as an embedded repository (a gitlink / submodule entry). Pushing that parent to GitHub leaves the subdirectories empty or unbrowsable.

`tn` solves this with two layers:

1. **Sub-repository layer** - each `TN/<repo>` stays a standalone Git repository connected to its Gitea `origin`, with its own history.
2. **Backup layer** - the root `TN` folder is a single Git repository connected to GitHub. `tn` synchronizes clean working-tree snapshots from each sub-repository into `TN/<repo>/` while stripping nested `.git` metadata.

The backup is a **snapshot mirror**, not a merge of commit graphs: Gitea remains the source of truth per project, GitHub is a downstream backup.

---

## Requirements

- **Node.js 18+** (LTS recommended)
- **Git** on `PATH` (2.28+ recommended for `git init -b`)
- Credentials already configured for both remotes (SSH keys or HTTPS credential helpers)

`tn` shells out to your local `git` binary. It never talks to a Git host directly and has **zero runtime dependencies**.

---

## Install

From this repository:

```bash
npm install -g .
# or, for local development without installing:
npm link
# or run directly:
node bin/tn.js --help
```

Verify:

```bash
tn --version
```

---

## Quick start

```bash
# 1. Create the workspace root and bind the GitHub backup remote
mkdir TN && cd TN
git init -b main
tn init --github git@github.com:<user>/TN.git

# 2. Add projects (new Gitea repos)
tn clone git@gitea.example.com:<user>/mission.git

# 3. Or bring existing Gitea clones into TN/ yourself:
git clone git@gitea.example.com:<user>/backend-api.git

# 4. Work normally inside a project, then sync both layers
cd mission
# ... edit files ...
tn push -m "feat: add parser"

# 5. Or sync every project plus the root backup at once
cd ..
tn sync
```

After the first push, `github.com/<user>/TN/tree/main/mission` shows regular, browsable source files.

---

## Commands

### `tn init`

```text
tn init [--github <url>] [--branch <name>]
```

Initializes the workspace in the current directory:

- creates the `.tnroot` marker (workspace discovery anchor)
- writes `.tnconfig.json` with defaults (merged with an existing config)
- generates `.gitignore` and `.tnignore` if they do not exist
- initializes the root Git repository if needed (using `--branch`, default `main`)
- binds the GitHub remote (`origin` by default) when `--github` is given
- commits the workspace configuration files

### `tn push`

```text
tn push [-m <msg>] [--dry-run] [--gitea-only] [--github-only] [--force-github]
```

Context-aware dual sync:

- **Inside `TN/<repo>/`** (or any nested path): only that repository is processed.
- **At `TN/`**: every discovered Gitea sub-repository is processed, then one batched root commit is pushed to GitHub.

For each targeted repository `tn`:

1. commits pending changes (if dirty) and pushes to the Gitea remote
2. mirrors the working tree into `TN/<repo>/` (without nested `.git`)
3. commits the root backup and pushes it to the GitHub remote

Flags:

| Flag | Effect |
| --- | --- |
| `-m, --message <msg>` | Gitea commit message. Scoped GitHub commits are prefixed `backup(<repo>): <msg>`. |
| `--dry-run` | Prints the planned Git commands and exact added / modified / deleted files. No commits, no pushes, no `.git` moves. |
| `--gitea-only` | Push sub-repositories to Gitea only; skip the GitHub backup. |
| `--github-only` | Mirror and push the GitHub backup only; skip Gitea. |
| `--force-github` | Continue the GitHub backup even if a Gitea push failed. |
| `--json` | Emit a machine-readable report on stdout (human notices go to stderr). |

### `tn sync`

```text
tn sync [--dry-run] [--force-github]
```

Workspace-wide `tn push`: always root scope, regardless of the current directory.

### `tn status`

```text
tn status [--json] [--mirror]
```

Shows branch, clean/dirty state, ahead/behind counts and remote URLs for:

- every discovered Gitea sub-repository
- the root `TN` GitHub backup

`--mirror` additionally hashes each working tree against the GitHub backup index and reports drift (`added` / `modified` / `deleted`). It is opt-in because it reads every file in each repository.

`--json` emits a machine-readable document on stdout (human notices go to stderr):

```json
{
  "root": "/home/user/TN",
  "github": {
    "remote": "origin",
    "url": "git@github.com:user/TN.git",
    "branch": "main",
    "dirty": false,
    "changedFiles": 0,
    "ahead": 0,
    "behind": 0,
    "upstream": "origin/main"
  },
  "repos": [
    {
      "name": "mission",
      "path": "/home/user/TN/mission",
      "branch": "main",
      "dirty": true,
      "changedFiles": 3,
      "ahead": 1,
      "behind": 0,
      "upstream": "origin/main",
      "giteaRemote": "origin",
      "giteaUrl": "git@gitea.example.com:user/mission.git",
      "mirror": {
        "inSync": false,
        "added": 2,
        "modified": 1,
        "deleted": 0,
        "gitlinks": 0,
        "blocked": 0
      }
    }
  ]
}
```

`mirror` is present only when `--mirror` is passed.

### `tn clone`

```text
tn clone <gitea-url> [--dir <name>]
```

Clones a Gitea repository into `TN/<name>` (name derived from the URL unless `--dir` is given), then immediately registers its snapshot in the GitHub backup (mirror + root commit + push). If `giteaRemote` is configured to something other than `origin`, the cloned remote is renamed accordingly.

### `tn hooks`

```text
tn hooks install|remove [--auto]
```

Installs or removes a `post-commit` hook in every discovered sub-repository - or only the current repository when run inside one. Existing hooks are backed up to `post-commit.tn-backup` and restored on removal. `--auto` makes the hook run `tn push` in the background after each commit (with a recursion guard and a log at `.git/tn-hook.log`); without it the hook prints a reminder.

### `tn doctor`

```text
tn doctor [--json] [--sizes]
```

Diagnoses the workspace: Git version, root repository and GitHub remote, Gitea remotes per project, pending recovery-vault entries, leftover gitlink entries, ignore files, branch/dirty/ahead-behind state, and (with `--sizes`) files over the 50 MB / 100 MB thresholds. Exits non-zero when errors are found.


---

## Configuration

### `.tnconfig.json`

Optional workspace settings, generated by `tn init` and merged over these defaults:

| Key | Default | Description |
| --- | --- | --- |
| `githubRemote` | `"origin"` | Remote name used for the root GitHub backup. |
| `giteaRemote` | `"origin"` | Remote name used inside each sub-repository. |
| `defaultBranch` | `"main"` | Branch used when initializing repositories. |
| `ignoreDirs` | `[".git", "node_modules", ".next", "dist"]` | Directory names skipped during sub-repository discovery. |
| `autoCommitMessage` | `"chore({repo}): sync {timestamp}"` | Gitea commit message template; supports `{repo}` and `{timestamp}`. |

Actual branches are resolved dynamically per repository (`git rev-parse` / porcelain status) - `master`-style repos keep working.

### `.tnignore`

Gitignore-style rules for paths that should **never** be mirrored into the GitHub backup. Supported syntax: comments, `!` negation, trailing `/` (directory only), leading `/` (anchored), `*`, `**`, `?` and character classes.

`.gitignore` rules are also honored, because staging happens through Git itself.

### `.tnroot`

Empty marker file at the workspace root. `tn` walks upward from the current directory until it finds `.tnroot` or `.tnconfig.json`.

---

## How mirroring works

When a sub-repository is committed and pushed to Gitea, `tn` updates the root backup index safely:

1. **Gitlink remediation** - any existing `160000` (submodule) entry for the folder is untracked with `git rm --cached`.
2. **Atomic `.git` vault** - `TN/<repo>/.git` is renamed to `TN/.tn-recovery/<repo-relative-path>.git` (the vault mirrors the nested directory layout).
3. **Staging** - `git add -A -- <repo>/` runs in the root repository. With no nested `.git`, Git indexes every file as a normal blob (`100644` / `100755`) and records deletions.
4. **Restore** - the `.git` directory is moved back in a `finally` block.

Because staging uses `git add -A`, additions, modifications **and deletions** propagate automatically. Nested repositories discovered inside a sub-repository are untracked from the mirror with a warning.

### Safety invariants

- `.git` restore is wrapped in `try/finally` and `SIGINT` / `SIGTERM` handlers.
- If the process is killed hard (SIGKILL, power loss), the vault remains and the **next `tn` invocation automatically restores** `TN/.tn-recovery/<repo>.git` to the matching repository path.
- The vault is ignored via `.gitignore` and `.git/info/exclude`, so it can never be committed.
- A Gitea push failure halts the GitHub backup unless `--force-github` is passed, preventing GitHub from advancing ahead of Gitea.

### Artifact and size hygiene

- `node_modules/`, build output and secrets are excluded via `.gitignore` / `.tnignore`.
- Files over **50 MB** produce a warning (GitHub threshold).
- Files over **100 MB** are blocked from the backup (GitHub hard limit) and reported.

---

## Failure handling

| Situation | Behavior |
| --- | --- |
| Sub-folder has no Gitea remote | `SKIP <repo>: no Gitea remote "origin" configured`, other repositories continue. |
| Gitea push rejected (auth, non-fast-forward, network) | Error with raw Git stderr, GitHub phase halted unless `--force-github`. |
| GitHub remote missing | Warning; local backup commit is still created. |
| Process interrupted mid-mirror | `.git` restored by signal handler / `finally`; otherwise recovered on next run. |
| Detached HEAD | Repository is skipped for pushing; check out a branch first. |

---

## Architecture

```text
bin/tn.js              CLI entry point
src/
├── cli.js             argument parsing, command dispatch, help
├── commands/
│   ├── init.js        tn init
│   ├── push.js        tn push / tn sync orchestration
│   ├── status.js      tn status (text + JSON, optional mirror drift)
│   ├── clone.js       tn clone
│   ├── hooks.js       tn hooks install|remove
│   └── doctor.js      tn doctor diagnostics
├── config.js          workspace root discovery, .tnconfig.json defaults
├── context.js         workspace loading and scope resolution
├── discover.js        recursive repository discovery + GitHub filtering
├── git.js             git process helpers (status, index, hashing, staging)
├── ignore.js          .tnignore matcher
├── mirror.js          safe indexing / gitlink remediation / size guards
├── recovery.js        .git vault, signal handlers, crash recovery
├── sync.js            Gitea push, root commit and GitHub push
├── ui.js              console output
└── util.js            timestamps, templates, formatting
test/                  node:test integration + unit tests
```

---

## Development

```bash
npm test          # node --test
npm run tn -- --help
```

The test suite creates temporary workspaces with bare Git remotes standing in for Gitea and GitHub, then exercises real CLI flows:

- scoped push and mirroring
- deletion propagation
- gitlink remediation
- `.gitignore` / `.tnignore` filtering, with differential tests against `git check-ignore`
- `--dry-run` non-mutation
- Gitea failure halting GitHub
- root-wide `tn sync`
- `--gitea-only` / `--github-only`
- nested working-directory scope
- recursive discovery of nested repositories and GitHub-origin filtering
- `tn init`, `tn status --json`, `tn status --mirror`
- interrupted-sync recovery (top-level and nested)
- 100 MB file blocking
- `tn clone` (including custom `giteaRemote`)
- `tn hooks install|remove`, including `--auto`
- `tn doctor --json`
- `tn push --json` (plan and real run)
- GitHub Enterprise host classification

No network access is required.

### Performance

A scoped `tn push` was measured on Windows 11 with local bare remotes (network excluded):

| Version | Median |
| --- | --- |
| Initial implementation | 4612 ms |
| After batching and parallelizing Git queries | 2410 ms |

The PRD's 500 ms local-operations target is **not met on Windows**: each Git invocation costs roughly 50-70 ms in process creation, and a scoped push still needs about a dozen Git calls plus two pushes. The optimizations roughly halve wall time; POSIX hosts with cheaper process spawning should be substantially faster. `test/perf.test.js` prints the current number on every test run.

---

## Limitations

- The GitHub backup stores **snapshots**, not the merged per-commit history of each Gitea repository.
- No bidirectional GitHub-to-Gitea pull in this version; Gitea stays the source of truth.
- A nested repository is backed up at its own path; its files are excluded from the snapshot of any repository that contains it.
- The 500 ms local-operation target is not met on Windows (see [Performance](#performance)).
- `.tnignore` implements the gitignore syntax subset covered by the differential tests; exotic patterns may still differ from Git.
- File modes and symlinks follow the host Git configuration; Windows hosts may not represent POSIX exec bits or symlinks exactly.
- Empty directories are not mirrored (Git does not track them).

---

## License

MIT
