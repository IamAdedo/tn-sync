import test from 'node:test';
import assert from 'node:assert/strict';
import { isIgnored, parseIgnore } from '../src/ignore.js';

const ignore = (text, relPath, isDir = false) => isIgnored(parseIgnore(text), relPath, isDir);

test('matches a plain name at any depth', () => {
  assert.equal(ignore('node_modules', 'node_modules'), true);
  assert.equal(ignore('node_modules', 'a/b/node_modules', true), true);
  assert.equal(ignore('node_modules', 'a/b/node_modules/x.js'), true);
  assert.equal(ignore('node_modules', 'src/node_modules_helper.js'), false);
});

test('directory-only patterns match directories and their children', () => {
  assert.equal(ignore('dist/', 'dist', true), true);
  assert.equal(ignore('dist/', 'dist/bundle.js'), true);
  assert.equal(ignore('dist/', 'dist', false), false);
});

test('anchored patterns only match from the root', () => {
  assert.equal(ignore('/build', 'build'), true);
  assert.equal(ignore('/build', 'nested/build', true), false);
  assert.equal(ignore('src/*.js', 'src/a.js'), true);
  assert.equal(ignore('src/*.js', 'src/nested/a.js'), false);
});

test('double star crosses directories', () => {
  assert.equal(ignore('**/logs', 'logs', true), true);
  assert.equal(ignore('**/logs', 'a/b/logs', true), true);
  assert.equal(ignore('src/**/*.test.js', 'src/a/b/c.test.js'), true);
  assert.equal(ignore('src/**/*.test.js', 'src/c.js'), false);
});

test('negation re-includes later matches', () => {
  const rules = '*.log\n!keep.log\n';
  assert.equal(ignore(rules, 'debug.log'), true);
  assert.equal(ignore(rules, 'keep.log'), false);
});

test('comments, blanks and trailing spaces are handled', () => {
  const rules = '# comment\n\n.env   \n';
  assert.equal(ignore(rules, '.env'), true);
  assert.equal(ignore(rules, '# comment'), false);
});
