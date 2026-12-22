# Throttle storage adapters

`throttleMiddleware(problems, options)` accepts a `RateLimitStorage` implementation in `options.storage`. The default is in-memory (single process).

## Throttle from `createApp()` vs your own

Setting `NENE2_NODE_THROTTLE_LIMIT` makes `createApp()` install a throttle on every path (except `NENE2_NODE_THROTTLE_EXCLUDE_PATHS`) with an **in-memory** store, keyed by `ipThrottleKey`. It cannot be given another store or key, and it ignores `NENE2_NODE_THROTTLE_STORAGE`.

To use a shared store or per-user keys, leave `NENE2_NODE_THROTTLE_LIMIT` unset and mount `throttleMiddleware` on the returned `app` **before** registering your routes (middleware added later does not run for earlier routes, and never for `/`, `/health`, or the example routes).

## Per-user keys

```ts
import { createApp, jwtSubThrottleKey, throttleMiddleware } from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp({ bearerIncludePaths: ['/api'] });

app.use(
  '/api/*',
  throttleMiddleware(problems, {
    limit: 60,
    windowSeconds: 60,
    keyExtractor: jwtSubThrottleKey,
  }),
);

app.get('/api/orders', (c) => c.json({ items: [] }));
```

`jwtSubThrottleKey` reads the JWT `sub` from `authClaims`, so the paths must be under `bearerIncludePaths`. Anonymous requests fall back to `ipThrottleKey`, which uses the first `X-Forwarded-For` entry — a value the client controls unless your proxy overwrites it — and `ip:unknown` (one bucket shared by everyone) when the header is absent.

Throttled requests get **429** with `type` `too-many-requests`, `Retry-After`, and `X-RateLimit-Limit` / `X-RateLimit-Remaining` / `X-RateLimit-Reset` headers.

## File-backed (`FileRateLimitStorage`)

For a **single host** (not multiple hosts or regions):

```ts
import { createApp, FileRateLimitStorage, throttleMiddleware } from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp();

const storage = new FileRateLimitStorage('/var/lib/nene2/ratelimit');
app.use('*', throttleMiddleware(problems, { limit: 100, windowSeconds: 60, storage }));
```

Each key is a small JSON file, updated by read-then-write **without a lock**. Concurrent requests from several worker processes can overwrite each other's increments, so counts under load are lower than the real request count — treat the limit as approximate. Old files are not cleaned up. For a strict shared limit, use Redis.

`storage.hit()` may return a `Promise` — `throttleMiddleware` awaits it automatically.

## Redis (`RedisRateLimitStorage`)

Requires the optional peer dependency **`redis`** (`npm install redis`) and a shared Redis URL:

```ts
import {
  createApp,
  createRedisKeyValueClientFromUrl,
  RedisRateLimitStorage,
  throttleMiddleware,
} from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp();

const client = await createRedisKeyValueClientFromUrl(
  process.env['REDIS_URL'] ?? 'redis://127.0.0.1:6379',
);
const storage = new RedisRateLimitStorage(client); // keys prefixed `nene2:rl:`
app.use('*', throttleMiddleware(problems, { limit: 100, windowSeconds: 60, storage }));
```

Or let the environment choose the store:

```ts
import { createThrottleStorageFromEnvAsync } from '@hideyukimori/nene2-framework';

// NENE2_NODE_THROTTLE_STORAGE=redis + NENE2_NODE_REDIS_URL=redis://127.0.0.1:6379
// (or `file` + NENE2_NODE_THROTTLE_STORAGE_DIR, or `memory`)
const storage = await createThrottleStorageFromEnvAsync();
```

Use the async variant. The synchronous `createThrottleStorageFromEnv()` does not support `redis`: with `NENE2_NODE_THROTTLE_STORAGE=redis` it silently returns the in-memory store. (`createThrottleStorage({ kind: 'redis' })` throws.)

The Redis store counts with `INCR` and sets the key's expiry on the first hit of a window. The reported reset time is "now + window" rather than the key's real expiry, so `Retry-After` can overstate the wait.

## Idempotency (`RedisIdempotencyStorage`)

The same client can store idempotency records shared across processes:

```ts
import { idempotencyMiddleware, RedisIdempotencyStorage } from '@hideyukimori/nene2-framework';

app.use(
  '/orders',
  idempotencyMiddleware(problems, { storage: new RedisIdempotencyStorage(client) }),
);
```

Records are kept for 24 hours by default (third constructor argument, in seconds). See [request-deduplication.md](../how-to/request-deduplication.md).
