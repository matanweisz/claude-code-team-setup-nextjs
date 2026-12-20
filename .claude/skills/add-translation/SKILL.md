---
name: add-translation
description: Add or change a user-visible string the next-intl way - key in src/locales/en.json and fr.json, used through t(), checked with npm run check:i18n. Use whenever UI text is added or changed.
argument-hint: "[Namespace.key] [English text]"
allowed-tools: Bash(npm run check:i18n)
---

Request: $ARGUMENTS

1. Find the namespace. Page namespaces end with `Page` or match the component name already used with
   `getTranslations` or `useTranslations`. Reuse an existing namespace when the string belongs there.
2. Name the key by context in snake_case (`card_title`, `meta_description`), as AGENTS.md says.
3. Add the key to `src/locales/en.json` in sentence case. Add the same key to `src/locales/fr.json` with a
   French translation and tell the developer it needs a native check (Crowdin syncs translations on PRs).
4. Use it in code: `getTranslations` in server components, `useTranslations` in client components,
   `t.rich(...)` when the text has markup. Never hard-code the text.
5. Run `npm run check:i18n` and show its result (it must say no unused and no undefined keys).
