import fs from 'node:fs';
import path from 'node:path';
import {
  git,
  getIndexEntries,
  hasCommits,
  hasStagedChanges,
  remoteUrl,
  statusInfo,
  unstagePaths,
} from './git.js';
import { nowStamp, renderTemplate, truncateList } from './util.js';

export function giteaCommitMessage(config, repoName, message) {
  if (message) return message;
  const template = config.autoCommitMessage || 'chore({repo}): sync {timestamp}';
  return renderTemplate(template, { repo: repoName, timestamp: nowStamp() });
}

export async function pushRepoToGitea({ repo, config, message, dryRun, ui }) {
  const remote = config.giteaRemote;
  const url = await remoteUrl(repo.path, remote);
  if (!url) {
    ui.skip(`${repo.name}: no Gitea remote "${remote}" configured`);
    return { status: 'skipped' };
  }

  const info = await statusInfo(repo.path);
  if (info.detached) {
    ui.skip(`${repo.name}: detached HEAD; check out a branch first`);
    return { status: 'skipped' };
  }

  const commitMessage = giteaCommitMessage(config, repo.name, message);
  const needsPush = info.dirty || info.ahead > 0 || !info.upstream;

  if (dryRun) {
    if (info.dirty) {
      ui.dry(`git -C ${repo.name} add -A`);
      ui.dry(`git -C ${repo.name} commit -m "${commitMessage}"`);
    }
    if (needsPush) {
      ui.dry(`git -C ${repo.name} push ${info.upstream ? '' : '-u '}${remote} ${info.branch}`);
    } else {
      ui.dry(`# ${repo.name}: nothing to push to Gitea`);
    }
    return { status: 'dry-run' };
  }

  if (!(await hasCommits(repo.path)) && !info.dirty) {
    ui.skip(`${repo.name}: repository has no commits yet`);
    return { status: 'skipped' };
  }

  let committed = false;
  if (info.dirty) {
    await git(['add', '-A'], { cwd: repo.path });
    await git(['commit', '-m', commitMessage], { cwd: repo.path });
    committed = true;
    ui.gitea(`${repo.name}: committed "${commitMessage}"`);
  }

  const after = await statusInfo(repo.path);
  if (after.ahead > 0 || !after.upstream) {
    const args = after.upstream
      ? ['push', remote, after.branch]
      : ['push', '-u', remote, after.branch];
    await git(args, { cwd: repo.path });
    ui.gitea(`${repo.name}: pushed ${after.branch} -> ${remote} (${url})`);
    return { status: 'pushed', committed };
  }

  ui.gitea(`${repo.name}: up to date`);
  return { status: 'clean', committed };
}

export async function stageRootWorkspace({ root, dryRun, ui }) {
  const embedded = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, '.git')))
    .map((entry) => entry.name);
  const excludes = embedded.map((name) => `:!${name}`);
  if (dryRun) {
    ui.dry(`git add -A -- . ${excludes.join(' ')}`.trimEnd());
    return;
  }
  // .tn-recovery is covered by .gitignore / .git/info/exclude, so it is not
  // passed as an explicit pathspec (Git rejects exclude pathspecs for ignored paths).
  await git(['add', '-A', '--', '.', ...excludes], { cwd: root });
  const gitlinks = (await getIndexEntries(root, '.')).filter(
    (entry) => entry.mode === '160000',
  );
  if (gitlinks.length > 0) {
    await unstagePaths(root, gitlinks.map((entry) => entry.path));
    ui.warn(
      `[GITHUB] untracked unexpected gitlink(s): ${gitlinks.map((entry) => entry.path).join(', ')}`,
    );
  }
}

export async function commitAndPushRoot({
  root,
  config,
  dryRun,
  ui,
  message,
  repoNames = [],
  scoped = false,
  commitMessage,
}) {
  const hasChanges = await hasStagedChanges(root);
  const info = await statusInfo(root);
  const url = await remoteUrl(root, config.githubRemote);
  const branch = info.detached ? null : info.branch;

  let rootMessage = commitMessage ?? null;
  if (hasChanges && !rootMessage) {
    if (message) {
      rootMessage = scoped && repoNames.length === 1
        ? `backup(${repoNames[0]}): ${message}`
        : `backup: ${message}`;
    } else {
      const label = repoNames.length > 0 ? truncateList(repoNames) : 'workspace';
      rootMessage = `backup: sync ${label} @ ${nowStamp()}`;
    }
  }

  const needsPush = hasChanges || info.ahead > 0 || !info.upstream;

  if (dryRun) {
    if (hasChanges) {
      ui.dry(`git commit -m "${rootMessage}"`);
      ui.dry(`git push ${info.upstream ? '' : '-u '}${config.githubRemote} ${branch ?? '<branch>'}`);
    } else if (needsPush && url) {
      ui.dry(`git push ${info.upstream ? '' : '-u '}${config.githubRemote} ${branch ?? '<branch>'}`);
    }
    if (!url) ui.warn(`[SKIP] TN: no GitHub remote "${config.githubRemote}" configured`);
    if (!hasChanges && !needsPush) ui.github('TN: already up to date');
    return { status: 'dry-run' };
  }

  if (hasChanges) {
    await git(['commit', '-m', rootMessage], { cwd: root });
    ui.github(`TN: committed "${rootMessage}"`);
  }

  if (!url) {
    ui.warn(`[SKIP] TN: no GitHub remote "${config.githubRemote}" configured`);
    return { status: 'skipped' };
  }
  if (!branch) {
    ui.warn('[SKIP] TN: detached HEAD; check out a branch before pushing');
    return { status: 'skipped' };
  }
  if (!needsPush) {
    ui.github('TN: already up to date');
    return { status: 'clean' };
  }

  const args = info.upstream
    ? ['push', config.githubRemote, branch]
    : ['push', '-u', config.githubRemote, branch];
  await git(args, { cwd: root });
  ui.github(`TN: pushed ${branch} -> ${config.githubRemote} (${url})`);
  return { status: 'pushed' };
}
