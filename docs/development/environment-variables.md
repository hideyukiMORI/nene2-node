# Environment variables

This page lists every environment variable the package reads, where it is read, and its default.

- Most variables are read by **`loadAppSettings()`**, which `createApp()` calls when you do not pass `settings`. `loadAppSettings(env)` reads only the object you pass (default `process.env`), so `createApp({ settings: loadAppSettings({...}) })` fully controls these.
- A few are read **directly from `process.env`** when a database pool is created, whatever `settings` you pass.
- Some are read **only by helper functions** you call yourself. **`createApp()` ignores them.**

Boolean variables are true only for `1` or `true` (any case); any other non-empty value is false. Integer variables fall back to the default when empty, non-numeric, or < 1.

## Core (`loadAppSettings`)

| Variable                           | Default                                                              | Purpose                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `NENE2_NODE_APP_ENV` / `APP_ENV`   | `local`                                                              | `local` \| `test` \| `production`; any other value is treated as `local`. `NENE2_NODE_APP_ENV` wins when both are set |
| `NENE2_NODE_APP_DEBUG`             | `true` except in `production`                                        | 500 responses include `Error.message`, and unexpected errors are printed to stderr                                    |
| `NENE2_NODE_SERVICE_NAME`          | `NENE2`                                                              | `name` in `GET /`, `service` in `/health` and `/machine/health`                                                       |
| `NENE2_NODE_FRAMEWORK_DESCRIPTION` | `JSON APIs first, minimal server HTML, frontend ready, AI-readable.` | `description` in `GET /`                                                                                              |
| `PROBLEM_DETAILS_BASE_URL`         | `https://nene2.dev/problems/`                                        | Prefix for Problem `type` URIs (a trailing `/` is added if missing)                                                   |
| `NENE2_NODE_INCLUDE_EXAMPLES`      | `true` except in `production`                                        | Register `/examples/*` reference routes; the `createApp({ includeExamples })` option overrides it                     |

## Auth (`loadAppSettings`)

| Variable                 | Default | Purpose                                                                                                                                                                                                             |
| ------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NENE2_MACHINE_API_KEY`  | unset   | API key for `/machine/health` (header `X-NENE2-API-Key`). Unset → that route always answers 401. The `machineApiKey` option overrides it                                                                            |
| `NENE2_LOCAL_JWT_SECRET` | unset   | HS256 secret for the built-in `LocalBearerTokenVerifier` (development and tests only). Used on **every** Bearer-protected path — the example routes and your `bearerIncludePaths` — unless you pass `tokenVerifier` |

## HTTP / middleware (`loadAppSettings`)

| Variable                                   | Default             | Purpose                                                                                                                                                     |
| ------------------------------------------ | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NENE2_NODE_REQUEST_MAX_BODY_BYTES`        | `1048576` (1 MiB)   | Return **413** when the body exceeds this limit: a `Content-Length` above it, or a chunked body counted as it is read (0.3.1 checked `Content-Length` only) |
| `NENE2_NODE_CORS_ORIGINS`                  | empty (no CORS)     | Comma-separated allowed origins. `*` is rejected: `createApp()` throws at startup                                                                           |
| `NENE2_NODE_CORS_ALLOW_CREDENTIALS`        | `false`             | Send `Access-Control-Allow-Credentials: true` to allowed origins                                                                                            |
| `NENE2_NODE_THROTTLE_LIMIT`                | unset (disabled)    | Max requests per window per client; unset, `0` or invalid disables throttling. Store is in-memory (see below)                                               |
| `NENE2_NODE_THROTTLE_WINDOW_SECONDS`       | `60`                | Throttle window                                                                                                                                             |
| `NENE2_NODE_THROTTLE_EXCLUDE_PATHS`        | `/health`           | Comma-separated **exact** paths that skip throttling. Setting it replaces the default, so list `/health` again if you want it skipped                       |
| `NENE2_NODE_REQUEST_LOGGING`               | on except in `test` | JSON request log line per request                                                                                                                           |
| `NENE2_NODE_REQUEST_LOGGING_EXCLUDE_PATHS` | `/health`           | Comma-separated **exact** paths not logged. Setting it replaces the default                                                                                 |

## Database

| Variable                       | Read by                         | Default                   | Purpose                                                                                                                                                                                     |
| ------------------------------ | ------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NENE2_NODE_DATABASE_URL`      | `loadAppSettings`               | unset                     | `mysql://…`, `postgresql://…` / `postgres://…`, or SQLite (`:memory:`, `file:./path.sqlite`, or a plain file path). Enables `database` on the app, the example DDL, and the DB health check |
| `NENE2_NODE_DATABASE_READ_URL` | `loadAppSettings`               | unset                     | Optional read replica → `database.readExecutor` (see [database-read-replica.md](database-read-replica.md))                                                                                  |
| `NENE2_MYSQL_POOL_MAX`         | `process.env`, at pool creation | `10`                      | MySQL pool size (primary and read replica)                                                                                                                                                  |
| `NENE2_POSTGRES_POOL_MAX`      | `process.env`, at pool creation | `10`                      | PostgreSQL primary pool size                                                                                                                                                                |
| `NENE2_POSTGRES_READ_POOL_MAX` | `process.env`, at pool creation | `NENE2_POSTGRES_POOL_MAX` | PostgreSQL read-replica pool size                                                                                                                                                           |

See [database-connection-pool.md](database-connection-pool.md).

## Read only by helper functions (ignored by `createApp()`)

| Variable                          | Read by                                                                 | Default                                                                  | Purpose                                          |
| --------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------ |
| `NENE2_NODE_THROTTLE_STORAGE`     | `createThrottleStorageFromEnv()`, `createThrottleStorageFromEnvAsync()` | `memory`                                                                 | `memory`, `file`, or `redis`                     |
| `NENE2_NODE_THROTTLE_STORAGE_DIR` | same                                                                    | `/tmp/nene2-ratelimit`                                                   | Directory when storage is `file`                 |
| `NENE2_NODE_REDIS_URL`            | `createThrottleStorageFromEnvAsync()`                                   | unset                                                                    | Required when storage is `redis`                 |
| `NENE2_NODE_OPENAPI_PATH`         | `resolveOpenApiPath()`                                                  | `../NENE2/docs/openapi/openapi.yaml` (relative to the working directory) | Path to an OpenAPI document for your own tooling |

Setting the throttle-storage variables has **no effect** on the throttle that `createApp()` installs from `NENE2_NODE_THROTTLE_LIMIT` — that one always uses an in-memory store. To use the file or Redis store, build it with these helpers and mount `throttleMiddleware` yourself; see [throttle-storage-adapters.md](throttle-storage-adapters.md). Note that the synchronous `createThrottleStorageFromEnv()` silently falls back to memory when the storage is `redis`; use the async variant.

`NENE2_NODE_PORT` is read only by this repository's own `npm run dev` server. Your entrypoint chooses its own port.

## Production notes

See [production-deployment.md](production-deployment.md). Throttle and CORS are the most common sources of misconfiguration.
