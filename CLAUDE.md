@AGENTS.md

# Claude Code in this repo

AGENTS.md above holds the code style shared with every coding agent. This part is for Claude Code only.
Team handbook: `docs/claude-code-handbook.md`. Detailed rules: `.claude/rules/` (database rules load when you
touch `migrations/`, `src/models/` or `drizzle.config.ts`).

## Commands (run them in this order before you say work is done)
- Install: `npm install` (asks first). Node 24 or later.
- Generate Next.js types once after install or a route change: `npx next typegen`.
  Without it, `npm run lint` and `npm run check:types` fail with TS2307 on image imports.
- Lint and format check: `npm run lint` (fix: `npm run lint:fix`).
- Types: `npm run check:types`.
- Unused files and dependencies: `npm run check:deps`.
- Translations: `npm run check:i18n`.
- Unit and UI tests: `npm test` (Vitest; UI tests run in headless Chromium).
- Build check: `npm run build-local` (starts an in-memory database on port 5432). If port 5432 is busy on
  your machine, `npm run build:next` checks the Next.js build alone.
- `/verify` runs all of the above and reports one line per check.

Not run by Claude: `npm run test:e2e` (needs a Clerk test key), `npm run build` and `npm run db:migrate`
(they migrate the database in `DATABASE_URL`; a hook asks the developer first).

## Git
- Never commit to `main`. Branch: `git switch -c <type>/<short-slug>`, for example `feat/team-invites`.
- Commit messages follow AGENTS.md (Conventional Commits). The lefthook pre-commit runs `ultracite fix` and
  `knip`; let it reformat files. Run `npx lefthook install` once if `.git/hooks/pre-commit` is missing.
- Open pull requests with `/open-pr`. Pushing asks for confirmation; pushing to `main` or force-pushing is blocked.

## Never
- Read, print, copy or edit `.env*` files, keys or certificates. Env variable names are in `src/libs/Env.ts`;
  ask the developer for values.
- Hand-edit `package-lock.json`, `bun.lock`, `next-env.d.ts` or anything in `migrations/`. Change
  `src/models/Schema.ts` and run `/new-migration`.
- Run `drizzle-kit push` or `drizzle-kit drop`.
- Work around a blocked command (another spelling, a script, a different tool). Stop and tell the developer
  what was blocked and why.

## Safety setup (details in the handbook)
- Hooks in `.claude/hooks/guard.ts` catch accidents: push to main, force-push, destructive commands, secret
  files, risky migrations, generated files. They parse command text, so they can't cover every shell trick.
- The next layer is the permission deny rules plus the Bash sandbox in `.claude/settings.json`. Neither is a
  security boundary: for untrusted code, run Claude Code in a container or VM.
- After any change to `.claude/hooks/`, run `node .claude/hooks/guard-selftest.ts` (must print `ALL OK`).

## Skills
`/verify`, `/new-migration`, `/add-translation`, `/new-page`, `/review-diff`, `/open-pr`.
