# Middleware and storage adapters

Hono middleware for CORS, request logging, rate limiting and idempotency keys, with their storage
interfaces and the in-memory, file and Redis adapters. Authentication middleware is on the
[Authentication and security](security.md) page.

`createApp()` already registers CORS, request logging and throttling from settings (see
[Application](app.md#createapp)). Use the functions here to add middleware to your own routes, or to
use a storage backend that `createApp()` does not configure. See
[Middleware pipeline](../development/middleware-pipeline.md).

## CORS

### `CorsOptions`

| Option             | Type                | Default                                       |
| ------------------ | ------------------- | --------------------------------------------- |
| `allowedOrigins`   | `readonly string[]` | required. Exact origins; `*` is not accepted. |
| `allowedMethods`   | `readonly string[]` | `GET, POST, PUT, PATCH, DELETE, OPTIONS`      |
| `allowedHeaders`   | `readonly string[]` | `Content-Type, Authorization, X-Request-Id`   |
| `allowCredentials` | `boolean`           | `false`                                       |
| `maxAgeSeconds`    | `number`            | `3600`                                        |

### `corsMiddleware`

```ts
function corsMiddleware(options: CorsOptions): MiddlewareHandler;
```

Throws an `Error` when created with `*` in `allowedOrigins` or a `maxAgeSeconds` of `0` or less.

- With an empty `allowedOrigins`, the middleware does nothing.
- A preflight (`OPTIONS` with `Origin` and `Access-Control-Request-Method`) is answered at once with
  `204` and `Vary: Origin`. The `Access-Control-Allow-*` and `Access-Control-Max-Age` headers are
  added only when the origin is allowed. Later middleware and routes do not run.
- Other requests run normally; afterwards `Vary: Origin` is set, and for an allowed origin the
  `Access-Control-Allow-Origin`, `-Methods`, `-Headers` (and `-Credentials` when enabled) headers are added.

## Request logging

### `RequestLogEntry`

```ts
interface RequestLogEntry {
  readonly event: 'request.completed';
  readonly requestId: string;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly durationMs: number; // rounded to 0.1 ms
}
```

### `RequestLoggingOptions`

| Option         | Type                               | Default                                            |
| -------------- | ---------------------------------- | -------------------------------------------------- |
| `excludePaths` | `readonly string[]`                | `[]`. Exact paths that are not logged.             |
| `log`          | `(entry: RequestLogEntry) => void` | writes `JSON.stringify(entry)` with `console.info` |

### `requestLoggingMiddleware`

```ts
function requestLoggingMiddleware(options?: RequestLoggingOptions): MiddlewareHandler;
```

Logs one entry after each request. `requestId` is read from the Hono context, where `createApp()`'s
request-id middleware puts it; that middleware is not exported, so outside `createApp()` the value is
unset unless you set `requestId` yourself. The entry has no headers, query string or body. See
[Observability](../development/observability.md).

## Rate limiting

See [Throttle storage adapters](../development/throttle-storage-adapters.md).

### `ThrottleOptions`

| Option          | Type                     | Default                                 |
| --------------- | ------------------------ | --------------------------------------- |
| `limit`         | `number`                 | required. Requests allowed per window.  |
| `windowSeconds` | `number`                 | required                                |
| `storage`       | `RateLimitStorage`       | a new `InMemoryRateLimitStorage`        |
| `excludePaths`  | `readonly string[]`      | `[]`. Exact paths that are not counted. |
| `keyExtractor`  | `(c: Context) => string` | [`ipThrottleKey`](#ipthrottlekey)       |

### `throttleMiddleware`

```ts
function throttleMiddleware(
  problems: ProblemDetailsFactory,
  options: ThrottleOptions,
): MiddlewareHandler;
```

Counts each request against the key from `keyExtractor` using a fixed window.

- Over the limit: `429` Problem Details type `too-many-requests`, with `Retry-After` (seconds) and
  `X-RateLimit-Limit`, `X-RateLimit-Remaining: 0`, `X-RateLimit-Reset`.
- Otherwise the request runs and the response gets `X-RateLimit-Limit`, `X-RateLimit-Remaining` and
  `X-RateLimit-Reset` (Unix time in seconds).

`createApp()` registers this middleware with in-memory storage when `NENE2_NODE_THROTTLE_LIMIT` is set.
To use file or Redis storage, leave that variable unset and register the middleware yourself:

```ts
import {
  createApp,
  createThrottleStorageFromEnvAsync,
  jwtSubThrottleKey,
  throttleMiddleware,
} from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp({ bearerIncludePaths: ['/api'] });
app.use(
  '/api/*',
  throttleMiddleware(problems, {
    limit: 100,
    windowSeconds: 60,
    storage: await createThrottleStorageFromEnvAsync(),
    keyExtractor: jwtSubThrottleKey,
  }),
);
```

Middleware added with `app.use()` after `createApp()` runs after the framework middleware, so in this
example the bearer check has already set `authClaims` for `jwtSubThrottleKey`.

### `ipThrottleKey`

```ts
function ipThrottleKey(c: Context): string;
```

Returns `ip:<first X-Forwarded-For entry>`, or `ip:unknown` when the header is missing or empty. It
does not read the socket address. Without a proxy that sets `X-Forwarded-For`, all clients share the
`ip:unknown` bucket; behind a proxy, make sure clients cannot supply the header themselves.

### `jwtSubThrottleKey`

```ts
function jwtSubThrottleKey(c: Context): string;
```

Returns `sub:<sub>` when the context has `authClaims` with a string `sub`; otherwise falls back to
`ipThrottleKey(c)`. The bearer middleware must run before the throttle for `sub` to be available.

### `RateLimitStorage`, `RateLimitHit`

```ts
type RateLimitHit =
  | { readonly count: number; readonly resetAt: number }
  | Promise<{ readonly count: number; readonly resetAt: number }>;

interface RateLimitStorage {
  hit(key: string, windowSeconds: number): RateLimitHit;
}
```

`hit()` records one request and returns the count for the current window and the time at which the window ends, in Unix
seconds. It may return a value or a promise.

### `InMemoryRateLimitStorage`

```ts
class InMemoryRateLimitStorage implements RateLimitStorage {
  constructor();
}
```

Fixed-window counters in a `Map`, local to the process. Entries are not removed; an expired entry is
reset on its next hit.

### `FileRateLimitStorage`

```ts
class FileRateLimitStorage implements RateLimitStorage {
  constructor(directory: string);
}
```

Stores one JSON file per key in `directory` (created when missing), written through a temporary file
and a rename. Meant for several processes on one host. Reads and writes are not locked, so concurrent
requests for the same key can be under-counted.

### `RedisRateLimitStorage`

```ts
class RedisRateLimitStorage implements RateLimitStorage {
  constructor(client: RedisKeyValueClient, keyPrefix?: string); // default 'nene2:rl:'
}
```

Uses `INCR` and sets `EXPIRE` to `windowSeconds` on the first hit of a window. Works across hosts.
`resetAt` is computed as the current time plus `windowSeconds` on every hit, not read from the key's
TTL.

### `ThrottleStorageKind`, `CreateThrottleStorageOptions`

```ts
type ThrottleStorageKind = 'memory' | 'file' | 'redis';

interface CreateThrottleStorageOptions {
  readonly kind?: ThrottleStorageKind; // default 'memory'
  readonly fileDirectory?: string; // default '/tmp/nene2-ratelimit'
}
```

### `createThrottleStorage`

```ts
function createThrottleStorage(options?: CreateThrottleStorageOptions): RateLimitStorage;
```

Returns `InMemoryRateLimitStorage` or `FileRateLimitStorage`. Throws an `Error` for `kind: 'redis'`,
because connecting is async; use `createThrottleStorageFromEnvAsync()` or construct
`RedisRateLimitStorage` yourself.

### `createThrottleStorageFromEnv`

```ts
function createThrottleStorageFromEnv(env?: NodeJS.ProcessEnv): RateLimitStorage;
```

Reads `NENE2_NODE_THROTTLE_STORAGE` from `env` (default `process.env`). `file` gives file storage in
`NENE2_NODE_THROTTLE_STORAGE_DIR` (or the default directory). Any other value, **including `redis`**,
gives in-memory storage.

### `createThrottleStorageFromEnvAsync`

```ts
function createThrottleStorageFromEnvAsync(env?: NodeJS.ProcessEnv): Promise<RateLimitStorage>;
```

Like `createThrottleStorageFromEnv()`, but the value `redis` connects to `NENE2_NODE_REDIS_URL` with
[`createRedisKeyValueClientFromUrl()`](#createrediskeyvalueclientfromurl) and returns
`RedisRateLimitStorage`. Rejects when `NENE2_NODE_REDIS_URL` is missing, when the `redis` package is
not installed, or when the connection fails.

## Idempotency keys

See [Request deduplication](../how-to/request-deduplication.md).

### `IdempotencyOptions`

| Option             | Type                                  | Default                            |
| ------------------ | ------------------------------------- | ---------------------------------- |
| `storage`          | `IdempotencyStorage`                  | a new `InMemoryIdempotencyStorage` |
| `methods`          | `readonly string[]`                   | `['POST', 'PUT', 'PATCH']`         |
| `requireBodyMatch` | `boolean`                             | `true`                             |
| `scope`            | `(c: Context) => string \| undefined` | `defaultIdempotencyScope`          |

### `idempotencyMiddleware`

```ts
function idempotencyMiddleware(
  problems: ProblemDetailsFactory,
  options?: IdempotencyOptions,
): MiddlewareHandler;
```

Applies to requests whose method is in `methods` and that carry a non-empty `Idempotency-Key` header.
Other requests pass through.

- A key longer than 128 characters → `422` Problem Details type `validation-failed`.
- The record is stored under the caller scope, method, path and key (each URI-encoded, joined
  with `:`). The scope comes from the `scope` option; see `defaultIdempotencyScope` below. Two
  callers in different scopes never see each other's responses for the same key. Mount the
  middleware after the auth middleware so the scope can be read.
- First request with a key: the route runs, and its response (status, body, `Content-Type`) is
  stored together with the SHA-256 of the request body, unless the status is `5xx`. A `5xx` is not
  stored, so a retry with the same key runs the route again. The response gets
  `X-Idempotent-Replay: false`.
- Repeat with the same body: the stored response is returned with `X-Idempotent-Replay: true`. Only
  the `Content-Type` and `X-Idempotent-Replay` headers are sent; other headers of the first response are
  not replayed.
- Repeat with a different body and `requireBodyMatch: true` → `409` Problem Details type `conflict`.
- A repeat that arrives while the first request is still running, in the same process, waits for it
  and is then treated like any later repeat: the stored response, `409` if its body differs, or a
  fresh run if the first request ended in a `5xx`.

> 0.3.1 and earlier keyed records by method, path and key only (no caller scope), stored `5xx`
> responses, and replayed the stored response to a waiting repeat without comparing bodies. Changed in
> [#199](https://github.com/hideyukiMORI/nene2-node/issues/199).

```ts
import {
  RedisIdempotencyStorage,
  createApp,
  createRedisKeyValueClientFromUrl,
  idempotencyMiddleware,
} from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp();
const redis = await createRedisKeyValueClientFromUrl('redis://localhost:6379');
app.use(
  '/payments',
  idempotencyMiddleware(problems, { storage: new RedisIdempotencyStorage(redis) }),
);
app.post('/payments', (c) => c.json({ id: crypto.randomUUID() }, 201));
```

### `defaultIdempotencyScope`

```ts
function defaultIdempotencyScope(c: Context): string | undefined;
```

The default `scope`. It reads what the framework's auth middleware sets on the context:

| Context                                          | Scope                                          |
| ------------------------------------------------ | ---------------------------------------------- |
| `authClaims.sub` is a non-empty string (bearer)  | `sub:<sub>`                                    |
| `credentialType` is `'bearer'`, no `sub` claim   | `bearer:<SHA-256 of the Authorization header>` |
| `credentialType` is `'api_key'` (one shared key) | `api_key`                                      |
| any other non-empty `credentialType`             | `credential:<credentialType>`                  |
| nothing set (anonymous)                          | `undefined` — the shared anonymous scope       |

Pass your own `scope` when callers are identified some other way (a session, a tenant header your
middleware has verified). Returning `undefined` or `''` puts the request in the anonymous scope,
which all anonymous callers share.

### `requestBodyHash`

```ts
function requestBodyHash(body: string): string;
```

SHA-256 hex digest of `body` (UTF-8). This is the `bodyHash` stored in `IdempotencyRecord`.

### `IdempotencyRecord`, `IdempotencyStorage`

```ts
interface IdempotencyRecord {
  readonly status: number;
  readonly body: string;
  readonly contentType: string;
  readonly bodyHash: string;
}

interface IdempotencyStorage {
  get(key: string): Promise<IdempotencyRecord | undefined>;
  set(key: string, record: IdempotencyRecord): Promise<void>;
}
```

### `InMemoryIdempotencyStorage`

```ts
class InMemoryIdempotencyStorage implements IdempotencyStorage {
  constructor();
}
```

A `Map` in the process. Records never expire.

### `FileIdempotencyStorage`

```ts
class FileIdempotencyStorage implements IdempotencyStorage {
  constructor(directory: string);
}
```

One JSON file per key in `directory` (created when missing), written through a temporary file and a
rename. Records never expire. An unreadable file counts as missing.

### `RedisIdempotencyStorage`

```ts
class RedisIdempotencyStorage implements IdempotencyStorage {
  constructor(client: RedisKeyValueClient, keyPrefix?: string, ttlSeconds?: number);
  // defaults: keyPrefix 'nene2:idem:', ttlSeconds 86400
}
```

Stores each record as JSON with `SET … EX ttlSeconds`.

## Redis client adapter

The Redis adapters (`RedisRateLimitStorage`, `RedisIdempotencyStorage`,
[`RedisLockStorage`](resilience.md#redislockstorage)) take a small `RedisKeyValueClient` instead of a
specific Redis library.

### `RedisKeyValueClient`

```ts
interface RedisKeyValueClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { EX?: number }): Promise<void>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<void>;
  del(key: string): Promise<void>;
  setIfAbsent(key: string, value: string, options?: { EX?: number }): Promise<boolean>;
}
```

`setIfAbsent()` must be atomic (`SET key value NX [EX seconds]`) and resolve to `true` when the key was
set. The lock storage depends on this.

### `NodeRedisLikeClient`

```ts
interface NodeRedisLikeClient {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    options?: { EX?: number; NX?: boolean },
  ): Promise<string | null | undefined>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<boolean | number>;
  del(key: string): Promise<number>;
}
```

The subset of the `redis` (node-redis) client that `wrapNodeRedisClient()` uses.

### `wrapNodeRedisClient`

```ts
function wrapNodeRedisClient(client: NodeRedisLikeClient): RedisKeyValueClient;
```

Adapts a connected node-redis client. `setIfAbsent()` calls `set` with `NX: true` and treats a `null`
or `undefined` reply as "not set".

```ts
import { createClient } from 'redis';

import {
  RedisRateLimitStorage,
  wrapNodeRedisClient,
  type NodeRedisLikeClient,
} from '@hideyukimori/nene2-framework';

const client = createClient({ url: 'redis://localhost:6379' });
await client.connect();
const storage = new RedisRateLimitStorage(wrapNodeRedisClient(client as NodeRedisLikeClient));

// on shutdown
await client.quit();
```

With the `redis` 4.x type definitions, the client is not assignable to `NodeRedisLikeClient` without
the cast, because its `set` method is overloaded. `createRedisKeyValueClientFromUrl()` uses the same
cast internally.

### `createRedisKeyValueClientFromUrl`

```ts
function createRedisKeyValueClientFromUrl(url: string): Promise<RedisKeyValueClient>;
```

Imports the optional peer dependency `redis`, creates a client for `url`, connects, and returns the
wrapped client. Rejects when `redis` is not installed (`npm install redis`) or the connection fails.
The returned object has no method to close the connection; create and wrap the client yourself if you
need to disconnect on shutdown.
