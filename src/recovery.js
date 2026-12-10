import fs from 'node:fs';
import path from 'node:path';
import { RECOVERY_DIR } from './config.js';

const activeMoves = new Map();
let handlersInstalled = false;

function restoreMoveSync(move) {
  if (!fs.existsSync(move.vaultPath)) {
    activeMoves.delete(move.vaultPath);
    return;
  }
  if (fs.existsSync(move.gitPath)) return;
  fs.renameSync(move.vaultPath, move.gitPath);
  activeMoves.delete(move.vaultPath);
  try {
    const vaultDir = path.dirname(move.vaultPath);
    if (fs.readdirSync(vaultDir).length === 0) fs.rmdirSync(vaultDir);
  } catch {
    // Vault directory may still be in use; it is ignored by Git anyway.
  }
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

export function moveGitToVault(root, repoDir) {
  const vaultDir = path.join(root, RECOVERY_DIR);
  fs.mkdirSync(vaultDir, { recursive: true });
  const gitPath = path.join(repoDir, '.git');
  const vaultPath = path.join(vaultDir, `${path.basename(repoDir)}.git`);
  if (!fs.existsSync(gitPath)) throw new Error(`No .git directory found in ${repoDir}`);
  if (fs.existsSync(vaultPath)) {
    throw new Error(
      `Recovery vault already contains ${vaultPath}; run tn once to restore it before syncing again`,
    );
  }
  fs.renameSync(gitPath, vaultPath);
  const move = { repoDir, gitPath, vaultPath };
  activeMoves.set(vaultPath, move);
  return move;
}

export function restoreMove(move) {
  restoreMoveSync(move);
}

export function restoreAllPending(root, ui) {
  const vaultDir = path.join(root, RECOVERY_DIR);
  if (!fs.existsSync(vaultDir)) return;
  for (const entry of fs.readdirSync(vaultDir).filter((name) => name.endsWith('.git'))) {
    const repoName = entry.slice(0, -4);
    const repoDir = path.join(root, repoName);
    const gitPath = path.join(repoDir, '.git');
    const vaultPath = path.join(vaultDir, entry);
    if (fs.existsSync(gitPath)) {
      ui.warn(`[RECOVER] ${entry}: ${gitPath} already exists; leaving vault copy in place`);
      continue;
    }
    fs.mkdirSync(repoDir, { recursive: true });
    fs.renameSync(vaultPath, gitPath);
    ui.success(`[RECOVER] restored ${path.join(repoName, '.git')} from an interrupted sync`);
  }
  try {
    if (fs.readdirSync(vaultDir).length === 0) fs.rmdirSync(vaultDir);
  } catch {
    // Vault may be in use; it is ignored by Git anyway.
  }
}
