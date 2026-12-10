import fs from 'node:fs';
import path from 'node:path';
import { findWorkspaceRoot, loadConfig } from './config.js';
import { listSubRepos, toPosixPath } from './discover.js';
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
  const repos = await listSubRepos(root, config, tnIgnore);
  return { root, config, tnIgnore, repos };
}

/**
 * Scope is the deepest Git repository containing `cwd`, however deeply nested.
 * Falls back to workspace root scope when `cwd` is not inside a repository.
 */
export function resolveScope(root, cwd) {
  const workspaceRoot = path.resolve(root);
  let dir = path.resolve(cwd);
  while (dir !== workspaceRoot) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      return {
        scope: 'repo',
        repo: {
          name: toPosixPath(path.relative(workspaceRoot, dir)),
          path: dir,
        },
      };
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return { scope: 'root', repo: null };
}
