// Claude Code hooks for this repo. Node 24 runs this TypeScript file directly (no build, no dependencies):
//   node .claude/hooks/guard.ts <git-push | destructive | secrets | db | protected-files | lint>
// Docs: https://code.claude.com/docs/en/hooks (JSON input on stdin; exit 2 blocks and stderr goes to Claude).
// These hooks stop accidents and honest mistakes. They are not a sandbox: a determined attacker (or a
// prompt injection) can still get around a text check, for example through a script that opens files itself.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

type Input = {
  tool: string;
  cwd: string;
  root: string;
  command: string;
  file: string;
  glob: string;
};
type Decision = { action: 'block' | 'ask'; reason: string } | undefined;
type Command = { words: string[]; raw: string[]; cwd: string };

const PROTECTED_BRANCHES = new Set(['main', 'master']);
const WRAPPERS = new Set([
  'sudo',
  'doas',
  'env',
  'command',
  'builtin',
  'nohup',
  'time',
  'nice',
  'ionice',
  'noglob',
  'exec',
  'xargs',
  'timeout',
  'stdbuf',
  'setsid',
  'watch',
  'unbuffer',
]);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'eval']);
// Git subcommands Claude may use. An unknown word (an alias, a typo) fails closed in the git-push check.
const GIT_SUBCOMMANDS = new Set(
  'add am annotate lfs mergetool difftool stage apply archive bisect blame branch bundle cat-file check-ignore checkout cherry cherry-pick clean clone commit config count-objects describe diff fetch for-each-ref format-patch fsck gc grep help init log ls-files ls-remote ls-tree merge merge-base mv name-rev notes pull push range-diff rebase reflog remote reset restore rev-list rev-parse revert rm shortlog show show-ref sparse-checkout stash status submodule switch symbolic-ref tag var version worktree'.split(
    ' ',
  ),
);
const GIT_OPTIONS_WITH_VALUE = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--super-prefix',
  '--config-env',
  '--exec-path',
]);
const SECRET_SAMPLES = [
  '.env',
  '.env.local',
  '.env.production',
  '.npmrc',
  'id_rsa',
  'id_ed25519',
  'server.pem',
  'server.key',
  'cert.p12',
];

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).find(([name]) => name === key)?.[1]
    : undefined;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const block = (reason: string): Decision => ({ action: 'block', reason });

/**
 * Reads the JSON that Claude Code sends on stdin.
 * @returns The fields the checks need, or undefined when the input can't be read.
 */
function readInput(): Input | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(0, 'utf-8'));
  } catch {
    return undefined;
  }
  const toolInput = field(raw, 'tool_input');
  const cwd = text(field(raw, 'cwd')) || process.cwd();
  return {
    tool: text(field(raw, 'tool_name')),
    cwd,
    root: text(process.env.CLAUDE_PROJECT_DIR) || cwd,
    command: text(field(toolInput, 'command')),
    file: text(field(toolInput, 'file_path')) || text(field(toolInput, 'path')),
    glob: text(field(toolInput, 'glob')),
  };
}

/**
 * Splits a shell command into simple commands, respecting quotes. `$(...)` and backticks become their own commands.
 * @param command The shell text.
 * @returns One word list per simple command, or undefined when a quote is never closed.
 */
