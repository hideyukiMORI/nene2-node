# API stability

Stability tiers for the public exports of `@hideyukimori/nene2-framework`
(everything exported from the package entry point). This page tells users and
contributors what may change freely versus what is treated as frozen.

The test suite checks that every name listed under **Experimental** below is a
real export, and keeps a snapshot of the whole export list, so a new export
cannot land without being assigned a tier here.

## Tiers

| Tier             | Meaning                                                                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Stable**       | Long-standing core. Changing the signature/behaviour is **breaking** — allowed only in a minor (0.x) release and announced in the changelog. |
| **Experimental** | Added recently. May change in a patch release while the shape settles.                                                                       |

> **0.x caveat:** under `0.x`, _any_ change requiring downstream edits is breaking
> (SemVer 0.x). "Stable" here means "treated as frozen; don't churn it"; planned
> breaking changes are collected and shipped together in a minor release, with
> the changelog listing what to change.

## Stable

Everything exported from the package **except** the Experimental list below.
Treat these as frozen.

## Experimental

APIs whose shape may still change; they can be iterated on freely until promoted. Most
helpers added in 0.1.26 were **promoted to Stable in 0.2.0** — they shipped
unchanged across the 0.1.26 → 0.2.0 cycle and are fully tested. What remains
Experimental:

### Concurrency — Redis lock adapter

- `RedisLockStorage`

The distributed-lock **API group** (`createLockManager`, `InMemoryLockStorage`,
`LockManager`/`LockManagerOptions`/`LockStorage`/`LockRecord`/`ReleaseResult`/`RenewResult`)
was promoted to **Stable**: implementing `RedisLockStorage` validated the
`LockStorage` contract on a second backend and led it to adopt an **atomic
`putIfAbsent`** acquire (safe cross-instance mutual exclusion). `RedisLockStorage`
itself is the newly added adapter and stays Experimental for one release cycle.

### HTTP — JSON body parsing

- `parseJsonObjectBody`
- `JsonBodyParseException`

Used internally since 0.1 and exported in 0.3.1 so applications get the same 400
`invalid-json` response as the built-in routes. New to the public surface, so
Experimental for one release cycle.

### Middleware — idempotency caller scope

- `defaultIdempotencyScope`

The default `scope` resolver of `idempotencyMiddleware` (added after 0.3.1,
#199). Exported so an application can wrap it; Experimental for one release cycle.

### Promoted to Stable

- **0.2.0:** ETag/conditional-request helpers, `parseSortQuery`, `applyMergePatch`,
  the circuit breaker, `createValidationCollector`, the Unicode text validators,
  the SSRF guard, the tenant-isolation helpers (`assertTenantScope` + `ResourceNotFoundError`),
  `escapeLikePattern`.
- **post-0.2.0:** the distributed-lock API group (interface hardened to atomic
  acquire; validated by `RedisLockStorage`).

## Promotion

At each minor release, review Experimental entries that have proven stable (no
API changes across a release cycle, covered by tests) and move them to Stable in
the same PR that bumps the version.
