# Database

The query executor and transaction manager interfaces, their SQLite, MySQL and PostgreSQL
implementations, the runtime factory that `createApp()` uses, and helpers for SQL and timestamps.

See [Transactions](../development/transactions.md),
[Connection pools](../development/database-connection-pool.md) and
[Read replicas](../development/database-read-replica.md).

## Interfaces

### `SqlParameter`, `SqlRow`

```ts
type SqlParameter = string | number | bigint | null;
type SqlRow = Readonly<Record<string, unknown>>;
```

### `DatabaseQueryExecutor`

```ts
interface DatabaseQueryExecutor {
  execute(sql: string, parameters?: readonly SqlParameter[]): Promise<number>;
  insert(sql: string, parameters?: readonly SqlParameter[]): Promise<number>;
  lastInsertId(): Promise<number>;
  fetchOne(sql: string, parameters?: readonly SqlParameter[]): Promise<SqlRow | undefined>;
  fetchAll(sql: string, parameters?: readonly SqlParameter[]): Promise<readonly SqlRow[]>;
}
```

| Method         | Returns                                            |
| -------------- | -------------------------------------------------- |
| `execute`      | number of rows changed                             |
| `insert`       | id of the inserted row                             |
| `lastInsertId` | id from the last `insert` (see each backend below) |
| `fetchOne`     | first row, or `undefined` when there is none       |
| `fetchAll`     | all rows                                           |

Write `?` placeholders for every backend; the PostgreSQL executor converts them. Row values are
returned as the driver gives them; there is no type conversion.

### `DatabaseTransactionManager`

```ts
interface DatabaseTransactionManager {
  transactional<T>(callback: (executor: DatabaseQueryExecutor) => Promise<T>): Promise<T>;
}
```

Starts a transaction, calls `callback` with an executor bound to it, commits when the callback
resolves, and rolls back and rethrows when it rejects. Run all statements of the transaction through
the executor passed to the callback.

## `runTransaction`

```ts
function runTransaction<T>(
  manager: DatabaseTransactionManager,
  callback: (executor: DatabaseQueryExecutor) => Promise<T>,
): Promise<T>;
```

Calls `manager.transactional(callback)` and changes how failures are reported:

