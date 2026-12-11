import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  git,
  makeWorkspace,
  remoteCommitCount,
  remoteLog,
  remoteMode,
  remoteTree,
  tn,
  write,
} from './helpers.js';

test('tn sync at the root updates every sub-repo and makes one batched backup commit', async (t) => {
  const ws = await makeWorkspace(t, ['mission', 'backend']);
  const { stdout: rootCountBefore } = await git(['rev-list', '--count', 'HEAD'], ws.root);

  await write(path.join(ws.repos[0].path, 'src', 'extra.js'), 'export const extra = 1;\n');
  await write(path.join(ws.repos[1].path, 'src', 'extra.js'), 'export const extra = 2;\n');

  await tn(['sync'], ws.root);

  for (const repo of ws.repos) {
    const log = await remoteLog(repo.bare);
    assert.match(log[0], new RegExp(`^chore\\(${repo.name}\\): sync `));
  }

  const { stdout: rootCountAfter } = await git(['rev-list', '--count', 'HEAD'], ws.root);
  assert.equal(Number(rootCountAfter) - Number(rootCountBefore), 1);
  const githubLog = await remoteLog(ws.githubBare);
  assert.match(githubLog[0], /^backup: sync /);

  const tree = await remoteTree(ws.githubBare);
  assert.ok(tree.includes('mission/src/extra.js'));
  assert.ok(tree.includes('backend/src/extra.js'));
});

test('nested repositories at any depth are synced under their relative path', async (t) => {
  const ws = await makeWorkspace(t, ['group/mission']);
  const mission = ws.repos[0];

  await write(path.join(mission.path, 'src', 'nested.js'), 'export const nested = 1;\n');
  await tn(['sync'], ws.root);

  assert.ok((await remoteTree(ws.githubBare)).includes('group/mission/src/nested.js'));
  assert.equal(await remoteMode(ws.githubBare, 'group'), '040000');
  assert.match((await remoteLog(mission.bare))[0], /^chore\(group\/mission\): sync /);
});

test('--json emits a machine-readable push report', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  await write(path.join(mission.path, 'src', 'json.js'), 'export const j = 1;\n');

  const dry = JSON.parse((await tn(['push', '--json', '--dry-run'], mission.path)).stdout);
  assert.equal(dry.scope, 'repo');
  assert.equal(dry.repo, 'mission');
  assert.equal(dry.dryRun, true);
  assert.ok(dry.repos[0].mirror.added.includes('mission/src/json.js'));

  const real = JSON.parse((await tn(['push', '--json', '-m', 'feat: json'], mission.path)).stdout);
  assert.equal(real.repos[0].gitea.status, 'pushed');
  assert.equal(real.rootBackup.status, 'pushed');
});

test('--github-only mirrors without pushing to Gitea', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  const giteaBefore = await remoteCommitCount(mission.bare);

  await write(path.join(mission.path, 'src', 'github-only.js'), 'export const backup = 1;\n');
  await tn(['push', '--github-only'], mission.path);

  assert.equal(await remoteCommitCount(mission.bare), giteaBefore);
  assert.ok((await remoteTree(ws.githubBare)).includes('mission/src/github-only.js'));
});

test('--gitea-only pushes to Gitea without touching the GitHub backup', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  const githubBefore = await remoteCommitCount(ws.githubBare);

  await write(path.join(mission.path, 'src', 'gitea-only.js'), 'export const only = 1;\n');
  await tn(['push', '--gitea-only', '-m', 'feat: gitea only'], mission.path);

  assert.equal((await remoteLog(mission.bare))[0], 'feat: gitea only');
  assert.equal(await remoteCommitCount(ws.githubBare), githubBefore);
});

test('the workspace root is discovered from a nested path inside a sub-repo', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  const nested = path.join(mission.path, 'src');

  await write(path.join(nested, 'nested.js'), 'export const nested = 1;\n');
  await tn(['push', '-m', 'feat: from nested cwd'], nested);

  assert.equal((await remoteLog(mission.bare))[0], 'feat: from nested cwd');
  assert.ok((await remoteTree(ws.githubBare)).includes('mission/src/nested.js'));

  const { stdout } = await git(['log', '--format=%s', '-1'], ws.root);
  assert.equal(stdout.trim(), 'backup(mission): feat: from nested cwd');
});
