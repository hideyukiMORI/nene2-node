# Database

By the end of this page the bookshelf API will store books in SQLite, and you will know what to change to run the same code on PostgreSQL or MySQL. The use cases and routes from the previous page do not change; only the repository and the wiring do.

This page continues from [Your first resource](first-resource.md).

## What the framework provides

When `NENE2_NODE_DATABASE_URL` is set, `createApp()`:

1. picks the backend from the URL scheme,
2. opens one connection (SQLite) or a connection pool (MySQL, PostgreSQL),
3. adds a `database` check to `/health`,
4. returns the connection as `nene2.database.queryExecutor`, plus a `transactionManager` and a `shutdown()` function.

| URL                                   | Backend    | Driver                                  |
| ------------------------------------- | ---------- | --------------------------------------- |
| `file:./var/app.sqlite` or `:memory:` | SQLite     | `node:sqlite` (built in)                |
| `postgresql://…` or `postgres://…`    | PostgreSQL | `pg` (installed with the framework)     |
| `mysql://…`                           | MySQL      | `mysql2` (installed with the framework) |

You do not install a driver yourself. Your repositories talk to a `DatabaseQueryExecutor`, which has the same five methods on every backend:

| Method                  | Returns                      |
| ----------------------- | ---------------------------- |
| `fetchAll(sql, params)` | all rows                     |
| `fetchOne(sql, params)` | the first row or `undefined` |
| `insert(sql, params)`   | the new row's id             |
| `execute(sql, params)`  | the number of affected rows  |
| `lastInsertId()`        | the id of the last insert    |

Write SQL with `?` placeholders. The PostgreSQL executor rewrites them to `$1, $2, …` for you, and adds `RETURNING id` to inserts so `insert()` can return the id. Always pass values as parameters; never build SQL by joining strings. See [SQL injection defence](../how-to/sql-injection-defence.md).

## A SQL repository

Add `src/book/sql-book-repository.ts`. It implements the same `BookRepository` interface as the in-memory version:

```typescript
import { utcNowIso, type DatabaseQueryExecutor, type SqlRow } from '@hideyukimori/nene2-framework';

import type { Book } from './book.js';
import type { BookRepository } from './book-repository.js';

function rowToBook(row: SqlRow): Book {
  return {
    id: Number(row['id']),
    title: String(row['title']),
    author: String(row['author']),
    createdAt: String(row['created_at']),
  };
}

export class SqlBookRepository implements BookRepository {
  constructor(private readonly db: DatabaseQueryExecutor) {}

  async findAll(limit: number, offset: number): Promise<Book[]> {
    const rows = await this.db.fetchAll(
      'SELECT id, title, author, created_at FROM books ORDER BY id LIMIT ? OFFSET ?',
      [limit, offset],
    );
    return rows.map(rowToBook);
  }

  async findById(id: number): Promise<Book | undefined> {
    const row = await this.db.fetchOne(
      'SELECT id, title, author, created_at FROM books WHERE id = ?',
      [id],
    );
    return row === undefined ? undefined : rowToBook(row);
  }

  async save(title: string, author: string): Promise<Book> {
    const createdAt = utcNowIso();
    const id = await this.db.insert(
      'INSERT INTO books (title, author, created_at) VALUES (?, ?, ?)',
      [title, author, createdAt],
    );
    return { id, title, author, createdAt };
  }

  async delete(id: number): Promise<boolean> {
    return (await this.db.execute('DELETE FROM books WHERE id = ?', [id])) > 0;
  }
}
```

`Number(row['id'])` matters: SQLite can return integers as `bigint`, and PostgreSQL returns some numeric types as strings. Convert at the repository boundary so the rest of the code sees plain numbers.

## Creating the table

The framework does not include a migration runner. Your application owns its schema; [Database migrations](../development/database-migrations.md) explains why and lists tools that fit (Prisma Migrate, Drizzle Kit, dbmate, Flyway, plain SQL files).

For this tutorial, a small script is enough. Put the table definition for each backend in `db/schema.ts`:

```typescript
import type { DatabaseBackend } from '@hideyukimori/nene2-framework';

export const CREATE_BOOKS: Record<DatabaseBackend, string> = {
  sqlite: `CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  mysql: `CREATE TABLE IF NOT EXISTS books (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    author VARCHAR(100) NOT NULL,
    created_at VARCHAR(32) NOT NULL
  ) CHARACTER SET utf8mb4`,
  postgresql: `CREATE TABLE IF NOT EXISTS books (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    author VARCHAR(100) NOT NULL,
    created_at VARCHAR(32) NOT NULL
  )`,
};
```

and a script that runs it, `db/migrate.ts`:

```typescript
import { createDatabaseRuntime, loadAppSettings } from '@hideyukimori/nene2-framework';

import { CREATE_BOOKS } from './schema.js';

const { databaseUrl } = loadAppSettings();
if (databaseUrl === undefined) {
  throw new Error('Set NENE2_NODE_DATABASE_URL before running migrations.');
}

const db = await createDatabaseRuntime(databaseUrl);
await db.executor.execute(CREATE_BOOKS[db.backend]);
console.log(`books table ready (${db.backend})`);
await db.shutdown();
```

`createDatabaseRuntime()` is what `createApp()` uses internally. Call it yourself only in separate processes like this one; inside the server, reuse `nene2.database` instead of opening a second pool.

Add `db` to `"include"` in `tsconfig.json`, and add a script:

```bash
npm pkg set scripts.migrate="tsx --env-file=.env db/migrate.ts"
```

## Wiring the repository

In `src/app.ts`, use the SQL repository when a database is configured and keep the in-memory one otherwise. The in-memory repository stays useful for fast tests.

```typescript
import {
  createApp,
  createProblemDetailsFactory,
  loadAppSettings,
  type AppSettings,
  type Nene2App,
} from '@hideyukimori/nene2-framework';

