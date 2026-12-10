import fs from 'node:fs';
import path from 'node:path';
import { git, hasCommits, hasStagedChanges, remoteUrl } from '../git.js';
import {
  CONFIG_FILE,
  DEFAULT_CONFIG,
  IGNORE_FILE,
  MARKER_FILE,
  ensureLocalExcludes,
  loadConfig,
  writeConfig,
} from '../config.js';
import { UsageError } from '../context.js';

const DEFAULT_GITIGNORE = `# TN workspace defaults
node_modules/
.next/
dist/
.env
.tn-recovery/
.DS_Store
`;

const DEFAULT_TNIGNORE = `# Paths never mirrored into the GitHub backup
.git/
.tn-recovery/
node_modules/
.next/
dist/
.env
`;

export async function initCommand(options, ui) {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, MARKER_FILE))) {
    throw new UsageError(`Workspace already initialized (${MARKER_FILE} exists in ${cwd})`);
  }

  const existingConfig = fs.existsSync(path.join(cwd, CONFIG_FILE))
    ? loadConfig(cwd)
    : { ...DEFAULT_CONFIG };
  const config = {
    ...existingConfig,
    ...(options.branch ? { defaultBranch: options.branch } : {}),
  };

  const isRepo = (await git(['rev-parse', '--git-dir'], { cwd, allowFail: true })).ok;
  if (!isRepo) {
    await git(['init', '-b', config.defaultBranch], { cwd });
    ui.info(`Initialized Git repository (${config.defaultBranch})`);
  } else if (!(await hasCommits(cwd)) && options.branch) {
    await git(['symbolic-ref', 'HEAD', `refs/heads/${config.defaultBranch}`], {
      cwd,
      allowFail: true,
    });
  }

  fs.writeFileSync(path.join(cwd, MARKER_FILE), '');
  writeConfig(cwd, config);
  if (!fs.existsSync(path.join(cwd, '.gitignore'))) {
    fs.writeFileSync(path.join(cwd, '.gitignore'), DEFAULT_GITIGNORE);
  }
  if (!fs.existsSync(path.join(cwd, IGNORE_FILE))) {
    fs.writeFileSync(path.join(cwd, IGNORE_FILE), DEFAULT_TNIGNORE);
  }
  ensureLocalExcludes(cwd);

  if (options.github) {
    const existing = await remoteUrl(cwd, config.githubRemote);
    if (existing) await git(['remote', 'set-url', config.githubRemote, options.github], { cwd });
    else await git(['remote', 'add', config.githubRemote, options.github], { cwd });
    ui.success(`GitHub remote "${config.githubRemote}" -> ${options.github}`);
  } else {
    ui.warn('No --github <url> given; the TN backup remote is not configured');
  }

  await git(['add', '--', MARKER_FILE, CONFIG_FILE, '.gitignore', IGNORE_FILE], { cwd });
  if (await hasStagedChanges(cwd)) {
    const commit = await git(['commit', '-m', 'chore(tn): initialize workspace'], {
      cwd,
      allowFail: true,
    });
    if (commit.ok) ui.success('Committed workspace configuration');
    else {
      ui.warn(
        `Could not commit workspace configuration: ${
          commit.stderr.trim() || 'configure git user.name and user.email'
        }`,
      );
    }
  }

  ui.info('');
  ui.info(`TN workspace ready at ${cwd}`);
  ui.info(`  marker : ${MARKER_FILE}`);
  ui.info(
    `  config : ${CONFIG_FILE} (githubRemote=${config.githubRemote}, giteaRemote=${config.giteaRemote}, branch=${config.defaultBranch})`,
  );
  ui.info(`  ignores: .gitignore, ${IGNORE_FILE}`);
  ui.info('Next: tn push  (or tn clone <gitea-url>)');
  return 0;
}
