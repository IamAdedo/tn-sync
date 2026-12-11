import fs from 'node:fs';
import { initCommand } from './commands/init.js';
import { pushCommand } from './commands/push.js';
import { statusCommand } from './commands/status.js';
import { cloneCommand } from './commands/clone.js';
import { hooksCommand } from './commands/hooks.js';
import { doctorCommand } from './commands/doctor.js';
import { UsageError } from './context.js';
import { installRecoveryHandlers } from './recovery.js';
import { GitError } from './git.js';
import { ui } from './ui.js';

const VERSION = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

const HELP = `tn - dual-remote Git sync (Gitea -> GitHub backup)

Usage:
  tn <command> [options]

Commands:
  init                  Initialize a TN workspace in the current directory
    --github <url>        GitHub remote URL (stored as "origin" by default)
    --branch <name>       Default branch name (default: main)

  push                  Push to Gitea, mirror into TN, then push TN to GitHub
    -m, --message <msg>   Gitea commit message; the GitHub commit is prefixed
                          with "backup(<repo>):" for scoped pushes
    --dry-run             Show planned Git commands and file changes only
    --gitea-only          Push sub-repositories to Gitea only
    --github-only         Mirror and push the TN backup to GitHub only
    --force-github        Continue the GitHub backup even if a Gitea push failed
    --json                Emit a machine-readable report on stdout

  sync                  Workspace-wide tn push (all discovered sub-repositories)
    --dry-run
    --force-github
    --json

  status                Show branch, dirty state and ahead/behind for every repo
    --json                Machine-readable output
    --mirror              Also compare each working tree with the GitHub backup
                          (hashes files; slower on large repositories)

  clone <gitea-url>     Clone a Gitea repository into the workspace and
                        register its snapshot in the TN backup
    --dir <name>          Target directory name (default: repository name)

  hooks install|remove  Install or remove a post-commit hook in every
                        discovered sub-repository (or just the current one)
    --auto                Hook runs "tn push" in the background after each
                          commit instead of printing a reminder

  doctor                Diagnose the workspace, remotes, vault and backup index
    --json
    --sizes               Also scan repositories for files over 50/100 MB

Global:
  -h, --help            Show this help
  -v, --version         Print the tn version

Run "tn push" inside TN/<repo> for a scoped sync, or at TN/ for a full sync.
`;

const VALUE_OPTIONS = new Map([
  ['-m', 'message'],
  ['--message', 'message'],
  ['--github', 'github'],
  ['--branch', 'branch'],
  ['--dir', 'dir'],
]);

const FLAG_OPTIONS = new Map([
  ['--dry-run', 'dryRun'],
  ['--gitea-only', 'giteaOnly'],
  ['--github-only', 'githubOnly'],
  ['--force-github', 'forceGithub'],
  ['--json', 'json'],
  ['--mirror', 'mirror'],
  ['--sizes', 'sizes'],
  ['--auto', 'auto'],
  ['--help', 'help'],
  ['-h', 'help'],
  ['--version', 'version'],
  ['-v', 'version'],
]);

export function parseArgs(argv) {
  const options = {};
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (FLAG_OPTIONS.has(arg)) {
      options[FLAG_OPTIONS.get(arg)] = true;
      continue;
    }
    if (VALUE_OPTIONS.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined) throw new UsageError(`Option ${arg} requires a value`);
      options[VALUE_OPTIONS.get(arg)] = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('-')) throw new UsageError(`Unknown option: ${arg}`);
    positionals.push(arg);
  }
  return { command: positionals[0] ?? null, args: positionals.slice(1), options };
}

export async function main(argv) {
  installRecoveryHandlers(ui);
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    ui.error(error.message);
    return 2;
  }

  const { command, args, options } = parsed;
  if (options.version || command === 'version') {
    console.log(VERSION);
    return 0;
  }
  if (options.help || command === 'help') {
    console.log(HELP);
    return 0;
  }
  if (!command) {
    console.log(HELP);
    return 1;
  }

  try {
    switch (command) {
      case 'init':
        return await initCommand(options, ui);
      case 'push':
        return await pushCommand(options, ui);
      case 'sync':
        return await pushCommand({ ...options, rootScope: true }, ui);
      case 'status':
        return await statusCommand(options, ui);
      case 'clone':
        return await cloneCommand(args, options, ui);
      case 'hooks':
        return await hooksCommand(args, options, ui);
      case 'doctor':
        return await doctorCommand(options, ui);
      default:
        throw new UsageError(`Unknown command: ${command}`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      ui.error(error.message);
      return 2;
    }
    if (error instanceof GitError) {
      ui.error(error.message);
      return 1;
    }
    ui.error(error?.message ?? String(error));
    if (process.env.TN_DEBUG && error?.stack) console.error(error.stack);
    return 1;
  }
}