import type { BookRepository } from './book/book-repository.js';
import { InMemoryBookRepository } from './book/in-memory-book-repository.js';
import { registerBookRoutes } from './book/register-book-routes.js';
import { SqlBookRepository } from './book/sql-book-repository.js';
import { createInvalidJsonHandler } from './http/read-json-object.js';

export async function buildApp(settings: AppSettings = loadAppSettings()): Promise<Nene2App> {
  const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
  const nene2 = await createApp({
    settings,
    includeExamples: false,
    domainHandlers: [createInvalidJsonHandler(problems)],
  });

  const repository: BookRepository =
    nene2.database !== undefined
      ? new SqlBookRepository(nene2.database.queryExecutor)
      : new InMemoryBookRepository();
  registerBookRoutes(nene2.app, { repository });

  return nene2;
}
```

In `src/main.ts`, close the database cleanly on `Ctrl+C` and on `SIGTERM`:

```typescript
import { serve } from '@hono/node-server';
import { registerProcessShutdown } from '@hideyukimori/nene2-framework';

import { buildApp } from './app.js';

const { app, settings, shutdown } = await buildApp();

serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`Listening on http://localhost:${String(info.port)} (${settings.appEnv})`);
});

registerProcessShutdown(shutdown);
```

`shutdown` is `undefined` when no database is configured; `registerProcessShutdown()` then does nothing.

## SQLite

Add the database URL to `.env`:

```bash
NENE2_NODE_APP_ENV=local
NENE2_NODE_SERVICE_NAME=bookshelf
NENE2_NODE_DATABASE_URL=file:./var/app.sqlite
```

SQLite creates the file but not the directory, so create it first, then run the migration:

```bash
mkdir -p var
npm run migrate
```

```text
books table ready (sqlite)
```

Start the server with `npm run dev`. `/health` now includes the database:

```bash
curl http://localhost:3000/health
```

```json
{ "status": "ok", "service": "bookshelf", "checks": { "database": "ok" } }
```

Create a book, stop the server, start it again, and list:

```bash
curl -X POST http://localhost:3000/books \
  -H 'Content-Type: application/json' \
  -d '{"title":"Dune","author":"Frank Herbert"}'
```

```json
{ "id": 1, "title": "Dune", "author": "Frank Herbert", "created_at": "2026-12-22T05:51:39.040Z" }
```

```bash
curl http://localhost:3000/books
```

```json
{
  "items": [
    {
      "id": 1,
      "title": "Dune",
      "author": "Frank Herbert",
      "created_at": "2026-12-22T05:51:39.040Z"
    }
  ],
  "limit": 20,
  "offset": 0
}
```

The book survived the restart. Add `var/` to `.gitignore`.

::: tip Tables you did not create
When a database URL is set, `createApp()` also creates the `notes` and `tags` tables used by the framework's reference routes, even with `includeExamples: false`. They are harmless, but if you want a database that contains only your own schema, keep that in mind. See [Database migrations](../development/database-migrations.md).
:::

### If something is wrong

- `Error: unable to open database file` at startup: the directory in the `file:` URL does not exist.
- `500` with `"detail": "no such table: books"`: the migration has not been run against this database. The detail shows the driver's message only because `NENE2_NODE_APP_ENV` is `local`; in `production` the body says `An unexpected error occurred.`

## PostgreSQL

Create an empty database, then point the URL at it. Only `.env` changes:

```bash
NENE2_NODE_APP_ENV=local
NENE2_NODE_SERVICE_NAME=bookshelf
NENE2_NODE_DATABASE_URL=postgresql://app@127.0.0.1:55432/bookshelf
```

```bash
npm run migrate
```

```text
books table ready (postgresql)
```

Start the server and repeat the same requests; the responses are identical to the SQLite ones:

```bash
curl http://localhost:3000/health
```

```json
{ "status": "ok", "service": "bookshelf", "checks": { "database": "ok" } }
```

```bash
curl -X POST http://localhost:3000/books \
  -H 'Content-Type: application/json' \
  -d '{"title":"Dune","author":"Frank Herbert"}'
```

```json
{ "id": 1, "title": "Dune", "author": "Frank Herbert", "created_at": "2026-12-22T05:52:13.743Z" }
```

Put the user name and password in the URL in the usual way (`postgresql://user:password@host:5432/dbname`). Pool size is controlled by `NENE2_POSTGRES_POOL_MAX`; see [Connection pool](../development/database-connection-pool.md).

## MySQL

For MySQL, use a `mysql://user:password@host:3306/dbname` URL. The `mysql` entry in `db/schema.ts` is used automatically because the script picks the statement by `db.backend`. Pool settings are in [Connection pool](../development/database-connection-pool.md).

## Constraint errors

The framework recognises constraint violations from all three drivers:

| Violation   | Response                                        |
| ----------- | ----------------------------------------------- |
| Unique key  | `409` Problem Details, type `conflict`          |
| Foreign key | `422` Problem Details, type `validation-failed` |

So if you add a `UNIQUE` column later, a duplicate insert becomes a `409` without extra code. See [Database constraint errors](../development/database-constraint-errors.md).

## Going further

- Several writes that must succeed or fail together: [Transactions](../development/transactions.md) (`nene2.database.transactionManager` and `runTransaction()`)
- Rows that belong to a tenant: [Tenant isolation](../how-to/tenant-isolation.md)
- A read replica: [Read replica](../development/database-read-replica.md)
- Before deploying with a real database: [Deploy checklist](../development/deploy-checklist-real-db.md)

## Next

[Authentication](authentication.md): require a Bearer token for creating and deleting books.
