# Middleware pipeline (Hono)

Order in `createApp()` — outermost first. **Production:** see [production-deployment.md](production-deployment.md) and [environment-variables.md](environment-variables.md).

| #   | Middleware             | Notes                                                                                                         |
| --- | ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1   | `onError` / `notFound` | Problem Details (Hono hooks, not `use`)                                                                       |
| 2   | Request id             | `X-Request-Id`: a valid incoming 32-hex id is reused, otherwise one is generated                              |
| 3   | Security headers       | CSP, nosniff, etc. HSTS only when `NENE2_NODE_APP_ENV=production`                                             |
| 4   | Request logging        | JSON lines; `NENE2_NODE_REQUEST_LOGGING`                                                                      |
| 5   | CORS                   | Explicit `NENE2_NODE_CORS_ORIGINS` only                                                                       |
| 6   | Request size limit     | Default 1 MiB; `Content-Length` or the bytes of a chunked body                                                |
| 7   | Throttle               | Only when `NENE2_NODE_THROTTLE_LIMIT` is set; in-memory store                                                 |
| 8   | API key auth           | `/machine/health` only                                                                                        |
| 9   | Bearer token           | `/examples/protected`, `/examples/notes`, `/examples/tags` (when examples are on) + your `bearerIncludePaths` |
| 10  | Routes                 | System routes (`/`, `/health`, `/machine/health`), example routes, then the routes you add                    |

## Adding your own middleware and routes

Everything you register on the returned `app` comes after row 9. Hono runs handlers in registration order, so:

- a middleware you add with `app.use()` applies only to routes registered **after** it — not to `/`, `/health`, or the example routes, which `createApp()` has already registered;
- your routes are already behind rows 2–9, so Bearer protection only needs the path in `bearerIncludePaths`.

```typescript
import { createApp } from '@hideyukimori/nene2-framework';

const { app } = await createApp({ bearerIncludePaths: ['/orders'] });

app.use('/orders/*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  await next();
});

app.get('/orders/:id', (c) => c.json({ id: c.req.param('id'), owner: c.get('authClaims')['sub'] }));
```

Environment variables: [environment-variables.md](environment-variables.md).
