import fs from 'node:fs';
import path from 'node:path';

function escapeRegExp(ch) {
  return /[\\^$.*+?()[\]{}|]/.test(ch) ? `\\${ch}` : ch;
}

function globToRegex(glob) {
  let out = '';
  for (let index = 0; index < glob.length; index += 1) {
    const ch = glob[index];
    if (ch === '\\' && index + 1 < glob.length) {
      out += escapeRegExp(glob[index + 1]);
      index += 1;
    } else if (ch === '*') {
      if (glob[index + 1] === '*') {
        const prev = glob[index - 1];
        const next = glob[index + 2];
        if ((prev === undefined || prev === '/') && next === '/') {
          out += '(?:.*/)?';
          index += 2;
        } else {
          out += '.*';
          index += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '[') {
      const end = glob.indexOf(']', index + 1);
      if (end === -1) {
        out += '\\[';
      } else {
        let body = glob.slice(index + 1, end);
        if (body.startsWith('!')) body = `^${body.slice(1)}`;
        out += `[${body.replace(/\\/g, '\\\\')}]`;
        index = end;
      }
    } else {
      out += escapeRegExp(ch);
    }
  }
  return out;
}

export function parseIgnore(text) {
  const rules = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    let line = rawLine;
    if (!line || line.startsWith('#')) continue;
    line = line.replace(/(?<!\\)\s+$/, '');
    if (!line) continue;
    let negated = false;
    if (line.startsWith('!')) {
      negated = true;
      line = line.slice(1);
    } else if (line.startsWith('\\!') || line.startsWith('\\#')) {
      line = line.slice(1);
    }
    if (!line) continue;
    let dirOnly = false;
    if (line.endsWith('/')) {
      dirOnly = true;
      line = line.slice(0, -1);
    }
    let anchored = line.includes('/');
    if (line.startsWith('/')) {
      anchored = true;
      line = line.slice(1);
    }
    if (!line) continue;
    const source = globToRegex(line);
    rules.push({
      negated,
      dirOnly,
      regex: new RegExp(anchored ? `^${source}$` : `(?:^|/)${source}$`),
      pattern: line,
    });
  }
  return rules;
}

export function isIgnored(rules, relPath, isDir = false) {
  if (!rules || rules.length === 0) return false;
  const normalized = relPath
    .split('\\')
    .join('/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  if (!normalized) return false;
  const parts = normalized.split('/');
  const candidates = [];
  for (let index = 1; index <= parts.length; index += 1) {
    candidates.push({
      path: parts.slice(0, index).join('/'),
      isDir: index < parts.length ? true : isDir,
    });
  }
  let ignored = false;
  for (const rule of rules) {
    for (const candidate of candidates) {
      if (rule.dirOnly && !candidate.isDir) continue;
      if (rule.regex.test(candidate.path)) {
        ignored = !rule.negated;
        break;
      }
    }
  }
  return ignored;
}

export function loadIgnoreFile(filePath) {
  if (!fs.existsSync(filePath)) return [];
  return parseIgnore(fs.readFileSync(filePath, 'utf8'));
}

export function loadTnIgnore(root) {
  return loadIgnoreFile(path.join(root, '.tnignore'));
}
