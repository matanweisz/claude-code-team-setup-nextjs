---
name: open-pr
description: Prepare and open a pull request for the current feature branch - checks, commit message check, push, and gh pr create with the team's PR body. Pushing and creating the PR each ask for confirmation.
disable-model-invocation: true
argument-hint: "[optional PR title]"
---

1. `git branch --show-current`. If it is `main` or `master`, stop: tell the developer to create a branch
   (`git switch -c <type>/<slug>`). Never push to main.
2. `git status --short`. If there are uncommitted changes, list them and ask whether to commit them first.
3. Run the `/verify` checks. If any fails, stop and report; do not open a PR with failing checks.
4. Check the commit messages: `npx commitlint --from origin/main --to HEAD`. Fix by a new commit only if the
   developer agrees; never rewrite pushed history.
5. Write the PR title (Conventional Commit style, under 70 characters; use "$ARGUMENTS" if given) and body:
   summary (why), changes (every file group and why), how it was tested (the /verify table), database
   migrations and their risky statements (or "none"), and screenshots needed (yes or no).
6. Push the branch: `git push -u origin <branch>` (asks for confirmation).
7. Create the PR: `gh pr create --base main --title "<title>" --body "<body>"` (asks for confirmation).
   Report the PR URL. If a step was refused, stop there and show the developer the exact command to run.
