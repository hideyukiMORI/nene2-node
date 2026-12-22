# Application and runtime

`createApp()` builds a Hono application with the framework's middleware pipeline, error mapping and
built-in routes. This page also covers settings, health checks, process shutdown, the OpenAPI path
helper, the MCP HTTP client and the package-name constant.

For how to wire your own routes and repositories around `createApp()`, see
[Composition root](../development/composition-root.md). Every environment variable mentioned here is
described in [Environment variables](../development/environment-variables.md).

## `createApp`

```ts
function createApp(options?: CreateAppOptions): Promise<Nene2App>;
```

Creates the application. The function is async because it may open a database connection.

What it does, in order:

1. Reads settings from `options.settings`, or calls [`loadAppSettings()`](#loadappsettings) when
   omitted.
2. Creates a Problem Details factory from `settings.problemDetailsBaseUrl`.
3. When `settings.databaseUrl` is set, calls
   [`createDatabaseRuntime(databaseUrl, databaseReadUrl)`](database.md#createdatabaseruntime),
   exposes the result as `database`, and adds a health check named `database` unless you already
   passed a check with that name.
4. Registers the middleware below on `*`, then the error handler, the not-found handler and the
   built-in routes.

Middleware order (see [Middleware pipeline](../development/middleware-pipeline.md)):

| Order | Middleware                  | Active when                                                                                                                                                                |
| ----- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Request id (`X-Request-Id`) | Always. A valid 32-character hex id from the client is reused; otherwise a new one is generated.                                                                           |
| 2     | Security headers            | Always. `Strict-Transport-Security` is added only when `settings.appEnv` is `production`.                                                                                  |
| 3     | Request logging             | `settings.requestLoggingEnabled` is `true`. Excludes `settings.requestLoggingExcludePaths`, or `/health` when that list is empty.                                          |
| 4     | CORS                        | Always registered; does nothing while `settings.corsAllowedOrigins` is empty.                                                                                              |
| 5     | Request size limit          | Always. Rejects a body above `settings.requestMaxBodyBytes` with `413`: by `Content-Length`, or by counting a chunked body.                                                |
| 6     | Throttle                    | `settings.throttleLimit` is set. Uses in-memory storage, with the client IP address as the key. Excludes `settings.throttleExcludePaths`, or `/health` when that is empty. |
| 7     | Machine API key             | Protects `/machine/health` only, with the `X-NENE2-API-Key` header.                                                                                                        |
| 8     | Bearer token                | Paths equal to or below an entry of `bearerIncludePaths` (plus the example paths when examples are on).                                                                    |

Errors thrown from routes go to [`resolveHttpError()`](errors.md#resolvehttperror). The handler list
is the four framework handlers first (see [Errors](errors.md#handlers-registered-by-createapp)), then
the example handlers when examples are on, then `options.domainHandlers`. The first handler whose
`supports()` returns `true` wins, so a handler you add cannot replace a framework handler for the
same error class.

Built-in routes:

| Route                    | Response                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `GET /`                  | `200` `{ name, description, status: "ok" }` from `serviceName` and `frameworkDescription` |
| `GET /health`            | `200` or `503` health body (see [`buildHealthResponseAsync`](#buildhealthresponseasync))  |
| `GET /machine/health`    | `200` `{ status: "ok", service, credential_type }`; requires the machine API key          |
| `POST /`, `POST /health` | `405` Problem Details with `Allow: GET`                                                   |
| any unmatched path       | `404` Problem Details, type `not-found`                                                   |
| `/examples/*`            | Reference routes, registered only when examples are on                                    |

> When a database URL is set, `createDatabaseRuntime()` creates the reference `notes` and `tags`
> tables (`CREATE TABLE IF NOT EXISTS`) in that database. This happens whether or not examples are
> on.

Example:

```ts
import { createApp, registerProcessShutdown } from '@hideyukimori/nene2-framework';

const { app, settings, database, shutdown } = await createApp({
  bearerIncludePaths: ['/orders'],
  includeExamples: false,
});

app.get('/orders', (c) => c.json({ items: [] }));

registerProcessShutdown(shutdown);
console.log(settings.serviceName, database?.backend);
```

### `CreateAppOptions`

| Option               | Type                                | Default                                                                                                                                                                 |
| -------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings`           | `AppSettings`                       | `loadAppSettings()`                                                                                                                                                     |
| `healthChecks`       | `readonly HealthCheck[]`            | `[]`. Synchronous checks; `createApp()` wraps them for the async health route.                                                                                          |
| `machineApiKey`      | `string \| undefined`               | `settings.machineApiKey`. When neither is set, `/machine/health` returns `401`.                                                                                         |
| `tokenVerifier`      | `TokenVerifier \| undefined`        | A `LocalBearerTokenVerifier` built from `settings.localJwtSecret`, or none when that is unset.                                                                          |
| `domainHandlers`     | `readonly DomainExceptionHandler[]` | `[]`. Appended after the framework handlers.                                                                                                                            |
| `bearerIncludePaths` | `readonly string[]`                 | `[]`. Path prefixes that require a Bearer token, matched per segment (`/orders` covers `/orders/1`, not `/orders-archive`). With no verifier, these paths return `401`. |
| `includeExamples`    | `boolean`                           | `settings.includeExamples`                                                                                                                                              |
| `noteRepository`     | (internal type)                     | Repository for the reference note routes. Only used when examples are on.                                                                                               |
| `tagRepository`      | (internal type)                     | Repository for the reference tag routes. Only used when examples are on.                                                                                                |

`noteRepository` and `tagRepository` belong to the reference examples; their types are not exported.

### `Nene2App`

```ts
interface Nene2App {
  readonly app: Hono;
  readonly settings: AppSettings;
  readonly problems: ProblemDetailsFactory;
  readonly database?: Nene2AppDatabase;
  readonly shutdown?: () => Promise<void>;
}
```

- `problems` is the same factory the framework uses; pass it to middleware and helpers that take a
  `ProblemDetailsFactory` so your error bodies use the same base URL.
- `database` and `shutdown` are present only when `settings.databaseUrl` is set. `shutdown` closes the
  database connections.

### `Nene2AppDatabase`

```ts
interface Nene2AppDatabase {
  readonly queryExecutor: DatabaseQueryExecutor;
  readonly readExecutor?: DatabaseQueryExecutor;
  readonly backend: DatabaseBackend;
  readonly transactionManager?: DatabaseTransactionManager;
}
```

Use `queryExecutor` and `transactionManager` for your own repositories instead of opening a second
pool. `readExecutor` is present when `settings.databaseReadUrl` is set. See
[Database](database.md#databaseruntime).

## `loadAppSettings`

```ts
function loadAppSettings(env?: NodeJS.ProcessEnv): AppSettings;
```

Reads settings from `env` (default `process.env`). It never throws: an empty or invalid value falls
back to the default.

Parsing rules:

- Booleans are `true` for `1` or `true` (any case); any other non-empty value is `false`.
- Lists are comma-separated; entries are trimmed and empty entries dropped.
- Positive-integer settings fall back to the default when the value is not a positive integer.

### `AppSettings`

| Field                        | Source variable                            | Default                                                               |
| ---------------------------- | ------------------------------------------ | --------------------------------------------------------------------- |
| `appEnv`                     | `NENE2_NODE_APP_ENV`, then `APP_ENV`       | `'local'`. Values other than `production` and `test` become `local`.  |
| `appDebug`                   | `NENE2_NODE_APP_DEBUG`                     | `true` unless `appEnv` is `production`                                |
| `serviceName`                | `NENE2_NODE_SERVICE_NAME`                  | `'NENE2'`                                                             |
| `frameworkDescription`       | `NENE2_NODE_FRAMEWORK_DESCRIPTION`         | a fixed description string                                            |
| `problemDetailsBaseUrl`      | `PROBLEM_DETAILS_BASE_URL`                 | `'https://nene2.dev/problems/'`                                       |
| `machineApiKey`              | `NENE2_MACHINE_API_KEY`                    | `undefined`                                                           |
| `localJwtSecret`             | `NENE2_LOCAL_JWT_SECRET`                   | `undefined`                                                           |
| `requestMaxBodyBytes`        | `NENE2_NODE_REQUEST_MAX_BODY_BYTES`        | `1048576`                                                             |
| `corsAllowedOrigins`         | `NENE2_NODE_CORS_ORIGINS`                  | `[]`                                                                  |
| `corsAllowCredentials`       | `NENE2_NODE_CORS_ALLOW_CREDENTIALS`        | `false`                                                               |
| `throttleLimit`              | `NENE2_NODE_THROTTLE_LIMIT`                | `undefined` (throttling off). `0` or an invalid value also means off. |
| `throttleWindowSeconds`      | `NENE2_NODE_THROTTLE_WINDOW_SECONDS`       | `60`                                                                  |
| `throttleExcludePaths`       | `NENE2_NODE_THROTTLE_EXCLUDE_PATHS`        | `[]`                                                                  |
| `requestLoggingEnabled`      | `NENE2_NODE_REQUEST_LOGGING`               | `true` unless `appEnv` is `test`                                      |
| `requestLoggingExcludePaths` | `NENE2_NODE_REQUEST_LOGGING_EXCLUDE_PATHS` | `[]`                                                                  |
| `databaseUrl`                | `NENE2_NODE_DATABASE_URL`                  | `undefined`                                                           |
| `databaseReadUrl`            | `NENE2_NODE_DATABASE_READ_URL`             | `undefined`                                                           |
| `includeExamples`            | `NENE2_NODE_INCLUDE_EXAMPLES`              | `true` unless `appEnv` is `production`                                |

All fields are `readonly`. `loadAppSettings()` is the only place in the package that reads these
variables; pass a custom object to `createApp({ settings })` in tests.

```ts
import { createApp, loadAppSettings } from '@hideyukimori/nene2-framework';

const settings = loadAppSettings({ NENE2_NODE_APP_ENV: 'test', NENE2_NODE_SERVICE_NAME: 'orders' });
const { app } = await createApp({ settings: { ...settings, includeExamples: false } });
const res = await app.request('/health');
console.log(res.status); // 200
```

## Health checks

### `HealthCheck`, `AsyncHealthCheck`, `DependencyHealthValue`

```ts
type DependencyHealthValue = 'ok' | 'error';

interface HealthCheck {
  readonly name: string;
  check(): DependencyHealthValue;
}

interface AsyncHealthCheck {
  readonly name: string;
  check(): Promise<DependencyHealthValue>;
}
```

`createApp({ healthChecks })` accepts `HealthCheck` (synchronous). A database check is an
`AsyncHealthCheck`; see [`createDatabaseHealthCheck`](database.md#createdatabasehealthcheck).

### `HealthCheckResult`

```ts
interface HealthCheckResult {
  readonly status: 'ok' | 'degraded';
  readonly service: string;
  readonly checks?: Readonly<Record<string, DependencyHealthValue>>;
  readonly httpStatus: 200 | 503;
}
```

### `buildHealthResponse`

```ts
function buildHealthResponse(
  serviceName: string,
  checks: readonly HealthCheck[],
): HealthCheckResult;
```

Runs each check in order. A check that throws counts as `'error'`. Any `'error'` makes the result
`degraded` with `httpStatus: 503`; otherwise it is `ok` with `200`. With no checks, `checks` is
omitted from the result.

### `buildHealthResponseAsync`

```ts
function buildHealthResponseAsync(
  serviceName: string,
  checks: readonly AsyncHealthCheck[],
): Promise<HealthCheckResult>;
```

Same rules as `buildHealthResponse`, but runs all checks concurrently with `Promise.all`. A rejected
check counts as `'error'`. There is no timeout; a check that never settles keeps the request open.
`GET /health` in `createApp()` uses this function.

```ts
import { buildHealthResponseAsync, type AsyncHealthCheck } from '@hideyukimori/nene2-framework';

const cache: AsyncHealthCheck = {
  name: 'cache',
  check: () => Promise.resolve('ok'),
};

const result = await buildHealthResponseAsync('orders', [cache]);
// { status: 'ok', service: 'orders', checks: { cache: 'ok' }, httpStatus: 200 }
```

## `registerProcessShutdown`

```ts
function registerProcessShutdown(
  shutdown: (() => Promise<void>) | undefined,
  signals?: readonly NodeJS.Signals[], // default ['SIGINT', 'SIGTERM']
): void;
```

Registers a handler for each signal that calls `shutdown()` once, logs any rejection with
`console.error`, and then calls `process.exit(0)`. A second signal while shutdown is running is
ignored. When `shutdown` is `undefined` (no database configured), nothing is registered. Pass the
`shutdown` returned by `createApp()`. See
[Production deployment](../development/production-deployment.md).

## `resolveOpenApiPath`

```ts
function resolveOpenApiPath(env?: NodeJS.ProcessEnv): string;
```

Returns an absolute path to the NENE2 OpenAPI document. Uses `NENE2_NODE_OPENAPI_PATH` (resolved
against the current directory) when set; otherwise `../NENE2/docs/openapi/openapi.yaml` relative to
`process.cwd()`. It does not check that the file exists. Set
`NENE2_NODE_OPENAPI_PATH` in your own project; see [OpenAPI and tests](../tutorial/openapi-and-tests.md).

## MCP HTTP client

A small HTTP transport for calling a NENE2-compatible API from MCP tool code. See
[MCP boundary](../integrations/mcp-boundary.md).

### `McpHttpClient`

```ts
interface McpHttpClient {
  get(baseUrl: string, path: string): Promise<McpHttpResponse>;
  post(
    baseUrl: string,
    path: string,
    body: Readonly<Record<string, unknown>>,
  ): Promise<McpHttpResponse>;
  put(
    baseUrl: string,
    path: string,
    body: Readonly<Record<string, unknown>>,
  ): Promise<McpHttpResponse>;
  patch(
    baseUrl: string,
    path: string,
    body: Readonly<Record<string, unknown>>,
  ): Promise<McpHttpResponse>;
  delete(baseUrl: string, path: string): Promise<McpHttpResponse>;
  hasAuthentication(): boolean;
}
```

### `McpHttpResponse`

```ts
interface McpHttpResponse {
  readonly status: number;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
}
```

The body is returned as text; the client does not parse JSON or throw on error statuses.

### `FetchMcpHttpClient`

```ts
class FetchMcpHttpClient implements McpHttpClient {
  constructor(options?: FetchMcpHttpClientOptions);
}
```

`McpHttpClient` implemented with `fetch`.

- Every request sends `Accept: application/json`. Requests with a body send `Content-Type:
application/json` and the body as `JSON.stringify(body)`.
- The URL is built with `new URL(path, baseUrl)`, after adding a trailing `/` to `baseUrl` if it has
  none. A `path` starting with `/` therefore replaces any path in `baseUrl`.
- `hasAuthentication()` is `true` when a bearer token or an API key was given.

### `FetchMcpHttpClientOptions`

| Option         | Type           | Default                                        |
| -------------- | -------------- | ---------------------------------------------- |
| `bearerToken`  | `string`       | none. Sent as `Authorization: Bearer <token>`. |
| `apiKey`       | `string`       | none. Sent in the `apiKeyHeader` header.       |
| `apiKeyHeader` | `string`       | `'X-NENE2-API-Key'`                            |
| `fetchImpl`    | `typeof fetch` | the global `fetch`                             |

```ts
import { FetchMcpHttpClient } from '@hideyukimori/nene2-framework';

const client = new FetchMcpHttpClient({ apiKey: 'local-machine-key' });
const res = await client.get('http://localhost:8080', 'machine/health');
if (res.status === 200) {
  console.log(JSON.parse(res.body));
}
```

## `FRAMEWORK_PACKAGE_NAME`

```ts
const FRAMEWORK_PACKAGE_NAME: '@hideyukimori/nene2-framework';
```

The package name as a string literal constant.
