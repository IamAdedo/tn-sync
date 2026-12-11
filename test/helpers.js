import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

export const CLI = fileURLToPath(new URL('../bin/tn.js', import.meta.url));

export async function run(command, args, cwd) {
  try {
    return await execFileAsync(command, args, {
      cwd,
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    error.message = `${error.message}\nstdout: ${error.stdout}\nstderr: ${error.stderr}`;
    throw error;
  }
}

export function git(args, cwd) {
  return run('git', args, cwd);
}

export function tn(args, cwd) {
  return run(process.execPath, [CLI, ...args], cwd);
}

export async function tnFailure(args, cwd) {
  try {
    await tn(args, cwd);
  } catch (error) {
    return error;
  }
  throw new Error(`expected "tn ${args.join(' ')}" to fail`);
}

export async function configure(dir) {
  await git(['config', 'user.name', 'TN Test'], dir);
  await git(['config', 'user.email', 'tn@example.com'], dir);
  await git(['config', 'core.autocrlf', 'false'], dir);
}

export async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

export async function addSubRepo({ root, remotes, name, files }) {
  const defaults = {
    'README.md': `# ${name}\n`,
    [`src/${name}.js`]: `export const name = '${name}';\n`,
  };
  const contents = files ?? defaults;
  const bare = path.join(remotes, `${name}.git`);
  await git(['init', '--bare', '-b', 'main', bare], remotes);
  const dir = path.join(root, name);
  await fs.mkdir(dir, { recursive: true });
  await git(['init', '-b', 'main'], dir);
  await configure(dir);
  await git(['remote', 'add', 'origin', bare], dir);
  for (const [file, content] of Object.entries(contents)) {
    await write(path.join(dir, file), content);
  }
  await git(['add', '-A'], dir);
  await git(['commit', '-m', 'initial'], dir);
  await git(['push', '-u', 'origin', 'main'], dir);
  return { name, path: dir, bare };
}

export async function initLocalRepo(dir, origin) {
  await fs.mkdir(dir, { recursive: true });
  await git(['init', '-b', 'main'], dir);
  await configure(dir);
  if (origin) await git(['remote', 'add', 'origin', origin], dir);
  await write(path.join(dir, 'README.md'), '# repo\n');
  await git(['add', '-A'], dir);
  await git(['commit', '-m', 'initial'], dir);
  return dir;
}

export async function seedBare({ remotes, name, files }) {  const bare = path.join(remotes, `${name}.git`);
  await git(['init', '--bare', '-b', 'main', bare], remotes);
  const seed = path.join(remotes, `seed-${name}`);
  await fs.mkdir(seed);
  await git(['init', '-b', 'main'], seed);
  await configure(seed);
  for (const [file, content] of Object.entries(files)) {
    await write(path.join(seed, file), content);
  }
  await git(['add', '-A'], seed);
  await git(['commit', '-m', 'seed'], seed);
  await git(['remote', 'add', 'origin', bare], seed);
  await git(['push', '-u', 'origin', 'main'], seed);
  return bare;
}

export async function makeWorkspace(t, repoNames = ['mission']) {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'tn-test-')));
  t.after(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });
  const remotes = path.join(tmp, 'remotes');
  const root = path.join(tmp, 'TN');
  await fs.mkdir(remotes, { recursive: true });
  await fs.mkdir(root);
  const githubBare = path.join(remotes, 'TN.git');
  await git(['init', '--bare', '-b', 'main', githubBare], tmp);
  await git(['init', '-b', 'main'], root);
  await configure(root);

  const repos = [];
  for (const name of repoNames) {
    repos.push(await addSubRepo({ root, remotes, name }));
  }
  await tn(['init', '--github', githubBare], root);
  return { tmp, root, remotes, githubBare, repos };
}

export async function remoteTree(bare, branch = 'main') {
  const { stdout } = await git(['ls-tree', '-r', '--name-only', branch], bare);
  return stdout.split(/\r?\n/).filter(Boolean);
}

export async function remoteLog(bare, branch = 'main') {
  const { stdout } = await git(['log', '--format=%s', branch], bare);
  return stdout.split(/\r?\n/).filter(Boolean);
}

export async function remoteCommitCount(bare, branch = 'main') {
  try {
    const { stdout } = await git(['rev-list', '--count', branch], bare);
    return Number(stdout.trim());
  } catch {
    // The remote branch does not exist yet (empty backup repository).
    return 0;
  }
}

export async function remoteMode(bare, pathName, branch = 'main') {
  const { stdout } = await git(['ls-tree', branch, '--', pathName], bare);
  return stdout.trim().split(/\s+/)[0] ?? null;
}
