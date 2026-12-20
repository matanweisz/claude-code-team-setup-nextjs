// Unit tests for guard.ts: pipe the JSON Claude Code sends into each check, then check the exit code and message.
// Run: node .claude/hooks/guard-selftest.ts   (prints ALL OK, exits 1 on any failure)
// Plain Node on purpose: Claude Code runs the hooks with plain Node, and no test framework is needed.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GUARD = path.join(import.meta.dirname, 'guard.ts');
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const temp = mkdtempSync(path.join(os.tmpdir(), 'guard-test-'));

/**
 * Makes a throwaway git repo on the given branch, optionally tracking main as its upstream.
 * @param branch Branch to check out.
 * @param upstreamMain Whether the branch's upstream is main.
 * @returns Path of the repo.
 */
function repoOn(branch: string, upstreamMain = false): string {
  const dir = path.join(temp, `${branch}-${upstreamMain}`);
  execFileSync('git', ['init', '-q', '-b', branch, dir]);
  if (upstreamMain) {
    execFileSync('git', ['-C', dir, 'config', `branch.${branch}.remote`, 'origin']);
    execFileSync('git', ['-C', dir, 'config', `branch.${branch}.merge`, 'refs/heads/main']);
  }
  return dir;
}
let failures = 0;
let passed = 0;

/**
 * Prints a group heading and runs its checks.
 * @param name Group name.
 * @param body The checks.
 */
function group(name: string, body: () => void) {
  process.stdout.write(`${name}\n`);
  body();
}

/**
 * Runs one check and records the result.
 * @param name What the check proves.
 * @param body Assertions; a throw is a failure.
 */
function verify(name: string, body: () => void) {
  try {
    body();
    passed += 1;
    process.stdout.write(`  ok   ${name}\n`);
  } catch (error) {
    failures += 1;
    process.stdout.write(`  FAIL ${name}\n${String(error)}\n`);
  }
}

const onMain = repoOn('main');
const onFeature = repoOn('feature-x');
const onFeatureTrackingMain = repoOn('feature-y', true);

/**
 * Runs one check with a PreToolUse-style input.
 * @param check Check name, such as git-push.
 * @param tool Tool name, such as Bash or Read.
 * @param toolInput The tool_input object.
 * @param cwd Session folder (defaults to the repo root).
 * @returns The process result.
 */
function run(check: string, tool: string, toolInput: Record<string, unknown>, cwd = ROOT) {
  const input = { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, cwd };
  return spawnSync(process.execPath, [GUARD, check], {
    input: JSON.stringify(input),
    encoding: 'utf-8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: cwd },
  });
}

/**
 * Asserts that each Bash command is blocked (exit 2, check name in stderr) or passes (exit 0, no output).
 * @param check Check name.
 * @param commands Bash commands.
 * @param blocked Expected outcome.
 * @param cwd Session folder.
 */
function expectBash(check: string, commands: string[], blocked: boolean, cwd = ROOT) {
  for (const command of commands) {
    const result = run(check, 'Bash', { command }, cwd);
    assert.equal(result.status, blocked ? 2 : 0, `${check}: ${command}\n${result.stderr}`);
    if (blocked) {
      assert.match(result.stderr, new RegExp(`BLOCKED by ${check}`, 'u'));
    }
  }
}

group('git-push', () => {
  verify('blocks pushes to main or master by name, quoted or as a refspec', () => {
    expectBash(
      'git-push',
      [
        'git push origin main',
        'git push origin "main"',
        "git push origin 'HEAD:main'",
        'git push origin @:main',
        'git push origin feature-x:refs/heads/master',
        'git push --delete origin main',
      ],
      true,
      onFeature,
    );
  });
  verify('blocks a bare push, HEAD or @ while on main', () => {
    expectBash(
      'git-push',
      ['git push', 'git push origin', 'git push origin HEAD', 'git push origin @'],
      true,
      onMain,
    );
  });
  verify('blocks a bare push on a branch whose upstream is main', () => {
    expectBash('git-push', ['git push'], true, onFeatureTrackingMain);
  });
  verify('follows git -C and cd into a repo on main', () => {
    expectBash(
      'git-push',
      [
        `git -C ${onMain} push`,
        `cd ${onMain} && git push`,
        `git --git-dir ${onMain}/.git -C ${onMain} push`,
      ],
      true,
      onFeature,
    );
  });
  verify('blocks every force-push form and -c overrides on push', () => {
    expectBash(
      'git-push',
      [
        'git push --force origin feature-x',
        'git push -f',
        'git push --force-with-lease',
        'git push origin +feature-x',
        'git -c push.default=matching push',
        'git push --all',
      ],
      true,
      onFeature,
    );
  });
  verify('blocks a push hidden behind && , wrappers or bash -c', () => {
    expectBash(
      'git-push',
      [
        'npm test && git push origin main',
        'env GIT_TRACE=1 git push origin main',
        'bash -c "git push origin main"',
        'timeout 30 git push origin main',
      ],
      true,
      onFeature,
    );
  });
  verify('fails closed on unknown subcommands (aliases) and unclosed quotes', () => {
    expectBash('git-push', ['git pushit origin main', 'git push origin "main'], true, onFeature);
  });
  verify('lets a feature branch push and ignores push inside a commit message', () => {
    expectBash(
      'git-push',
      ['git push -u origin feature-x', 'git push', 'git status', 'git --version'],
      false,
      onFeature,
    );
    expectBash('git-push', ['git commit -m "docs: never push to main"'], false, onMain);
  });
});

