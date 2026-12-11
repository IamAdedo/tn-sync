import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  configure,
  git,
  initLocalRepo,
  makeWorkspace,
  remoteLog,
  remoteTree,
  seedBare,
  tn,
  tnFailure,
  write,
} from './helpers.js';
import { moveGitToVault, restoreMove } from '../src/recovery.js';

async function tempDir(t) {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'tn-ws-')));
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

test('recursive discovery includes nested non-GitHub repos and skips GitHub origins', async (t) => {
  const tmp = await tempDir(t);
  const root = path.join(tmp, 'TalentNation');
  await fs.mkdir(root);
  await git(['init', '-b', 'main'], root);
  await configure(root);

  const makeRepo = (rel, origin) => initLocalRepo(path.join(root, rel), origin);

  await makeRepo('.profile', 'https://gitea.talentnation.ai/user/.profile');
  await makeRepo('Missions/solo/mission-01', 'https://gitea.talentnation.ai/user/mission-01.git');
  await makeRepo('vendor/github-clone', 'https://github.com/other/repo.git');

  await tn(['init'], root);
  const { stdout } = await tn(['status', '--json'], root);
  const status = JSON.parse(stdout);
  assert.deepEqual(
    status.repos.map((repo) => repo.name).sort(),
    ['.profile', 'Missions/solo/mission-01'],
  );
});

test('the .git vault moves a repository aside and restores it', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];

  const move = moveGitToVault(ws.root, mission.path);
  await assert.rejects(fs.access(path.join(mission.path, '.git')));
  await fs.access(move.vaultPath);

  restoreMove(move);
  await fs.access(path.join(mission.path, '.git'));
  await assert.rejects(fs.access(move.vaultPath));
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

test('nested repositories are restored from the recovery vault', async (t) => {
  const ws = await makeWorkspace(t, ['group/mission']);
  const mission = ws.repos[0];
  const vaultPath = path.join(ws.root, '.tn-recovery', 'group', 'mission.git');
  await fs.mkdir(path.dirname(vaultPath), { recursive: true });
  await fs.rename(path.join(mission.path, '.git'), vaultPath);

  const { stdout, stderr } = await tn(['status'], ws.root);
  assert.match(`${stdout}${stderr}`, /RECOVER/);
  await fs.access(path.join(mission.path, '.git'));
  await assert.rejects(fs.access(vaultPath));
});

test('tn status --mirror reports backup drift', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  await write(path.join(mission.path, 'src', 'drift.js'), 'export const drift = 1;\n');

  const before = JSON.parse((await tn(['status', '--json', '--mirror'], ws.root)).stdout);
  assert.equal(before.repos[0].mirror.inSync, false);
  assert.ok(before.repos[0].mirror.added >= 1);

  await tn(['push', '-m', 'feat: drift'], mission.path);

  const after = JSON.parse((await tn(['status', '--json', '--mirror'], ws.root)).stdout);
  assert.equal(after.repos[0].mirror.inSync, true);
});

test('discovery treats the backup host as GitHub (Enterprise support)', async (t) => {
  const tmp = await tempDir(t);
  const root = path.join(tmp, 'TN');
  await fs.mkdir(root);
  await git(['init', '-b', 'main'], root);
  await configure(root);

  await initLocalRepo(path.join(root, 'gitea-project'), 'https://gitea.corp.example/team/app.git');
  await initLocalRepo(
    path.join(root, 'github-enterprise-clone'),
    'https://github.example.com/team/other.git',
  );

  await tn(['init', '--github', 'https://github.example.com/team/TN.git'], root);
  const { stdout } = await tn(['status', '--json'], root);
  const status = JSON.parse(stdout);
  assert.deepEqual(status.repos.map((repo) => repo.name), ['gitea-project']);
});

test('tn doctor reports workspace health as JSON', async (t) => {
  const ws = await makeWorkspace(t);

  const { stdout } = await tn(['doctor', '--json'], ws.root);
  const report = JSON.parse(stdout);
  assert.equal(report.root, ws.root);
  assert.equal(report.errors, 0);
  assert.ok(report.checks.some((entry) => entry.name === 'workspace' && entry.level === 'ok'));

  await git(['remote', 'remove', 'origin'], ws.repos[0].path);
  const after = JSON.parse((await tn(['doctor', '--json'], ws.root)).stdout);
  assert.ok(after.warnings >= 1);
  assert.ok(
    after.checks.some(
      (entry) => entry.name === 'gitea-remote:mission' && entry.level === 'warn',
    ),
  );
});

test('tn hooks install --auto writes an auto-sync hook', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];

  await tn(['hooks', 'install', '--auto'], ws.root);
  const hook = await fs.readFile(path.join(mission.path, '.git', 'hooks', 'post-commit'), 'utf8');
  assert.match(hook, /TN_HOOK_ACTIVE=1 tn push/);
  assert.match(hook, /tn-hook\.log/);

  await tn(['hooks', 'remove'], ws.root);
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

test('tn clone renames origin when giteaRemote is customized', async (t) => {
  const ws = await makeWorkspace(t);
  const configPath = path.join(ws.root, '.tnconfig.json');
  const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
  config.giteaRemote = 'gitea';
  await fs.writeFile(configPath, JSON.stringify(config, null, 2));
  const apiBare = await seedBare({
    remotes: ws.remotes,
    name: 'api',
    files: { 'main.go': 'package main\n' },
  });

  await tn(['clone', apiBare, '--dir', 'api'], ws.root);

  const { stdout } = await git(['remote'], path.join(ws.root, 'api'));
  assert.deepEqual(stdout.split(/\r?\n/).filter(Boolean), ['gitea']);
});

test('tn hooks install adds a post-commit reminder and remove cleans it up', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  const hookPath = path.join(mission.path, '.git', 'hooks', 'post-commit');

  await tn(['hooks', 'install'], ws.root);
  await fs.access(hookPath);

  await write(path.join(mission.path, 'src', 'hooked.js'), 'export const hooked = 1;\n');
  await git(['add', '-A'], mission.path);
  const { stderr } = await git(['commit', '-m', 'feat: hooked'], mission.path);
  assert.match(stderr, /\[tn\].*tn push/);

  await tn(['hooks', 'remove'], ws.root);
  await assert.rejects(fs.access(hookPath));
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
