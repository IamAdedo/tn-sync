import { loadContext } from '../context.js';
import { restoreAllPending } from '../recovery.js';
import { remoteUrl, statusInfo } from '../git.js';

function stateLabel(info) {
  return info.dirty
    ? `dirty (${info.changed} file${info.changed === 1 ? '' : 's'})`
    : 'clean';
}

function trackingLabel(info) {
  return info.upstream ? `ahead ${info.ahead}, behind ${info.behind}` : 'no upstream';
}

export async function statusCommand(options, ui) {
  const { root, config, repos } = await loadContext();
  // In JSON mode keep stdout machine-readable: route recovery notices to stderr.
  const noticeUi = options.json ? { ...ui, success: (message) => ui.warn(message) } : ui;
  await restoreAllPending(root, noticeUi);

  const rootInfo = await statusInfo(root);
  const githubUrl = await remoteUrl(root, config.githubRemote);

  const repoStatuses = [];
  for (const repo of repos) {
    const info = await statusInfo(repo.path);
    const giteaUrl = await remoteUrl(repo.path, config.giteaRemote);
    repoStatuses.push({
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
    });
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
  }
  if (repoStatuses.length === 0) {
    ui.info('  (no Gitea sub-repositories discovered)');
  }
  return 0;
}
