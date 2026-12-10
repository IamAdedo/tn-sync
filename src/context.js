import fs from 'node:fs';
import path from 'node:path';
import { findWorkspaceRoot, loadConfig, listSubRepos } from './config.js';
import { loadTnIgnore } from './ignore.js';

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export function requireWorkspace(startDir = process.cwd()) {
  const root = findWorkspaceRoot(startDir);
  if (!root) {
    throw new UsageError(
      'Not inside a TN workspace (no .tnroot or .tnconfig.json found). Run "tn init" first.',
    );
  }
  return root;
}

export async function loadContext(startDir = process.cwd()) {
  const root = requireWorkspace(startDir);
  const config = loadConfig(root);
  const tnIgnore = loadTnIgnore(root);
  const repos = listSubRepos(root, config, tnIgnore);
  return { root, config, tnIgnore, repos };
}

export function resolveScope(root, cwd) {
  const relative = path.relative(root, cwd);
  if (!relative) return { scope: 'root', repo: null };
  const first = relative.split(path.sep)[0];
  const candidate = path.join(root, first);
  if (fs.existsSync(path.join(candidate, '.git'))) {
    return { scope: 'repo', repo: { name: first, path: candidate } };
  }
  return { scope: 'root', repo: null };
}
