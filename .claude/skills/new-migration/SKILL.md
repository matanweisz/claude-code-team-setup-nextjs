---
name: new-migration
description: Make a database schema change the safe way with Drizzle - edit src/models/Schema.ts, generate the migration, review the SQL for data loss, and test it on the local in-memory database. Never applies it to a real database.
disable-model-invocation: true
argument-hint: "[what to change, e.g. add a nullable 'name' text column to counter]"
allowed-tools: Bash(npm run db:generate) Bash(npm run build-local) Bash(npm run build:next)
---

Schema change requested: $ARGUMENTS

1. Read `src/models/Schema.ts` and `.claude/rules/database.md`. If the request is unclear, ask one question.
2. Edit only `src/models/Schema.ts`. Follow the existing style (`pgTable`, snake_case column names,
   camelCase keys).
3. Run `npm run db:generate`. Never write or edit files in `migrations/` yourself.
4. Show the new SQL file. List every statement that can lose data or lock a big table (`DROP`, `ALTER COLUMN
   ... TYPE`, `TRUNCATE`, `NOT NULL` without a default, a rename that Drizzle turned into drop plus add).
   If there is one, stop and ask the developer before going on.
5. Test it locally: `npm run build-local` (applies all migrations to an in-memory database). If port 5432 is
   busy, say so and ask the developer to run `npm run dev` once instead.
6. Report: the schema diff, the migration file name, the risky statements (or "none"), and the local test
   result. Remind the developer that applying it to a shared or production database is their step
   (`npm run db:migrate` asks for confirmation).
