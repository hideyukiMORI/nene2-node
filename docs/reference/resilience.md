# Resilience and concurrency

A circuit breaker for calls to unreliable dependencies, and a leased lock with owner checks and
expiry; the lock comes with in-memory and Redis storage.

## Circuit breaker

See [Circuit breaker](../how-to/circuit-breaker.md).

### `CircuitState`

```ts
type CircuitState = 'closed' | 'open' | 'half-open';
```

### `CircuitBreakerOptions`

| Option             | Type           | Default                                                                |
| ------------------ | -------------- | ---------------------------------------------------------------------- |
| `failureThreshold` | `number`       | `5`. Consecutive failures that open the circuit.                       |
| `resetTimeoutMs`   | `number`       | `30000`. Time the circuit stays open before one trial call is allowed. |
| `now`              | `() => number` | `Date.now`                                                             |

### `CircuitBreaker`

```ts
interface CircuitBreaker {
  readonly state: CircuitState;
  isCallAllowed(): boolean;
  execute<T>(fn: () => T | Promise<T>): Promise<T>;
  recordSuccess(): void;
  recordFailure(): void;
  reset(): void;
}
```

| Member            | Behaviour                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `state`           | Current state. Reading it moves `open` to `half-open` once `resetTimeoutMs` has passed.   |
| `isCallAllowed()` | `true` when closed, or half-open with no trial call running. Applies the same transition. |
| `execute(fn)`     | Runs `fn` when allowed and records the result; otherwise throws `CircuitOpenError`.       |
| `recordSuccess()` | Closes the circuit and clears the failure count.                                          |
| `recordFailure()` | Counts a failure; opens the circuit at the threshold, or at once when half-open.          |
| `reset()`         | Same as `recordSuccess()`.                                                                |

### `createCircuitBreaker`

```ts
function createCircuitBreaker(options?: CircuitBreakerOptions): CircuitBreaker;
```

Creates an in-process breaker. State is kept in memory per instance and is not shared between
processes.

- `execute()` counts every rejection or thrown error from `fn` as a failure and rethrows it; any
  success closes the circuit.
- In `half-open`, one call at a time may run. Its success closes the circuit; its failure opens it
  again for another `resetTimeoutMs`.

### `CircuitOpenError`

```ts
class CircuitOpenError extends Error {
  readonly openUntil: number; // epoch milliseconds
  constructor(openUntil: number);
}
```

Thrown by `execute()` when the call is not allowed. Message `Circuit is open`. `openUntil` is the time when a
trial call becomes allowed; if the call is rejected because a trial call is already running, this time
may be in the past.

`CircuitOpenError` is not a `DomainError` and has no default handler, so inside `createApp()` it
becomes a `500` unless you map it:

```ts
import {
  CircuitOpenError,
  createApp,
  createCircuitBreaker,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
const { app } = await createApp({
  settings,
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: CircuitOpenError,
      problemType: 'service-unavailable',
      title: 'Service Unavailable',
      status: 503,
      extensionsFromError: (error) => ({ openUntil: (error as CircuitOpenError).openUntil }),
    }),
  ],
});

const breaker = createCircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 10_000 });
app.get('/rates', async (c) => {
  const res = await breaker.execute(() => fetch('https://rates.example.com/latest'));
  return c.json(await res.json());
});
```

`fetch` resolves for HTTP error statuses, so a `500` from the dependency counts as a success here.
Throw inside `fn` for statuses that should count as failures.

## Distributed lock

A named lock held by one owner at a time, with a lease that expires so a crashed holder does not
block others forever. See [Distributed lock](../how-to/distributed-lock.md).

### `LockRecord`

```ts
interface LockRecord {
  readonly resource: string;
  readonly owner: string;
  readonly expiresAt: number; // epoch ms
  readonly acquiredAt: number; // epoch ms
}
```

### `ReleaseResult`, `RenewResult`

```ts
type ReleaseResult = 'released' | 'not-found' | 'forbidden';

type RenewResult =
  | { readonly ok: true; readonly lock: LockRecord }
  | { readonly ok: false; readonly reason: 'not-found' | 'forbidden' };
```

