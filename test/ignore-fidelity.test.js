import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { git } from './helpers.js';
import { isIgnored, parseIgnore } from '../src/ignore.js';

// [pattern, path, isDir]
const CASES = [
  ['node_modules', 'a/b/node_modules/c.js'],
  ['node_modules/', 'a/node_modules/c.js'],
  ['dist/', 'dist/out.js'],
  ['dist/', 'dist', true],
  ['/build', 'build/out.js'],
  ['/build', 'nested/build/out.js'],
  ['src/*.js', 'src/a.js'],
  ['src/*.js', 'src/nested/a.js'],
  ['**/logs', 'a/b/logs/x.txt'],
  ['**/logs', 'logs', true],
  ['src/**/*.test.js', 'src/a/b/c.test.js'],
  ['*.log', 'deep/dir/debug.log'],
  ['*.log\n!keep.log', 'keep.log'],
  ['doc/frotz', 'doc/frotz/x.txt'],
  ['doc/frotz', 'a/doc/frotz/x.txt'],
  ['foo/**/bar', 'foo/a/b/bar'],
  ['[abc].txt', 'b.txt'],
  ['[!abc].txt', 'd.txt'],
  ['[!abc].txt', 'a.txt'],
  ['\\#foo', '#foo'],
  ['foo\\ bar', 'foo bar'],
  ['a?c', 'abc'],
  ['foo', 'foo/bar.txt'],
  ['*.txt\n!important.txt', 'important.txt'],
  ['!important.txt\n*.txt', 'important.txt'],
  ['a/**', 'a/b/c'],
  ['a/**', 'a'],
  ['!a/b', 'a/b'],
];

test('the .tnignore matcher agrees with git check-ignore', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tn-ignore-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  await git(['init', '-b', 'main'], dir);

  for (const [pattern, target, isDir = false] of CASES) {
    await fs.writeFile(path.join(dir, '.gitignore'), `${pattern}\n`);
    let gitIgnored = true;
    try {
      await git(['check-ignore', '-q', '--', `${target}${isDir ? '/' : ''}`], dir);
    } catch (error) {
      if (error.code === 1) gitIgnored = false;
      else throw error;
    }
    const ours = isIgnored(parseIgnore(`${pattern}\n`), target, isDir);
    assert.equal(
      ours,
      gitIgnored,
      `pattern ${JSON.stringify(pattern)} path ${target}${isDir ? '/' : ''}: tn=${ours} git=${gitIgnored}`,
    );
  }
});
