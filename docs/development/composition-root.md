# Composition root (`createApp`)

`createApp()` is the place where middleware, system routes, and the example domains are wired together. It is **async** because it connects to the database and bootstraps the schema. Register your own routes on the `app` it returns: they run behind the same middleware, error hook, and 404 handler.

## Injectable options

| Option                             | Purpose                                                                                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings`                         | Override `AppSettings` (tests use `loadAppSettings({ NENE2_NODE_APP_ENV: 'test', ... })`); default `loadAppSettings()`                        |
| `healthChecks`                     | Extra synchronous `HealthCheck` probes (`{ name, check(): 'ok' \| 'error' }`); the database check is added automatically when a DB URL is set |
| `machineApiKey`                    | Override the API key for `/machine/health`                                                                                                    |
| `tokenVerifier`                    | Custom `TokenVerifier` (default: `LocalBearerTokenVerifier` when `NENE2_LOCAL_JWT_SECRET` is set; production: `createJoseJwtVerifier`)        |
| `domainHandlers`                   | Additional `DomainExceptionHandler` instances, tried after the defaults (see below)                                                           |
| `noteRepository` / `tagRepository` | Swap the storage of the example notes/tags routes (example-only; their types are not part of the public API)                                  |
| `bearerIncludePaths`               | Extra path prefixes for Bearer middleware (e.g. `/orders`) — required for any route that reads `authClaims`                                   |
| `includeExamples`                  | Register `/examples/*` routes (default from `NENE2_NODE_INCLUDE_EXAMPLES`: on except in production)                                           |

Default domain handlers, registered before yours:

| Error                       | Status | Problem `type`        |
| --------------------------- | ------ | --------------------- |
| `TransactionAbortedError`   | 422    | `transaction-aborted` |
| `VersionConflictError`      | 409    | `conflict`            |
| `ResourceAccessDeniedError` | 403    | `forbidden`           |
| `ResourceNotFoundError`     | 404    | `not-found`           |

Your own error classes need a handler in `domainHandlers` (for example `createSimpleDomainHandler`); otherwise they end up as **500**. See [error-handling.md](error-handling.md).

Throttle storage cannot be injected: when `NENE2_NODE_THROTTLE_LIMIT` is set, `createApp()` uses an in-memory store. See [throttle-storage-adapters.md](throttle-storage-adapters.md) for using a shared store.

## Test pattern

```typescript
import { createApp, loadAppSettings } from '@hideyukimori/nene2-framework';

const { app } = await createApp({
  settings: loadAppSettings({ NENE2_NODE_APP_ENV: 'test' }),
});

const response = await app.request('/health');
// response.status === 200
```

`loadAppSettings(env)` reads only the object you pass, so tests are not affected by the machine's environment. A few variables (the pool sizes) are read directly from `process.env`, whatever `settings` you pass; see [environment-variables.md](environment-variables.md).

## Health checks

Pass `healthChecks: [myCheck, ...]` — they are merged with the auto-registered `database` check when `NENE2_NODE_DATABASE_URL` is set. `/health` returns **503** with `status: "degraded"` when any check reports `error` (or throws).

## Returns

`Nene2App`:

| Field       | Purpose                                                                                |
| ----------- | -------------------------------------------------------------------------------------- |
| `app`       | Configured `Hono` instance                                                             |
| `settings`  | Resolved `AppSettings`                                                                 |
| `problems`  | `ProblemDetailsFactory` for use in your own routes                                     |
| `database?` | `{ queryExecutor, readExecutor?, backend, transactionManager? }` when URL set          |
| `shutdown?` | Closes the pools — pass it to `registerProcessShutdown()` in the production entrypoint |

## References

- [middleware-pipeline.md](middleware-pipeline.md)
- [environment-variables.md](environment-variables.md)
- [production-deployment.md](production-deployment.md)