- A [`DomainError`](errors.md#domainerror) (including a `TransactionAbortedError` you throw),
  a [`ValidationException`](validation.md#validationexception) or a
  [`JsonBodyParseException`](http.md#jsonbodyparseexception) is rethrown unchanged, so it keeps its
  own status and message.
- Any other error (a driver error, a bug) is wrapped in
  [`TransactionAbortedError`](errors.md#transactionabortederror) with the fixed `reason`
  `The transaction was rolled back.` and the original error as `cause`. The original message is not
  sent to the client.

In an app built with `createApp()`, a wrapped unique or foreign-key violation still becomes `409` or
`422` through [`classifyDatabaseError()`](errors.md#classifydatabaseerror), which looks at `cause`.
Other wrapped errors become `422 transaction-aborted` with `detail` and `reason` set to
`The transaction was rolled back.`. When `NENE2_NODE_APP_DEBUG` is on, the `cause` is printed to
stderr; log it yourself if you need it in production.

```ts
import {
  SqliteTransactionManager,
  TransactionAbortedError,
  openSqliteDatabase,
  runTransaction,
} from '@hideyukimori/nene2-framework';

const db = openSqliteDatabase(':memory:');
db.exec('CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER NOT NULL)');
db.exec('INSERT INTO accounts (id, balance) VALUES (1, 100), (2, 0)');

await runTransaction(new SqliteTransactionManager(db), async (tx) => {
  await tx.execute('UPDATE accounts SET balance = balance - ? WHERE id = ?', [30, 1]);
  const from = await tx.fetchOne('SELECT balance FROM accounts WHERE id = ?', [1]);
  if (Number(from?.['balance']) < 0) {
    throw new TransactionAbortedError('Insufficient balance.');
  }
  await tx.execute('UPDATE accounts SET balance = balance + ? WHERE id = ?', [30, 2]);
});
```

## Runtime

### `DatabaseBackend`

```ts
type DatabaseBackend = 'sqlite' | 'mysql' | 'postgresql';
```

### `parseDatabaseUrl`

```ts
function parseDatabaseUrl(databaseUrl: string): {
  readonly backend: DatabaseBackend;
  readonly url: string;
};
```

Chooses the backend from the URL prefix (case-insensitive): `mysql://` → `mysql`, `postgresql://` or
`postgres://` → `postgresql`, anything else → `sqlite`. `url` is the input unchanged. It does not
validate the URL.

### `DatabaseRuntime`

```ts
interface DatabaseRuntime {
  readonly executor: DatabaseQueryExecutor;
  readonly readExecutor?: DatabaseQueryExecutor;
  readonly backend: DatabaseBackend;
  readonly transactionManager?: DatabaseTransactionManager;
  readonly shutdown: () => Promise<void>;
}
```

### `createDatabaseRuntime`

```ts
function createDatabaseRuntime(
  databaseUrl: string,
  readDatabaseUrl?: string,
): Promise<DatabaseRuntime>;
```

Opens the database for `databaseUrl`, creates the executor and transaction manager, and returns a
`shutdown` that closes the connections. `createApp()` calls it when `NENE2_NODE_DATABASE_URL` is set;
call it yourself only when you do not use `createApp()`, so that you do not open two pools.

| Backend      | Connection                                    | Pool size                                                                                                 |
| ------------ | --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `sqlite`     | [`openSqliteDatabase()`](#opensqlitedatabase) | one connection                                                                                            |
| `mysql`      | [`createMysqlPool()`](#createmysqlpool)       | `NENE2_MYSQL_POOL_MAX` (default 10), also for the read pool                                               |
| `postgresql` | `pg` `Pool` with `connectionString`           | `NENE2_POSTGRES_POOL_MAX` (default 10); read pool `NENE2_POSTGRES_READ_POOL_MAX` (default: the main size) |

`readDatabaseUrl`:

- MySQL and PostgreSQL open a second pool and return it as `readExecutor`. The read URL must use the
  same backend; otherwise, the function throws an `Error`.
- SQLite ignores the read URL's value and returns the main executor as `readExecutor`.

It also creates the reference tables `notes` and `tags` with `CREATE TABLE IF NOT EXISTS`. Connection
or table-creation errors reject the promise.

## `createDatabaseHealthCheck`

```ts
function createDatabaseHealthCheck(executor: DatabaseQueryExecutor): AsyncHealthCheck;
```

A health check named `database` that runs `SELECT 1 AS ok`. It reports `'ok'` when a row comes back
and `'error'` on any failure. There is no timeout. `createApp()` adds it automatically when a
database URL is set.

## SQLite

SQLite support uses Node's built-in `node:sqlite` module (`DatabaseSync`).

### `openSqliteDatabase`

```ts
function openSqliteDatabase(databaseUrl: string): DatabaseSync;
```

`':memory:'` opens an in-memory database; a value starting with `file:` opens the path after the
prefix; any other value is used as a file path. Throws an `Error` when the URL is a MySQL or
PostgreSQL URL.

### `SqliteQueryExecutor`

```ts
class SqliteQueryExecutor implements DatabaseQueryExecutor {
  constructor(database: DatabaseSync);
}
```

Runs statements synchronously with prepared statements and returns resolved promises. `insert()` and
`lastInsertId()` return `last_insert_rowid()`.

### `SqliteTransactionManager`

```ts
class SqliteTransactionManager implements DatabaseTransactionManager {
  constructor(database: DatabaseSync);
}
```

Uses `BEGIN`, `COMMIT` and `ROLLBACK` on the given connection. There is only one connection, so
statements that other code runs on the same `DatabaseSync` while the callback is waiting on a promise
become part of the open transaction.

## MySQL

Uses the `mysql2` package.

### `createMysqlPool`

```ts
function createMysqlPool(databaseUrl: string): Pool; // mysql2/promise Pool
```

Builds a pool from a `mysql://user:password@host:port/database` URL. The port defaults to `3306`; the
user name and password are URL-decoded. Only these parts are used; query parameters in the URL are
ignored. The pool waits for a free connection when all are busy, and its size is
`NENE2_MYSQL_POOL_MAX` (default 10).

### `MysqlQueryExecutor`

```ts
class MysqlQueryExecutor implements DatabaseQueryExecutor {
  constructor(runner: Pool | PoolConnection, ownsPool: boolean, pool?: Pool);
  static fromPool(pool: Pool): MysqlQueryExecutor;
  static fromConnection(connection: PoolConnection): MysqlQueryExecutor;
  close(): Promise<void>;
}
```

- `fromPool()` creates an executor that owns the pool: `close()` ends the pool.
- `fromConnection()` creates an executor for one connection; `close()` does nothing.
- Statements run with `query()`, not prepared `execute()`; values are escaped by the driver.
- `insert()` returns `insertId`; `lastInsertId()` returns the value from the last `insert()` on this
  executor (`0` before any insert).

### `MysqlTransactionManager`

```ts
class MysqlTransactionManager implements DatabaseTransactionManager {
  constructor(pool: Pool);
}
```

Takes a connection from the pool for each transaction and releases it afterwards.

## PostgreSQL

Uses the `pg` package.

### `PostgresQueryExecutor`

```ts
class PostgresQueryExecutor implements DatabaseQueryExecutor {
  constructor(runner: { query: Pool['query'] }, ownsPool: boolean, pool?: Pool);
  static fromPool(pool: Pool): PostgresQueryExecutor;
  static fromClient(client: PoolClient): PostgresQueryExecutor;
  close(): Promise<void>;
}
```

- `?` placeholders are converted with [`translateQuestionPlaceholders()`](#translatequestionplaceholders).
- `execute()` returns `rowCount` (`0` when the driver gives none).
- `insert()` appends ` RETURNING id` unless the SQL already contains `RETURNING`, so the table needs an
  `id` column, or your SQL must have its own `RETURNING` clause that returns a column named `id`.
- `lastInsertId()` returns the id from the last `insert()`, or runs `SELECT lastval()` when there was
  none.
- `close()` ends the pool only for executors created with `fromPool()`.

```ts
import pg from 'pg';

import { PostgresQueryExecutor, PostgresTransactionManager } from '@hideyukimori/nene2-framework';

const pool = new pg.Pool({ connectionString: 'postgres://app:secret@localhost:5432/app' });
const db = PostgresQueryExecutor.fromPool(pool);
const tx = new PostgresTransactionManager(pool);

const id = await db.insert('INSERT INTO tags (name, owner_id, created_at) VALUES (?, ?, ?)', [
  'urgent',
  'user-1',
  new Date().toISOString(),
]);
```

### `PostgresTransactionManager`

```ts
class PostgresTransactionManager implements DatabaseTransactionManager {
  constructor(pool: Pool);
}
```

Takes a client from the pool for each transaction (`BEGIN` / `COMMIT` / `ROLLBACK`) and releases it
afterwards.

## SQL helpers

### `translateQuestionPlaceholders`

```ts
function translateQuestionPlaceholders(
  sql: string,
  parameters: readonly SqlParameter[],
): { readonly sql: string; readonly parameters: readonly SqlParameter[] };
```

Replaces each `?` with `$1`, `$2`, … in order. Every `?` character is replaced, including one inside a
string literal or a PostgreSQL operator such as `?|`. Throws an `Error` when the number of `?` differs
from `parameters.length`.

### `escapeLikePattern`

```ts
function escapeLikePattern(value: string, escapeChar?: string): string; // escapeChar default '\'
```

Puts `escapeChar` before every `%`, `_` and `escapeChar` in `value`, so a user search term matches
literally inside a `LIKE` pattern. Use the same character in the SQL `ESCAPE` clause.

```ts
import { escapeLikePattern, type DatabaseQueryExecutor } from '@hideyukimori/nene2-framework';

async function searchProducts(db: DatabaseQueryExecutor, input: string) {
  return db.fetchAll("SELECT * FROM products WHERE name LIKE '%' || ? || '%' ESCAPE '\\'", [
    escapeLikePattern(input),
  ]);
}
```

The `||` concatenation works in SQLite and PostgreSQL; on MySQL use `CONCAT('%', ?, '%')` and an escape character other than the backslash. See
[SQL injection defence](../how-to/sql-injection-defence.md).

## Timestamps

Helpers for storing and returning times as ISO 8601 UTC strings. See
[Timestamps](../development/timestamps.md).

### `utcNowIso`

```ts
function utcNowIso(): string;
```

The current time as `new Date().toISOString()` (for example `2026-05-21T12:00:00.000Z`).

### `formatUtcIsoTimestamp`

```ts
function formatUtcIsoTimestamp(date: Date): string;
```

Returns `date.toISOString()`. An invalid `Date` makes `toISOString()` throw a `RangeError`.

### `parseUtcIsoTimestamp`

```ts
function parseUtcIsoTimestamp(value: string): Date;
```

Parses an ISO 8601 string that ends with `Z` or a `±HH:MM` offset. Surrounding whitespace is ignored.
Throws an `Error` when the value is empty, has no `Z` or offset, or cannot be parsed.

```ts
import { formatUtcIsoTimestamp, parseUtcIsoTimestamp } from '@hideyukimori/nene2-framework';

const date = parseUtcIsoTimestamp('2026-05-21T21:00:00+09:00');
formatUtcIsoTimestamp(date); // '2026-05-21T12:00:00.000Z'
```
