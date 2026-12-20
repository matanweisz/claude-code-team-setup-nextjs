# Pull request rules

- One topic per pull request. Small commits, each with a Conventional Commit message (AGENTS.md); CI runs
  `commitlint` on every commit of the PR, so check with `npx commitlint --from origin/main --to HEAD`.
- Before you open or update a PR, `/verify` must pass. Say in the PR body which checks you ran.
- The PR body lists what changed and why, how it was tested, and any migration with its risky statements.
- CI on GitHub runs lint, types, knip, i18n, unit, Storybook and E2E tests, plus the Claude review job
  (`.github/workflows/claude-review.yml`) and CodeRabbit (`.coderabbit.yaml`). Answer review comments with a
  new commit; never force-push a branch someone else reviews.
- Never merge your own PR from Claude Code; a teammate approves and merges.
