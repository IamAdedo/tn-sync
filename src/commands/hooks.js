import fs from 'node:fs';
import path from 'node:path';
import { loadContext, resolveScope, UsageError } from '../context.js';
import { restoreAllPending } from '../recovery.js';
import { git } from '../git.js';

const HOOK_MARKER = '# installed by tn';
const HOOK_BODY = `#!/bin/sh
# installed by tn
# Reminds you to sync this repository to Gitea and the TN GitHub backup.
if [ "$TN_HOOK_ACTIVE" = "1" ]; then exit 0; fi
echo "[tn] $(basename "$(pwd)"): commit created - run 'tn push' to sync Gitea + GitHub" >&2
`;
const HOOK_BODY_AUTO = `#!/bin/sh
# installed by tn
# Automatically syncs this repository after each commit (runs in the background).
if [ "$TN_HOOK_ACTIVE" = "1" ]; then exit 0; fi
command -v tn >/dev/null 2>&1 || { echo "[tn] tn not found on PATH; skipping auto sync" >&2; exit 0; }
TN_HOOK_ACTIVE=1 tn push >>"$(git rev-parse --git-dir)/tn-hook.log" 2>&1 &
`;

async function hooksDirFor(repo) {
  const { stdout } = await git(['rev-parse', '--git-path', 'hooks'], { cwd: repo.path });
  return path.resolve(repo.path, stdout.trim());
}

export async function hooksCommand(positional, options, ui) {
  const action = positional[0] ?? 'install';
  if (!['install', 'remove'].includes(action)) {
    throw new UsageError('Usage: tn hooks install|remove');
  }

  const { root, repos } = await loadContext();
  await restoreAllPending(root, ui);
  const scope = resolveScope(root, process.cwd());
  const targets = scope.repo ? [scope.repo] : repos;
  if (targets.length === 0) {
    ui.warn('No Git repositories discovered in this workspace.');
    return 0;
  }

  for (const repo of targets) {
    const hooksDir = await hooksDirFor(repo);
    const hookPath = path.join(hooksDir, 'post-commit');
    const backupPath = `${hookPath}.tn-backup`;

    if (action === 'remove') {
      if (!fs.existsSync(hookPath)) {
        ui.warn(`${repo.name}: no post-commit hook installed`);
        continue;
      }
      if (!fs.readFileSync(hookPath, 'utf8').includes(HOOK_MARKER)) {
        ui.warn(`${repo.name}: post-commit hook was not installed by tn; leaving it alone`);
        continue;
      }
      fs.rmSync(hookPath);
      if (fs.existsSync(backupPath)) fs.renameSync(backupPath, hookPath);
      ui.success(`${repo.name}: removed post-commit hook`);
      continue;
    }

    fs.mkdirSync(hooksDir, { recursive: true });
    if (fs.existsSync(hookPath)) {
      const existing = fs.readFileSync(hookPath, 'utf8');
      if (!existing.includes(HOOK_MARKER)) {
        if (fs.existsSync(backupPath)) {
          ui.warn(`${repo.name}: existing hook and backup present; skipping`);
          continue;
        }
        fs.renameSync(hookPath, backupPath);
        ui.warn(`${repo.name}: backed up existing post-commit hook to post-commit.tn-backup`);
      }
    }
    fs.writeFileSync(hookPath, options.auto ? HOOK_BODY_AUTO : HOOK_BODY);
    if (process.platform !== 'win32') fs.chmodSync(hookPath, 0o755);
    ui.success(`${repo.name}: installed post-commit hook${options.auto ? ' (auto sync)' : ''}`);
  }
  return 0;
}
