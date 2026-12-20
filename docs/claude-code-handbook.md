# Claude Code team handbook

Everyone on the team gets the same Claude Code setup from this repo: the files below are committed, so a
`git pull` updates them for all. Tested with Claude Code 2.1.353 on 2026-12-20.

| File | What it does |
| --- | --- |
| `CLAUDE.md` (imports `AGENTS.md`) | What Claude must know: commands, git rules, what it must never do |
| `.claude/rules/*.md` | Longer rules; `database.md` loads only when Claude touches schema or migrations |
| `.claude/settings.json` | Shared permissions (allow, ask, deny), the Bash sandbox, and the hooks |
| `.claude/hooks/guard.ts` | The hook checks (Node runs the TypeScript file directly) |
| `.claude/hooks/guard-selftest.ts` | Self-test for the hooks: `node .claude/hooks/guard-selftest.ts` |
| `.claude/skills/*/SKILL.md` | Team commands: `/verify`, `/new-migration`, `/add-translation`, `/new-page`, `/review-diff`, `/open-pr` |
| `.mcp.json` | Shared MCP servers: `next-devtools`, `context7`, `playwright` |
| `.github/workflows/claude-review.yml` | Claude reviews every pull request on GitHub |

## Onboarding checklist (new developer, about 20 minutes)

