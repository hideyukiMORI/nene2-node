---
category: api-design
---

# Request Deduplication

Use an `Idempotency-Key` header to prevent duplicate processing caused by network retries or double-clicks. The server caches responses per key and replays them on retries.

## Framework middleware

The framework includes `idempotencyMiddleware` — the recommended approach:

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

// `app` and `problems` come from `createApp({ bearerIncludePaths: ['/payments', '/orders'] })`,
// so the bearer middleware runs first and the cache is scoped to the caller's JWT `sub`.
app.use('/payments', idempotencyMiddleware(problems, { storage }));
app.use('/orders', idempotencyMiddleware(problems, { storage }));
```

The middleware (for `POST`, `PUT` and `PATCH` by default; change with `methods`):

1. Passes the request through unchanged when there is no `Idempotency-Key` header. If your endpoint requires the header, check for it yourself.
2. Rejects a key longer than 128 characters with `422`.
3. On the first request with a key: processes it normally and stores the response (status, body, content type) under caller scope + method + path + key. The response gets `X-Idempotent-Replay: false`.
4. On a repeat request with the same key: replays the stored response with `X-Idempotent-Replay: true`.
5. On a repeat request with the same key but a different body: responds with `409 Conflict` (turn this check off with `requireBodyMatch: false`).

**Caller scope.** Stored responses are scoped to the caller, so two users who happen to send the same key and body each get their own response. By default (`defaultIdempotencyScope`) the scope is the JWT `sub` that the bearer middleware sets; a bearer token without `sub` is scoped by the token itself, the built-in API key by `api_key`, and requests with no credential share one anonymous scope. The default reads the context, so mount the middleware only on paths where the auth middleware has already run (paths under `bearerIncludePaths`). If you identify callers another way, pass `scope: (c) => …`.

**Which responses are stored.** `2xx`–`4xx` responses are stored, so a retry after a `4xx` replays it; the client needs a new key to try again with a different body. `5xx` responses are not stored, so the client can retry the same key after a server error.

**Concurrent repeats.** A request that arrives while the first one with the same key is still running waits for it, then is handled like a later repeat: replay, `409` if its body differs, or a fresh run if the first one ended in a `5xx`. This waiting works only within a single process.

In 0.3.1 and earlier ([#199](https://github.com/hideyukiMORI/nene2-node/issues/199)) the middleware had no caller scope, stored `5xx` responses, and replayed the stored response to a waiting repeat without comparing bodies. On those versions, put something user-specific in the key.

`FileIdempotencyStorage` never expires records, so clean up its directory yourself.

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

Reserve the key with an INSERT **before** doing the work. A SELECT-then-process flow lets two concurrent requests with the same key both miss the cache and both process the payment; the UNIQUE constraint on the reservation lets only one of them proceed.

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

| Practice             | Reason                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| Use UUID v4 for keys | Prevents guessable keys that could be used to probe other users' operations                             |
| TTL 24 hours         | Balances the retry window against storage cost                                                          |
| Scope keys per user  | Store `(user_id, idempotency_key)` if keys could collide across users (the middleware scopes by caller) |
| Body hash check      | Verify the request body matches the original before replaying (the middleware does this by default)     |

## Framework features used

| Feature                | Import                                        |
| ---------------------- | --------------------------------------------- |
| Idempotency middleware | `idempotencyMiddleware`, `IdempotencyOptions` |
| Default caller scope   | `defaultIdempotencyScope`                     |
| File storage           | `FileIdempotencyStorage`                      |
| Redis storage          | `RedisIdempotencyStorage`                     |
| In-memory storage      | `InMemoryIdempotencyStorage` (the default)    |
| Body hash              | `requestBodyHash`                             |
| UNIQUE violation       | `classifyDatabaseError`                       |
| Problem Details        | `problemDetailsFromContext`                   |
| UTC timestamps         | `utcNowIso`                                   |
