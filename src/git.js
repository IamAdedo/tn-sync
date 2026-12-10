import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { chunk } from './util.js';

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(args, cwd, code, stderr) {
    const command = `git ${args.join(' ')}`;
    const detail = stderr ? `: ${String(stderr).trim()}` : '';
    super(`\`${command}\` failed${cwd ? ` in ${cwd}` : ''}${detail}`);
    this.name = 'GitError';
    this.args = args;
    this.cwd = cwd;
    this.code = code;
    this.stderr = stderr;
  }
}

export async function git(args, { cwd, allowFail = false, env } = {}) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      windowsHide: true,
      maxBuffer: 128 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
    });
    return { ok: true, code: 0, stdout, stderr };
  } catch (error) {
    const code = typeof error.code === 'number' ? error.code : 1;
    const stdout = error.stdout ?? '';
    const stderr = error.stderr ?? '';
    if (allowFail) return { ok: false, code, stdout, stderr };
    throw new GitError(args, cwd, code, stderr || error.message || '');
  }
}

export function gitWithInput(args, { cwd, input, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (data) => {
      stdout += data;
    });
    child.stderr.on('data', (data) => {
      stderr += data;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ ok: code === 0, code, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

export async function statusInfo(dir) {
  const { stdout } = await git(['status', '--porcelain=v2', '--branch'], { cwd: dir });
  const info = {
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    dirty: false,
    changed: 0,
    detached: false,
    unborn: false,
    staged: false,
  };
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      info.branch = line.slice('# branch.head '.length).trim();
    } else if (line.startsWith('# branch.oid ')) {
      info.unborn = line.slice('# branch.oid '.length).trim() === '(initial)';
    } else if (line.startsWith('# branch.upstream ')) {
      info.upstream = line.slice('# branch.upstream '.length).trim();
    } else if (line.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -(\d+)/.exec(line);
      if (match) {
        info.ahead = Number(match[1]);
        info.behind = Number(match[2]);
      }
    } else if (!line.startsWith('#')) {
      info.dirty = true;
      info.changed += 1;
      if (line[0] === '1' || line[0] === '2' || line[0] === 'u') {
        const xy = line.split(' ')[1] ?? '..';
        if (xy[0] !== '.') info.staged = true;
      }
    }
  }
  if (info.branch === '(detached)') info.detached = true;
  return info;
}

export async function currentBranch(dir) {
  const ref = await git(['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: dir, allowFail: true });
  if (ref.ok && ref.stdout.trim()) return ref.stdout.trim();
  const head = await git(['rev-parse', '--short', 'HEAD'], { cwd: dir, allowFail: true });
  return head.ok ? head.stdout.trim() : null;
}

export async function hasCommits(dir) {
  const result = await git(['rev-parse', '--verify', '-q', 'HEAD'], { cwd: dir, allowFail: true });
  return result.ok;
}

export async function remoteUrl(dir, name) {
  if (!name) return null;
  const result = await git(['remote', 'get-url', name], { cwd: dir, allowFail: true });
  return result.ok ? result.stdout.trim() : null;
}

export async function hasStagedChanges(dir) {
  const result = await git(['diff', '--cached', '--quiet'], { cwd: dir, allowFail: true });
  if (result.ok) return false;
  if (result.code === 1) return true;
  throw new GitError(['diff', '--cached', '--quiet'], dir, result.code, result.stderr);
}

export async function getIndexEntries(dir, pathspec) {
  const { stdout } = await git(['ls-files', '-s', '-z', '--', pathspec], { cwd: dir });
  const entries = [];
  for (const record of stdout.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    if (tab === -1) continue;
    const [mode, sha, stage] = record.slice(0, tab).split(' ');
    entries.push({ mode, sha, stage, path: record.slice(tab + 1) });
  }
  return entries;
}

export async function listRepoFiles(repoDir) {
  const { stdout } = await git(
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: repoDir },
  );
  return stdout.split('\0').filter(Boolean);
}

export async function unstagePaths(dir, paths) {
  for (const batch of chunk(paths, 50)) {
    await git(['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...batch], { cwd: dir });
  }
}

export async function hashFilesBatch(dir, paths) {
  const result = new Map();
  const batchable = paths.filter((pathName) => !pathName.includes('\n'));
  const special = paths.filter((pathName) => pathName.includes('\n'));
  if (batchable.length > 0) {
    const response = await gitWithInput(['hash-object', '--stdin-paths'], {
      cwd: dir,
      input: `${batchable.join('\n')}\n`,
    });
    if (!response.ok) {
      throw new GitError(['hash-object', '--stdin-paths'], dir, response.code, response.stderr);
    }
    const hashes = response.stdout.split(/\r?\n/).filter((line) => line.length > 0);
    batchable.forEach((pathName, index) => result.set(pathName, hashes[index]));
  }
  for (const pathName of special) {
    const response = await git(['hash-object', '--', pathName], { cwd: dir });
    result.set(pathName, response.stdout.trim());
  }
  return result;
}

export async function stagedSummary(dir, pathspec) {
  const { stdout } = await git(['status', '--porcelain=v1', '-z', '--', pathspec], { cwd: dir });
  const parts = stdout.split('\0');
  const changes = [];
  for (let index = 0; index < parts.length; index += 1) {
    const record = parts[index];
    if (!record) continue;
    const x = record[0];
    if (x === '?' || x === '!' || x === ' ') continue;
    const pathName = record.slice(3);
    if (x === 'R' || x === 'C') {
      const from = parts[(index += 1)];
      changes.push({ status: x, path: pathName, from });
    } else {
      changes.push({ status: x, path: pathName });
    }
  }
  return changes;
}
