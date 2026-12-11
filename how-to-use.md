# How to use `tn`

A practical, end-to-end guide to setting up and running a TN workspace: one GitHub
backup repository that mirrors every Gitea project under it as ordinary, browsable
directories.

- [1. The mental model](#1-the-mental-model)
- [2. Install](#2-install)
- [3. Set up a workspace](#3-set-up-a-workspace)
- [4. Add or onboard projects](#4-add-or-onboard-projects)
- [5. Everyday workflows](#5-everyday-workflows)
- [6. Configuration reference](#6-configuration-reference)
- [7. Command reference](#7-command-reference)
- [8. How a push changes both layers](#8-how-a-push-changes-both-layers)
- [9. Safety, recovery and failure handling](#9-safety-recovery-and-failure-handling)
- [10. Troubleshooting](#10-troubleshooting)
- [11. Removing a workspace](#11-removing-a-workspace)
- [12. Development](#12-development)

---

## 1. The mental model

A **TN workspace** is a directory tree with two Git layers:

| Layer | Where | Remote | Purpose |
| --- | --- | --- | --- |
| Sub-repository | any nested folder containing `.git` | its own `origin` (usually Gitea) | normal project development, full history |
| Backup | the workspace root | GitHub `origin` | one browsable snapshot of every project |

`tn` finds every nested repository whose `origin` is **not** GitHub, treats them as
managed projects, and copies their working trees into the root repository's index
as plain files - never as submodules. The `.git` folder of each project is hidden
only for the duration of that staging operation and is always restored.

```text
TalentNation/                  <- root repo, GitHub origin
├── .git/                       <- tracks everything below as regular files
├── .tnroot                     <- workspace marker
├── .tnconfig.json              <- tn settings
├── .tnignore                   <- paths never mirrored
├── .profile/                   <- Gitea repo
│   └── .git/                   <- hidden while staging, never uploaded
└── Missions/
    └── solo/
        └── mission-01/         <- Gitea repo at any depth
            └── .git/
```

Key consequences:

- **Gitea is the source of truth.** GitHub is a downstream snapshot mirror.
- **The backup has no per-project commit history.** Each sync is a snapshot commit.
- **Nested repositories are discovered at any depth**, hidden directories included.
- **GitHub-origin repositories are skipped.** If a nested repo's `origin` is
  `github.com`, it belongs to the GitHub layer, not the Gitea layer.

---

## 2. Install

Requirements: Node.js 18+ and Git on `PATH`. Credentials for both remotes must
already work (SSH keys or an HTTPS credential helper).

```bash
# from a checkout of tn-sync
npm install -g .

# or link it for development
npm link

# or run without installing
node /path/to/tn-sync/bin/tn.js --help
```

Verify:

```bash
tn --version
```

On Windows, run the same commands in PowerShell. Quoting examples use double
quotes there (`tn push -m "feat: parser"`).

---

## 3. Set up a workspace

A workspace root is any directory you want GitHub to mirror. It can be brand new,
or an existing monorepo that already contains many cloned repositories.

### 3a. Brand-new workspace

```bash
mkdir TN
cd TN
git init -b main
tn init --github git@github.com:<user>/TN.git
```

`tn init` creates the marker, config and ignore files, binds the GitHub remote and
commits the workspace configuration.

### 3b. Existing directory tree (e.g. TalentNation)

If the root is already a Git repository with a GitHub origin, just initialize:

```bash
cd ~/Desktop/adedo/learn2earn/TalentNation
tn init --github https://github.com/<user>/myTalentNation.git
tn status
```

`tn init` never touches your nested repositories. It only writes and commits
`.tnroot`, `.tnconfig.json`, `.gitignore` (if missing) and `.tnignore` (if missing).

If the root repository has no commits yet, `tn init` creates the first commit
containing only those configuration files.

### 3c. What `init` writes

| File | Purpose |
| --- | --- |
| `.tnroot` | empty marker; workspace discovery walks upward until it finds this or `.tnconfig.json` |
| `.tnconfig.json` | remote names, branch, ignore directories, commit template |
| `.gitignore` | default artifact excludes (only created if missing) |
| `.tnignore` | paths never mirrored into the GitHub backup (only created if missing) |

`--branch <name>` overrides the default branch used when initializing a repository
(default `main`). `--github <url>` sets or updates the configured GitHub remote.

---

## 4. Add or onboard projects

### Clone a new Gitea project

```bash
tn clone git@gitea.example.com:<user>/mission.git
# or choose a nested/target name
tn clone git@gitea.example.com:<user>/mission.git --dir Missions/solo/mission-01
```

The repository is cloned into the workspace, its remote is named according to
`giteaRemote` (usually `origin`), and its snapshot is immediately registered in the
GitHub backup.

### Onboard existing clones

Just clone as usual anywhere under the root - discovery is recursive:

```bash
cd ~/TalentNation/Missions/solo
git clone git@git.example.com:<user>/mission-01.git
cd ../../
tn status   # mission-01 is discovered automatically
```

No registration command is needed. A repository becomes managed as soon as it has
a `.git` and a non-GitHub (or missing) `origin`.

### What discovery skips

- `.git` directories themselves
- the `.tn-recovery` vault
- directory names listed in `ignoreDirs` (default: `node_modules`, `.next`, `dist`)
- paths matching `.tnignore`
- nested repositories whose `origin` host is GitHub (`github.com`, or the same
  host as the workspace backup remote - so GitHub Enterprise works)

Repositories with **no** origin are still managed (they are mirrored, and push
warns that there is no Gitea remote to push to).

---

## 5. Everyday workflows

### 5a. Scoped push - work in one project

From anywhere inside a project (including `src/` subfolders):

```bash
cd TalentNation/Missions/solo/mission-01
tn push -m "feat: add parser"
```

What happens:

1. changed files are committed in `mission-01` and pushed to its Gitea remote
2. the project's working tree is mirrored into `TalentNation/Missions/solo/mission-01/`
3. the root repository gets one commit and is pushed to GitHub

Only that project is touched. The GitHub commit is prefixed:
`backup(mission-01): feat: add parser`.

### 5b. Workspace-wide sync

From the root (or any directory):

```bash
tn sync
```

Every discovered managed repository is processed sequentially - Gitea push first,
then all mirrors, then **one** batched root commit and GitHub push.

### 5c. Preview before doing anything

```bash
tn push --dry-run
tn sync --dry-run
```

Dry runs print the exact Git commands and the added (`+`), modified (`~`) and
deleted (`-`) files per project. They do not commit, push, or move any `.git`.

### 5d. Inspect state

```bash
tn status            # human-readable
tn status --json     # machine-readable
tn status --mirror   # also compare working trees with the GitHub backup (hashes files)
```

`--mirror` reports whether the backup is in sync (`inSync`) and how many files are
added / modified / deleted / blocked.

### 5e. Optional commit reminder

```bash
tn hooks install     # post-commit reminder in every managed repo
tn hooks remove
```

Run it inside one repository to affect only that one.

---

## 6. Configuration reference

### `.tnconfig.json`

All keys are optional; defaults are merged in.

```json
{
  "githubRemote": "origin",
  "giteaRemote": "origin",
  "defaultBranch": "main",
  "ignoreDirs": [".git", "node_modules", ".next", "dist"],
  "autoCommitMessage": "chore({repo}): sync {timestamp}"
}
```

| Key | Default | Meaning |
| --- | --- | --- |
| `githubRemote` | `origin` | remote name in the root repository |
| `giteaRemote` | `origin` | remote name inside each sub-repository |
| `defaultBranch` | `main` | branch used by `tn init` and first pushes |
| `ignoreDirs` | see above | directory names pruned during recursive discovery |
| `autoCommitMessage` | see above | Gitea commit message when `-m` is omitted; supports `{repo}` and `{timestamp}` |

Actual branches are resolved per repository, so `master`-style projects work
without configuration changes.

### `.tnignore`

Gitignore-style rules for paths that must never be mirrored into the GitHub
backup. Supported syntax:

```gitignore
# comments
node_modules/
dist/
*.log
!keep.log          # negation
/only-at-root      # leading slash anchors
docs/**/*.tmp      # * ? ** and character classes
.env
secrets/
```

`.gitignore` rules are also respected, because staging goes through Git itself.
Ignored files that were previously mirrored are removed from the backup on the
next sync.

### `.tnroot`

An empty marker file. Delete it and `tn` will no longer recognize the directory as
a workspace (unless a `.tnconfig.json` remains).

---

## 7. Command reference

```text
tn init [--github <url>] [--branch <name>]
tn push [-m <msg>] [--dry-run] [--gitea-only] [--github-only] [--force-github] [--json]
tn sync [--dry-run] [--force-github] [--json]
tn status [--json] [--mirror]
tn clone <gitea-url> [--dir <name>]
tn hooks install|remove [--auto]
tn doctor [--json] [--sizes]
tn --help | --version
```

### `tn init`

Initializes a workspace in the current directory. Safe to reason about: it only
commits the four workspace files. Re-running in an initialized workspace is an
error (`already initialized`).

### `tn push`

| Flag | Effect |
| --- | --- |
| `-m, --message <msg>` | commit message for the Gitea commit; prefixes the GitHub commit |
| `--dry-run` | print commands and file changes, mutate nothing |
| `--gitea-only` | only push sub-repositories to Gitea |
| `--github-only` | only mirror and push the GitHub backup |
| `--force-github` | continue the GitHub backup even if a Gitea push failed |
| `--json` | emit a machine-readable report on stdout (notices go to stderr) |

`--gitea-only` and `--github-only` are mutually exclusive. The JSON report contains the scope, per-repository Gitea results and mirror changes (or the full dry-run file plan), and the root backup result.

### `tn sync`

Identical to running `tn push` at the workspace root: all discovered projects, one
batched backup commit. Accepts `--dry-run` and `--force-github`.

### `tn status`

Prints branch, dirty state, ahead/behind and remote URL for the root and every
managed project. `--json` keeps stdout machine-readable (notices go to stderr).
`--mirror` adds the backup-drift check.

Example JSON (with `--mirror`):

```json
{
  "root": "C:/Users/you/TalentNation",
  "github": {
    "remote": "origin",
    "url": "https://github.com/you/myTalentNation.git",
    "branch": "main",
    "dirty": false,
    "changedFiles": 0,
    "ahead": 0,
    "behind": 0,
    "upstream": "origin/main"
  },
  "repos": [
    {
      "name": "Missions/solo/mission-01",
      "path": "C:/Users/you/TalentNation/Missions/solo/mission-01",
      "branch": "main",
      "dirty": true,
      "changedFiles": 2,
      "ahead": 1,
      "behind": 0,
      "upstream": "origin/main",
      "giteaRemote": "origin",
      "giteaUrl": "git@git.example.com:you/mission-01.git",
      "mirror": { "inSync": false, "added": 1, "modified": 1, "deleted": 0, "gitlinks": 0, "blocked": 0 }
    }
  ]
}
```

### `tn clone`

Clones a Gitea URL into the workspace (name derived from the URL unless `--dir` is
given), renames the remote if `giteaRemote` is not `origin`, mirrors the new
project, and pushes the backup.

### `tn hooks`

Installs (`install`) or removes (`remove`) a `post-commit` hook. Existing hooks
are backed up to `post-commit.tn-backup` and restored on removal. Installed only
in repositories managed by `tn`, or only the current one when run inside a
repository.

With `--auto`, the hook runs `tn push` in the background after each commit,
guarded against recursion (`TN_HOOK_ACTIVE`) and logged to `.git/tn-hook.log`.
Without it, the hook only prints a reminder. Auto mode requires `tn` to be on
`PATH`.

### `tn doctor`

```bash
tn doctor            # human-readable health report
tn doctor --json     # machine-readable
tn doctor --sizes    # also scan for files over 50 MB / 100 MB
```

Checks the workspace root and config, Git version, recovery-vault leftovers,
ignore files, the root repository and GitHub remote, gitlink entries in the
backup index, and every managed repository's Gitea remote, branch and
ahead/behind state. Exits `1` when errors are found, `0` otherwise.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | success (warnings may still be printed) |
| `1` | runtime failure (Git error, failed push, halted sync) |
| `2` | usage error (unknown command/flag, not in a workspace, ...) |

---

## 8. How a push changes both layers

For each targeted project:

1. **Gitea layer** - if the repository is dirty, `git add -A` and `git commit -m <msg>`;
   then `git push` (with `-u` on the first push). Nothing is pushed if it is clean
   and already up to date.
2. **Backup layer** - the project's `.git` is atomically moved to
   `.tn-recovery/<relative-path>.git`, the root runs `git add -A -- <relative-path>`,
   and `.git` is restored in a `finally` block.
3. Any gitlink (`160000`) entries - from old submodule state or nested repositories -
   are untracked. Files matching `.tnignore` are removed from the index. Files over
   100 MB are blocked (50 MB prints a warning).
4. **Root commit + push** - if anything is staged, one commit is created and pushed
   to the GitHub remote.

Commit message formats:

| Situation | Message |
| --- | --- |
| Gitea commit, `-m` given | exactly your message |
| Gitea commit, no `-m` | `autoCommitMessage` rendered, e.g. `chore(mission): sync 2026-12-10T07:01:04Z` |
| GitHub commit, scoped, `-m` given | `backup(mission): <your message>` |
| GitHub commit, root scope, `-m` given | `backup: <your message>` |
| GitHub commit, no `-m` | `backup: sync <repo names> @ <timestamp>` |
| GitHub commit from `tn clone` | `backup: add <name>` |

The backup commit is a **snapshot**: it reflects the working tree, not the Gitea
commit graph.

---

## 9. Safety, recovery and failure handling

### The `.git` vault

During staging only, each project's `.git` lives at
`.tn-recovery/<relative/path>.git`. Restore is guaranteed by:

- a `finally` block around staging
- `SIGINT` / `SIGTERM` handlers
- an `exit` handler as a last resort

If the process is killed hard (SIGKILL, power loss), the next `tn` invocation
restores the vault automatically:

```text
OK [RECOVER] restored Missions/solo/mission-01/.git from an interrupted sync
```

If both the vault copy and a live `.git` exist, `tn` leaves the vault copy alone
and warns - resolve it manually.

### Gitea failure halts the backup

If a Gitea push fails (auth, non-fast-forward, network), the GitHub phase is
skipped so the backup cannot advance ahead of Gitea:

```text
ERROR Halting before the GitHub backup because a Gitea push failed
      (use --force-github to override).
```

Use `--force-github` only when you deliberately want the snapshot anyway.

### Merge conflicts

`tn` surfaces raw Git stderr. Resolve inside the project:

```bash
cd <project>
git pull --rebase
# fix conflicts
tn push -m "merge: resolve conflicts"
```

### Large files

- Over **50 MB**: warning (GitHub threshold)
- Over **100 MB**: blocked from the backup and reported

`tn` does not run Git LFS. Move large artifacts out of the backup or use a
`.tnignore` entry.

### Detached HEAD

A repository with a detached HEAD is skipped for pushing. Check out a branch
first.

---

## 10. Troubleshooting

Start with `tn doctor` - it checks remotes, branches, the vault, gitlinks and
ignore files, and points at most of the problems below.

**`Not inside a TN workspace (no .tnroot or .tnconfig.json found)`**
Run `tn init` at the workspace root, or `cd` into a directory below it. Discovery
walks upward from the current directory.

**`no Gitea remote "origin" configured`**
The project has no `origin`. Add one:

```bash
cd <project>
git remote add origin <gitea-url>
```

Or rename your remote and set `giteaRemote` in `.tnconfig.json`.

**A project is not discovered**
Check that it contains `.git`, is not under `node_modules` / `dist` / `.next` /
another `ignoreDirs` entry, is not matched by `.tnignore`, and - if it is a nested
repo - that its `origin` is not a GitHub URL. `tn status` lists what was found.

**GitHub still shows a submodule-style link**
Sync again (`tn push`). To inspect:

```bash
cd <workspace-root>
git ls-files -s | grep 160000   # POSIX
git ls-files -s | findstr 160000  # Windows
```

`tn` untracks gitlink entries before staging regular files.

**Push rejected (`non-fast-forward`)**
Pull/rebase in the affected project (see above), then retry.

**Credentials fail**
`tn` never prompts. Verify `git push` works manually in the same repository
(SSH key agent, credential helper, or token).

**Windows: `.git` could not be moved**
Antivirus, an editor or a running Git process may hold a file handle. Close tools
touching the repository and retry. The vault/`finally` logic restores on the next
run.

**Hidden projects like `.profile` are missed?**
They are not - discovery does not skip hidden directories (only `.git` itself and
the vault).

**A nested repo inside another managed repo is missing from the parent's snapshot**
By design: each nested repository is backed up at its own path, and is excluded
from the parent project's snapshot.

---

## 11. Removing a workspace

```bash
rm .tnroot .tnconfig.json .tnignore   # POSIX
del .tnroot .tnconfig.json .tnignore  # Windows
```

Keep `.gitignore` if you still want its rules. Ensure `.tn-recovery` is empty
first; otherwise run `tn status` once to restore any vault contents.

The GitHub backup repository is untouched; delete it on GitHub if you no longer
want the snapshot.

---

## 12. Development

```bash
npm test                           # full node:test suite
node --test test/perf.test.js       # scoped-push timing diagnostic
node bin/tn.js --help
```

The suite creates temporary workspaces with bare remotes standing in for Gitea
and GitHub - no network access is required. See `README.md` for architecture and
performance notes.
