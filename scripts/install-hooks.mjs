// Installs the Veil pre-commit hook: `.git/hooks/pre-commit` runs `bash scripts/check-guards` (CLAUDE.md §5.5, CHECKLIST 0).
// Run once per clone: `npm run hooks:install`. Plain Node, no dependencies.
// The hooks directory comes from `git rev-parse --git-common-dir`, so this works from a linked worktree too: hooks
// live in the main repository's `.git/hooks`, not in the worktree's `.git` file.
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const MARKER = '# veil-pre-commit-hook (installed by scripts/install-hooks.mjs)';

// Git runs a hook with the working tree's top level as its directory; `cd` makes that explicit.
const HOOK = `#!/bin/sh
${MARKER}
cd "$(git rev-parse --show-toplevel)" || exit 1
exec bash scripts/check-guards
`;

const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Write the hook. Returns its path. Throws, with a message that says what to do, when it must not or cannot write. */
export function installHooks(cwd = process.cwd()) {
  const run = (args) => git(['-C', cwd, ...args]);
  const common = resolve(cwd, run(['rev-parse', '--git-common-dir'])); // relative to cwd in a main checkout, absolute in a worktree
  let hooksPath = '';
  try {
    hooksPath = run(['config', 'core.hooksPath']);
  } catch {
    // exit 1 means the key is not set, which is the normal case
  }
  if (hooksPath !== '') {
    throw new Error(`core.hooksPath is set to "${hooksPath}", so Git ignores ${join(common, 'hooks')}. Unset it or install the hook there by hand.`);
  }
  const dir = join(common, 'hooks');
  const file = join(dir, 'pre-commit');
  if (existsSync(file) && !readFileSync(file, 'utf8').includes(MARKER)) {
    throw new Error(`${file} already exists and is not the Veil hook. Move it aside, then run this again.`);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, HOOK); // LF only: the file is run by sh
  chmodSync(file, 0o755);
  return file;
}

// Only when run as a script, so a test can import `installHooks`.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(`Installed ${installHooks()}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
