# Observability (request id + logging)

## Request ID

- `createApp()` installs a request-id middleware first in the `app.use` chain.
- Header: `X-Request-Id` on request and response. An incoming value is reused only if it is a 32-character hex string; otherwise a new id is generated.
- Read it in handlers with `c.get('requestId')`.

```typescript
import { createApp } from '@hideyukimori/nene2-framework';

const { app } = await createApp();

app.post('/orders', async (c) => {
  console.info(JSON.stringify({ event: 'order.created', requestId: c.get('requestId') }));
  return c.json({ ok: true }, 201);
});
```

## Request logging

- `createApp()` installs `requestLoggingMiddleware` when `NENE2_NODE_REQUEST_LOGGING` is enabled (on by default, except in `test`).
- One JSON line per request via `console.info` (stdout): `event` (`request.completed`), `requestId`, `method`, `path`, `status`, `durationMs`.
- Excluded by default: `/health` (override with `NENE2_NODE_REQUEST_LOGGING_EXCLUDE_PATHS`; exact paths).
- Unhandled errors are not logged by the framework when `NENE2_NODE_APP_DEBUG` is false; the request line with `status: 500` is what remains. See [error-handling.md](error-handling.md#debug-mode).

To send log entries somewhere other than stdout, set `NENE2_NODE_REQUEST_LOGGING=false` and mount `requestLoggingMiddleware({ log: (entry) => ... })` yourself. It then covers only the routes registered after it (see [middleware-pipeline.md](middleware-pipeline.md)).

## Correlation

Use the same request id in application logs by reading it from context after middleware runs. Do not generate a second id in handlers.

## Production

- Ship stdout to your log aggregator.
- Exclude high-cardinality health paths to reduce noise.
- Never log `Authorization`, API keys, or full JWTs.
- Redact or omit request bodies in custom loggers — the framework default does not log bodies.

## Redaction checklist

| Data                           | Log?                                                              |
| ------------------------------ | ----------------------------------------------------------------- |
| `X-Request-Id`                 | yes                                                               |
| Method, path, status, duration | yes                                                               |
| `Authorization` / API keys     | **no**                                                            |
| Full JSON body                 | **no** (unless you have a dedicated audit pipeline with a policy) |

## References

- [environment-variables.md](environment-variables.md)
- [middleware-pipeline.md](middleware-pipeline.md)
