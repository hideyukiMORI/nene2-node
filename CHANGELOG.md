# Changelog

All notable changes to `@hideyukimori/nene2-framework` are documented here.

Format based on [Keep a Changelog](https://keepachangelog.com/). Versioning follows [SemVer](https://semver.org/).

> **Release note:** `0.1.26` ships everything since `0.1.23`. The `0.1.24` and
> `0.1.25` sections below were tagged but **never published** (no GitHub Release
> was created), so npm jumps `0.1.23 → 0.1.26`. See
> `docs/development/release-process.md`.

## [Unreleased]

_No changes yet._

## [0.3.2] - 2026-12-22

### Security

- `idempotencyMiddleware` scopes stored responses to the caller. The cache key now includes a
  scope from the new `scope` option; the default, `defaultIdempotencyScope`, uses the JWT `sub`
  set by the bearer middleware (`bearer:<token hash>` for a token without `sub`, `api_key` for
  the built-in API key, one shared anonymous scope otherwise). Before, two callers who sent the
  same `Idempotency-Key` and body to the same path received each other's cached response.
  Records stored by 0.3.1 are not found under the new keys (#199).
- `idempotencyMiddleware`: a request that waited for an in-flight request with the same key now
  gets `409` when its body differs, instead of the first request's response (#199).
- `idempotencyMiddleware` no longer stores `5xx` responses, so a client can retry the same key
  after a server error. `2xx`–`4xx` responses are stored and replayed as before (#199).
- Bearer `includePaths` / `createApp({ bearerIncludePaths })` match on path-segment boundaries:
  `/cart` covers `/cart` and `/cart/1` but no longer `/cartoons`. An entry ending in `/` covers
  only the paths below it. `webhookSignatureMiddleware` `protectedPaths` uses the same matcher
  (unchanged except for entries ending in `/`) (#199).
- The request body limit (`NENE2_NODE_REQUEST_MAX_BODY_BYTES`) now applies to bodies without
  `Content-Length` (chunked transfer): the bytes are counted as they are read and the request
  gets the same `413` Problem Details past the limit. A body within the limit is buffered and
  stays readable by handlers. Before, a chunked body passed any limit (#199).

### Added

- `defaultIdempotencyScope` export and `IdempotencyOptions.scope` (Experimental) (#199).

### Changed

- `idempotencyMiddleware` storage keys are now `scope:method:path:key` with each part
  URI-encoded (was `method:path:key`). `IdempotencyStorage` / `IdempotencyRecord` are
  unchanged, so custom storages keep working (#199).
- Development dependencies: `vitest` and `@vitest/coverage-v8` 4.1.12 (`@vitest/mocker`
  advisory; development only, the published package is unaffected).

## [0.3.1] - 2026-12-22

### Security

- `runTransaction` no longer copies the original error message into `TransactionAbortedError`
  for unexpected errors (driver errors, bugs). The 422 `transaction-aborted` response now says
  "The transaction was rolled back." instead of, for example, `no such table: …`. The original
  error stays in `cause`, and is printed when `APP_DEBUG` is on. A `TransactionAbortedError`
  or other `DomainError` you throw yourself is passed through unchanged (#199).
- `checkUrlSafety` / `isPrivateIp` also reject 100.64.0.0/10 (shared address space),
  192.0.0.0/24, 198.18.0.0/15, multicast and reserved IPv4, IPv4-compatible IPv6 (`::a.b.c.d`),
  NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), 6to4 (`2002::/16`) with a private embedded address,
  IPv6 multicast and `2001:db8::/32`. IPv6 literals are now parsed instead of matched by
  prefix, so non-canonical forms such as `0:0:0:0:0:0:0:1` are classified correctly. Also blocked:
  `localhost.` / `*.localhost.` with a trailing dot, IPv4-translated `::ffff:0:a.b.c.d`, Teredo
  `2001::/32` and `100::/64`; `isPrivateIp` accepts legacy IPv4 forms (`0177.0.0.1`, `127.1`) (#199).
- `runTransaction` passes `ValidationException` and `JsonBodyParseException` through instead of
  wrapping them, so their 422 field errors / 400 status are kept.

### Added

- `parseJsonObjectBody` and `JsonBodyParseException` are exported (Experimental). Use them in
  your routes instead of `c.req.json()`: an empty, malformed or non-object body becomes a 400
  `invalid-json` Problem Details response instead of a 500 (#199).

## [0.3.0] - 2026-05-29

### Added

- `RedisLockStorage` (`src/concurrency/redis-lock-storage.ts`) — a cross-instance
  distributed-lock backend using atomic `SET … NX EX`. `RedisKeyValueClient` gains
  `del` and `setIfAbsent`.

### Changed

- `LockStorage` now exposes an **atomic** `putIfAbsent(record, ttlMs)` (plus
  `get`/`put`/`delete`); `createLockManager` acquires via it, giving real
  mutual exclusion across instances (Experimental surface — see ADR 0004 gate 3).
  Storage owns expiry. The distributed-lock cluster is promoted to **Stable**;
  `RedisLockStorage` stays Experimental for one cycle.

## [0.2.0] - 2026-05-29

### Removed

- **BREAKING:** `openApiFileExists` and `DEFAULT_OPENAPI_RELATIVE` are no longer
  public exports (internal path helpers). Use `resolveOpenApiPath` or pass an
  absolute path. (ADR 0005 item 1)

### Changed

- **BREAKING:** minimum runtime raised to **Node 24 LTS / npm 11** (`engines`).
  `node:sqlite` is stable on 24 (no `--experimental-sqlite`). CI and the release
  workflow run on Node 24. (ADR 0005 item 3)
- **BREAKING:** `Nene2AppDatabase.executor` renamed to `queryExecutor`
  (aligns with `DatabaseQueryExecutor`, disambiguates from `readExecutor`).
  Migration: `nene2.database.executor` → `nene2.database.queryExecutor`. (ADR 0005 item 2)
- **BREAKING:** `TokenVerifier.verify` now always returns
  `Promise<Readonly<Record<string, unknown>>>` — the synchronous return was
  dropped. `LocalBearerTokenVerifier.verify` is now `async` (await it, or catch a
  rejection instead of a synchronous throw). `bearerTokenMiddleware` already
  awaited it, so no change there. (ADR 0005 item 4)

## [0.1.26] - 2026-05-29

### Added

- `computeETag`, `checkNotModified`, `checkPreconditions` helpers in
  `src/http/conditional-request.ts` for content-hash ETags and conditional
  requests: `If-None-Match`/`If-Modified-Since` → `304`, `If-Match` →
  `412`/`428`, `If-Match: *` wildcard, weak (`W/`) comparison (FT178)
- 19 unit tests in `tests/http/conditional-request.test.ts`
- How-to doc: `docs/how-to/etag-conditional-requests.md`
- FT178 field trial report and the FT178–349 upstream parity triage catalog
  (`docs/field-trials/ft178-349-catalog.md`)
- `parseSortQuery` helper in `src/http/sort-query.ts` — allowlist-based `sort`/`order`
  validation for `ORDER BY` (exact, case-sensitive, O(n), ReDoS-immune); invalid values
  throw `ValidationException` (→ 422). 27 unit tests; how-to + FT179 report; proven by the
  `ft179-sort-injection` sandbox attack matrix (FT179)
- `createCircuitBreaker` + `CircuitOpenError` in `src/resilience/circuit-breaker.ts` — a
  three-state (closed/open/half-open) in-memory circuit breaker with configurable
  `failureThreshold`/`resetTimeoutMs`, lazy half-open transition, single-probe concurrency,
  and injectable clock. 13 unit tests; how-to + FT180 report (FT180)
- `createLockManager` + `InMemoryLockStorage` in `src/concurrency/distributed-lock.ts` — a
  leased distributed lock with owner verification and TTL expiry: `acquire` (null when held
  by another), `release`/`renew` (owner-verified, `forbidden` on mismatch), `status`, and a
  pluggable `LockStorage` adapter. 13 unit tests covering ATK-01–04; how-to + FT181 report (FT181)
- `createValidationCollector` in `src/validation/validation-collector.ts` — accumulates
  `ValidationError`s with `scope(prefix)` for nested indexed paths (`items.0.product_id`) and
  `throwIfAny()` to raise a single `ValidationException` (→ 422) with every error. 7 unit tests;
  how-to + FT182 report (FT182)
- `applyMergePatch` in `src/http/merge-patch.ts` — RFC 7396 JSON Merge Patch with
  `null`-deletes / `defaults` reset, recursive object merge, and `immutable`/`allowed` key
  guards that raise a single `ValidationException` (→ 422). Never mutates the target. 15 unit
  tests; how-to + FT183 report (FT183)
- `countCodePoints`, `hasNullByte`, `validateTextField` in `src/validation/validate-text.ts` —
  Unicode-safe text validation that counts code points (not UTF-16 units, avoiding the
  `'🎉'.length === 2` trap), rejects null bytes, and records failures into a
  `ValidationCollector`. 17 unit tests; how-to + FT184 report (FT184)
- `checkUrlSafety` / `checkUrlSafetyAsync` / `assertSafeUrl` / `isPrivateIp` in
  `src/security/safe-url.ts` — SSRF guard for user-supplied URLs: scheme allowlist,
  `localhost`/`*.localhost`, private/loopback/link-local IP literals (incl. decimal/hex
  obfuscation and IPv6/IPv4-mapped), and an optional DNS-rebinding resolver hook. 38 unit
  tests; how-to + FT185 report (FT185)
- `assertTenantScope` / `tenantFromContext` (`src/domain/tenant-scope.ts`) and a generic
  `ResourceNotFoundError` + `createResourceNotFoundHandler` (registered by default in
  `createApp`) — multi-tenant isolation that returns **404 (not 403)** on cross-tenant access
  to prevent existence enumeration. Sibling of `assertResourceOwner`. 10 tests; how-to +
  FT186 report (FT186)
- `escapeLikePattern` in `src/database/escape-like-pattern.ts` — escape `LIKE` wildcards
  (`%`, `_`, escape char) so a parameterized `LIKE` value matches literally, closing the
  wildcard-injection gap (use with a SQL `ESCAPE` clause). O(n), no regex. 7 tests; how-to +
  FT187 SQL-injection-defence report and proof sandbox (FT187)

## [0.1.25] - 2026-05-27

### Changed

- `parsePaginationQuery`: replaced `Number.parseInt` with a strict O(n) digit-only check
  (`isDigitString`) — floats (`10.5`, `1e2`), signed/padded (`+10`, ` 10`), hex (`0x10`),
  and strings longer than 18 characters now throw `ValidationException` with
  `code: 'invalid_type'` instead of being silently coerced (VULN-C/D/E/F/L)
- `parseCursorQuery`: applied the same `isDigitString` + 18-char overflow guard to `limit`
  parsing for consistency

### Added

- 37 unit tests in `tests/http/pagination-query.test.ts` covering attack vectors from
  FT177: float injection, signed/padded, overflow, SQL injection strings, ReDoS timing
- How-to doc: `docs/how-to/pagination-boundary-attack.md`
- FT177 field trial report: `docs/field-trials/2026-05-field-trial-177-pagination-boundary.md`

## [0.1.24] - 2026-05-27

### Added

- `parseCursorQuery(searchParams, defaults?)` helper for cursor-based pagination (`src/http/cursor-query.ts`)
- `CursorQuery` interface exported from the public API
- Cursor silently falls back to `undefined` (first page) on invalid input — matches NENE2 PHP `ctype_digit` convention
- 22 unit tests in `tests/http/cursor-query.test.ts`
- How-to docs: `docs/how-to/cursor-pagination.md`, `docs/how-to/activity-feed.md`
- FT153 field trial report: `docs/field-trials/2026-05-field-trial-153-activity-feed.md`

## [0.1.23] - 2026-05-27

### Added

- Redis integration test (`tests/integration/redis-integration.test.ts`) — covers `createRedisKeyValueClientFromUrl`, `RedisRateLimitStorage`, and `RedisIdempotencyStorage` against a real Redis instance; skips when `NENE2_NODE_TEST_REDIS_URL` is unset
- `redis-integration` CI job with Redis 7 service container (#110)

## [0.1.22] - 2026-05-27

### Added

- Unit tests for `createDatabaseRuntime` MySQL and PostgreSQL branches (mocked pools, read replica, shutdown, backend-mismatch errors)
- `npm audit --audit-level=high` step in CI `check` job
- `docs/milestones/semver-0.2.0-breaking-inventory.md` — candidate breaking-change list for a future 0.2.0 release

## [0.1.21] - 2026-05-22

### Added

- Example note/tag `created_at` column persisted as UTC ISO-8601 via `utcNowIso()`
- JSON responses include `created_at` (FT148 / FT115 follow-up)

## [0.1.20] - 2026-05-22

### Changed

- `createApp()` registers default domain handlers: `transaction-aborted` (422), `version-conflict` (409), `forbidden` (403)
- Resolves FT106 gap — transaction rollback errors no longer require manual handler wiring

## [0.1.19] - 2026-05-22

### Changed

- Example note/tag UseCases enforce row ownership via `assertResourceOwner` (BOLA mitigation, FT146)
- `/examples/notes` and `/examples/tags` require Bearer auth when examples are enabled
- Repositories persist `owner_id`; list queries are scoped to JWT `sub`

### Added

- `createResourceAccessDeniedHandler` wired into example module domain handlers
- HTTP and UseCase tests for cross-user **403** responses

## [0.1.18] - 2026-05-22

### Added

- Branch-focused unit tests for middleware, HTTP helpers, validation, OpenAPI path resolution, database health check, and shutdown handlers
- Coverage gate raised to **80%** branches in CI

## [0.1.17] - 2026-05-22

### Added

- UseCase not-found tests for note/tag update and delete paths
- Per-file **90%** coverage gate for example UseCase modules (nene2-python parity)

## [0.1.16] - 2026-05-22

### Added

- Unit tests for MySQL/Postgres executors (mocked), health-check, throttle factories, redis wrapper
- Coverage gate raised to **80%** lines/statements in CI

## [0.1.15] - 2026-05-22

### Added

- `NENE2_NODE_INCLUDE_EXAMPLES` / `createApp({ includeExamples })` — disable reference `/examples/*` in production
- `createJoseJwtVerifier` for production IdP JWKS (optional peer `jose`)
- `registerProcessShutdown()` for SIGTERM/SIGINT pool cleanup
- `docs/development/commercial-readiness.md`

### Changed

- `TokenVerifier.verify` may return `Promise` (async JWKS verification)
- Production env defaults `includeExamples` to `false`

## [0.1.14] - 2026-05-22

### Changed

- `requestBodyHash` uses SHA-256 hex (idempotency body fingerprint)
- `securityHeadersMiddleware` accepts `enableHsts` — set in production via `createApp()`
- Example note/tag wiring extracted to `wire-example-module.ts`

### Added

- Vitest coverage (`npm run test:coverage`) with CI reporting and thresholds
- `npm run test:integration` for MySQL/PostgreSQL service-container tests (excluded from default `npm test`)

## [0.1.13] - 2026-05-22

### Added

- `RedisRateLimitStorage`, `RedisIdempotencyStorage`, `RedisKeyValueClient` (FT141–142)
- `createRedisKeyValueClientFromUrl`, `createThrottleStorageFromEnvAsync` (FT141)
- Webhook timestamp replay window via `X-Webhook-Timestamp` (FT143)
- Optional peer dependency `redis`

## [0.1.12] - 2026-05-22

### Added

- `runTransaction`, `TransactionAbortedError`, `createTransactionAbortedHandler` (FT137 / FT106)
- UTC timestamp helpers `parseUtcIsoTimestamp`, `formatUtcIsoTimestamp`, `utcNowIso` (FT138 / FT115)
- `FileIdempotencyStorage` (FT139)
- `createThrottleStorage`, `createThrottleStorageFromEnv` (FT140)

## [0.1.11] - 2026-05-22

### Added

- `webhookSignatureMiddleware` + `computeWebhookSignature` (FT133 / FT125)
- `NENE2_NODE_DATABASE_READ_URL` → `database.readExecutor` (FT134 / FT118)
- `FileRateLimitStorage` for file-backed throttling (FT135 / FT95 partial)
- Idempotency in-flight dedupe for concurrent duplicate keys (FT136)

## [0.1.10] - 2026-05-22

### Added

- Optimistic concurrency: `VersionConflictError`, `parseIfMatchVersion`, `assertRowsAffected` (FT130)
- BOLA helper: `assertResourceOwner`, `ResourceAccessDeniedError` → 403 (FT132)
- `jwtSubThrottleKey` / `ipThrottleKey` for per-user throttling (FT131)
- Docs: `optimistic-concurrency.md`, `resource-ownership.md`, `throttle-storage-adapters.md`

## [0.1.9] - 2026-05-22

### Added

- `classifyDatabaseError()` and automatic **409** / **422** mapping in `resolveHttpError` (FT127, FT129)
- `idempotencyMiddleware()`, `InMemoryIdempotencyStorage`, `requestBodyHash` (FT128)
- [database-constraint-errors.md](docs/development/database-constraint-errors.md)

## [0.1.8] - 2026-05-22

### Added

- `PostgresTransactionManager` on `Nene2App.database.transactionManager` (FT81)
- CI `postgres-integration` job (FT82)
- Phase 2 friction index and deploy checklist docs (FT79–80, campaign #71)

## [0.1.7] - 2026-05-22

### Added

- Export `parsePaginationQuery` and `PaginationQuery` for business-app list endpoints (FT76)

## [0.1.6] - 2026-05-22

### Added

- `MysqlTransactionManager` and `Nene2App.database.transactionManager` (MySQL/SQLite) for atomic business writes (FT75)

## [0.1.5] - 2026-05-22

### Added

- `CreateAppOptions.bearerIncludePaths` — protect app business routes with bearer middleware (FT74)

## [0.1.4] - 2026-05-22

### Added

- `Nene2App.database` — `{ executor, backend }` when `NENE2_NODE_DATABASE_URL` is set (FT73 business-app pattern)

## [0.1.3] - 2026-05-22

### Added

- `docs/development/database-migrations.md` — application-owned migrations vs framework example bootstrap (FT71)

## [0.1.2] - 2026-05-22

### Added

- GitHub Actions `mysql-integration` job (MySQL 8.4 service container)
- `tests/database/mysql-integration.test.ts` (skipped unless `NENE2_NODE_TEST_MYSQL_URL` is set)
- `docs/development/ci-mysql-service.md`

### Fixed

- MySQL adapter uses `query()` instead of `execute()` so `LIMIT ? OFFSET ?` works under MySQL 8.4

## [0.1.1] - 2026-05-22

### Fixed

- PostgreSQL `insert()` now appends `RETURNING id` so example CRUD receives correct primary keys

### Added

- MySQL (`mysql2`) and PostgreSQL (`pg`) `DatabaseQueryExecutor` adapters via `createDatabaseRuntime()`
- Async `DatabaseQueryExecutor`, repositories, use cases, and `createApp()` (returns `Promise<Nene2App>`)
- Optional `shutdown()` on `Nene2App` for connection pool cleanup
- `peerDependencies` on `@hono/node-server` for consumers

### Changed

- `/health` uses `buildHealthResponseAsync` when database checks are registered
- Removed `assertSqliteDatabaseUrl()` — non-SQLite URLs connect through `createApp()`

## [0.1.0] - 2026-05-22

### Added

- Hono runtime (`createApp`) with RFC 9457 Problem Details
- System routes: `/`, `/health`, `/examples/ping`, `/machine/health`, `/examples/protected`
- Domain exception registry, validation (`validation-failed`), Bearer JWT (HS256)
- Throttle (429), CORS (explicit origins), JSON request logging
- Example Note CRUD at `/examples/notes`
- Database layer: `DatabaseQueryExecutor`, `SqliteTransactionManager`, health probe
- `FetchMcpHttpClient` for MCP HTTP tool calls (not stdio MCP)
- OpenAPI contract tests and `npm run dev`

### Notes

- OpenAPI contract source: [NENE2](https://github.com/hideyukiMORI/NENE2) `docs/openapi/openapi.yaml`
- Parity reference: [nene2-python](https://github.com/hideyukiMORI/nene2-python)
