import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  configure,
  git,
  makeWorkspace,
  remoteLog,
  remoteTree,
  seedBare,
  tn,
  tnFailure,
  write,
} from './helpers.js';

async function tempDir(t) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tn-ws-'));
  t.after(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });
  return tmp;
}

test('tn init writes the workspace files, remote and initial commit', async (t) => {
  const tmp = await tempDir(t);
  const root = path.join(tmp, 'TN');
  const githubBare = path.join(tmp, 'TN.git');
  await fs.mkdir(root);
  await git(['init', '--bare', '-b', 'main', githubBare], tmp);
  await git(['init', '-b', 'main'], root);
  await configure(root);

  await tn(['init', '--github', githubBare, '--branch', 'main'], root);

  for (const file of ['.tnroot', '.tnconfig.json', '.gitignore', '.tnignore']) {
    await fs.access(path.join(root, file));
  }
  const config = JSON.parse(await fs.readFile(path.join(root, '.tnconfig.json'), 'utf8'));
  assert.equal(config.githubRemote, 'origin');
  assert.equal(config.giteaRemote, 'origin');
  assert.equal(config.defaultBranch, 'main');

  const { stdout: remote } = await git(['remote', 'get-url', 'origin'], root);
  assert.equal(remote.trim(), githubBare);
  const { stdout: log } = await git(['log', '--format=%s'], root);
  assert.equal(log.trim(), 'chore(tn): initialize workspace');

  const error = await tnFailure(['init'], root);
  assert.match(`${error.stdout}${error.stderr}`, /already initialized/);
});

test('tn status --json reports workspace, Gitea and GitHub state', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  await write(path.join(mission.path, 'src', 'dirty.js'), 'export const dirty = 1;\n');

  const { stdout } = await tn(['status', '--json'], ws.root);
  const status = JSON.parse(stdout);

  assert.equal(status.root, ws.root);
  assert.equal(status.github.url, ws.githubBare);
  assert.equal(status.github.branch, 'main');
  assert.equal(status.repos.length, 1);
  const repo = status.repos[0];
  assert.equal(repo.name, 'mission');
  assert.equal(repo.branch, 'main');
  assert.equal(repo.dirty, true);
  assert.equal(repo.changedFiles, 1);
  assert.equal(repo.giteaUrl, mission.bare);
});

test('an interrupted sync is recovered from .tn-recovery on the next invocation', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  const vault = path.join(ws.root, '.tn-recovery');
  await fs.mkdir(vault);
  await fs.rename(path.join(mission.path, '.git'), path.join(vault, 'mission.git'));

  const { stdout, stderr } = await tn(['status'], ws.root);
  assert.match(`${stdout}${stderr}`, /RECOVER/);
  await fs.access(path.join(mission.path, '.git'));
  await assert.rejects(fs.access(path.join(vault, 'mission.git')));
});

test('tn clone registers a new Gitea repository in the backup', async (t) => {
  const ws = await makeWorkspace(t);
  const apiBare = await seedBare({
    remotes: ws.remotes,
    name: 'api',
    files: { 'main.go': 'package main\n', 'README.md': '# api\n' },
  });

  await tn(['clone', apiBare, '--dir', 'backend-api'], ws.root);

  await fs.access(path.join(ws.root, 'backend-api', '.git'));
  const tree = await remoteTree(ws.githubBare);
  assert.ok(tree.includes('backend-api/main.go'));
  assert.equal((await remoteLog(ws.githubBare))[0], 'backup: add backend-api');
});

test('tn clone refuses an existing non-empty directory', async (t) => {
  const ws = await makeWorkspace(t);
  const apiBare = await seedBare({
    remotes: ws.remotes,
    name: 'api',
    files: { 'main.go': 'package main\n' },
  });
  await write(path.join(ws.root, 'api', 'keep.txt'), 'keep\n');

  const error = await tnFailure(['clone', apiBare, '--dir', 'api'], ws.root);
  assert.match(`${error.stdout}${error.stderr}`, /already exists/);
});
