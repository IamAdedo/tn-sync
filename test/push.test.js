import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  git,
  makeWorkspace,
  remoteCommitCount,
  remoteLog,
  remoteMode,
  remoteTree,
  tn,
  tnFailure,
  write,
} from './helpers.js';

test('tn push inside a subfolder pushes Gitea and mirrors into the GitHub backup', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];

  await write(path.join(mission.path, 'src', 'parser.js'), "export const parse = () => 1;\n");
  await tn(['push', '-m', 'feat: add parser'], mission.path);

  assert.equal((await remoteLog(mission.bare))[0], 'feat: add parser');
  assert.equal((await remoteLog(ws.githubBare))[0], 'backup(mission): feat: add parser');

  const tree = await remoteTree(ws.githubBare);
  assert.ok(tree.includes('mission/src/parser.js'));
  assert.ok(tree.includes('mission/src/mission.js'));
  assert.ok(tree.includes('mission/README.md'));
  assert.equal(await remoteMode(ws.githubBare, 'mission'), '040000');
  await fs.access(path.join(mission.path, '.git'));
});

test('deletions propagate to both remotes', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];

  await fs.rm(path.join(mission.path, 'src', 'mission.js'));
  await tn(['push', '-m', 'chore: drop old module'], mission.path);

  assert.ok(!(await remoteTree(mission.bare)).includes('src/mission.js'));
  assert.ok(!(await remoteTree(ws.githubBare)).includes('mission/src/mission.js'));
  assert.ok((await remoteTree(ws.githubBare)).includes('mission/README.md'));
});

test('a pre-existing gitlink is untracked and replaced by regular files', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];

  await git(['add', 'mission'], ws.root);
  await git(['commit', '-m', 'accidental submodule'], ws.root);
  const { stdout } = await git(['ls-files', '-s', 'mission'], ws.root);
  assert.match(stdout, /^160000 /);

  await tn(['push', '-m', 'fix: unwrap submodule'], mission.path);

  const after = await git(['ls-files', '-s', 'mission'], ws.root);
  assert.doesNotMatch(after.stdout, /^160000 /m);
  assert.equal(await remoteMode(ws.githubBare, 'mission'), '040000');
  assert.ok((await remoteTree(ws.githubBare)).includes('mission/src/mission.js'));
});

test('.gitignore and .tnignore keep artifacts out of the GitHub backup', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];

  await write(path.join(mission.path, '.gitignore'), 'node_modules/\n');
  await write(path.join(mission.path, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
  await write(path.join(mission.path, 'secret.txt'), 'do not back up\n');
  const tnIgnorePath = path.join(ws.root, '.tnignore');
  const existing = await fs.readFile(tnIgnorePath, 'utf8');
  await fs.writeFile(tnIgnorePath, `${existing}secret.txt\n`);

  await tn(['push', '-m', 'chore: add artifacts'], mission.path);

  const giteaTree = await remoteTree(mission.bare);
  assert.ok(giteaTree.includes('secret.txt'));
  assert.ok(!giteaTree.includes('node_modules/pkg/index.js'));

  const githubTree = await remoteTree(ws.githubBare);
  assert.ok(!githubTree.includes('mission/node_modules/pkg/index.js'));
  assert.ok(!githubTree.includes('mission/secret.txt'));
  assert.ok(githubTree.includes('mission/src/mission.js'));
});

test('--dry-run prints a plan without mutating either remote', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  const giteaBefore = await remoteCommitCount(mission.bare);
  const githubBefore = await remoteCommitCount(ws.githubBare);

  await write(path.join(mission.path, 'src', 'new-file.js'), 'export const x = 1;\n');
  const { stdout } = await tn(['push', '--dry-run'], mission.path);

  assert.match(stdout, /\[dry-run\]/);
  assert.match(stdout, /\+ mission\/src\/new-file\.js/);
  assert.equal(await remoteCommitCount(mission.bare), giteaBefore);
  assert.equal(await remoteCommitCount(ws.githubBare), githubBefore);
});

test('files over 100 MB are blocked from the GitHub backup', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  const big = path.join(mission.path, 'big.bin');
  const handle = await fs.open(big, 'w');
  await handle.truncate(101 * 1024 * 1024);
  await handle.close();

  const { stderr } = await tn(['push', '-m', 'chore: add big artifact'], mission.path);

  assert.match(stderr, /blocked files over 100 MB/);
  assert.ok((await remoteTree(mission.bare)).includes('big.bin'));
  assert.ok(!(await remoteTree(ws.githubBare)).includes('mission/big.bin'));
  assert.ok((await remoteTree(ws.githubBare)).includes('mission/src/mission.js'));
});

test('a failed Gitea push halts the GitHub backup', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];

  const blocked = path.join(ws.tmp, 'blocked');
  await fs.mkdir(blocked);
  await git(['init', '-b', 'main'], blocked);
  await git(['config', 'user.name', 'TN Test'], blocked);
  await git(['config', 'user.email', 'tn@example.com'], blocked);
  await write(path.join(blocked, 'file.txt'), 'x\n');
  await git(['add', '-A'], blocked);
  await git(['commit', '-m', 'blocked'], blocked);
  await git(['remote', 'set-url', 'origin', blocked], mission.path);

  const githubBefore = await remoteCommitCount(ws.githubBare);
  await write(path.join(mission.path, 'src', 'wip.js'), 'export const wip = 1;\n');

  const error = await tnFailure(['push', '-m', 'feat: wip'], mission.path);
  assert.match(`${error.stdout}${error.stderr}`, /Halting before the GitHub backup/);
  assert.equal(await remoteCommitCount(ws.githubBare), githubBefore);
});
