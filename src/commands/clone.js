import fs from 'node:fs';
import path from 'node:path';
import { git } from '../git.js';
import { loadContext, UsageError } from '../context.js';
import { restoreAllPending } from '../recovery.js';
import { loadTnIgnore } from '../ignore.js';
import { mirrorRepo } from '../mirror.js';
import { commitAndPushRoot } from '../sync.js';

export function repoNameFromUrl(url) {
  const cleaned = String(url).replace(/[\\/]+$/, '');
  const last = cleaned.split(/[\\/:]/).pop() ?? cleaned;
  return last.replace(/\.git$/i, '');
}

export async function cloneCommand(positional, options, ui) {
  const url = positional[0];
  if (!url) throw new UsageError('Usage: tn clone <gitea-url> [--dir <name>]');

  const { root, config } = await loadContext();
  await restoreAllPending(root, ui);

  const name = options.dir ?? repoNameFromUrl(url);
  if (!name) throw new UsageError(`Could not derive a repository name from "${url}"; pass --dir <name>`);

  const target = path.join(root, name);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
    throw new UsageError(`Target directory already exists and is not empty: ${target}`);
  }

  await git(['clone', url, target], { cwd: root });
  if (config.giteaRemote !== 'origin') {
    await git(['remote', 'rename', 'origin', config.giteaRemote], { cwd: target });
  }
  ui.success(`Cloned ${url} -> ${name}`);

  const tnIgnore = loadTnIgnore(root);
  const repo = { name, path: target };
  await mirrorRepo({ root, repo, tnIgnore, dryRun: false, ui });
  await commitAndPushRoot({
    root,
    config,
    dryRun: false,
    ui,
    repoNames: [name],
    commitMessage: `backup: add ${name}`,
  });
  return 0;
}