group('destructive', () => {
  verify('blocks rm -r outside the repo, of the repo and of .git, quoted or not', () => {
    expectBash(
      'destructive',
      [
        'rm -rf /',
        'rm -rf "/"',
        "rm -rf '/'",
        'rm -rf ~/projects',
        'rm -fr ../other-repo',
        `rm -rf ${ROOT}`,
        'rm -rf .git',
        'rm -r $HOME/x',
        'rm -rf -- /',
      ],
      true,
    );
  });
  verify('blocks rm behind &, newlines, wrappers and shells', () => {
    expectBash(
      'destructive',
      [
        'sleep 1 & rm -rf /',
        'echo hi\nrm -rf /',
        'env rm -rf /',
        'nohup rm -rf /',
        'time rm -rf /',
        'sudo rm -rf /',
        'doas rm -rf /',
        'timeout 5 rm -rf /',
        'bash -c "rm -rf /"',
        "sh -c 'rm -rf ~'",
        'eval "rm -rf /"',
        'command rm -rf /',
        String.raw`\rm -rf /`,
      ],
      true,
    );
  });
  verify('blocks rm -r whose targets come from a pipe or substitution', () => {
    expectBash(
      'destructive',
      ['echo / | xargs rm -rf', 'ls | xargs -I {} rm -rf {}', 'rm -rf $(pwd)/..'],
      true,
    );
  });
  verify('blocks find -delete or -exec outside the repo', () => {
    expectBash(
      'destructive',
      ['find / -name "*.log" -delete', 'find ~ -exec rm {} ;', 'find .. -delete'],
      true,
    );
  });
  verify('blocks git reset --hard, clean -f, checkout ., and file-writing git options', () => {
    expectBash(
      'destructive',
      [
        'git reset --hard HEAD~1',
        'git clean -fdx',
        'git checkout .',
        'git restore .',
        'git diff --output=/tmp/x',
        'git diff --no-index /etc/passwd a',
        'git log --ext-diff',
        'git -c core.pager=sh diff',
      ],
      true,
    );
  });
  verify('lets normal cleanup run', () => {
    expectBash(
      'destructive',
      [
        'rm -rf .next coverage',
        'rm -rf build 2>/dev/null',
        'rm src/old.ts',
        'git reset HEAD src/a.ts',
        'git clean -n',
        'git checkout -b feat',
        'find src -name "*.tmp" -delete',
        'git diff --stat',
      ],
      false,
    );
  });
});

group('secrets', () => {
  verify('blocks Read, Edit and Write on env and key files', () => {
    for (const [tool, file] of [
      ['Read', `${ROOT}/.env`],
      ['Read', `${ROOT}/.env.local`],
      ['Edit', `${ROOT}/.env.production`],
      ['Write', `${ROOT}/certs/server.pem`],
      ['Read', '/home/dev/.ssh/id_ed25519'],
    ]) {
      const result = run('secrets', tool ?? '', { file_path: file });
      assert.equal(result.status, 2, `${tool} ${file}`);
    }
  });
  verify('blocks Grep pointed at a secret file or with a glob that can match one', () => {
    for (const toolInput of [
      { pattern: 'KEY', path: `${ROOT}/.env` },
      { pattern: 'KEY', glob: '.env*' },
      { pattern: 'KEY', path: ROOT, glob: '**/.env*' },
      { pattern: 'KEY', glob: '*.pem' },
      { pattern: 'KEY', glob: '.e*' },
    ]) {
      assert.equal(run('secrets', 'Grep', toolInput).status, 2, JSON.stringify(toolInput));
    }
  });
  verify('blocks shell reads by name, quote, glob or substitution', () => {
    expectBash(
      'secrets',
      [
        'cat .env',
        'cat ".env"',
        'cat .en?',
        'cat .e*',
        'cat $(echo .env)',
        'cat "$(echo .env)"',
        'grep CLERK .env.local',
        'source .env.production && npm run dev',
        'cp .env.example .env',
        'node --env-file=.env x.js',
        `node -e "require('fs').readFileSync('.env')"`,
        'cat *.pem',
        'bash -c "cat .env"',
      ],
      true,
    );
  });
  verify('blocks environment dumps, with or without wrappers', () => {
    expectBash(
      'secrets',
      ['env', 'printenv', 'env -0', 'sudo env', 'export -p', 'FOO=1 env'],
      true,
    );
  });
  verify('lets normal work through', () => {
    assert.equal(run('secrets', 'Read', { file_path: `${ROOT}/src/libs/Env.ts` }).status, 0);
    assert.equal(run('secrets', 'Read', { file_path: `${ROOT}/.env.example` }).status, 0);
    assert.equal(
      run('secrets', 'Grep', { pattern: 'Env', path: `${ROOT}/src`, glob: '*.ts' }).status,
      0,
    );
    expectBash(
      'secrets',
      [
        'npm run dev',
        'cat src/libs/Env.ts',
        'printenv NODE_ENV',
        'env NODE_ENV=test npm test',
        'ls src/*',
        'grep -r process.env src',
        'git commit -m "docs: explain .env setup"',
      ],
      false,
    );
  });
});

