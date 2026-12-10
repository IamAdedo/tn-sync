import fs from 'node:fs';
import path from 'node:path';
import { RECOVERY_DIR } from './config.js';

const activeMoves = new Map();
let handlersInstalled = false;

function displayPath(value) {
  return value.split(path.sep).join('/');
}

function pruneEmptyDirs(start, stop) {
  let dir = start;
  while (dir !== stop && dir.startsWith(stop)) {
    try {
      if (fs.readdirSync(dir).length > 0) return;
      fs.rmdirSync(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

function restoreMoveSync(move) {
  if (!fs.existsSync(move.vaultPath)) {
    activeMoves.delete(move.vaultPath);
    return;
  }
  if (fs.existsSync(move.gitPath)) return;
  fs.renameSync(move.vaultPath, move.gitPath);
  activeMoves.delete(move.vaultPath);
  pruneEmptyDirs(path.dirname(move.vaultPath), move.vaultRoot);
}

export function installRecoveryHandlers(ui) {
  if (handlersInstalled) return;
  handlersInstalled = true;
  const restoreAll = (signal) => {
    for (const move of [...activeMoves.values()]) {
      try {
        restoreMoveSync(move);
      } catch (error) {
        ui.warn(`[RECOVER] could not restore ${move.gitPath}: ${error.message}`);
      }
    }
    if (signal) process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', () => restoreAll('SIGINT'));
  process.once('SIGTERM', () => restoreAll('SIGTERM'));
  process.on('exit', () => {
    for (const move of [...activeMoves.values()]) {
      try {
        restoreMoveSync(move);
      } catch {
        // Last-resort restore during process exit; the vault remains for the next run.
      }
    }
  });
}

/**
 * Move `<repo>/.git` into the recovery vault, mirroring the repository's
 * workspace-relative path: `.tn-recovery/<nested/repo>.git`.
 */
export function moveGitToVault(root, repoDir) {
  const vaultRoot = path.join(root, RECOVERY_DIR);
  const rel = path.relative(root, repoDir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Repository is not inside the workspace: ${repoDir}`);
  }
  const gitPath = path.join(repoDir, '.git');
  const vaultPath = path.join(vaultRoot, `${rel}.git`);
  if (!fs.existsSync(gitPath)) throw new Error(`No .git directory found in ${repoDir}`);
  if (fs.existsSync(vaultPath)) {
    throw new Error(
      `Recovery vault already contains ${vaultPath}; run tn once to restore it before syncing again`,
    );
  }
  fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
  fs.renameSync(gitPath, vaultPath);
  const move = { repoDir, gitPath, vaultPath, vaultRoot };
  activeMoves.set(vaultPath, move);
  return move;
}

export function restoreMove(move) {
  restoreMoveSync(move);
}

function collectVaultEntries(dir, entries = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.name.endsWith('.git')) {
      entries.push(fullPath);
    } else if (entry.isDirectory()) {
      collectVaultEntries(fullPath, entries);
    }
  }
  return entries;
}

/**
 * Restore any .git left in the vault by an interrupted run.
 * Called at the start of every tn invocation.
 */
export function restoreAllPending(root, ui) {
  const vaultRoot = path.join(root, RECOVERY_DIR);
  if (!fs.existsSync(vaultRoot)) return;
  for (const vaultPath of collectVaultEntries(vaultRoot)) {
    const rel = path.relative(vaultRoot, vaultPath).replace(/\.git$/, '');
    const repoDir = path.join(root, rel);
    const gitPath = path.join(repoDir, '.git');
    if (fs.existsSync(gitPath)) {
      ui.warn(`[RECOVER] ${displayPath(rel)}: .git already exists; leaving vault copy in place`);
      continue;
    }
    fs.mkdirSync(repoDir, { recursive: true });
    fs.renameSync(vaultPath, gitPath);
    ui.success(`[RECOVER] restored ${displayPath(rel)}/.git from an interrupted sync`);
    pruneEmptyDirs(path.dirname(vaultPath), vaultRoot);
  }
  try {
    if (fs.readdirSync(vaultRoot).length === 0) fs.rmdirSync(vaultRoot);
  } catch {
    // Vault may be in use; it is ignored by Git anyway.
  }
}
