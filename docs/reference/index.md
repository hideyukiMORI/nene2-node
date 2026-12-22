# API reference

Reference for the public API of `@hideyukimori/nene2-framework` 0.3.1: every name exported from the
package entry point. Anything not listed here (for example the reference `/examples` code) is not part
of the public API.

```ts
import { createApp, loadAppSettings } from '@hideyukimori/nene2-framework';
```

The package is ESM only and has a single entry point. Install the optional peer dependencies only for
the features that need them: `jose` for [`createJoseJwtVerifier()`](security.md#createjosejwtverifier)
and `redis` for [`createRedisKeyValueClientFromUrl()`](middleware.md#createrediskeyvalueclientfromurl)
and [`createThrottleStorageFromEnvAsync()`](middleware.md#createthrottlestoragefromenvasync).

## Pages

| Page                                        | Contents                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| [Application and runtime](app.md)           | `createApp`, settings, health checks, shutdown, OpenAPI path, MCP client     |
| [HTTP helpers](http.md)                     | Problem Details, JSON body parsing, pagination, sorting, ETags, merge patch  |
| [Validation](validation.md)                 | Validation errors, collector, Unicode text checks                            |
| [Errors and domain guards](errors.md)       | Error classes, handlers, `resolveHttpError`, ownership/tenant/version guards |
| [Authentication and security](security.md)  | Bearer tokens, JWT verifiers, webhook signatures, SSRF guard                 |
| [Middleware and storage](middleware.md)     | CORS, request logging, rate limiting, idempotency, Redis adapter             |
| [Database](database.md)                     | Executors, transactions, runtime, SQL and timestamp helpers                  |
| [Resilience and concurrency](resilience.md) | Circuit breaker, distributed lock                                            |

## Hono context variables

Importing the package adds these variables to Hono's `ContextVariableMap`, so `c.get()` is typed:

| Variable         | Type                                | Set by                                                                            |
| ---------------- | ----------------------------------- | --------------------------------------------------------------------------------- |
| `requestId`      | `string`                            | the request-id middleware in `createApp()`                                        |
| `credentialType` | `string`                            | `'bearer'` from the bearer middleware, `'api_key'` from the machine API key check |
| `authClaims`     | `Readonly<Record<string, unknown>>` | the bearer middleware, after a token is verified                                  |

The types say these are always present, but at runtime they are set only by the middleware listed.
Read `authClaims` with [`authSubFromContext()`](errors.md#authsubfromcontext) or
[`tenantFromContext()`](errors.md#tenantfromcontext), which accept `undefined`.

## Stability

The tiers come from [API stability](../STABILITY.md):

- **Stable** — changing the signature or behaviour is a breaking change.
- **Experimental** — may change in a patch release.

Under 0.x, any change that requires edits in your code counts as breaking.
`RedisLockStorage`, `parseJsonObjectBody`, `JsonBodyParseException` and `defaultIdempotencyScope` are Experimental;
every other export is Stable.

## All exports

161 exports: 69 functions, 26 classes, 1 constant and 65 types.

### Application (19)

| Export                                                                               | Kind     | Stability | Purpose                                                                             |
| ------------------------------------------------------------------------------------ | -------- | --------- | ----------------------------------------------------------------------------------- |
| [`AppSettings`](app.md#appsettings)                                                  | type     | Stable    | Typed application settings                                                          |
| [`AsyncHealthCheck`](app.md#healthcheck-asynchealthcheck-dependencyhealthvalue)      | type     | Stable    | Async dependency probe                                                              |
| [`buildHealthResponse`](app.md#buildhealthresponse)                                  | function | Stable    | Combine synchronous health checks into a 200/503 result                             |
| [`buildHealthResponseAsync`](app.md#buildhealthresponseasync)                        | function | Stable    | Combine async health checks into a 200/503 result                                   |
| [`createApp`](app.md#createapp)                                                      | function | Stable    | Build the Hono app with the framework middleware, error mapping and built-in routes |
| [`CreateAppOptions`](app.md#createappoptions)                                        | type     | Stable    | Options for `createApp()`                                                           |
| [`DependencyHealthValue`](app.md#healthcheck-asynchealthcheck-dependencyhealthvalue) | type     | Stable    | `'ok'` or `'error'`                                                                 |
| [`FetchMcpHttpClient`](app.md#fetchmcphttpclient)                                    | class    | Stable    | `fetch`-based HTTP client for MCP tool code                                         |
| [`FetchMcpHttpClientOptions`](app.md#fetchmcphttpclientoptions)                      | type     | Stable    | Auth and `fetch` options for `FetchMcpHttpClient`                                   |
| [`FRAMEWORK_PACKAGE_NAME`](app.md#framework-package-name)                            | const    | Stable    | The package name as a constant                                                      |
| [`HealthCheck`](app.md#healthcheck-asynchealthcheck-dependencyhealthvalue)           | type     | Stable    | Synchronous dependency probe                                                        |
| [`HealthCheckResult`](app.md#healthcheckresult)                                      | type     | Stable    | Health status, per-check values and HTTP status                                     |
| [`loadAppSettings`](app.md#loadappsettings)                                          | function | Stable    | Read typed settings from environment variables                                      |
| [`McpHttpClient`](app.md#mcphttpclient)                                              | type     | Stable    | HTTP client interface for MCP tool code                                             |
| [`McpHttpResponse`](app.md#mcphttpresponse)                                          | type     | Stable    | Status, text body and headers returned by `McpHttpClient`                           |
| [`Nene2App`](app.md#nene2app)                                                        | type     | Stable    | Result of `createApp()`: app, settings, Problem Details factory, database, shutdown |
| [`Nene2AppDatabase`](app.md#nene2appdatabase)                                        | type     | Stable    | Database executors and transaction manager created by `createApp()`                 |
| [`registerProcessShutdown`](app.md#registerprocessshutdown)                          | function | Stable    | Call `shutdown()` on SIGINT/SIGTERM, then exit                                      |
| [`resolveOpenApiPath`](app.md#resolveopenapipath)                                    | function | Stable    | Absolute path to the NENE2 OpenAPI document                                         |

### HTTP (21)

| Export                                                               | Kind     | Stability    | Purpose                                                                  |
| -------------------------------------------------------------------- | -------- | ------------ | ------------------------------------------------------------------------ |
| [`applyMergePatch`](http.md#applymergepatch)                         | function | Stable       | Apply an RFC 7396 JSON Merge Patch with key rules                        |
| [`checkNotModified`](http.md#checknotmodified)                       | function | Stable       | Answer a conditional GET with 304 when the client's copy is current      |
| [`checkPreconditions`](http.md#checkpreconditions)                   | function | Stable       | Check `If-Match` before a write (428/412)                                |
| [`computeETag`](http.md#computeetag)                                 | function | Stable       | Strong SHA-256 ETag for a string                                         |
| [`createProblemDetailsFactory`](http.md#createproblemdetailsfactory) | function | Stable       | Create an RFC 9457 Problem Details factory for a base URL                |
| [`CursorQuery`](http.md#cursorquery)                                 | type     | Stable       | Parsed `cursor`/`limit`                                                  |
| [`JsonBodyParseException`](http.md#jsonbodyparseexception)           | class    | Experimental | Thrown for an empty, malformed or non-object JSON body; becomes 400      |
| [`MergePatchOptions`](http.md#mergepatchoptions)                     | type     | Stable       | Immutable, allowed and default keys for `applyMergePatch()`              |
| [`PaginationQuery`](http.md#paginationquery)                         | type     | Stable       | Parsed `limit`/`offset`                                                  |
| [`parseCursorQuery`](http.md#parsecursorquery)                       | function | Stable       | Parse `cursor`/`limit` for cursor pagination                             |
| [`parseJsonObjectBody`](http.md#parsejsonobjectbody)                 | function | Experimental | Read the request body as a JSON object; 400 `invalid-json` otherwise     |
| [`parsePaginationQuery`](http.md#parsepaginationquery)               | function | Stable       | Parse and validate `limit`/`offset`                                      |
| [`parseSortQuery`](http.md#parsesortquery)                           | function | Stable       | Parse `sort`/`order` against a column allowlist                          |
| [`PreconditionOptions`](http.md#preconditionoptions)                 | type     | Stable       | Options for `checkPreconditions()`                                       |
| [`ProblemDetailsBody`](http.md#problemdetailsbody)                   | type     | Stable       | Problem Details response body                                            |
| [`ProblemDetailsFactory`](http.md#problemdetailsfactory)             | type     | Stable       | Builds Problem Details bodies and responses                              |
| [`problemDetailsFromContext`](http.md#problemdetailsfromcontext)     | function | Stable       | Build a Problem Details response with `instance` set to the request path |
| [`SortOrder`](http.md#sortorder-sortquery)                           | type     | Stable       | `'asc'` or `'desc'`                                                      |
| [`SortQuery`](http.md#sortorder-sortquery)                           | type     | Stable       | Parsed sort column and direction                                         |
| [`SortQueryOptions`](http.md#sortqueryoptions)                       | type     | Stable       | Allowlist and defaults for `parseSortQuery()`                            |
| [`ValidationErrorItem`](http.md#validationerroritem)                 | type     | Stable       | One entry of the `errors` array in a Problem Details body                |

### Validation (9)

| Export                                                                 | Kind     | Stability | Purpose                                                             |
| ---------------------------------------------------------------------- | -------- | --------- | ------------------------------------------------------------------- |
| [`countCodePoints`](validation.md#countcodepoints)                     | function | Stable    | Count Unicode code points                                           |
| [`createValidationCollector`](validation.md#createvalidationcollector) | function | Stable    | Collect validation errors, including nested fields, then throw once |
| [`hasNullByte`](validation.md#hasnullbyte)                             | function | Stable    | Detect `U+0000` in a string                                         |
| [`TextFieldRule`](validation.md#textfieldrule)                         | type     | Stable    | Min/max length rule for `validateTextField()`                       |
| [`validateTextField`](validation.md#validatetextfield)                 | function | Stable    | Check a text field's type, null bytes and code-point length         |
| [`ValidationCollector`](validation.md#validationcollector)             | type     | Stable    | Interface of the validation collector                               |
| [`ValidationError`](validation.md#validationerror)                     | class    | Stable    | One invalid field (field, message, code)                            |
| [`ValidationErrorJSON`](validation.md#validationerrorjson)             | type     | Stable    | JSON form of `ValidationError`                                      |
| [`ValidationException`](validation.md#validationexception)             | class    | Stable    | Error carrying validation errors; becomes 422                       |

### Errors (24)

| Export                                                                             | Kind     | Stability | Purpose                                                                    |
| ---------------------------------------------------------------------------------- | -------- | --------- | -------------------------------------------------------------------------- |
| [`assertResourceOwner`](errors.md#assertresourceowner)                             | function | Stable    | Throw `ResourceAccessDeniedError` unless the caller owns the row           |
| [`assertRowsAffected`](errors.md#assertrowsaffected)                               | function | Stable    | Throw `VersionConflictError` when an update changed no rows                |
| [`AssertRowsAffectedOptions`](errors.md#assertrowsaffectedoptions)                 | type     | Stable    | Options for `assertRowsAffected()`                                         |
| [`assertTenantScope`](errors.md#asserttenantscope)                                 | function | Stable    | Throw `ResourceNotFoundError` unless the row is in the caller's tenant     |
| [`assertVersionMatch`](errors.md#assertversionmatch)                               | function | Stable    | Throw `VersionConflictError` when two versions differ                      |
| [`authSubFromContext`](errors.md#authsubfromcontext)                               | function | Stable    | Read the `sub` claim from `authClaims`                                     |
| [`classifyDatabaseError`](errors.md#classifydatabaseerror)                         | function | Stable    | Detect unique and foreign-key violations from MySQL, PostgreSQL and SQLite |
| [`createResourceAccessDeniedHandler`](errors.md#createresourceaccessdeniedhandler) | function | Stable    | Handler: `ResourceAccessDeniedError` to 403                                |
| [`createResourceNotFoundHandler`](errors.md#createresourcenotfoundhandler)         | function | Stable    | Handler: `ResourceNotFoundError` to 404                                    |
| [`createSimpleDomainHandler`](errors.md#createsimpledomainhandler)                 | function | Stable    | Map an error class to a Problem Details response                           |
| [`createTransactionAbortedHandler`](errors.md#createtransactionabortedhandler)     | function | Stable    | Handler: `TransactionAbortedError` to 422                                  |
| [`createVersionConflictHandler`](errors.md#createversionconflicthandler)           | function | Stable    | Handler: `VersionConflictError` to 409                                     |
| [`DatabaseConstraintKind`](errors.md#databaseconstraintkind)                       | type     | Stable    | `'unique'` or `'foreign_key'`                                              |
| [`DomainError`](errors.md#domainerror)                                             | class    | Stable    | Base class for domain failures                                             |
| [`DomainExceptionHandler`](errors.md#domainexceptionhandler)                       | type     | Stable    | Interface of an error-to-response handler                                  |
| [`parseIfMatchVersion`](errors.md#parseifmatchversion)                             | function | Stable    | Read a numeric version from `If-Match`                                     |
| [`resolveHttpError`](errors.md#resolvehttperror)                                   | function | Stable    | Map any thrown error to a Problem Details response                         |
| [`ResolveHttpErrorOptions`](errors.md#resolvehttperroroptions)                     | type     | Stable    | Options for `resolveHttpError()`                                           |
| [`ResourceAccessDeniedError`](errors.md#resourceaccessdeniederror)                 | class    | Stable    | Caller may not access the row; becomes 403                                 |
| [`ResourceNotFoundError`](errors.md#resourcenotfounderror)                         | class    | Stable    | Row missing or outside the caller's scope; becomes 404                     |
| [`SimpleDomainHandlerOptions`](errors.md#simpledomainhandleroptions)               | type     | Stable    | Options for `createSimpleDomainHandler()`                                  |
| [`tenantFromContext`](errors.md#tenantfromcontext)                                 | function | Stable    | Read the tenant claim from `authClaims`                                    |
| [`TransactionAbortedError`](errors.md#transactionabortederror)                     | class    | Stable    | Transaction rolled back; becomes 422                                       |
| [`VersionConflictError`](errors.md#versionconflicterror)                           | class    | Stable    | Optimistic concurrency conflict; becomes 409                               |

### Security (19)

| Export                                                                  | Kind     | Stability | Purpose                                                                                  |
| ----------------------------------------------------------------------- | -------- | --------- | ---------------------------------------------------------------------------------------- |
| [`assertSafeUrl`](security.md#assertsafeurl)                            | function | Stable    | Throw `ValidationException` for an unsafe URL                                            |
| [`bearerTokenMiddleware`](security.md#bearertokenmiddleware)            | function | Stable    | Require and verify `Authorization: Bearer` on selected paths                             |
| [`BearerTokenOptions`](security.md#bearertokenoptions)                  | type     | Stable    | Verifier and path rules for `bearerTokenMiddleware()`                                    |
| [`checkUrlSafety`](security.md#checkurlsafety)                          | function | Stable    | Check a URL for SSRF without DNS                                                         |
| [`checkUrlSafetyAsync`](security.md#checkurlsafetyasync)                | function | Stable    | Check a URL for SSRF, optionally resolving DNS                                           |
| [`computeWebhookSignature`](security.md#computewebhooksignature)        | function | Stable    | Compute the HMAC-SHA256 webhook signature                                                |
| [`createJoseJwtVerifier`](security.md#createjosejwtverifier)            | function | Stable    | JWKS-based JWT verifier using `jose`                                                     |
| [`isPrivateIp`](security.md#isprivateip)                                | function | Stable    | Detect non-public addresses (private, loopback, link-local, shared, multicast, reserved) |
| [`JoseJwtVerifierOptions`](security.md#josejwtverifieroptions)          | type     | Stable    | JWKS, issuer and audience options                                                        |
| [`LocalBearerTokenVerifier`](security.md#localbearertokenverifier)      | class    | Stable    | HS256 JWT issuer and verifier for development and tests                                  |
| [`normaliseIpv4`](security.md#normaliseipv4)                            | function | Stable    | Convert decimal/hex IPv4 forms to dotted form                                            |
| [`SafeUrlAsyncOptions`](security.md#safeurloptions-safeurlasyncoptions) | type     | Stable    | URL check options with a DNS `resolve` hook                                              |
| [`SafeUrlOptions`](security.md#safeurloptions-safeurlasyncoptions)      | type     | Stable    | Allowed schemes for the URL checks                                                       |
| [`TokenVerificationException`](security.md#tokenverificationexception)  | class    | Stable    | Rejection for an invalid token; becomes 401                                              |
| [`TokenVerifier`](security.md#tokenverifier)                            | type     | Stable    | Interface of a bearer token verifier                                                     |
| [`UrlSafetyReason`](security.md#urlsafetyreason-urlsafetyresult)        | type     | Stable    | Why a URL was rejected                                                                   |
| [`UrlSafetyResult`](security.md#urlsafetyreason-urlsafetyresult)        | type     | Stable    | Result of a URL safety check                                                             |
| [`webhookSignatureMiddleware`](security.md#webhooksignaturemiddleware)  | function | Stable    | Verify HMAC-SHA256 webhook signatures and timestamps                                     |
| [`WebhookSignatureOptions`](security.md#webhooksignatureoptions)        | type     | Stable    | Secret, headers, replay window and paths for webhook checks                              |

### Middleware (31)

| Export                                                                                           | Kind     | Stability    | Purpose                                                                       |
| ------------------------------------------------------------------------------------------------ | -------- | ------------ | ----------------------------------------------------------------------------- |
| [`corsMiddleware`](middleware.md#corsmiddleware)                                                 | function | Stable       | CORS with an explicit origin allowlist                                        |
| [`CorsOptions`](middleware.md#corsoptions)                                                       | type     | Stable       | Origins, methods, headers, credentials and max age                            |
| [`createRedisKeyValueClientFromUrl`](middleware.md#createrediskeyvalueclientfromurl)             | function | Stable       | Connect to Redis from a URL with the `redis` package                          |
| [`createThrottleStorage`](middleware.md#createthrottlestorage)                                   | function | Stable       | Create memory or file rate limit storage                                      |
| [`createThrottleStorageFromEnv`](middleware.md#createthrottlestoragefromenv)                     | function | Stable       | Create memory or file rate limit storage from environment variables           |
| [`createThrottleStorageFromEnvAsync`](middleware.md#createthrottlestoragefromenvasync)           | function | Stable       | Create memory, file or Redis rate limit storage from environment variables    |
| [`CreateThrottleStorageOptions`](middleware.md#throttlestoragekind-createthrottlestorageoptions) | type     | Stable       | Kind and directory for `createThrottleStorage()`                              |
| [`defaultIdempotencyScope`](middleware.md#defaultidempotencyscope)                               | function | Experimental | Default caller scope for `idempotencyMiddleware` (JWT `sub`, credential type) |
| [`FileIdempotencyStorage`](middleware.md#fileidempotencystorage)                                 | class    | Stable       | File-based idempotency records for one host                                   |
| [`FileRateLimitStorage`](middleware.md#fileratelimitstorage)                                     | class    | Stable       | File-based rate limit counters for one host                                   |
| [`idempotencyMiddleware`](middleware.md#idempotencymiddleware)                                   | function | Stable       | Replay stored responses for repeated `Idempotency-Key` requests               |
| [`IdempotencyOptions`](middleware.md#idempotencyoptions)                                         | type     | Stable       | Storage, methods, body-match rule and caller scope                            |
| [`IdempotencyRecord`](middleware.md#idempotencyrecord-idempotencystorage)                        | type     | Stable       | Stored response for an idempotency key                                        |
| [`IdempotencyStorage`](middleware.md#idempotencyrecord-idempotencystorage)                       | type     | Stable       | Interface of an idempotency record store                                      |
| [`InMemoryIdempotencyStorage`](middleware.md#inmemoryidempotencystorage)                         | class    | Stable       | Process-local idempotency records                                             |
| [`InMemoryRateLimitStorage`](middleware.md#inmemoryratelimitstorage)                             | class    | Stable       | Process-local rate limit counters                                             |
| [`ipThrottleKey`](middleware.md#ipthrottlekey)                                                   | function | Stable       | Rate limit key from the first `X-Forwarded-For` entry                         |
| [`jwtSubThrottleKey`](middleware.md#jwtsubthrottlekey)                                           | function | Stable       | Rate limit key from the JWT `sub`, falling back to IP                         |
| [`NodeRedisLikeClient`](middleware.md#noderedislikeclient)                                       | type     | Stable       | The node-redis methods the adapter uses                                       |
| [`RateLimitHit`](middleware.md#ratelimitstorage-ratelimithit)                                    | type     | Stable       | Result of `RateLimitStorage.hit()`                                            |
| [`RateLimitStorage`](middleware.md#ratelimitstorage-ratelimithit)                                | type     | Stable       | Interface of a rate limit counter store                                       |
| [`RedisIdempotencyStorage`](middleware.md#redisidempotencystorage)                               | class    | Stable       | Redis idempotency records with a TTL                                          |
| [`RedisKeyValueClient`](middleware.md#rediskeyvalueclient)                                       | type     | Stable       | Minimal Redis interface used by the Redis adapters                            |
| [`RedisRateLimitStorage`](middleware.md#redisratelimitstorage)                                   | class    | Stable       | Redis rate limit counters                                                     |
| [`requestBodyHash`](middleware.md#requestbodyhash)                                               | function | Stable       | SHA-256 hex digest of a request body                                          |
| [`RequestLogEntry`](middleware.md#requestlogentry)                                               | type     | Stable       | Fields of a request log entry                                                 |
| [`requestLoggingMiddleware`](middleware.md#requestloggingmiddleware)                             | function | Stable       | Log one JSON entry per request                                                |
| [`RequestLoggingOptions`](middleware.md#requestloggingoptions)                                   | type     | Stable       | Excluded paths and log function                                               |
| [`throttleMiddleware`](middleware.md#throttlemiddleware)                                         | function | Stable       | Fixed-window rate limiting with 429 responses                                 |
| [`ThrottleOptions`](middleware.md#throttleoptions)                                               | type     | Stable       | Limit, window, storage, exclusions and key function                           |
| [`ThrottleStorageKind`](middleware.md#throttlestoragekind-createthrottlestorageoptions)          | type     | Stable       | `'memory'`, `'file'` or `'redis'`                                             |
| [`wrapNodeRedisClient`](middleware.md#wrapnoderedisclient)                                       | function | Stable       | Adapt a node-redis client to `RedisKeyValueClient`                            |

### Database (23)

| Export                                                                       | Kind     | Stability | Purpose                                                                                       |
| ---------------------------------------------------------------------------- | -------- | --------- | --------------------------------------------------------------------------------------------- |
| [`createDatabaseHealthCheck`](database.md#createdatabasehealthcheck)         | function | Stable    | Health check that runs `SELECT 1`                                                             |
| [`createDatabaseRuntime`](database.md#createdatabaseruntime)                 | function | Stable    | Open a database from a URL and return its executor, transaction manager and shutdown function |
| [`createMysqlPool`](database.md#createmysqlpool)                             | function | Stable    | Create a mysql2 pool from a URL                                                               |
| [`DatabaseBackend`](database.md#databasebackend)                             | type     | Stable    | `'sqlite'`, `'mysql'` or `'postgresql'`                                                       |
| [`DatabaseQueryExecutor`](database.md#databasequeryexecutor)                 | type     | Stable    | Interface for running SQL with `?` placeholders                                               |
| [`DatabaseRuntime`](database.md#databaseruntime)                             | type     | Stable    | Result of `createDatabaseRuntime()`                                                           |
| [`DatabaseTransactionManager`](database.md#databasetransactionmanager)       | type     | Stable    | Interface for running a callback in a transaction                                             |
| [`escapeLikePattern`](database.md#escapelikepattern)                         | function | Stable    | Escape `%`, `_` and the escape character for `LIKE`                                           |
| [`formatUtcIsoTimestamp`](database.md#formatutcisotimestamp)                 | function | Stable    | Format a `Date` as ISO 8601 UTC                                                               |
| [`MysqlQueryExecutor`](database.md#mysqlqueryexecutor)                       | class    | Stable    | MySQL executor (mysql2)                                                                       |
| [`MysqlTransactionManager`](database.md#mysqltransactionmanager)             | class    | Stable    | MySQL transactions                                                                            |
| [`openSqliteDatabase`](database.md#opensqlitedatabase)                       | function | Stable    | Open a `node:sqlite` database from a URL or path                                              |
| [`parseDatabaseUrl`](database.md#parsedatabaseurl)                           | function | Stable    | Detect the backend from a database URL                                                        |
| [`parseUtcIsoTimestamp`](database.md#parseutcisotimestamp)                   | function | Stable    | Parse an ISO 8601 string that has `Z` or an offset                                            |
| [`PostgresQueryExecutor`](database.md#postgresqueryexecutor)                 | class    | Stable    | PostgreSQL executor (pg)                                                                      |
| [`PostgresTransactionManager`](database.md#postgrestransactionmanager)       | class    | Stable    | PostgreSQL transactions                                                                       |
| [`runTransaction`](database.md#runtransaction)                               | function | Stable    | Run a transaction; unexpected failures become a generic `TransactionAbortedError`             |
| [`SqliteQueryExecutor`](database.md#sqlitequeryexecutor)                     | class    | Stable    | SQLite executor (`node:sqlite`)                                                               |
| [`SqliteTransactionManager`](database.md#sqlitetransactionmanager)           | class    | Stable    | SQLite transactions                                                                           |
| [`SqlParameter`](database.md#sqlparameter-sqlrow)                            | type     | Stable    | Allowed SQL parameter values                                                                  |
| [`SqlRow`](database.md#sqlparameter-sqlrow)                                  | type     | Stable    | A result row                                                                                  |
| [`translateQuestionPlaceholders`](database.md#translatequestionplaceholders) | function | Stable    | Convert `?` placeholders to `$1`, `$2`, …                                                     |
| [`utcNowIso`](database.md#utcnowiso)                                         | function | Stable    | Current time as ISO 8601 UTC                                                                  |

### Resilience (14)

| Export                                                         | Kind     | Stability    | Purpose                                       |
| -------------------------------------------------------------- | -------- | ------------ | --------------------------------------------- |
| [`CircuitBreaker`](resilience.md#circuitbreaker)               | type     | Stable       | Interface of the circuit breaker              |
| [`CircuitBreakerOptions`](resilience.md#circuitbreakeroptions) | type     | Stable       | Threshold, reset timeout and clock            |
| [`CircuitOpenError`](resilience.md#circuitopenerror)           | class    | Stable       | Thrown when the circuit does not allow a call |
| [`CircuitState`](resilience.md#circuitstate)                   | type     | Stable       | `'closed'`, `'open'` or `'half-open'`         |
| [`createCircuitBreaker`](resilience.md#createcircuitbreaker)   | function | Stable       | In-process circuit breaker                    |
| [`createLockManager`](resilience.md#createlockmanager)         | function | Stable       | Leased lock with owner checks and expiry      |
| [`InMemoryLockStorage`](resilience.md#inmemorylockstorage)     | class    | Stable       | Process-local lock storage                    |
| [`LockManager`](resilience.md#lockmanager)                     | type     | Stable       | Interface of the lock manager                 |
| [`LockManagerOptions`](resilience.md#lockmanageroptions)       | type     | Stable       | Storage, default TTL and clock                |
| [`LockRecord`](resilience.md#lockrecord)                       | type     | Stable       | A held lock                                   |
| [`LockStorage`](resilience.md#lockstorage)                     | type     | Stable       | Interface of a lock store with atomic acquire |
| [`RedisLockStorage`](resilience.md#redislockstorage)           | class    | Experimental | Redis lock storage for several instances      |
| [`ReleaseResult`](resilience.md#releaseresult-renewresult)     | type     | Stable       | Outcome of `release()`                        |
| [`RenewResult`](resilience.md#releaseresult-renewresult)       | type     | Stable       | Outcome of `renew()`                          |

Kinds: _function_ includes middleware factories; _type_ covers TypeScript interfaces and type aliases,
which exist only at compile time.
