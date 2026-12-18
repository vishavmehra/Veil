// scripts/check-guards (secrets, protected files, skipped tests) and scripts/install-hooks.mjs, run for real: each
// scenario builds a throwaway git repository, stages files and runs the guard script against that index. The script's
// last step, `npm run -s check`, is replaced by a stub `npm` that succeeds, so a pass here means "the guards let it
// through" and does not run the project's own checks again.
// Fake secrets are built from fragments so this file does not trip the guard it tests. Never put a real key here.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const GUARDS = resolve('scripts/check-guards');
const INSTALLER = resolve('scripts/install-hooks.mjs');

// Git for Windows ships its own bash; a plain `bash` on PATH can be the WSL launcher, which cannot run these scripts.
function findBash(): string {
  if (delimiter !== ';') return 'bash';
  const exec = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  const root = resolve(exec, '..', '..', '..');
  for (const rel of ['bin/bash.exe', 'usr/bin/bash.exe']) if (existsSync(join(root, rel))) return join(root, rel);
  return 'bash';
}
const BASH = findBash();

const scratch = mkdtempSync(join(tmpdir(), 'veil-guards-'));
const stubBin = join(scratch, 'bin');
const emptyGitConfig = join(scratch, 'gitconfig');

/** The test's own environment for child processes: no GIT_* (this suite can run inside a pre-commit hook, where
 * GIT_INDEX_FILE would point the child at the real index), no user git config, and a stub `npm` first on PATH. */
function childEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  // VEIL_* overrides of the committer (VEIL_GUARDS_EDIT, VEIL_OWNER_APPROVED_CONTRACT) must not reach the guard under test.
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith('GIT_') && !k.startsWith('VEIL_')) env[k] = v;
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = `${stubBin}${delimiter}${env[pathKey] ?? ''}`;
  env['GIT_CONFIG_GLOBAL'] = emptyGitConfig;
  env['GIT_CONFIG_NOSYSTEM'] = '1';
  return env;
}

