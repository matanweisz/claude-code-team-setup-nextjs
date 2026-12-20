---
name: new-page
description: Scaffold a new localized Next.js App Router page in this repo (marketing or dashboard), with metadata, translations and a unit or e2e test stub, following AGENTS.md. Use when the developer asks for a new page or route.
disable-model-invocation: true
argument-hint: "[marketing|dashboard] [route-slug] [one-line purpose]"
---

Request: $ARGUMENTS

1. Place it: marketing pages go in `src/app/[locale]/(marketing)/<slug>/page.tsx`; signed-in pages in
   `src/app/[locale]/(auth)/dashboard/<slug>/page.tsx` (metadata comes from the dashboard layout there).
   Read one sibling page first (for example `src/app/[locale]/(marketing)/about/page.tsx`) and copy its shape.
2. The page: default export named `<Name>Page`; `props: { params: Promise<{ locale: string }> }`;
   `const { locale } = await props.params;` then `setRequestLocale(locale)`; text only through
   `getTranslations` with a `<Name>Page` namespace. Marketing pages also export `generateMetadata` with
   `meta_title` and `meta_description` keys.
3. Add the keys with the `/add-translation` steps (en.json and fr.json), and a navigation link only if asked.
4. Add a test: an e2e check in `tests/e2e/` (`*.e2e.ts`) that the page renders its title, following
   `tests/e2e/I18n.e2e.ts`.
5. Run `npx next typegen`, `npm run lint`, `npm run check:types` and `npm run check:i18n`, and report.
   Quote glob characters in shell paths: `'src/app/[locale]/...'`.