group('db', () => {
  verify('blocks drizzle-kit push and drop, wherever the word sits', () => {
    expectBash(
      'db',
      [
        'npx drizzle-kit push',
        'dotenv -c -- drizzle-kit drop',
        'npx drizzle-kit --config drizzle.config.ts push',
        'npx drizzle-kit --verbose push --force',
      ],
      true,
    );
  });
  verify('asks before migrating the real database', () => {
    for (const command of [
      'npm run db:migrate',
      'npm run build',
      'npx drizzle-kit migrate',
      'npm run db:studio',
      'psql $DATABASE_URL -c "DROP TABLE counter"',
    ]) {
      const result = run('db', 'Bash', { command });
      assert.equal(result.status, 0, command);
      assert.match(result.stdout, /"permissionDecision":"ask"/u, command);
    }
  });
  verify('lets local-only database work through', () => {
    for (const command of [
      'npm run dev',
      'npm run build-local',
      'npm run build:next',
      'npm run db:generate',
      'npm test',
    ]) {
      const result = run('db', 'Bash', { command });
      assert.equal(result.status, 0, command);
      assert.equal(result.stdout, '', command);
    }
  });
});

group('protected-files', () => {
  verify('blocks edits to lock files, generated files and migrations', () => {
    for (const file of [
      'package-lock.json',
      'bun.lock',
      'next-env.d.ts',
      'migrations/0000_init-db.sql',
      'migrations/meta/_journal.json',
      '.next/server/x.js',
    ]) {
      const result = run('protected-files', 'Edit', { file_path: path.join(ROOT, file) });
      assert.equal(result.status, 2, file);
    }
  });
  verify('lets source edits through', () => {
    for (const file of [
      'src/models/Schema.ts',
      'src/app/[locale]/(marketing)/page.tsx',
      'package.json',
    ]) {
      assert.equal(
        run('protected-files', 'Write', { file_path: path.join(ROOT, file) }).status,
        0,
        file,
      );
    }
  });
});

group('lint', () => {
  verify(
    'passes a clean file and reports a file name with shell characters without running it',
    () => {
      const clean = spawnSync(process.execPath, [GUARD, 'lint'], {
        input: JSON.stringify({
          cwd: ROOT,
          tool_input: { file_path: path.join(ROOT, 'src/components/Hello.tsx') },
        }),
        encoding: 'utf-8',
      });
      assert.equal(clean.status, 0, clean.stderr);
      const json = spawnSync(process.execPath, [GUARD, 'lint'], {
        input: JSON.stringify({
          cwd: ROOT,
          tool_input: { file_path: path.join(ROOT, 'src/locales/en.json') },
        }),
        encoding: 'utf-8',
      });
      assert.equal(json.status, 0, 'JSON files are not linted (oxlint has no JSON linter)');
      const odd = spawnSync(process.execPath, [GUARD, 'lint'], {
        input: JSON.stringify({
          cwd: ROOT,
          tool_input: { file_path: path.join(ROOT, 'src/a&touch pwned.ts') },
        }),
        encoding: 'utf-8',
      });
      assert.notEqual(odd.status, null);
      assert.equal(
        existsSync(path.join(ROOT, 'pwned.ts')),
        false,
        'a file name must never reach a shell',
      );
    },
  );
});

group('every blocking check', () => {
  verify('blocks when the input is not JSON or the check name is unknown', () => {
    for (const check of [
      'git-push',
      'destructive',
      'secrets',
      'db',
      'protected-files',
      'no-such-check',
    ]) {
      const result = spawnSync(process.execPath, [GUARD, check], {
        input: 'not json',
        encoding: 'utf-8',
      });
      assert.equal(result.status, 2, check);
    }
  });
});

rmSync(temp, { recursive: true, force: true });
process.stdout.write(
  failures === 0 ? `ALL OK (${passed} checks)\n` : `${failures} FAILED, ${passed} passed\n`,
);
process.exitCode = failures === 0 ? 0 : 1;
