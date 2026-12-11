import fs from 'node:fs';
import path from 'node:path';
import { RECOVERY_DIR } from './config.js';
import { isIgnored } from './ignore.js';
import { remoteUrl } from './git.js';

export function toPosixPath(value) {
  return value.split(path.sep).join('/');
}

export function urlHost(url) {
  if (!url) return null;
  const value = String(url).trim();
  if (/^[a-zA-Z]:[\\/]/.test(value)) return null; // Windows drive path, not a URL
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      return new URL(value).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  const scpLike = /^(?:[^@/\\]+@)?([^:/\\]+):/.exec(value);
  return scpLike ? scpLike[1].toLowerCase() : null;
}

export function isGithubUrl(url, extraHosts = []) {
  const host = urlHost(url);
  if (!host) return false;
  if (host === 'github.com') return true;
  return extraHosts.some((extra) => extra && extra.toLowerCase() === host);
}

/**
 * Recursively find every Git repository below `root`.
 * Descends into repositories too, so nested projects are discovered at any depth.
 * Skips .git metadata, the recovery vault, configured ignoreDirs and .tnignore matches.
 */
export function findGitDirs(root, config, tnIgnoreRules) {
  const ignoreDirs = new Set([...(config.ignoreDirs ?? []), '.git']);
  const repos = [];

  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === RECOVERY_DIR) continue;
      if (ignoreDirs.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const rel = toPosixPath(path.relative(root, fullPath));
      if (isIgnored(tnIgnoreRules, rel, true)) continue;
      if (fs.existsSync(path.join(fullPath, '.git'))) {
        repos.push({ name: rel, path: fullPath });
      }
      walk(fullPath);
    }
  };

  walk(root);
  return repos.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Managed sub-repositories: every nested Git repository whose origin is not GitHub.
 * Repositories without an origin are included (they are backed up, and push warns).
 */
export async function listSubRepos(root, config, tnIgnoreRules) {
  const candidates = findGitDirs(root, config, tnIgnoreRules);
  const backupHost = urlHost(await remoteUrl(root, config.githubRemote));
  const githubHosts = backupHost ? [backupHost] : [];
  const repos = [];
  for (const candidate of candidates) {
    const originUrl = await remoteUrl(candidate.path, 'origin');
    if (isGithubUrl(originUrl, githubHosts)) continue;
    repos.push({ ...candidate, originUrl });
  }
  return repos;
}
