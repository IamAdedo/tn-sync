import fs from 'node:fs';
import path from 'node:path';
import { isIgnored } from './ignore.js';

export const MARKER_FILE = '.tnroot';
export const CONFIG_FILE = '.tnconfig.json';
export const IGNORE_FILE = '.tnignore';
export const RECOVERY_DIR = '.tn-recovery';

export const DEFAULT_CONFIG = Object.freeze({
  githubRemote: 'origin',
  giteaRemote: 'origin',
  defaultBranch: 'main',
  ignoreDirs: ['.git', 'node_modules', '.next', 'dist'],
  autoCommitMessage: 'chore({repo}): sync {timestamp}',
});

export function findWorkspaceRoot(startDir = process.cwd()) {
  let dir = path.resolve(startDir);
  for (;;) {
    if (
      fs.existsSync(path.join(dir, MARKER_FILE)) ||
      fs.existsSync(path.join(dir, CONFIG_FILE))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadConfig(root) {
  const configPath = path.join(root, CONFIG_FILE);
  if (!fs.existsSync(configPath)) return { ...DEFAULT_CONFIG };
  let parsed = {};
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid ${CONFIG_FILE}: ${error.message}`);
  }
  return {
    ...DEFAULT_CONFIG,
    ...parsed,
    ignoreDirs: Array.isArray(parsed.ignoreDirs)
      ? parsed.ignoreDirs
      : [...DEFAULT_CONFIG.ignoreDirs],
  };
}

export function writeConfig(root, config) {
  fs.writeFileSync(
    path.join(root, CONFIG_FILE),
    `${JSON.stringify(config, null, 2)}\n`,
  );
}

export function listSubRepos(root, config, tnIgnoreRules) {
  const repos = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === RECOVERY_DIR) continue;
    if ((config.ignoreDirs ?? []).includes(entry.name)) continue;
    const fullPath = path.join(root, entry.name);
    if (!fs.existsSync(path.join(fullPath, '.git'))) continue;
    if (isIgnored(tnIgnoreRules, entry.name, true)) continue;
    repos.push({ name: entry.name, path: fullPath });
  }
  return repos.sort((a, b) => a.name.localeCompare(b.name));
}

export function ensureLocalExcludes(root) {
  const gitDir = path.join(root, '.git');
  if (!fs.existsSync(gitDir) || !fs.statSync(gitDir).isDirectory()) return;
  const infoDir = path.join(gitDir, 'info');
  fs.mkdirSync(infoDir, { recursive: true });
  const excludePath = path.join(infoDir, 'exclude');
  let content = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
  const entries = [`${RECOVERY_DIR}/`];
  for (const entry of entries) {
    if (!content.split(/\r?\n/).includes(entry)) {
      if (content.length > 0 && !content.endsWith('\n')) content += '\n';
      content += `${entry}\n`;
    }
  }
  fs.writeFileSync(excludePath, content);
}
