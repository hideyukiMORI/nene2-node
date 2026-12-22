# Database migrations — app-owned vs framework

Guidance for production applications using `@hideyukimori/nene2-framework`. The framework ships database **ports and adapters** (executors, transaction managers), not a migration runner.

## Summary

| Layer                    | Who owns schema evolution                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **Your business tables** | **Your application** (Prisma, Drizzle, Flyway, dbmate, hand-written SQL, etc.)                                     |
| **Example notes/tags**   | **Framework** — idempotent `CREATE TABLE IF NOT EXISTS` (internal bootstrap) when `NENE2_NODE_DATABASE_URL` is set |

Do **not** treat `createApp()` schema bootstrap as a replacement for production migrations.

## What the framework does today

When `NENE2_NODE_DATABASE_URL` is set, `createDatabaseRuntime()`:

1. Opens SQLite, MySQL, or PostgreSQL (see [database-connection-pool.md](database-connection-pool.md))
2. Runs example DDL for `notes` and `tags` (`CREATE TABLE IF NOT EXISTS`, backend-specific)
3. Wires the example repositories for `/examples/notes` and `/examples/tags`

Properties:

- **Idempotent bootstrap** — safe on empty databases; not a versioned migration history
- **Example scope only** — covers the example domains in the OpenAPI document, not your product schema
- **No rollback** — no `schema_migrations` table, no down migrations
- **Always runs** — the example DDL runs whenever a database URL is given to `createApp()` / `createDatabaseRuntime()`, even with `includeExamples: false`. The `notes` and `tags` tables are therefore created in that database.

## What applications must do

### 1. Version schema outside the framework

Choose a tool that fits your team:

| Tool                        | Typical use                              |
| --------------------------- | ---------------------------------------- |
| **Prisma Migrate**          | TS-first teams, generated client         |
| **Drizzle Kit**             | Lightweight SQL migrations + TS schema   |
| **Flyway / Liquibase**      | JVM-style versioned SQL, ops-friendly    |
| **dbmate / golang-migrate** | Plain SQL files in repo                  |
| **Hand-written SQL**        | Small services; document order in README |

Run migrations in a **CI deploy** step, a **release job**, or an **init container** — not inside `createApp()`.

### 2. Wire your repositories to an executor

Your repositories take a `DatabaseQueryExecutor`. Either share the one `createApp()` opened:

```typescript
import { createApp } from '@hideyukimori/nene2-framework';

const nene2 = await createApp();
const executor = nene2.database?.queryExecutor; // set when NENE2_NODE_DATABASE_URL is set
```

or, if you do not want the example `notes`/`tags` tables in your database, leave `NENE2_NODE_DATABASE_URL` unset and build the executor yourself from the exported adapters:

```typescript
import {
  createApp,
  createMysqlPool,
  MysqlQueryExecutor,
  MysqlTransactionManager,
  registerProcessShutdown,
} from '@hideyukimori/nene2-framework';

const pool = createMysqlPool(
  process.env['DATABASE_URL'] ?? 'mysql://app:secret@127.0.0.1:3306/app',
);
const executor = MysqlQueryExecutor.fromPool(pool);
const transactionManager = new MysqlTransactionManager(pool);

const { app } = await createApp();
registerProcessShutdown(() => executor.close());
```

PostgreSQL works the same way with `pg`'s `Pool`, `PostgresQueryExecutor.fromPool(pool)` and `new PostgresTransactionManager(pool)`. In this setup `createApp()` does not register the `database` health check; pass your own in `healthChecks` if you need one.

### 3. Separate databases (recommended)

| Database        | Purpose                                                     |
| --------------- | ----------------------------------------------------------- |
| **App DB**      | Business schema + your migrator                             |
| **Dev/demo DB** | Optional SQLite file or Compose stack with examples enabled |

Using one MySQL database for both app tables and `/examples/*` is possible for local demos but couples example DDL to your migration timeline — avoid this in production.

## Backend-specific notes

### SQLite (`file:…` or `:memory:`)

- **Dev:** delete the file and restart, or run your migrator against the file path
- **Framework examples:** the built-in bootstrap is sufficient for notes/tags demos

### MySQL / PostgreSQL

- **Framework:** the example `CREATE TABLE IF NOT EXISTS` runs once at each process start, when the pool connects
- **Production:** run your migrator before serving traffic; the framework bootstrap must not be the only schema-change mechanism
- **Tests:** run your migrator against a disposable database (a container or a CI service database)

## Anti-patterns

| Do not                                               | Why                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------- |
| Rely on `CREATE IF NOT EXISTS` for app tables        | No version tracking; destructive changes are invisible                          |
| Add product DDL to the example bootstrap             | Belongs in your repo, not the published package                                 |
| Skip migrations on MySQL/Postgres deploy             | Pool connects but columns may not match entity code                             |
| Assume nene2-node copies PHP NENE2 migration tooling | PHP runtime development stays in [NENE2](https://github.com/hideyukiMORI/NENE2) |

## References

- [transactions.md](transactions.md) — `transactional()` and `runTransaction()`
- [composition-root.md](composition-root.md) — `createApp()` options
- [consumer-quickstart.md](../how-to/consumer-quickstart.md) — installation steps
- [migration-from-php-nene2.md](../migration-from-php-nene2.md) — PHP mapping