function tokenize(command: string): string[][] | undefined {
  const commands: string[][] = [];
  const nested: string[] = [];
  let words: string[] = [];
  let word = '';
  let inWord = false;
  let quote = '';
  const endWord = () => {
    if (inWord) {
      words.push(word);
      if (word.includes('$(') || word.includes('`')) {
        nested.push(word.replaceAll(/\$\(|[`)]/gu, ' '));
      }
    }
    word = '';
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) {
      commands.push(words);
    }
    words = [];
  };
  for (let i = 0; i < command.length; i += 1) {
    const char = command.charAt(i);
    if (quote) {
      if (char === quote) {
        quote = '';
      } else if (char === '\\' && quote === '"') {
        i += 1;
        word += command.charAt(i);
      } else {
        word += char;
      }
    } else if (char === '\\') {
      i += 1;
      word += command.charAt(i);
      inWord = true;
    } else if (char === '"' || char === "'") {
      quote = char;
      inWord = true;
    } else if (char === '$' && command.charAt(i + 1) === '(') {
      endCommand();
      i += 1;
    } else if (';&|\n()`'.includes(char)) {
      endCommand();
    } else if (/\s/u.test(char)) {
      endWord();
    } else {
      word += char;
      inWord = true;
    }
  }
  if (quote) {
    return undefined;
  }
  endCommand();
  for (const script of nested) {
    commands.push(...(tokenize(script) ?? [['unparseable-substitution']]));
  }
  return commands;
}

/**
 * Finds where the real command starts after `VAR=value` prefixes and wrappers such as sudo, env, xargs or timeout.
 * @param raw The words of one simple command.
 * @returns The index of the real command, and the script text of a `bash -c` or `eval` wrapper.
 */
function unwrap(raw: string[]): { start: number; script: string } {
  let i = 0;
  while (i < raw.length) {
    const word = raw[i] ?? '';
    const name = path.basename(word);
    if (SHELLS.has(name)) {
      // `bash -c "script"` and `eval "script"`: the script is parsed as its own command line.
      const rest = raw.slice(i + 1);
      const flag = rest.findIndex((arg) => /^-[a-z]*c$/u.test(arg));
      const script = name === 'eval' ? rest.join(' ') : (rest[flag + 1] ?? '');
      return { start: raw.length, script: flag === -1 && name !== 'eval' ? '' : script };
    }
    if (!WRAPPERS.has(name) && !/^[A-Za-z_]\w*=/u.test(word)) {
      break;
    }
    i += 1;
    // Skip a wrapper's own options and values, such as `timeout 30`, `nice -n 5` or `xargs -I {}`.
    while (WRAPPERS.has(name) && /^(-.*|\d+[smhd]?|\{\})$/u.test(raw[i] ?? '')) {
      i += 1;
    }
  }
  return { start: i, script: '' };
}

/**
 * Parses a Bash command into simple commands with wrappers (sudo, env, xargs, timeout, bash -c ...) removed,
 * following `cd` so later commands know their folder.
 * @param command The Bash command Claude wants to run.
 * @param cwd The folder the command starts in.
 * @param depth Nesting level of `bash -c` scripts.
 * @returns The commands, or undefined when the text can't be parsed (the checks then fail closed).
 */
function parse(command: string, cwd: string, depth = 0): Command[] | undefined {
  const top = tokenize(command);
  if (!top || depth > 3) {
    return undefined;
  }
  const result: Command[] = [];
  let folder = cwd;
  for (const raw of top) {
    const { start, script } = unwrap(raw);
    const inner = script ? parse(script, folder, depth + 1) : [];
    if (!inner) {
      return undefined;
    }
    result.push(...inner);
    const words = raw.slice(start);
    if (words[0] === 'cd') {
      folder = path.resolve(folder, words[1] ?? process.env.HOME ?? '/');
    }
    // Kept even when only wrappers were left (a bare `env`), so the env-dump check still sees it.
    result.push({ words, raw, cwd: folder });
  }
  return result;
}

/**
 * Finds the git subcommand, skipping git's global options.
 * @param command One parsed command.
 * @returns The subcommand, its arguments, the folder it acts on and any `-c` overrides, or null when it's not git.
 */
function gitCommand(
  command: Command,
): { sub: string; args: string[]; dir: string; config: string[] } | null {
  if (path.basename(command.words[0] ?? '') !== 'git') {
    return null;
  }
  let dir = command.cwd;
  const config: string[] = [];
  let i = 1;
  while (i < command.words.length && (command.words[i] ?? '').startsWith('-')) {
    const option = command.words[i] ?? '';
    const value = command.words[i + 1] ?? '';
    if (option === '-C') {
      dir = path.resolve(dir, value);
    }
    if (option === '-c' || option.startsWith('--config-env')) {
      config.push(option.includes('=') ? option : value);
    }
    i += GIT_OPTIONS_WITH_VALUE.has(option) ? 2 : 1;
  }
  return { sub: command.words[i] ?? '', args: command.words.slice(i + 1), dir, config };
}

/**
 * Runs a read-only git query.
 * @param dir Folder to run git in.
 * @param args Git arguments.
 * @returns Trimmed output, or an empty string on error.
 */
function gitValue(dir: string, args: string[]): string {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

const unparseable = (input: Input): Decision =>
  block(
    `could not parse "${input.command}" safely (unclosed quote or deep nesting). Rewrite it as a plain command.`,
  );

/**
 * git-push: blocks pushes to main or master, force-pushes, `-c` overrides on push and unknown git subcommands.
 * @param input Hook input.
 * @returns The decision.
 */
function checkGitPush(input: Input): Decision {
  const commands = parse(input.command, input.cwd);
  if (!commands) {
    return unparseable(input);
  }
  for (const command of commands) {
    const git = gitCommand(command);
    if (git?.sub && !GIT_SUBCOMMANDS.has(git.sub)) {
      return block(
        `"git ${git.sub}" is not a known git subcommand (an alias can hide a push). Use the full subcommand.`,
      );
    }
    if (git?.sub !== 'push') {
      continue;
    }
    if (git.config.length > 0) {
      return block('git -c overrides are not allowed on push. Push with the repository config.');
    }
    const flags = git.args.filter((arg) => arg.startsWith('-'));
    if (flags.some((flag) => /^(--force.*|-[a-z]*f[a-z]*)$/u.test(flag))) {
      return block(
        'force-push rewrites shared history. Push a new commit instead; a maintainer force-pushes by hand if really needed.',
      );
    }
    if (flags.some((flag) => ['--all', '--mirror', '--tags'].includes(flag))) {
      return block(
        '--all, --mirror and --tags push more than your branch. Push only your feature branch.',
      );
    }
    const refspecs = git.args.filter((arg) => !arg.startsWith('-')).slice(1);
    if (refspecs.some((spec) => spec.startsWith('+'))) {
      return block('a "+" refspec is a force-push. Push a new commit instead.');
    }
    const current = gitValue(git.dir, ['branch', '--show-current']);
    // A bare push goes where push.default and branch.<name>.merge send it; git reports that as @{push}.
    const bareTarget =
      gitValue(git.dir, ['rev-parse', '--abbrev-ref', '@{push}']).replace(/^[^/]+\//u, '') ||
      current;
    const originHead = gitValue(git.dir, [
      'symbolic-ref',
      '--short',
      'refs/remotes/origin/HEAD',
    ]).replace(/^origin\//u, '');
    // Fail closed: a bare push also counts as a push to the branch's upstream, whatever push.default says.
    const upstream = gitValue(git.dir, ['config', `branch.${current}.merge`]).replace(
      /^refs\/heads\//u,
      '',
    );
    const targets =
      refspecs.length === 0
        ? [bareTarget, upstream]
        : refspecs.map((spec) => {
            const dst = spec.includes(':') ? (spec.split(':').pop() ?? '') : spec;
            return (dst === 'HEAD' || dst === '@' ? current : dst).replace(/^refs\/heads\//u, '');
          });
    const hit = targets.find(
      (ref) => PROTECTED_BRANCHES.has(ref) || (originHead !== '' && ref === originHead),
    );
    if (hit) {
      return block(
        `pushing to "${hit}" is not allowed. Push a feature branch and open a pull request (/open-pr).`,
      );
    }
  }
  return undefined;
}

/**
 * Tells whether deleting a path would leave the repo or hit the repo root or its .git folder.
 * @param target The path as written.
 * @param cwd Folder the command runs in.
 * @param root Project root.
 * @returns A reason to block, or an empty string.
 */
function outsideRepo(target: string, cwd: string, root: string): string {
  if (/^[~$*{]/u.test(target) || target.includes('$')) {
    return `"${target}" uses ~, $VAR, {} or a bare glob, so the target can't be checked. Name the folder inside the repo.`;
  }
  const full = path.resolve(cwd, target);
  const rel = path.relative(root, full);
  if (
    rel === '' ||
    rel.startsWith('..') ||
    path.isAbsolute(rel) ||
    rel === '.git' ||
    rel.startsWith(`.git${path.sep}`)
  ) {
    return `"${target}" is the repo itself, its .git folder or outside the repo (${full}).`;
  }
  return '';
}

/**
 * rm -r anywhere in the command (also after xargs or another wrapper) must name targets inside the repo.
 * @param command One parsed command.
 * @param root Project root.
 * @returns A reason to block, or an empty string.
 */
function rmProblem(command: Command, root: string): string {
  const rmAt = command.words.findIndex((word) => path.basename(word) === 'rm');
  const args = rmAt === -1 ? [] : command.words.slice(rmAt + 1);
  if (!args.some((arg) => /^-[a-z]*r/iu.test(arg) || arg === '--recursive')) {
    return '';
  }
  const targets = args.filter((arg) => !arg.startsWith('-') && !/^\d*[<>]/u.test(arg));
  if (targets.length === 0) {
    return '"rm -r" with targets that come from a pipe, xargs or $(...) can\'t be checked. Name the folder inside the repo.';
  }
  const problem = targets.map((target) => outsideRepo(target, command.cwd, root)).find(Boolean);
  return problem ? `rm -r: ${problem}` : '';
}

/**
 * find with -delete or -exec must search only inside the repo.
 * @param command One parsed command.
 * @param root Project root.
 * @returns A reason to block, or an empty string.
 */
function findProblem(command: Command, root: string): string {
  const { words } = command;
  if (
    path.basename(words[0] ?? '') !== 'find' ||
    !words.some((word) => /^-(delete|exec|execdir|ok|okdir)$/u.test(word))
  ) {
    return '';
  }
  const firstOption = words.findIndex((word, index) => index > 0 && /^([-(!]|\d*[<>])/u.test(word));
  const roots = words.slice(1, firstOption === -1 ? undefined : firstOption);
  const problem = (roots.length > 0 ? roots : ['.'])
    .map((dir) => outsideRepo(dir, command.cwd, root))
    .find(Boolean);
  return problem ? `find with -delete or -exec: ${problem}` : '';
}

/**
 * git commands that throw away work, write files anywhere or run programs.
 * @param command One parsed command.
 * @returns A reason to block, or an empty string.
 */
function gitDestructiveProblem(command: Command): string {
  const git = gitCommand(command);
  if (!git) {
    return '';
  }
  const { sub, args } = git;
  if (sub === 'reset' && args.includes('--hard')) {
    return '"git reset --hard" throws away uncommitted work. Use "git stash" or a new commit.';
  }
  if (sub === 'clean' && args.some((arg) => /^-[a-z]*f/iu.test(arg) || arg === '--force')) {
    return '"git clean -f" deletes untracked files for good. List them with "git clean -n" and ask the developer.';
  }
  if (
    (sub === 'checkout' || sub === 'restore') &&
    args.some((arg) => arg === '.' || arg === ':/')
  ) {
    return `"git ${sub} ." throws away every uncommitted change. Restore single files by name.`;
  }
  if (args.some((arg) => /^--(output|ext-diff|no-index)/u.test(arg))) {
    return 'git --output writes a file anywhere, --ext-diff runs a program and --no-index reads files outside the repo.';
  }
  if (
    git.config.some((entry) =>
      /^(core\.|diff\.|alias\.|credential\.|.*command|.*\.cmd)/iu.test(entry),
    )
  ) {
    return 'git -c overrides that run programs (core.*, diff.*, alias.*, credential.*) are not allowed.';
  }
  return '';
}

/**
 * destructive: blocks rm -r outside the repo, find -delete outside the repo, git reset --hard, git clean -f,
 * git checkout/restore of everything, and git options that write files or run programs.
 * @param input Hook input.
 * @returns The decision.
 */
function checkDestructive(input: Input): Decision {
  const commands = parse(input.command, input.cwd);
  if (!commands) {
    return unparseable(input);
  }
  for (const command of commands) {
    const problem =
      rmProblem(command, input.root) ||
      findProblem(command, input.root) ||
      gitDestructiveProblem(command);
    if (problem) {
      return block(problem);
    }
  }
  return undefined;
}

/**
 * Builds a regular expression from a shell glob such as `.e*` or `*.pem`.
 * @param glob The glob.
 * @returns The matching regular expression.
 */
function globToRegExp(glob: string): RegExp {
  const body = glob
    .replaceAll(/[.+^${}()|\\]/gu, String.raw`\$&`)
    .replaceAll('**', '\u0000')
    .replaceAll('*', '[^/]*')
    .replaceAll('\u0000', '.*')
    .replaceAll('?', '[^/]');
  return new RegExp(`^${body}$`, 'u');
}

/**
 * Tells whether a path, shell word or glob can name a secret file (.env files, keys, certificates, .npmrc).
 * @param word A path, a shell word or a glob.
 * @returns True when it must not be read, printed or changed.
 */
function isSecret(word: string): boolean {
  const value = word.replaceAll('\\', '/').replace(/^[<>]+/u, '');
  // ".env" as its own name anywhere in the word: catches `node -e "readFileSync('.env')"` and `--env-file=.env`,
  // but not `process.env` or `.envrc`.
  if (/(^|[^\w])\.env\b/u.test(value) && !/\.env\.(example|sample|template)\b/u.test(value)) {
    return true;
  }
  const name = path.posix.basename(value.split('=').pop() ?? '');
  if (
    /\.(pem|key|p12|pfx)$/u.test(name) ||
    /^id_(rsa|ed25519|ecdsa)/u.test(name) ||
    name === '.npmrc'
  ) {
    return true;
  }
  // A glob with at least one literal character, such as `.e*`, `.en?` or `*.pem`, is tested against secret names.
  if (/[*?[]/u.test(name) && /[^*?[\]]/u.test(name)) {
    try {
      const pattern = globToRegExp(name);
      return SECRET_SAMPLES.some((sample) => pattern.test(sample));
    } catch {
      return true; // A glob we can't read could match anything: fail closed.
    }
  }
  return false;
}

const ENV_DUMPS = [
  ['env'],
  ['printenv'],
  ['set'],
  ['export'],
  ['export', '-p'],
  ['declare', '-x'],
  ['declare', '-p'],
];

/**
 * secrets: blocks Read, Edit, Write and Grep on secret files, and Bash commands that name them or dump the environment.
 * @param input Hook input.
 * @returns The decision.
 */
function checkSecrets(input: Input): Decision {
  if (input.tool !== 'Bash') {
    const hit = [input.file, input.glob].find((value) => value && isSecret(value));
    return hit
      ? block(
          `"${hit}" can reach a secret file; Claude never reads or edits it. Env variable names are in src/libs/Env.ts.`,
        )
      : undefined;
  }
  const commands = parse(input.command, input.cwd);
  if (!commands) {
    return unparseable(input);
  }
  for (const { words, raw } of commands) {
    // Checked on the raw words, before `env` is stripped as a wrapper: `env` alone prints every variable.
    const bare = raw.filter(
      (word) =>
        !/^[A-Za-z_]\w*=/u.test(word) &&
        !(word !== 'env' && WRAPPERS.has(word)) &&
        !(raw.includes('env') && word.startsWith('-')),
    );
    if (
      ENV_DUMPS.some(
        (dump) =>
          dump.length === bare.length &&
          dump.every((word, index) => path.basename(bare[index] ?? '') === word),
      )
    ) {
      return block(
        `"${raw.join(' ')}" prints every environment variable, secrets included. Ask for the one variable you need.`,
      );
    }
    const messageAt = words.includes('commit')
      ? words.findIndex((word) => word === '-m' || word === '--message') + 1
      : 0;
    const hit = words.find((word, index) => index !== messageAt && isSecret(word));
    if (hit) {
      return block(
        `"${hit}" names a secret file; Claude never reads, prints, copies or edits it. Ask the developer for the variable name.`,
      );
    }
  }
  return undefined;
}

/**
 * db: blocks drizzle-kit push and drop; asks before anything that migrates or opens the DATABASE_URL database.
 * `npm run dev` and `npm run build-local` only touch a local PGlite database, so they pass.
 * @param input Hook input.
 * @returns The decision.
 */
function checkDb(input: Input): Decision {
  const commands = parse(input.command, input.cwd);
  if (!commands) {
    return unparseable(input);
  }
  let ask: Decision;
  for (const { words } of commands) {
    const kitAt = words.findIndex((word) => path.basename(word) === 'drizzle-kit');
    const kitArgs = kitAt === -1 ? [] : words.slice(kitAt + 1);
    const bad = kitArgs.find((word) => word === 'push' || word === 'drop');
    if (bad) {
      return block(
        `"drizzle-kit ${bad}" changes the database without a reviewed migration file. Use /new-migration: db:generate, review the SQL, then a human runs db:migrate.`,
      );
    }
    const runner = ['npm', 'pnpm', 'yarn', 'bun'].includes(words[0] ?? '');
    const script = runner
      ? words
          .slice(1)
          .find((word) => !word.startsWith('-') && word !== 'run' && word !== 'run-script')
      : undefined;
    if (
      kitArgs.includes('migrate') ||
      ['db:migrate', 'build', 'db:studio'].includes(script ?? '')
    ) {
      ask = {
        action: 'ask',
        reason: `"${words.join(' ')}" migrates or opens the database in DATABASE_URL. Confirm it is not a shared or production database.`,
      };
    }
    if (
      path.basename(words[0] ?? '') === 'psql' &&
      words.some((word) => /\b(drop|truncate)\b/iu.test(word))
    ) {
      ask = {
        action: 'ask',
        reason: 'raw DROP or TRUNCATE in psql. Confirm the target database first.',
      };
    }
  }
  return ask;
}

const PROTECTED_FILES: [RegExp, string][] = [
  [/(^|\/)(package-lock\.json|bun\.lock)$/u, 'lock files change only through npm install'],
  [/^next-env\.d\.ts$/u, 'Next.js generates it (npx next typegen)'],
  [
    /^migrations\//u,
    'migrations come from "npm run db:generate" and applied ones never change. Edit src/models/Schema.ts and use /new-migration',
  ],
  [
    /^(\.next|node_modules|coverage|storybook-static)\//u,
    'build output and dependencies are generated',
  ],
];

/**
 * protected-files: blocks Edit and Write on lock files, generated files and migrations.
 * @param input Hook input.
 * @returns The decision.
 */
function checkProtectedFiles(input: Input): Decision {
  const rel = path.relative(input.root, input.file).replaceAll('\\', '/');
  const rule = input.file ? PROTECTED_FILES.find(([pattern]) => pattern.test(rel)) : undefined;
  return rule ? block(`${rel} is protected: ${rule[1]}.`) : undefined;
}

/**
 * lint (PostToolUse): runs the repo's ultracite check on the edited file. The edit already happened, so exit 2
 * only shows the problems to Claude. Runs ultracite's JS entry with node itself: no shell, so a file name can't inject.
 * @param input Hook input.
 */
function lintEditedFile(input: Input) {
  const rel = path.relative(input.root, input.file);
  const cli = path.join(input.root, 'node_modules', 'ultracite', 'dist', 'index.js');
  // Only code files: oxlint has no linter for JSON or CSS (the pre-commit format step covers them).
  const checked = /\.(ts|tsx|js|jsx|mjs|cjs)$/u.test(rel) && !rel.startsWith('migrations');
  if (!input.file || rel.startsWith('..') || path.isAbsolute(rel) || !checked || !existsSync(cli)) {
    return;
  }
  const bin = path.join(input.root, 'node_modules', '.bin');
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` };
  const result = spawnSync(process.execPath, [cli, 'check', rel], {
    cwd: input.root,
    encoding: 'utf-8',
    env,
    timeout: 50_000,
  });
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`
      .split('\n')
      .slice(0, 40)
      .join('\n')
      .slice(0, 4000);
    process.stderr.write(
      `lint-after-edit: ultracite found problems in ${rel}. Fix them, or run "npm run lint:fix":\n${output}\n`,
    );
    process.exitCode = 2;
  }
}

const CHECKS: Record<string, (input: Input) => Decision> = {
  'git-push': checkGitPush,
  destructive: checkDestructive,
  secrets: checkSecrets,
  db: checkDb,
  'protected-files': checkProtectedFiles,
};

const name = process.argv[2] ?? '';
const input = readInput();
if (name === 'lint') {
  if (input) {
    lintEditedFile(input);
  }
} else {
  const check = CHECKS[name];
  let decision: Decision = block(`unknown check "${name}" or unreadable hook input.`);
  if (check && input) {
    decision = check(input);
  }
  if (decision?.action === 'block') {
    process.stderr.write(`BLOCKED by ${name}: ${decision.reason}\n`);
    process.exitCode = 2;
  } else if (decision?.action === 'ask') {
    // "ask" shows the normal permission prompt with this reason. In `claude -p` nobody can answer, so it is denied.
    const hookSpecificOutput = {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: `${name}: ${decision.reason}`,
    };
    process.stdout.write(JSON.stringify({ hookSpecificOutput }));
  }
}
