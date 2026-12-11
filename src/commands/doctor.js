import fs from 'node:fs';
import path from 'node:path';
import { loadContext } from '../context.js';
import { RECOVERY_DIR } from '../config.js';
import { git, getIndexEntries, listRepoFiles, remoteUrl, statusInfo } from '../git.js';
import { restoreAllPending } from '../recovery.js';

const GITHUB_WARNING_LIMIT = 50 * 1024 * 1024;
const GITHUB_HARD_LIMIT = 100 * 1024 * 1024;

function check(name, level, detail) {
  return { name, level, detail };
}

function countVaultEntries(vaultDir) {
  if (!fs.existsSync(vaultDir)) return 0;
  let count = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.name.endsWith('.git')) count += 1;
      else if (entry.isDirectory()) walk(fullPath);
    }
  };
  walk(vaultDir);
  return count;
}

export async function doctorCommand(options, ui) {
  const { root, config, repos } = await loadContext();
  const checks = [];

  // Keep stdout machine-readable in JSON mode.
  const noticeUi = options.json ? { ...ui, success: (message) => ui.warn(message) } : ui;

  const vaultEntries = countVaultEntries(path.join(root, RECOVERY_DIR));
  await restoreAllPending(root, noticeUi);

  checks.push(check('workspace', 'ok', root));
  checks.push(
    check(
      'config',
      'ok',
      `githubRemote=${config.githubRemote}, giteaRemote=${config.giteaRemote}, branch=${config.defaultBranch}`,
    ),
  );

  const version = await git(['--version'], { cwd: root, allowFail: true });
  const versionMatch = /(\d+)\.(\d+)/.exec(version.stdout);
  if (!versionMatch) {
    checks.push(check('git', 'warn', 'could not determine Git version'));
  } else {
    const major = Number(versionMatch[1]);
    const minor = Number(versionMatch[2]);
    const old = major < 2 || (major === 2 && minor < 28);
    checks.push(
      check('git', old ? 'warn' : 'ok', `${version.stdout.trim()}${old ? ' (2.28+ recommended)' : ''}`),
    );
  }

  checks.push(
    check(
      'recovery-vault',
      vaultEntries > 0 ? 'warn' : 'ok',
      vaultEntries > 0
        ? `${vaultEntries} pending .git restore(s) were processed`
        : 'empty',
    ),
  );

  for (const file of ['.gitignore', '.tnignore']) {
    const exists = fs.existsSync(path.join(root, file));
    checks.push(check(file, exists ? 'ok' : 'warn', exists ? 'present' : 'missing'));
  }

  const rootInfo = await statusInfo(root);
  const githubUrl = await remoteUrl(root, config.githubRemote);
  checks.push(
    check(
      `github-remote:${config.githubRemote}`,
      githubUrl ? 'ok' : 'error',
      githubUrl ?? 'not configured (tn push cannot back up to GitHub)',
    ),
  );
  checks.push(
    check(
      'root-repository',
      rootInfo.detached ? 'error' : rootInfo.dirty ? 'warn' : 'ok',
      rootInfo.detached
        ? 'detached HEAD'
        : `${rootInfo.branch ?? '?'} ${rootInfo.dirty ? `dirty (${rootInfo.changed})` : 'clean'}${
            rootInfo.upstream ? `, ahead ${rootInfo.ahead}, behind ${rootInfo.behind}` : ', no upstream'
          }`,
    ),
  );

  const gitlinks = (await getIndexEntries(root, '.')).filter(
    (entry) => entry.mode === '160000',
  );
  checks.push(
    check(
      'gitlinks',
      gitlinks.length > 0 ? 'warn' : 'ok',
      gitlinks.length > 0
        ? `backup index has submodule entries (tn push remediates): ${gitlinks
            .map((entry) => entry.path)
            .join(', ')}`
        : 'none in the backup index',
    ),
  );

  for (const repo of repos) {
    const info = await statusInfo(repo.path);
    const url = await remoteUrl(repo.path, config.giteaRemote);
    checks.push(
      check(
        `gitea-remote:${repo.name}`,
        url ? 'ok' : 'warn',
        url ?? `no "${config.giteaRemote}" remote (push will skip this repository)`,
      ),
    );
    checks.push(
      check(
        `repo:${repo.name}`,
        info.detached ? 'error' : info.dirty ? 'warn' : 'ok',
        info.detached
          ? 'detached HEAD'
          : `${info.branch ?? '?'} ${info.dirty ? `dirty (${info.changed})` : 'clean'}${
              info.upstream ? `, ahead ${info.ahead}, behind ${info.behind}` : ', no upstream'
            }`,
      ),
    );
  }

  if (options.sizes) {
    for (const repo of repos) {
      const files = await listRepoFiles(repo.path);
      let large = 0;
      let blocked = 0;
      for (const file of files) {
        let stats;
        try {
          stats = fs.lstatSync(path.join(repo.path, file));
        } catch {
          continue;
        }
        if (stats.size > GITHUB_HARD_LIMIT) blocked += 1;
        else if (stats.size > GITHUB_WARNING_LIMIT) large += 1;
      }
      checks.push(
        check(
          `sizes:${repo.name}`,
          blocked > 0 ? 'error' : large > 0 ? 'warn' : 'ok',
          `${files.length} file(s), ${large} over 50 MB, ${blocked} over 100 MB`,
        ),
      );
    }
  }

  const errors = checks.filter((entry) => entry.level === 'error').length;
  const warnings = checks.filter((entry) => entry.level === 'warn').length;
  const report = { root, ok: errors === 0, errors, warnings, checks };

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
    return errors > 0 ? 1 : 0;
  }

  ui.info(`TN doctor: ${root}`);
  for (const entry of checks) {
    const label = entry.level === 'ok' ? 'OK' : entry.level === 'warn' ? 'WARN' : 'ERROR';
    ui.info(`  ${label.padEnd(5)} ${entry.name.padEnd(34)} ${entry.detail}`);
  }
  ui.info('');
  ui.info(`${checks.length - errors - warnings} ok, ${warnings} warning(s), ${errors} error(s)`);
  return errors > 0 ? 1 : 0;
}
