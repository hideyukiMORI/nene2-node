# Database constraint errors → HTTP

When a repository or route handler lets a **driver error** bubble up to `createApp()`'s `onError`, the framework maps known constraint violations to Problem Details:

| Constraint  | HTTP | Problem `type` suffix | Typical drivers                                                        |
| ----------- | ---- | --------------------- | ---------------------------------------------------------------------- |
| UNIQUE      | 409  | `conflict`            | MySQL `1062`, Postgres `23505`, SQLite `UNIQUE constraint failed`      |
| FOREIGN KEY | 422  | `validation-failed`   | MySQL `1452`, Postgres `23503`, SQLite `FOREIGN KEY constraint failed` |

The response `detail` is a fixed, generic sentence (`A resource with the same unique key already exists.` / `The request references a related resource that does not exist.`); the driver message is not sent to the client. Other constraint kinds (CHECK, NOT NULL) are not classified and end up as **500**.

## Detection

Use `classifyDatabaseError(error)` when building custom error handlers, or inside a route handler to decide how to respond. It returns `'unique'`, `'foreign_key'`, or `undefined` — there are no other values:

```typescript
import { classifyDatabaseError } from '@hideyukimori/nene2-framework';

try {
  await executor.insert('INSERT INTO users (email) VALUES (?)', [email]);
} catch (error) {
  if (classifyDatabaseError(error) === 'unique') {
    // e.g. treat as "already registered"
  } else {
    throw error;
  }
}
```

Global mapping runs in `resolveHttpError()` **before** domain handlers, so a constraint error returns 409/422 even if you registered a handler for an error class that wraps it.

Errors wrapped one level with `cause` (e.g. `new Error('query failed', { cause: driverErr })`) are supported. This includes `runTransaction()`, which keeps the driver error as `cause`: a unique violation inside it still returns **409**, not `transaction-aborted`.

## SQLite

`node:sqlite` enables foreign-key enforcement by default (`PRAGMA foreign_keys` is `1` on a new connection), so invalid references fail with `FOREIGN KEY constraint failed` and map to **422**. Only if your code turns it off with `PRAGMA foreign_keys = OFF` do invalid inserts succeed silently.

## Idempotency

`idempotencyMiddleware(problems, options)` stores responses in `InMemoryIdempotencyStorage` by default (single process, lost on restart). Production apps with more than one process should pass `storage: new RedisIdempotencyStorage(client)` or a `FileIdempotencyStorage`. Records are scoped to the caller (JWT `sub` by default) and `5xx` responses are not stored. Reusing a key with a different body returns **409** (`requireBodyMatch`, default `true`). See [request-deduplication.md](../how-to/request-deduplication.md).
