---
paths:
  - "migrations/**"
  - "src/models/**"
  - "drizzle.config.ts"
  - "src/libs/DB.ts"
  - "src/utils/DBConnection.ts"
---

# Database rules (Drizzle ORM + PostgreSQL)

- The schema lives in `src/models/Schema.ts`. It is the only file you edit for a schema change.
- Make the migration with `npm run db:generate`. It writes a new SQL file and updates `migrations/meta/`.
  Never write or edit migration files by hand, and never change a migration that is already on `main`.
- Read the generated SQL before you commit. Call out to the developer, in plain words, any statement that
  can lose data: `DROP TABLE`, `DROP COLUMN`, `ALTER COLUMN ... TYPE`, `TRUNCATE`, a new `NOT NULL` column
  without a default on a table that has rows, or a renamed column (Drizzle may generate drop plus add).
- Check the migration locally with `npm run build-local` (in-memory PGlite) or `npm run dev` (file `local.db`).
- Applying migrations to a real database (`npm run db:migrate`, `npm run build`) is the developer's call;
  the hook asks first. `drizzle-kit push` and `drizzle-kit drop` are blocked: they skip the reviewed SQL.
- Read the database only through `db` from `src/libs/DB.ts`; never read `process.env.DATABASE_URL` directly.
