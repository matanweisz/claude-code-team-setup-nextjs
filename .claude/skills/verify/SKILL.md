---
name: verify
description: Run this repo's full local check (typegen, lint, types, knip, i18n, unit tests, build) and report one line per check. Use before saying work is done, before a commit, and before opening a pull request.
allowed-tools: Bash(npx next typegen) Bash(npm run lint) Bash(npm run check:types) Bash(npm run check:deps) Bash(npm run check:i18n) Bash(npm test) Bash(npm run build-local) Bash(npm run build:next)
---

Run these commands one at a time, in this order, from the repo root. Do not stop at the first failure: run
them all, so the developer sees every problem at once.

1. `npx next typegen`
2. `npm run lint`
3. `npm run check:types`
4. `npm run check:deps`
5. `npm run check:i18n`
6. `npm test`
7. `npm run build-local`. If it fails with `EADDRINUSE` on port 5432, run `npm run build:next` instead and
   say that the in-memory database step was skipped because the port is busy.
   Known limit: with the sandbox on, the build may also fail for missing `.env` values it cannot read. Then use
   `npm run build:next` with public defaults (or pass the values another way) and say so.

Then answer with a table: check, PASS or FAIL, and for a failure the first error line (file:line and message).
End with one line: "All checks pass" or "N checks fail". Do not fix anything unless the developer asks;
if asked, fix lint and format problems with `npm run lint:fix` first.