### `LockManagerOptions`

| Option         | Type           | Default                        |
| -------------- | -------------- | ------------------------------ |
| `storage`      | `LockStorage`  | `new InMemoryLockStorage(now)` |
| `defaultTtlMs` | `number`       | `30000`                        |
| `now`          | `() => number` | `Date.now`                     |

### `LockManager`

```ts
interface LockManager {
  acquire(resource: string, owner: string, ttlMs?: number): Promise<LockRecord | null>;
  release(resource: string, owner: string): Promise<ReleaseResult>;
  renew(resource: string, owner: string, ttlMs?: number): Promise<RenewResult>;
  status(resource: string): Promise<LockRecord | null>;
}
```

| Method    | Behaviour                                                                                                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acquire` | Takes the lock with the storage's atomic `putIfAbsent`. Returns the record, or `null` while another owner holds a live lock. If `owner` already holds it, the lease is replaced (new `acquiredAt` and `expiresAt`). |
| `release` | `'released'`, `'not-found'` (absent or expired) or `'forbidden'` (held by another owner).                                                                                                                           |
| `renew`   | Sets `expiresAt` to now plus `ttlMs`, keeping `acquiredAt`. Fails with `not-found` or `forbidden` like `release`.                                                                                                   |
| `status`  | The live record, or `null`.                                                                                                                                                                                         |

`ttlMs` defaults to `defaultTtlMs`. `null` from `acquire` is not an error; retry later. `release` and
`renew` read the record and then delete or update it in a separate step; only `acquire` relies on an atomic operation.

### `createLockManager`

```ts
function createLockManager(options?: LockManagerOptions): LockManager;
```

With the default in-memory storage the lock only works inside one process. Use
[`RedisLockStorage`](#redislockstorage) to share it between instances.

```ts
import {
  RedisLockStorage,
  createLockManager,
  createRedisKeyValueClientFromUrl,
} from '@hideyukimori/nene2-framework';

const redis = await createRedisKeyValueClientFromUrl('redis://localhost:6379');
const locks = createLockManager({ storage: new RedisLockStorage(redis) });

const workerId = `worker-${String(process.pid)}`;
const lock = await locks.acquire('payment:42', workerId, 10_000);
if (lock !== null) {
  try {
    // exclusive work
  } finally {
    await locks.release('payment:42', workerId);
  }
}
```

### `LockStorage`

```ts
interface LockStorage {
  get(resource: string): Promise<LockRecord | undefined>;
  putIfAbsent(record: LockRecord, ttlMs: number): Promise<boolean>;
  put(record: LockRecord, ttlMs: number): Promise<void>;
  delete(resource: string): Promise<void>;
}
```

Contract for a custom backend:

- `get` returns `undefined` for an absent or expired record.
- `putIfAbsent` must be atomic: store `record` only when there is no live record, and return whether
  it was stored. Mutual exclusion depends on this.
- `put` stores unconditionally (used for renew and same-owner re-acquire).
- `ttlMs` lets a backend set a native expiry.

### `InMemoryLockStorage`

```ts
class InMemoryLockStorage implements LockStorage {
  constructor(now?: () => number); // default Date.now
}
```

A `Map` in the process. Expiry is decided from `record.expiresAt` and `now`; the `ttlMs` argument is
not used.

### `RedisLockStorage`

```ts
class RedisLockStorage implements LockStorage {
  constructor(client: RedisKeyValueClient, keyPrefix?: string); // default 'nene2:lock:'
}
```

Stores each record as JSON under `keyPrefix + resource`. `putIfAbsent` uses `SET … NX EX`; expiry is
the Redis key TTL, which is `ttlMs` rounded up to whole seconds (at least 1). Create the client with
[`createRedisKeyValueClientFromUrl()`](middleware.md#createrediskeyvalueclientfromurl) or
[`wrapNodeRedisClient()`](middleware.md#wrapnoderedisclient).

This class is **Experimental**: its API may change in a patch release.
