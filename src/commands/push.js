import { loadContext, resolveScope, UsageError } from '../context.js';
import { restoreAllPending } from '../recovery.js';
import { mirrorRepo } from '../mirror.js';
import { commitAndPushRoot, pushRepoToGitea, stageRootWorkspace } from '../sync.js';

export async function pushCommand(options, ui) {
  if (options.giteaOnly && options.githubOnly) {
    throw new UsageError('--gitea-only and --github-only cannot be combined');
  }

  const { root, config, tnIgnore, repos } = await loadContext();
  await restoreAllPending(root, ui);

  const scope = options.rootScope
    ? { scope: 'root', repo: null }
    : resolveScope(root, process.cwd());
  const targets = scope.repo ? [scope.repo] : repos;
  const dryRun = Boolean(options.dryRun);
  let giteaFailed = false;

  if (!options.githubOnly) {
    for (const repo of targets) {
      try {
        await pushRepoToGitea({
          repo,
          config,
          message: options.message,
          dryRun,
          ui,
        });
      } catch (error) {
        giteaFailed = true;
        ui.error(`[GITEA] ${repo.name}: ${error.stderr?.trim() || error.message}`);
        if (error.stderr) {
          ui.info(
            'Hint: resolve the error inside the repository (for example "git pull --rebase"), then retry.',
          );
        }
        if (!options.forceGithub) break;
      }
    }
  }

  if (giteaFailed && !options.forceGithub) {
    ui.error(
      'Halting before the GitHub backup because a Gitea push failed (use --force-github to override).',
    );
    return 1;
  }

  if (!options.giteaOnly) {
    for (const repo of targets) {
      await mirrorRepo({ root, repo, tnIgnore, dryRun, ui });
    }
    if (!scope.repo) await stageRootWorkspace({ root, config, tnIgnore, dryRun, ui });
    await commitAndPushRoot({
      root,
      config,
      dryRun,
      ui,
      message: options.message,
      repoNames: targets.map((repo) => repo.name),
      scoped: Boolean(scope.repo),
    });
  }

  return giteaFailed ? 1 : 0;
}
