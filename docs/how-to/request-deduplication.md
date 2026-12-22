---
category: api-design
---

# Request Deduplication

Prevent duplicate processing from network retries or double-clicks using an `Idempotency-Key` header. The server caches responses per key and replays them on retries.

## Framework middleware

The nene2-framework includes `idempotencyMiddleware` — the recommended approach:

```ts
import {
  idempotencyMiddleware,
  FileIdempotencyStorage,
  RedisIdempotencyStorage,
  createRedisKeyValueClientFromUrl,
} from '@hideyukimori/nene2-framework';

// File-backed (single-process)
const storage = new FileIdempotencyStorage('./data/idempotency');

// Redis-backed (distributed; records expire after 24 h by default)
// const redis = await createRedisKeyValueClientFromUrl(process.env['REDIS_URL']!);
// const storage = new RedisIdempotencyStorage(redis);

// `app` and `problems` come from `createApp()`.
app.use('/payments', idempotencyMiddleware(problems, { storage }));
app.use('/orders', idempotencyMiddleware(problems, { storage }));
```

The middleware (for `POST`, `PUT` and `PATCH` by default; change with `methods`):

1. Passes the request through unchanged when there is no `Idempotency-Key` header. If your endpoint requires the header, check for it yourself.
2. Rejects a key longer than 128 characters with `422`.
3. On the first request with a key: processes it normally and stores the response (status, body, content type) under method + path + key. The response gets `X-Idempotent-Replay: false`.
4. On a repeat request with the same key: replays the stored response with `X-Idempotent-Replay: true`.
5. If the repeat request has a different body, answers `409 Conflict` (turn off with `requireBodyMatch: false`).

Every response is stored, including `4xx` and `5xx` responses, so a retry after a failure replays the failure instead of running the handler again; the client needs a new key to retry. A request that arrives while the first one with the same key is still running waits for it and then gets the replay; that waiting works within one process only. `FileIdempotencyStorage` never expires records, so clean up its directory yourself.

## Manual implementation (custom schema)

If you need the idempotency keys in your own DB table (for auditing or cross-service queries):

```sql
CREATE TABLE idempotency_keys (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key TEXT    NOT NULL UNIQUE,
  method          TEXT    NOT NULL,
  path            TEXT    NOT NULL,
  status_code     INTEGER NOT NULL,
  response_body   TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  expires_at      TEXT    NOT NULL
);
```

Reserve the key with an INSERT **before** doing the work. A SELECT-then-process flow lets two concurrent requests with the same key both miss the cache and both process the payment; the UNIQUE constraint on the reservation makes only one of them proceed.

```ts
import type { ContentfulStatusCode } from 'hono/utils/http-status';

import {
  ValidationException,
  classifyDatabaseError,
  parseJsonObjectBody,
  problemDetailsFromContext,
  utcNowIso,
} from '@hideyukimori/nene2-framework';

app.post('/payments', async (c) => {
  const key = c.req.header('Idempotency-Key')?.trim();
  if (!key) {
    throw ValidationException.single(
      'Idempotency-Key',
      'Idempotency-Key header is required',
      'required',
    );
  }

  // Expired keys can be reused
  await executor.execute(
    'DELETE FROM idempotency_keys WHERE idempotency_key = ? AND expires_at <= ?',
    [key, utcNowIso()],
  );

  // Reserve the key (status_code 0 = in progress)
  const now = utcNowIso();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(); // TTL: 24 hours
  try {
    await executor.insert(
      'INSERT INTO idempotency_keys (idempotency_key, method, path, status_code, response_body, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [key, 'POST', '/payments', 0, '', now, expiresAt],
    );
  } catch (err) {
    if (classifyDatabaseError(err) !== 'unique') throw err;
    const cached = await executor.fetchOne(
      'SELECT * FROM idempotency_keys WHERE idempotency_key = ?',
      [key],
    );
    if (!cached || Number(cached['status_code']) === 0) {
      return problemDetailsFromContext(
        problems,
        c,
        'conflict',
        'Conflict',
        409,
        'A request with this Idempotency-Key is still in progress.',
      );
    }
    const body = JSON.parse(String(cached['response_body'])) as Record<string, unknown>;
    return c.json(
      { ...body, replayed: true },
      Number(cached['status_code']) as ContentfulStatusCode,
    );
  }

  // Process the payment
  let result: Record<string, unknown>;
  try {
    result = await processPayment(await parseJsonObjectBody(c.req.raw));
  } catch (err) {
    // Release the key so the client can retry
    await executor.execute('DELETE FROM idempotency_keys WHERE idempotency_key = ?', [key]);
    throw err;
  }
  const statusCode = 201;

  // Store the response
  await executor.execute(
    'UPDATE idempotency_keys SET status_code = ?, response_body = ? WHERE idempotency_key = ?',
    [statusCode, JSON.stringify(result), key],
  );

  return c.json(result, statusCode);
});
```

## Key recommendations

| Practice               | Reason                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| Use UUID v4 for keys   | Prevents guessable keys that could be used to probe other users' operations                         |
| TTL 24 hours           | Balance retry window vs storage cost                                                                |
| Key is per-user scoped | Store `(user_id, idempotency_key)` if keys could collide across users                               |
| Body hash check        | Verify the request body matches the original before replaying (the middleware does this by default) |

## Framework features used

| Feature                | Import                                        |
| ---------------------- | --------------------------------------------- |
| Idempotency middleware | `idempotencyMiddleware`, `IdempotencyOptions` |
| File storage           | `FileIdempotencyStorage`                      |
| Redis storage          | `RedisIdempotencyStorage`                     |
| In-memory storage      | `InMemoryIdempotencyStorage` (the default)    |
| Body hash              | `requestBodyHash`                             |
| UNIQUE violation       | `classifyDatabaseError`                       |
| Problem Details        | `problemDetailsFromContext`                   |
| UTC timestamps         | `utcNowIso`                                   |