interface Ran {
  status: number | null;
  out: string;
}
function run(cwd: string, cmd: string, args: string[], extraEnv: Record<string, string> = {}): Ran {
  const r = spawnSync(cmd, args, { cwd, env: { ...childEnv(), ...extraEnv }, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
const git = (cwd: string, ...args: string[]): Ran => run(cwd, 'git', args);
const guard = (cwd: string, extraEnv: Record<string, string> = {}): Ran => run(cwd, BASH, ['scripts/check-guards'], extraEnv);

let counter = 0;
function put(repo: string, rel: string, content: string): void {
  const file = join(repo, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** A repository with one commit that contains the guard script, as in the real project. */
function makeRepo(): string {
  const repo = join(scratch, `repo${counter++}`);
  mkdirSync(repo);
  git(repo, 'init', '-q');
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']] as const) {
    git(repo, 'config', k, v);
  }
  mkdirSync(join(repo, 'scripts'));
  copyFileSync(GUARDS, join(repo, 'scripts', 'check-guards'));
  put(repo, 'README.md', 'x\n');
  put(repo, 'test/contracts/a.test.ts', '// contract\n');
  git(repo, 'add', '-A');
  expect(git(repo, 'commit', '-q', '-m', 'base').status).toBe(0);
  return repo;
}

// Spawning git and bash is the slow part on Windows, so the scenarios that only stage files share one repository and
// reset it between runs. A scenario that commits, or installs a hook, gets its own `makeRepo()`.
let shared = '';
function fresh(): string {
  git(shared, 'reset', '-q', '--hard', 'HEAD');
  git(shared, 'clean', '-fdq');
  return shared;
}

beforeAll(() => {
  mkdirSync(stubBin);
  writeFileSync(emptyGitConfig, '');
  writeFileSync(join(stubBin, 'npm'), '#!/bin/sh\nexit 0\n');
  shared = makeRepo();
}, 120_000);
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

// ---- Fake secrets, assembled from pieces ----
const run64 = (n: number): string => 'Ab1_-xYz'.repeat(Math.ceil(n / 8)).slice(0, n);
const ANTHROPIC = {
  api: ['sk-', 'ant-', 'api03-', run64(93), 'AA'].join(''),
  usr: ['sk-', 'ant-', 'usr01-', run64(60)].join(''),
  truncatedApi: ['sk-', 'ant-', 'api03-', 'Abcdefgh'].join(''),
  truncatedUsr: ['sk-', 'ant-', 'usr01-', 'Abcdefgh'].join(''),
};
const ATLASSIAN = {
  full: ['ATA', 'TT3xFfGF0', run64(170), '=AB12CD34'].join(''),
  inUrl: `https://me@example.com:${['ATA', 'TT', run64(80)].join('')}@example.atlassian.net/rest/api/3/myself`,
};
const GOOGLE = ['AI', 'za', 'SyA', run64(32)].join('');
const PEM = ['-----BEGIN ', 'RSA PRIVATE KEY', '-----'].join('');
const ASSIGNED = ['OPENAI_API', '_KEY'].join('') + ' = "' + run64(30) + '"';

describe('check-guards: secrets in the staged diff', () => {
  const blocked: [string, string, string][] = [
    ['Anthropic api key', 'config.ts', `const k = '${ANTHROPIC.api}';\n`],
    ['Anthropic usr key', 'notes.txt', `${ANTHROPIC.usr}\n`],
    ['Anthropic api key, truncated after the prefix', 'a.txt', `${ANTHROPIC.truncatedApi}\n`],
    ['Anthropic usr key, truncated after the prefix', 'a.txt', `${ANTHROPIC.truncatedUsr}\n`],
    ['Atlassian API token', 'deploy.sh', `TOKEN=${ATLASSIAN.full}\n`],
    ['Atlassian token without its checksum tail, inside a URL', 'a.md', `curl ${ATLASSIAN.inUrl}\n`],
    ['Google API key', 'a.txt', `${GOOGLE}\n`],
    ['PEM private key header', 'a.pem', `${PEM}\n`],
    ['assigned *_API_KEY value', 'a.env.ts', `${ASSIGNED}\n`],
  ];
  it.each(blocked)('blocks: %s', (_name, file, content) => {
    const repo = fresh();
    put(repo, file, content);
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('BLOCKED: possible secret');
    // The message must not repeat the secret: the line is the secret.
    for (const secret of [...Object.values(ANTHROPIC), ...Object.values(ATLASSIAN), GOOGLE]) expect(r.out).not.toContain(secret);
  }, 120_000);

  // One file with all of these: the guard passes only if none of them matches any pattern.
  it('allows prefixes in prose, short placeholders, lowercase look-alikes and ordinary code', () => {
    const repo = fresh();
    put(
      repo,
      'notes.md',
      [
        'Keys start with sk-ant- and are never committed.',
        'sk-ant-xxxx',
        'Atlassian API tokens begin with ATATT.',
        'ATATTabc123',
        `atatt${run64(60).toLowerCase()}`,
        'export const answer = 42;',
        '',
      ].join('\n'),
    );
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.out).not.toContain('BLOCKED');
    expect(r.status).toBe(0);
  }, 120_000);

  it('lets a commit that removes a leaked key through (added lines only)', () => {
    const repo = makeRepo();
    put(repo, 'leak.txt', `${ATLASSIAN.full}\n`);
    git(repo, 'add', '-A');
    expect(git(repo, 'commit', '-q', '-m', 'leak').status).toBe(0); // no hook in this repo: this is the state to clean up
    put(repo, 'leak.txt', 'removed\n');
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.out).not.toContain('BLOCKED');
    expect(r.status).toBe(0);
  }, 120_000);

  it('blocks a staged .env file and allows .env.example', () => {
    const repo = fresh();
    put(repo, '.env', 'A=1\n');
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('env file staged');
    git(repo, 'rm', '-q', '--cached', '.env');
    rmSync(join(repo, '.env'));
    put(repo, '.env.example', 'A=\n');
    git(repo, 'add', '-A');
    expect(guard(repo).status).toBe(0);
  }, 120_000);
});

describe('check-guards: the other guards still fire', () => {
  it('blocks a staged change to docs/constraints.md', () => {
    const repo = fresh();
    put(repo, 'docs/constraints.md', 'edit\n');
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('owner-only');
  }, 120_000);

  it('blocks editing a contract test and allows adding one', () => {
    const repo = fresh();
    put(repo, 'test/contracts/b.test.ts', '// new contract\n');
    git(repo, 'add', '-A');
    expect(guard(repo).status).toBe(0);
    put(repo, 'test/contracts/a.test.ts', '// weakened\n');
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('contract tests are protected');
  }, 120_000);

  it('lets the owner override allow an edit to a contract test, but never a deletion', () => {
    const repo = fresh();
    put(repo, 'test/contracts/a.test.ts', '// one more documented name\n');
    git(repo, 'add', '-A');
    const edited = guard(repo, { VEIL_OWNER_APPROVED_CONTRACT: '1' });
    expect(edited.status).toBe(0);
    expect(edited.out).toContain('record it in docs/decisions.md');
    git(repo, 'rm', '-q', '-f', 'test/contracts/a.test.ts');
    const deleted = guard(repo, { VEIL_OWNER_APPROVED_CONTRACT: '1' });
    expect(deleted.status).toBe(1);
    expect(deleted.out).toContain('never deletion');
  }, 120_000);

  it('blocks a skipped test', () => {
    const repo = fresh();
    put(repo, 'test/a.test.ts', ['it', '.skip("x", () => {});\n'].join(''));
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('skipped or focused test');
  }, 120_000);
});

describe('install-hooks', () => {
  const install = (cwd: string): Ran => run(cwd, 'node', [INSTALLER]);
  const hookOf = (repo: string): string => join(repo, '.git', 'hooks', 'pre-commit');

  it('writes a pre-commit hook that runs the guards, with LF line endings', () => {
    const repo = makeRepo();
    const r = install(repo);
    expect(r.status).toBe(0);
    const hook = readFileSync(hookOf(repo), 'utf8');
    expect(hook.startsWith('#!/bin/sh\n')).toBe(true);
    expect(hook).toContain('bash scripts/check-guards');
    expect(hook).not.toContain('\r');
  }, 120_000);

  it('is safe to run twice, and refuses to overwrite a hook that is not its own', () => {
    const repo = makeRepo();
    expect(install(repo).status).toBe(0);
    expect(install(repo).status).toBe(0);
    writeFileSync(hookOf(repo), '#!/bin/sh\necho mine\n');
    const r = install(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('already exists');
    expect(readFileSync(hookOf(repo), 'utf8')).toBe('#!/bin/sh\necho mine\n');
  }, 120_000);

  it('refuses when core.hooksPath would make Git ignore the hook', () => {
    const repo = makeRepo();
    git(repo, 'config', 'core.hooksPath', 'elsewhere');
    const r = install(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('core.hooksPath');
    expect(existsSync(hookOf(repo))).toBe(false);
  }, 120_000);

  it('installs into the main repository when run from a linked worktree, and the hook then stops a secret commit there', () => {
    const repo = makeRepo();
    const tree = join(scratch, `tree${counter++}`);
    expect(git(repo, 'worktree', 'add', '-q', '-b', 'ai/test', tree).status).toBe(0);
    expect(install(tree).status).toBe(0);
    expect(existsSync(hookOf(repo))).toBe(true); // the common hooks directory, not <worktree>/.git/hooks
    expect(existsSync(join(tree, '.git', 'hooks'))).toBe(false); // in a worktree `.git` is a file

    put(tree, 'leak.txt', `${ANTHROPIC.api}\n`);
    git(tree, 'add', '-A');
    const blockedCommit = git(tree, 'commit', '-q', '-m', 'leak');
    expect(blockedCommit.status).not.toBe(0);
    expect(blockedCommit.out).toContain('BLOCKED: possible secret');
    expect(git(tree, 'log', '--oneline').out.trim().split('\n')).toHaveLength(1); // still only the base commit

    git(tree, 'rm', '-q', '-f', 'leak.txt'); // out of the index and off the disk, or `add -A` would stage it again
    put(tree, 'ok.txt', 'fine\n');
    git(tree, 'add', '-A');
    expect(git(tree, 'commit', '-q', '-m', 'ok').status).toBe(0);
  }, 120_000);
});

// ---- Security review p1: ways past the guards that the first set of scenarios did not try ----
const alnum = (n: number): string => 'Ab1xYz9Q'.repeat(Math.ceil(n / 8)).slice(0, n);
const JWT = [['ey', 'JhbGciOiJIUzI1NiJ9'].join(''), ['ey', 'JzdWIiOiIxMjM0NTY3ODkwIn0'].join(''), alnum(43)].join('.');
const GITHUB = ['gh', 'p_', alnum(36)].join('');
const GITHUB_FINE = ['github', '_pat_', alnum(60)].join('');
const UNQUOTED = `export ${['NEBIUS', '_API_KEY'].join('')}=${alnum(40)}`;

describe('check-guards: secrets that used to get through (security review p1)', () => {
  // A diff line is `+` plus the file's line. A file line that starts with `++ ` makes a diff line that starts with `+++ `,
  // which the guard once dropped as if it were a file header, so a secret behind two plus signs was never read.
  it.each([
    ['a secret on a line that starts with "++ "', 'notes.md', `++ ${ATLASSIAN.full}\n`],
    ['a secret on a line that starts with "++ b/x"', 'notes.md', `++ b/x ${ANTHROPIC.api}\n`],
    ['an unquoted *_API_KEY assignment (.env style)', 'setup.sh', `${UNQUOTED}\n`],
    ['a JSON web token', 'a.txt', `${JWT}\n`],
    ['a GitHub token', 'a.txt', `${GITHUB}\n`],
    ['a fine-grained GitHub token', 'a.txt', `${GITHUB_FINE}\n`],
  ])('blocks: %s', (_name, file, content) => {
    const repo = fresh();
    put(repo, file, content);
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('BLOCKED: possible secret');
  }, 120_000);

  it('still allows code that only names the variable, and prose that starts with two plus signs', () => {
    const repo = fresh();
    put(
      repo,
      'src/env.ts',
      [
        'ANTHROPIC_API_KEY: string;',
        'const k = env.ANTHROPIC_API_KEY;',
        'NEBIUS_API_KEY=',
        '++ a line of prose that starts with two plus signs',
        '',
      ].join('\n'),
    );
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.out).not.toContain('BLOCKED');
    expect(r.status).toBe(0);
  }, 120_000);

  it.each([
    ['runIf', ['it', '.runIf(false)("x", () => {});\n'].join('')],
    ['todo', ['it', '.todo("x");\n'].join('')],
  ])('blocks a test switched off with .%s', (_name, line) => {
    const repo = fresh();
    put(repo, 'test/a.test.ts', line);
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('skipped or focused test');
  }, 120_000);
});

describe('check-guards: the guards protect themselves (security review p1, RV-18)', () => {
  // A change that weakens a guard must not pass the guard it weakens. The owner edits them on purpose with VEIL_GUARDS_EDIT=1,
  // the same kind of switch as VEIL_CIRCUIT_BUILD for the generated circuit files. constraints.md has no such switch.
  it.each(['scripts/check-guards', 'scripts/install-hooks.mjs'])('blocks a staged change to %s, and lets the owner override it', (file) => {
    const repo = fresh();
    put(repo, file, `${file === 'scripts/check-guards' ? readFileSync(GUARDS, 'utf8') : ''}# edit\n`);
    git(repo, 'add', '-A');
    const blocked = guard(repo);
    expect(blocked.status).toBe(1);
    expect(blocked.out).toContain(`BLOCKED: ${file} is a guard`);
    const allowed = guard(repo, { VEIL_GUARDS_EDIT: '1' });
    expect(allowed.out).not.toContain('BLOCKED');
    expect(allowed.status).toBe(0);
  }, 120_000);

  it('the override does not open docs/constraints.md', () => {
    const repo = fresh();
    put(repo, 'docs/constraints.md', 'edit\n');
    git(repo, 'add', '-A');
    const r = guard(repo, { VEIL_GUARDS_EDIT: '1' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('owner-only');
  }, 120_000);

  // Guard 5 once read a removed line as "-" plus a character that is not "-", so a removed marker on a line that itself
  // started with "-" (a "-- >>> PROTECTED" comment) was never seen.
  it('blocks removing a protected-region marker that sits on a line starting with a dash', () => {
    const repo = makeRepo();
    put(repo, 'src/p.sql', '-- >>> PROTECTED\nselect 1;\n-- <<< PROTECTED\n');
    git(repo, 'add', '-A');
    expect(git(repo, 'commit', '-q', '-m', 'region').status).toBe(0);
    put(repo, 'src/p.sql', 'select 1;\n');
    git(repo, 'add', '-A');
    const r = guard(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('protected region markers changed');
  }, 120_000);
});