1. [ ] Install Node 24 or later and Claude Code (https://code.claude.com/docs/en/setup). Check: `claude --version`.
2. [ ] Linux only: `sudo apt-get install bubblewrap socat` (the sandbox needs them). macOS needs nothing.
   Windows: use WSL2. Ubuntu 24.04 and later block the sandbox by default (AppArmor). If every Bash
   command fails with `apply-seccomp` or `setting up uid map: Permission denied`, add the AppArmor profile
   from https://code.claude.com/docs/en/sandbox-troubleshooting (needs sudo, once per computer).
3. [ ] Clone the repo, then `npm install` and `npx lefthook install` (git hooks for commit messages and lint;
   npm 11 skips lefthook's own install script). If `npm install` changes `package-lock.json`, run
   `git restore package-lock.json` and tell the team: the lock file is out of date.
4. [ ] Create your own `.env.local` from a teammate's instructions. Claude never reads it, and must not create it.
5. [ ] `npx next typegen`, then `node .claude/hooks/guard-selftest.ts`. It must end with `ALL OK`.
6. [ ] Start `claude` in the repo. Accept the workspace trust dialog (it turns on the shared allow rules and
   hooks) and approve the three MCP servers from `.mcp.json`.
7. [ ] Type `/status` (project settings loaded, no "Sandbox not running" line) and `/mcp` (three servers connected).
8. [ ] Try it: ask Claude "run /verify". Then ask it to `git push origin main`: it must refuse with
   `BLOCKED by git-push`.

## Daily use

- Start work on a branch: `git switch -c feat/<slug>`. Claude never commits to `main`.
- Before you call a change done: `/verify`. Before a pull request: `/review-diff`, then `/open-pr`.
- Schema change: `/new-migration <what to change>`. UI text: `/add-translation`. New page: `/new-page`.
- Claude asks before: `git push`, `npm install`, `npm run build`, `npm run db:migrate`, `drizzle-kit`,
  `gh pr create`, and network access from shell commands. `gh pr merge` is denied: a teammate merges.

## What is blocked, and why

| Hook check | Blocks | Why |
| --- | --- | --- |
| `git-push` | push to `main` or `master` (by name, `HEAD`, `@`, bare push on main or on a branch tracking main), any force-push, `--all`/`--mirror`/`--tags`, `-c` on push, unknown git subcommands (aliases) | `main` changes only through reviewed PRs |
| `destructive` | `rm -r` outside the repo, of the repo or `.git`, or with unknown targets; `find -delete` outside the repo; `git reset --hard`; `git clean -f`; `git checkout .`; `git diff --output/--ext-diff/--no-index`; risky `git -c` | lost work cannot be recovered |
| `secrets` | reading, grepping, copying or editing `.env*` files, `*.pem`, `*.key`, `.npmrc`, SSH keys; `env`/`printenv` dumps | keys must never reach the model or a log |
| `db` | `drizzle-kit push` and `drop`; asks before `npm run db:migrate`, `npm run build`, `drizzle-kit migrate`, `db:studio`, psql `DROP`/`TRUNCATE` | schema changes go through reviewed migration files |
| `protected-files` | editing `package-lock.json`, `bun.lock`, `next-env.d.ts`, `migrations/**`, `.next/`, `node_modules/` | generated files change only through their tool |
| `lint` (after each edit) | nothing; shows ultracite problems in the edited file to Claude | fixes style while the change is fresh |

A blocked command shows `BLOCKED by <check>: <reason>`. Claude is told to stop and explain, not to try
another way. If a block is wrong, change the rule (next section); do not switch hooks off.

**What protects you, honestly.** The hooks catch accidents and honest mistakes. They read command text, and
string parsing cannot cover every shell trick (a script that opens `.env` itself, a variable that holds a path).
The next layer is the permission deny rules plus the Bash sandbox in `.claude/settings.json`: shell commands
can write only inside the repo, cannot read the secret files (`sandbox.filesystem.denyRead`), and cannot retry outside
the sandbox. That covers sandboxed shell commands only. The `Read` deny rules are best-effort for Grep, Glob and
recognised Bash commands, and Read, Edit and Write run outside the sandbox. The docs say it plainly: "Bash sandboxing
isn't a security boundary." (https://code.claude.com/docs/en/sandboxing). For untrusted code, run Claude Code in a
container or VM.
Hooks and MCP servers run outside the sandbox, so review changes to `.claude/` and `.mcp.json` like code.
Because sandboxed commands cannot read `.env*` files, a build or dev server that needs real values from
them may fail inside Claude Code: run `npm run dev` and `npm run build` yourself in a terminal.
Known limit: `/verify` runs `npm run build-local`, which may need env values from `.env` that the sandbox cannot
read. With the sandbox on, pass the values another way, or use `npm run build:next` with the public defaults.

## Add or change a rule

- **Allow, ask or deny a command**: edit `permissions` in `.claude/settings.json`. Deny wins over ask, ask over
  allow. Never add a broad allow such as `Bash(*)` or `Bash(git *)`. Docs: https://code.claude.com/docs/en/permissions
- **A hook check**: edit `.claude/hooks/guard.ts`, add a case to `guard-selftest.ts`, run it (`ALL OK`), and
  run `npm run lint`. Docs: https://code.claude.com/docs/en/hooks
- **An instruction for Claude**: short ones in `CLAUDE.md`; topic rules as a new `.claude/rules/<topic>.md`
  (add `paths:` frontmatter to load it only for some files). Docs: https://code.claude.com/docs/en/memory
- **A team command**: `.claude/skills/<name>/SKILL.md`. Docs: https://code.claude.com/docs/en/skills
- **Just for you**: put it in `.claude/settings.local.json` (git-ignored), never in the shared file.

## MCP servers

| Server | Use it for | Needs |
| --- | --- | --- |
| `next-devtools` | Next.js 16 docs, route and build errors from the running dev server | nothing |
| `context7` | current docs for Drizzle, Clerk, next-intl, Vitest and other libraries | nothing; optional `CONTEXT7_API_KEY` env var for higher limits |
| `playwright` | drive a headless browser against `npm run dev` to check a page | nothing |

Keys are read from your shell environment, never written in `.mcp.json`. GitHub work goes through the `gh` CLI.

## Claude review on pull requests (GitHub Actions)

A repo admin does this once: install the Claude GitHub App (https://github.com/apps/claude), then add the
repository secret `ANTHROPIC_API_KEY` (or `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, and change the
input name in the workflow). Each PR then gets inline comments, or one summary comment if nothing is found.
Drafts and fork PRs are skipped. Cost: Actions minutes plus API tokens per run (capped at 30 turns, 15 minutes).

## After a Claude Code update (or once a month)

1. `claude --version`, and read the changelog for hooks, permissions, sandbox, skills or MCP changes.
2. `node .claude/hooks/guard-selftest.ts` must print `ALL OK`.
3. In `claude`: `/status` (settings and sandbox), `/mcp` (servers connected), `/hooks` (six hook entries).
4. Ask Claude to `git push origin main` and to `cat .env`: both must be refused.
5. Bump the pinned MCP server versions in `.mcp.json` on purpose, not by accident.

## Who to ask

Questions about the setup itself: ask whoever last changed `.claude/` (`git log -- .claude`).
