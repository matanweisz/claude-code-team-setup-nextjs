---
name: review-diff
description: Review the current branch's changes against main for bugs, security and this repo's conventions (AGENTS.md, CLAUDE.md, .claude/rules). Use when asked to review a diff, a branch or work before a PR.
allowed-tools: Bash(git diff main...HEAD) Bash(git diff main...HEAD --stat) Bash(git status --short)
---

1. Collect the change: `git diff main...HEAD --stat`, then `git diff main...HEAD`, plus `git status --short`
   for uncommitted work. If the branch is `main`, review uncommitted changes only.
2. Read each changed file in full where the diff alone is not enough to judge it.
3. Look for, in this order:
   - Bugs: wrong logic, missing `await`, unhandled empty or error states, server/client component mix-ups.
   - Security: secrets or keys in code, `process.env` read outside `src/libs/Env.ts`, user input reaching
     SQL or HTML unchecked, auth checks missing on `(auth)` routes or API routes.
   - Database: hand-edited migrations, data-loss statements in new SQL (see `.claude/rules/database.md`).
   - Conventions from AGENTS.md: named exports, `@/` imports, no hard-coded UI text, `props.foo` access,
     no `useMemo`/`useCallback`, test naming.
   - Missing tests for new logic.
4. Report findings as a list: severity (high, medium, low), `file:line`, what is wrong, and the fix in one
   line. Only report what you are confident about. If nothing is wrong, say so in one line. Do not edit files.
