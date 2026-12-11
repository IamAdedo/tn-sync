import { loadContext, resolveScope, UsageError } from '../context.js';
import { restoreAllPending } from '../recovery.js';
import { mirrorRepo } from '../mirror.js';
import { commitAndPushRoot, pushRepoToGitea, stageRootWorkspace } from '../sync.js';

function jsonUi(ui) {
  const toStderr = (message) => console.error(message);
  return {
    ...ui,
    info: toStderr,
    success: toStderr,
    skip: toStderr,
    gitea: toStderr,
    github: toStderr,
    mirror: toStderr,
    dry: toStderr,
  };
}

function mirrorReport(result) {
  if (result.plan) {
    return {
      dryRun: true,
      changed: result.changed,
      added: result.plan.added,
      modified: result.plan.modified,
      deleted: result.plan.deleted,
      blocked: result.plan.blocked,
      large: result.plan.large,
      gitlinks: result.plan.gitlinks,
    };
  }
  return {
    changed: result.changed,
    changes: result.changes ?? [],
    blocked: result.blocked ?? [],
  };
}

export async function pushCommand(options, ui) {
  if (options.giteaOnly && options.githubOnly) {
    throw new UsageError('--gitea-only and --github-only cannot be combined');
  }

  const out = options.json ? jsonUi(ui) : ui;
  const { root, config, tnIgnore, repos } = await loadContext();
  await restoreAllPending(root, out);

  const scope = options.rootScope
    ? { scope: 'root', repo: null }
    : resolveScope(root, process.cwd());
  const targets = scope.repo ? [scope.repo] : repos;
  const dryRun = Boolean(options.dryRun);
  const report = {
    root,
    scope: scope.scope,
    repo: scope.repo?.name ?? null,
    dryRun,
    repos: [],
    rootBackup: null,
    giteaFailed: false,
    halted: false,
  };

  if (!options.githubOnly) {
    for (const repo of targets) {
      const entry = { name: repo.name };
      report.repos.push(entry);
      try {
        entry.gitea = await pushRepoToGitea({
          repo,
          config,
          message: options.message,
          dryRun,
          ui: out,
        });
      } catch (error) {
        report.giteaFailed = true;
        entry.gitea = { status: 'failed', message: error.stderr?.trim() || error.message };
        out.error(`[GITEA] ${repo.name}: ${error.stderr?.trim() || error.message}`);
        if (error.stderr) {
          out.info(
            'Hint: resolve the error inside the repository (for example "git pull --rebase"), then retry.',
          );
        }
        if (!options.forceGithub) break;
      }
    }
  }

  if (report.giteaFailed && !options.forceGithub) {
    out.error(
      'Halting before the GitHub backup because a Gitea push failed (use --force-github to override).',
    );
    report.halted = true;
  }

  if (!options.giteaOnly && !report.halted) {
    for (const repo of targets) {
      let entry = report.repos.find((item) => item.name === repo.name);
      if (!entry) {
        entry = { name: repo.name };
        report.repos.push(entry);
      }
      entry.mirror = mirrorReport(await mirrorRepo({ root, repo, tnIgnore, dryRun, ui: out }));
    }
    if (!scope.repo) await stageRootWorkspace({ root, config, tnIgnore, dryRun, ui: out });
    report.rootBackup = await commitAndPushRoot({
      root,
      config,
      dryRun,
      ui: out,
      message: options.message,
      repoNames: targets.map((repo) => repo.name),
      scoped: Boolean(scope.repo),
    });
  }

  if (options.json) console.log(JSON.stringify(report, null, 2));
  return report.giteaFailed ? 1 : 0;
}
