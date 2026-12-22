# Production deployment checklist

Use this checklist when moving from local development and tests to a real Node deployment. It complements [middleware-pipeline.md](middleware-pipeline.md) and [environment-variables.md](environment-variables.md).

## Before go-live

| Area                | Check                                                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Environment**     | `NENE2_NODE_APP_ENV=production`, `NENE2_NODE_APP_DEBUG=false`                                                                                                                                |
| **Secrets**         | `NENE2_MACHINE_API_KEY` and your IdP settings from a secret store — never in git                                                                                                             |
| **JWT**             | Inject `await createJoseJwtVerifier({...})` via `createApp({ tokenVerifier })`. Leave `NENE2_LOCAL_JWT_SECRET` unset: without `tokenVerifier` it would switch on the dev-only HS256 verifier |
| **CORS**            | `NENE2_NODE_CORS_ORIGINS` is an explicit comma-separated list — `*` is rejected at startup                                                                                                   |
| **Throttle**        | `NENE2_NODE_THROTTLE_LIMIT` uses an in-memory, per-process store. With several processes or instances, use a shared store (below) or an edge rate limit                                      |
| **Client IP**       | The default throttle key is the first `X-Forwarded-For` entry: run behind a proxy that sets it, or every client shares one bucket                                                            |
| **Body size**       | `NENE2_NODE_REQUEST_MAX_BODY_BYTES` matches the largest request body in your OpenAPI document                                                                                                |
| **Database**        | `NENE2_NODE_DATABASE_URL` points to a SQLite file, MySQL, or PostgreSQL; the health check is enabled when the URL is set. The example `notes`/`tags` tables are created in that database     |
| **Examples**        | `NENE2_NODE_INCLUDE_EXAMPLES` unset or `false` (the production default)                                                                                                                      |
| **Shutdown**        | `registerProcessShutdown(shutdown)` in the production entrypoint                                                                                                                             |
| **Logging**         | Request logging is on by default; ship the JSON lines to your aggregator; tune exclude paths. Unhandled errors are not logged with debug off — log them in your code                         |
| **Problem Details** | `PROBLEM_DETAILS_BASE_URL` matches your public problem URI namespace                                                                                                                         |

## Entrypoint

```typescript
import { serve } from '@hono/node-server';
import {
  createApp,
  createJoseJwtVerifier,
  registerProcessShutdown,
} from '@hideyukimori/nene2-framework';

const { app, shutdown } = await createApp({
  tokenVerifier: await createJoseJwtVerifier({
    jwksUri: 'https://idp.example.com/.well-known/jwks.json',
    issuer: 'https://idp.example.com/',
    audience: 'my-api',
  }),
  bearerIncludePaths: ['/orders'],
});

// app.get('/orders', ...) — register your routes here

registerProcessShutdown(shutdown);
serve({ fetch: app.fetch, port: Number(process.env['PORT'] ?? 3000) });
```

`createJoseJwtVerifier` needs the optional peer dependency `jose` (`npm install jose`).

## Middleware order

The order of the built-in middleware is fixed inside `createApp()`. Middleware you add with `app.use()` runs after it, and only for routes registered after your `app.use()` call — see [middleware-pipeline.md](middleware-pipeline.md).

## Throttle storage

The default `InMemoryRateLimitStorage` is suitable for:

- Local development
- Tests
- Single-process demos

For horizontal scale, use `RedisRateLimitStorage` (ships with the package; needs the optional peer dependency `redis`) or your own `RateLimitStorage`, or enforce rate limits at a reverse proxy / API gateway. `createApp()` does not accept a throttle storage, so leave `NENE2_NODE_THROTTLE_LIMIT` unset and mount `throttleMiddleware` yourself — see [throttle-storage-adapters.md](throttle-storage-adapters.md).

## Health endpoints

- `/health` — public; may return **503** when the database check fails (degraded).
- `/machine/health` — requires API key (`X-NENE2-API-Key`); use for orchestrators only.

## References

- [environment-variables.md](environment-variables.md)
- [production-errors.md](production-errors.md)
- [composite-auth.md](composite-auth.md)
