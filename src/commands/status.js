import { loadContext } from '../context.js';
import { restoreAllPending } from '../recovery.js';
import { remoteUrl, statusInfo } from '../git.js';
import { planMirror } from '../mirror.js';

function stateLabel(info) {
  return info.dirty
    ? `dirty (${info.changed} file${info.changed === 1 ? '' : 's'})`
    : 'clean';
}

function trackingLabel(info) {
  return info.upstream ? `ahead ${info.ahead}, behind ${info.behind}` : 'no upstream';
}

export async function statusCommand(options, ui) {
  const { root, config, tnIgnore, repos } = await loadContext();
  // In JSON mode keep stdout machine-readable: route recovery notices to stderr.
  const noticeUi = options.json ? { ...ui, success: (message) => ui.warn(message) } : ui;
  await restoreAllPending(root, noticeUi);

  const [rootInfo, githubUrl, repoStatuses] = await Promise.all([
    statusInfo(root),
    remoteUrl(root, config.githubRemote),
    Promise.all(
      repos.map(async (repo) => {
        const [info, giteaUrl] = await Promise.all([
          statusInfo(repo.path),
          remoteUrl(repo.path, config.giteaRemote),
        ]);
        return {
          name: repo.name,
          path: repo.path,
          branch: info.branch,
          dirty: info.dirty,
          changedFiles: info.changed,
          ahead: info.ahead,
          behind: info.behind,
          upstream: info.upstream,
          giteaRemote: config.giteaRemote,
          giteaUrl,
        };
      }),
    ),
  ]);

  if (options.mirror) {
    await Promise.all(
      repoStatuses.map(async (repo) => {
        const plan = await planMirror({
          root,
          repo: { name: repo.name, path: repo.path },
          tnIgnore,
        });
        repo.mirror = {
          inSync:
            plan.added.length + plan.modified.length + plan.deleted.length + plan.gitlinks.length === 0 &&
            plan.blocked.length === 0,
          added: plan.added.length,
          modified: plan.modified.length,
          deleted: plan.deleted.length,
          gitlinks: plan.gitlinks.length,
          blocked: plan.blocked.length,
        };
      }),
    );
  }

  const result = {
    root,
    github: {
      remote: config.githubRemote,
      url: githubUrl,
      branch: rootInfo.branch,
      dirty: rootInfo.dirty,
      changedFiles: rootInfo.changed,
      ahead: rootInfo.ahead,
      behind: rootInfo.behind,
      upstream: rootInfo.upstream,
    },
    repos: repoStatuses,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  ui.info(`TN workspace: ${root}`);
  const printRow = (label, info, remote, url) => {
    const branch = String(info.branch ?? '?').padEnd(12);
    const state = stateLabel(info).padEnd(22);
    ui.info(`  ${label.padEnd(12)} ${branch} ${state} ${trackingLabel(info)}`);
    ui.info(`  ${''.padEnd(12)} ${remote}: ${url ?? '(none)'}`);
  };
  printRow('TN', rootInfo, config.githubRemote, githubUrl);
  for (const repo of repoStatuses) {
    printRow(repo.name, { ...repo, changed: repo.changedFiles }, config.giteaRemote, repo.giteaUrl);
    if (repo.mirror) {
      const drift = repo.mirror.inSync
        ? 'in sync'
        : `out of sync (+${repo.mirror.added} ~${repo.mirror.modified} -${repo.mirror.deleted})`;
      ui.info(`  ${''.padEnd(12)} mirror: ${drift}`);
    }
  }
  if (repoStatuses.length === 0) {
    ui.info('  (no Gitea sub-repositories discovered)');
  }
  return 0;
}
