import fs from 'node:fs';
import path from 'node:path';
import {
  git,
  getIndexEntries,
  hashFilesBatch,
  listRepoFiles,
  stagedSummary,
  unstagePaths,
} from './git.js';
import { isIgnored } from './ignore.js';
import { moveGitToVault, restoreMove } from './recovery.js';
import { RECOVERY_DIR } from './config.js';
import { chunk, formatBytes } from './util.js';

const GITHUB_WARNING_LIMIT = 50 * 1024 * 1024;
const GITHUB_HARD_LIMIT = 100 * 1024 * 1024;

export async function planMirror({ root, repo, tnIgnore }) {
  const rel = repo.name;
  const entries = await getIndexEntries(root, rel);
  const tracked = new Map();
  const gitlinks = [];
  for (const entry of entries) {
    if (entry.mode === '160000') gitlinks.push(entry.path);
    else tracked.set(entry.path, entry);
  }

  const files = (await listRepoFiles(repo.path)).filter(
    (file) => !isIgnored(tnIgnore, `${rel}/${file}`, false),
  );
  const fullPaths = files.map((file) => `${rel}/${file}`);
  const hashes = await hashFilesBatch(root, fullPaths);
  const present = new Set(fullPaths);
  const added = [];
  const modified = [];
  const deleted = [];
  const blocked = [];
  const large = [];

  for (let index = 0; index < files.length; index += 1) {
    const fullPath = fullPaths[index];
    let stats;
    try {
      stats = fs.lstatSync(path.join(root, fullPath));
    } catch {
      continue;
    }
    if (stats.size > GITHUB_HARD_LIMIT) {
      blocked.push({ path: fullPath, size: stats.size });
      continue;
    }
    if (stats.size > GITHUB_WARNING_LIMIT) large.push({ path: fullPath, size: stats.size });
    const entry = tracked.get(fullPath);
    if (!entry) added.push(fullPath);
    else if (entry.sha !== hashes.get(fullPath)) modified.push(fullPath);
  }

  for (const trackedPath of tracked.keys()) {
    if (!present.has(trackedPath) || isIgnored(tnIgnore, trackedPath, false)) {
      deleted.push(trackedPath);
    }
  }

  return {
    rel,
    added,
    modified,
    deleted: [...new Set(deleted)],
    blocked,
    large,
    gitlinks,
  };
}

async function mirrorDryRun({ root, repo, tnIgnore, ui }) {
  const plan = await planMirror({ root, repo, tnIgnore });
  const changed = plan.added.length + plan.modified.length + plan.deleted.length > 0;
  for (const gitlink of plan.gitlinks) ui.dry(`git rm --cached -- ${gitlink}`);
  ui.dry(`mv ${plan.rel}/.git ${RECOVERY_DIR}/${plan.rel}.git`);
  ui.dry(`git add -A -- ${plan.rel}/`);
  ui.dry(`mv ${RECOVERY_DIR}/${plan.rel}.git ${plan.rel}/.git`);
  for (const added of plan.added) ui.dry(`  + ${added}`);
  for (const modified of plan.modified) ui.dry(`  ~ ${modified}`);
  for (const deleted of plan.deleted) ui.dry(`  - ${deleted}`);
  for (const blocked of plan.blocked) {
    ui.warn(`[MIRROR] ${blocked.path} is ${formatBytes(blocked.size)} and would be blocked (>100 MB)`);
  }
  for (const large of plan.large) {
    ui.warn(`[MIRROR] ${large.path} is ${formatBytes(large.size)} (>50 MB GitHub warning threshold)`);
  }
  if (!changed && plan.gitlinks.length === 0 && plan.blocked.length === 0) {
    ui.mirror(`${plan.rel}: already up to date`);
  }
  return { rel: plan.rel, changed, plan };
}

export async function mirrorRepo({ root, repo, tnIgnore, dryRun, ui }) {
  if (dryRun) return mirrorDryRun({ root, repo, tnIgnore, ui });

  const rel = repo.name;
  const entries = await getIndexEntries(root, rel);
  const gitlinks = entries
    .filter((entry) => entry.mode === '160000')
    .map((entry) => entry.path);
  if (gitlinks.length > 0) {
    await unstagePaths(root, gitlinks);
    ui.mirror(`${rel}: untracked gitlink(s): ${gitlinks.join(', ')}`);
  }

  const move = moveGitToVault(root, repo.path);
  try {
    await git(['add', '-A', '--', rel], { cwd: root });
  } finally {
    restoreMove(move);
  }

  const [afterAdd, initialSummary] = await Promise.all([
    getIndexEntries(root, rel),
    stagedSummary(root, rel),
  ]);
  const nestedGitlinks = afterAdd
    .filter((entry) => entry.mode === '160000')
    .map((entry) => entry.path);
  if (nestedGitlinks.length > 0) {
    await unstagePaths(root, nestedGitlinks);
    ui.warn(`[MIRROR] ${rel}: excluded nested repositories: ${nestedGitlinks.join(', ')}`);
  }

  const ignoredPaths = afterAdd
    .filter((entry) => entry.mode !== '160000' && isIgnored(tnIgnore, entry.path, false))
    .map((entry) => entry.path);
  if (ignoredPaths.length > 0) {
    await unstagePaths(root, ignoredPaths);
    ui.mirror(`${rel}: excluded by .tnignore: ${ignoredPaths.length} path(s)`);
  }

  let summary = nestedGitlinks.length > 0 || ignoredPaths.length > 0
    ? await stagedSummary(root, rel)
    : initialSummary;
  const blocked = [];
  for (const change of summary) {
    if (change.status === 'D') continue;
    let stats;
    try {
      stats = fs.lstatSync(path.join(root, change.path));
    } catch {
      continue;
    }
    if (stats.size > GITHUB_HARD_LIMIT) blocked.push(change.path);
    else if (stats.size > GITHUB_WARNING_LIMIT) {
      ui.warn(
        `[MIRROR] ${change.path} is ${formatBytes(stats.size)} (>50 MB GitHub warning threshold)`,
      );
    }
  }
  if (blocked.length > 0) {
    for (const batch of chunk(blocked, 50)) {
      await git(['reset', '-q', '--', ...batch], { cwd: root });
    }
    ui.warn(`[MIRROR] ${rel}: blocked files over 100 MB: ${blocked.join(', ')}`);
    summary = await stagedSummary(root, rel);
  }

  return { rel, changes: summary, blocked, changed: summary.length > 0 };
}
